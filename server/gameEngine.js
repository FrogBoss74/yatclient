// Authoritative Yahtzee game state and scoring engine.
// Supports 3 distinct modes: Simple, Double Bonus, Triple Bonus
// plus Single Game or Best of 3 match format, and Undo Score before the next roll.

const { simulateDiceRoll, getHoldSlotPosition, VALUE_TO_QUAT } = require('./dicePhysics');

const BONUS_ROW = 6;
const TOTAL_ROW = 14;
const BONUS_THRESHOLD = 63; // > 62
const BONUS_VAL = 35;

// Bottom-section special combo rows eligible for 2x Double / 3x Triple bonus on 1st roll
const BONUS_ELIGIBLE_ROWS = new Set([7, 8, 9, 10, 11, 12]);

const SCORE_LABELS = [
  'ones', 'twos', 'threes',
  'fours', 'fives', 'sixes',
  'bonus',
  'three of kind', 'four of kind', 'full',
  'small straight', 'large straight', 'yatzee',
  'chance', 'total',
];

const GAMETYPE = {
  simple: 'Simple',
  doublebonus: 'Double Bonus',
  triplebonus: 'Triple Bonus',
  multistreak: 'Multi-Streak',
};

const MATCHTYPE = {
  single: 'single',
  bo3: 'bo3',
};

function normalizeGameType(gt) {
  if (gt === GAMETYPE.simple || gt === 'Classic') return GAMETYPE.simple;
  if (gt === GAMETYPE.doublebonus || gt === 'Doublebonus') return GAMETYPE.doublebonus;
  if (gt === GAMETYPE.triplebonus) return GAMETYPE.triplebonus;
  if (gt === GAMETYPE.multistreak) return GAMETYPE.multistreak;
  return GAMETYPE.doublebonus;
}

function normalizeMatchType(mt) {
  return mt === MATCHTYPE.bo3 ? MATCHTYPE.bo3 : MATCHTYPE.single;
}

function createEmptyScore() {
  return {
    values: Array(15).fill(null),
    canBePlayed: [
      true, true, true, true, true, true,       // 0..5 ones..sixes
      false,                                     // 6 bonus
      true, true, true, true, true, true, true,  // 7..13 bottom rows
      false,                                     // 14 total
    ],
  };
}

function cloneScore(scoreObj) {
  return {
    values: scoreObj.values.slice(),
    canBePlayed: scoreObj.canBePlayed.slice(),
  };
}

function computeScorePreview(dice, bonusMultiplier = 1) {
  if (!dice || dice.every((d) => d === 0)) {
    return Array(15).fill('');
  }

  const counts = [0, 0, 0, 0, 0, 0, 0];
  let sum = 0;
  for (const d of dice) {
    if (d >= 1 && d <= 6) {
      counts[d]++;
      sum += d;
    }
  }

  const maxCount = Math.max(...counts.slice(1));
  const has3 = maxCount >= 3;
  const has4 = maxCount >= 4;
  const has5 = maxCount === 5;
  const isFull = has5 || (counts.includes(3) && counts.includes(2));

  const unique = new Set(dice);
  const isSmallStraight =
    ([1, 2, 3, 4].every((n) => unique.has(n))) ||
    ([2, 3, 4, 5].every((n) => unique.has(n))) ||
    ([3, 4, 5, 6].every((n) => unique.has(n)));

  const isLargeStraight =
    ([1, 2, 3, 4, 5].every((n) => unique.has(n))) ||
    ([2, 3, 4, 5, 6].every((n) => unique.has(n)));

  const mult = bonusMultiplier || 1;

  return [
    counts[1] * 1,
    counts[2] * 2,
    counts[3] * 3,
    counts[4] * 4,
    counts[5] * 5,
    counts[6] * 6,
    '', // bonus
    (has3 ? sum : 0) * mult,
    (has4 ? sum : 0) * mult,
    (isFull ? 25 : 0) * mult,
    (isSmallStraight ? 25 : 0) * mult,
    (isLargeStraight ? 35 : 0) * mult,
    (has5 ? 50 : 0) * mult,
    sum,
    '', // total
  ];
}

function getFinalScoreDisplay(scoreObj) {
  const vals = scoreObj.values;
  let topSum = 0;
  for (let i = 0; i < 6; i++) {
    topSum += vals[i] || 0;
  }
  const bonus = topSum >= BONUS_THRESHOLD ? BONUS_VAL : 0;

  let bottomSum = 0;
  for (let i = 7; i <= 13; i++) {
    bottomSum += vals[i] || 0;
  }

  const total = topSum + bonus + bottomSum;

  const display = vals.map((v) => (v === null ? '' : v));
  display[BONUS_ROW] = bonus;
  display[TOTAL_ROW] = total;
  return display;
}

function roundsLeft(scoreObj) {
  return scoreObj.canBePlayed.filter(Boolean).length;
}

class RoomGame {
  constructor(
    code,
    hostSocketId,
    hostName,
    gameType = GAMETYPE.doublebonus,
    matchType = MATCHTYPE.single
  ) {
    this.code = code;
    this.hostSocketId = hostSocketId;
    this.originalHostName = (hostName || 'Player').trim().slice(0, 20) || 'Player';
    this.gameType = normalizeGameType(gameType);
    this.matchType = normalizeMatchType(matchType);
    this.status = 'lobby'; // 'lobby' | 'playing' | 'round_over' | 'finished'
    this.gameNumber = 1;
    this.players = [];
    this.currentPlayerIndex = 0;
    this.rollsUsed = 0;
    this.maxRolls = 3;
    this.dice = [0, 0, 0, 0, 0];
    this.holdMask = [false, false, false, false, false];
    this.finalStates = null;
    this.lastRoll = null;
    this.rollCounter = 0;
    this.undoSnapshot = null;
    this.lastGameWinners = [];
    this.matchWinners = [];
    this.chat = [];

    this.addPlayer(hostSocketId, hostName);
  }

  addPlayer(socketId, rawName) {
    const name = (rawName || 'Player').trim().slice(0, 20) || 'Player';
    // Match existing player by name (handles both disconnected and fast mobile screen-unlock reconnects)
    const existing = this.players.find(
      (p) => p.name.toLowerCase() === name.toLowerCase()
    );
    if (existing) {
      const oldSocketId = existing.socketId;
      existing.socketId = socketId;
      existing.connected = true;
      if (
        this.hostSocketId === oldSocketId ||
        existing.name.toLowerCase() === this.originalHostName.toLowerCase()
      ) {
        this.hostSocketId = socketId;
      }
      if (this.undoSnapshot && this.undoSnapshot.scorerSocketId === oldSocketId) {
        this.undoSnapshot.scorerSocketId = socketId;
      }
      return existing;
    }

    if (this.status !== 'lobby') return null;
    if (this.players.length >= 6) return null;

    const player = {
      id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      socketId,
      name,
      connected: true,
      bonusStreak: 0,
      matchWins: 0,
      score: createEmptyScore(),
    };
    this.players.push(player);
    return player;
  }

  markDisconnected(socketId) {
    const player = this.players.find((p) => p.socketId === socketId);
    if (!player) return null;
    player.connected = false;

    if (this.hostSocketId === socketId) {
      const nextConnected = this.players.find((p) => p.connected);
      if (nextConnected) {
        this.hostSocketId = nextConnected.socketId;
      }
    }
    return player;
  }

  isEmpty() {
    return this.players.every((p) => !p.connected);
  }

  setGameType(gameType) {
    this.gameType = normalizeGameType(gameType);
  }

  setMatchType(matchType) {
    this.matchType = normalizeMatchType(matchType);
  }

  // Starts a brand-new match (resets series wins and starts Game 1)
  startGame() {
    if (this.players.length < 1) return false;
    this.status = 'playing';
    this.gameNumber = 1;
    this.currentPlayerIndex = 0;
    this.rollsUsed = 0;
    this.dice = [0, 0, 0, 0, 0];
    this.holdMask = [false, false, false, false, false];
    this.finalStates = null;
    this.lastRoll = null;
    this.undoSnapshot = null;
    this.lastGameWinners = [];
    this.matchWinners = [];
    for (const p of this.players) {
      p.score = createEmptyScore();
      p.bonusStreak = 0;
      p.matchWins = 0;
    }
    return true;
  }

  // Starts the next game in a Best-of-3 match (preserves matchWins)
  startNextMatchGame() {
    if (this.status !== 'round_over') return false;
    this.status = 'playing';
    this.gameNumber += 1;
    // Rotate starting player each game for fairness
    this.currentPlayerIndex = (this.gameNumber - 1) % this.players.length;
    this.rollsUsed = 0;
    this.dice = [0, 0, 0, 0, 0];
    this.holdMask = [false, false, false, false, false];
    this.finalStates = null;
    this.lastRoll = null;
    this.undoSnapshot = null;
    this.lastGameWinners = [];
    for (const p of this.players) {
      p.score = createEmptyScore();
      p.bonusStreak = 0;
    }
    return true;
  }

  // Return everyone in the room to the lobby without disconnecting players or losing chat/voice
  returnToLobby() {
    this.status = 'lobby';
    this.gameNumber = 1;
    this.currentPlayerIndex = 0;
    this.rollsUsed = 0;
    this.dice = [0, 0, 0, 0, 0];
    this.holdMask = [false, false, false, false, false];
    this.finalStates = null;
    this.lastRoll = null;
    this.undoSnapshot = null;
    this.lastGameWinners = [];
    this.matchWinners = [];
    for (const p of this.players) {
      p.score = createEmptyScore();
      p.bonusStreak = 0;
      p.matchWins = 0;
    }
    return true;
  }

  getCurrentPlayer() {
    return this.players[this.currentPlayerIndex] || null;
  }

  isCurrentPlayersTurn(socketId) {
    const curr = this.getCurrentPlayer();
    return Boolean(curr && curr.socketId === socketId);
  }

  getActiveBonusMultiplier() {
    if (this.rollsUsed !== 1) return 1;
    if (this.gameType === GAMETYPE.simple) return 1;
    if (this.gameType === GAMETYPE.doublebonus) return 2;
    const curr = this.getCurrentPlayer();
    const streak = curr ? curr.bonusStreak : 0;
    if (this.gameType === GAMETYPE.triplebonus) {
      return streak >= 1 ? 3 : 2;
    }
    if (this.gameType === GAMETYPE.multistreak) {
      return 2 + streak; // 2x, 3x, 4x, 5x, ...
    }
    return 1;
  }

  rollDice(socketId) {
    if (this.status !== 'playing') return { error: 'Game is not in progress' };
    if (!this.isCurrentPlayersTurn(socketId)) return { error: 'Not your turn' };
    if (this.rollsUsed >= this.maxRolls) return { error: 'No rolls left this turn' };

    // Once the next player rolls, previous score undo is locked out
    this.undoSnapshot = null;

    if (this.rollsUsed === 0) {
      this.holdMask = [false, false, false, false, false];
    }

    if (this.holdMask.every(Boolean)) {
      return { error: 'Un-hold at least one die to roll' };
    }

    const sim = simulateDiceRoll(this.dice, this.holdMask, this.finalStates);
    this.dice = sim.values;
    this.finalStates = sim.finalStates;
    this.rollsUsed++;
    this.rollCounter++;

    this.lastRoll = {
      rollId: this.rollCounter,
      frames: sim.frames,
      frameRate: sim.frameRate,
      finalStates: sim.finalStates,
      values: sim.values,
      holdMask: this.holdMask.slice(),
    };

    return { roll: this.lastRoll };
  }

  toggleHold(socketId, dieIndex) {
    if (this.status !== 'playing') return { error: 'Game is not in progress' };
    if (!this.isCurrentPlayersTurn(socketId)) return { error: 'Not your turn' };
    if (this.rollsUsed === 0 || this.rollsUsed >= this.maxRolls) {
      return { error: 'Cannot hold dice right now' };
    }
    if (dieIndex < 0 || dieIndex > 4) return { error: 'Invalid die index' };

    this.holdMask[dieIndex] = !this.holdMask[dieIndex];
    return { holdMask: this.holdMask.slice() };
  }

  selectScore(socketId, rowIndex) {
    if (this.status !== 'playing') return { error: 'Game is not in progress' };
    if (!this.isCurrentPlayersTurn(socketId)) return { error: 'Not your turn' };
    if (this.rollsUsed === 0) return { error: 'Roll the dice first' };
    if (rowIndex < 0 || rowIndex >= 15) return { error: 'Invalid score row' };

    const player = this.getCurrentPlayer();
    if (!player.score.canBePlayed[rowIndex]) {
      return { error: 'Category already played' };
    }

    const bonusMultiplier = this.getActiveBonusMultiplier();
    const preview = computeScorePreview(this.dice, bonusMultiplier);
    const points = Number(preview[rowIndex]) || 0;

    // Save snapshot BEFORE mutating so the player can undo before the next roll
    const snapshot = {
      scorerSocketId: player.socketId,
      scorerName: player.name,
      currentPlayerIndex: this.currentPlayerIndex,
      rollsUsed: this.rollsUsed,
      dice: this.dice.slice(),
      holdMask: this.holdMask.slice(),
      finalStates: this.finalStates ? JSON.parse(JSON.stringify(this.finalStates)) : null,
      playerIndex: this.currentPlayerIndex,
      previousScore: cloneScore(player.score),
      previousBonusStreak: player.bonusStreak,
    };

    player.score.values[rowIndex] = points;
    player.score.canBePlayed[rowIndex] = false;

    // Update bonus streak:
    // - Triple Bonus caps escalation at 3x (streak=1)
    // - Multi-Streak increments +1 on every consecutive 1st-roll combo (2x -> 3x -> 4x -> 5x...)
    const earnedMultipliedBonus =
      this.gameType !== GAMETYPE.simple &&
      this.rollsUsed === 1 &&
      BONUS_ELIGIBLE_ROWS.has(rowIndex) &&
      points > 0;

    if (this.gameType === GAMETYPE.multistreak && earnedMultipliedBonus) {
      player.bonusStreak += 1;
    } else if (this.gameType === GAMETYPE.triplebonus && earnedMultipliedBonus) {
      player.bonusStreak = Math.min(player.bonusStreak + 1, 1);
    } else {
      player.bonusStreak = 0;
    }

    const appliedMultiplier = earnedMultipliedBonus ? bonusMultiplier : 1;

    // Check end of current game
    const allFinished = this.players.every((p) => roundsLeft(p.score) === 0);
    if (allFinished) {
      // Determine winner(s) of this game
      let best = -1;
      let gameWinners = [];
      for (const p of this.players) {
        const total = getFinalScoreDisplay(p.score)[TOTAL_ROW];
        if (total > best) {
          best = total;
          gameWinners = [p];
        } else if (total === best) {
          gameWinners.push(p);
        }
      }

      for (const w of gameWinners) {
        w.matchWins += 1;
      }
      this.lastGameWinners = gameWinners.map((w) => w.name);
      this.rollsUsed = 0;
      this.holdMask = [false, false, false, false, false];
      this.undoSnapshot = null;

      if (this.matchType === MATCHTYPE.bo3) {
        const winsNeeded = 2;
        const reachedTwo = this.players.filter((p) => p.matchWins >= winsNeeded);
        if (reachedTwo.length > 0 || this.gameNumber >= 3) {
          // Match is complete!
          let bestWins = -1;
          let mWinners = [];
          for (const p of this.players) {
            if (p.matchWins > bestWins) {
              bestWins = p.matchWins;
              mWinners = [p.name];
            } else if (p.matchWins === bestWins) {
              mWinners.push(p.name);
            }
          }
          this.matchWinners = mWinners;
          this.status = 'finished';
        } else {
          // More games to play in Best of 3!
          this.status = 'round_over';
        }
      } else {
        this.matchWinners = this.lastGameWinners.slice();
        this.status = 'finished';
      }

      return {
        scored: {
          playerName: player.name,
          scorerSocketId: player.socketId,
          scorerIndex: this.currentPlayerIndex,
          rowIndex,
          points,
          multiplier: appliedMultiplier,
          gameOver: true,
          matchOver: this.status === 'finished',
        },
      };
    }

    // Store undo snapshot (valid until next player rolls)
    this.undoSnapshot = snapshot;

    // Advance turn
    this.currentPlayerIndex = (this.currentPlayerIndex + 1) % this.players.length;
    this.rollsUsed = 0;
    this.holdMask = [false, false, false, false, false];

    return {
      scored: {
        playerName: player.name,
        scorerSocketId: player.socketId,
        scorerIndex: snapshot.playerIndex,
        rowIndex,
        points,
        multiplier: appliedMultiplier,
        gameOver: false,
        matchOver: false,
      },
    };
  }

  undoLastScore(socketId) {
    if (this.status !== 'playing') return { error: 'Cannot undo right now' };
    if (!this.undoSnapshot) return { error: 'No score to undo' };
    if (this.rollsUsed > 0) return { error: 'Next player has already rolled' };
    if (this.undoSnapshot.scorerSocketId !== socketId) {
      return { error: 'Only the player who just scored can undo' };
    }

    const snap = this.undoSnapshot;
    const player = this.players[snap.playerIndex];
    if (!player) return { error: 'Player not found' };

    player.score = cloneScore(snap.previousScore);
    player.bonusStreak = snap.previousBonusStreak;

    this.currentPlayerIndex = snap.currentPlayerIndex;
    this.rollsUsed = snap.rollsUsed;
    this.dice = snap.dice.slice();
    this.holdMask = snap.holdMask.slice();
    this.finalStates = snap.finalStates;
    this.undoSnapshot = null;

    return { undoneBy: snap.scorerName };
  }

  addChatMessage(socketId, text) {
    const clean = String(text || '').trim().slice(0, 300);
    if (!clean) return null;
    const player = this.players.find((p) => p.socketId === socketId);
    const msg = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender: player ? player.name : 'Guest',
      text: clean,
      timestamp: Date.now(),
    };
    this.chat.push(msg);
    if (this.chat.length > 100) this.chat.shift();
    return msg;
  }

  getPublicState() {
    const bonusMultiplier = this.getActiveBonusMultiplier();
    const currentPlayer = this.getCurrentPlayer();
    const preview =
      this.rollsUsed > 0
        ? computeScorePreview(this.dice, bonusMultiplier)
        : Array(15).fill('');

    const enableClick = currentPlayer
      ? currentPlayer.score.canBePlayed.map(
          (canPlay) => canPlay && this.rollsUsed > 0 && this.status === 'playing'
        )
      : Array(15).fill(false);

    return {
      code: this.code,
      hostSocketId: this.hostSocketId,
      gameType: this.gameType,
      matchType: this.matchType,
      gameNumber: this.gameNumber,
      status: this.status, // 'lobby' | 'playing' | 'round_over' | 'finished'
      currentPlayerIndex: this.currentPlayerIndex,
      currentPlayerSocketId: currentPlayer ? currentPlayer.socketId : null,
      rollsUsed: this.rollsUsed,
      maxRolls: this.maxRolls,
      canRoll:
        this.status === 'playing' &&
        this.rollsUsed < this.maxRolls &&
        !this.holdMask.every(Boolean),
      bonusMultiplier,
      doubleBonusActive: bonusMultiplier === 2,
      tripleBonusActive: bonusMultiplier >= 3,
      nextStreakMultiplier:
        this.gameType === GAMETYPE.multistreak && currentPlayer && currentPlayer.bonusStreak >= 1
          ? 2 + currentPlayer.bonusStreak
          : this.gameType === GAMETYPE.triplebonus && currentPlayer && currentPlayer.bonusStreak >= 1
            ? 3
            : 1,
      tripleBonusReady: Boolean(
        (this.gameType === GAMETYPE.triplebonus || this.gameType === GAMETYPE.multistreak) &&
          this.rollsUsed === 0 &&
          currentPlayer &&
          currentPlayer.bonusStreak >= 1
      ),
      canUndoSocketId:
        this.status === 'playing' && this.rollsUsed === 0 && this.undoSnapshot
          ? this.undoSnapshot.scorerSocketId
          : null,
      dice: this.dice.slice(),
      holdMask: this.holdMask.slice(),
      finalStates: this.finalStates,
      scorePreview: preview,
      enableClick,
      scoreLabels: SCORE_LABELS,
      winners: this.matchWinners.length > 0 ? this.matchWinners : this.lastGameWinners,
      lastGameWinners: this.lastGameWinners,
      matchWinners: this.matchWinners,
      players: this.players.map((p) => ({
        id: p.id,
        socketId: p.socketId,
        name: p.name,
        connected: p.connected,
        bonusStreak: p.bonusStreak,
        matchWins: p.matchWins,
        scores: getFinalScoreDisplay(p.score),
        canBePlayed: p.score.canBePlayed.slice(),
      })),
      chat: this.chat,
    };
  }
}

module.exports = {
  GAMETYPE,
  MATCHTYPE,
  SCORE_LABELS,
  RoomGame,
  getHoldSlotPosition,
  VALUE_TO_QUAT,
};
