import React, { useEffect, useRef, useState } from 'react';
import socket from './Socketio';
import DiceTray3D from './DiceTray3D';
import TitleDie3D from './TitleDie3D';
import Leaderboard from './Leaderboard';
import DiceStudioModal from './DiceStudioModal';
import { loadSavedDiceTheme, saveDiceTheme } from './diceThemes';
import {
  CelebrationOverlay,
  playDoubleBonusSound,
  playTripleBonusSound,
  playYatzeeSound,
  playChatPopSound,
} from './celebrations';
import useVoiceChat from './useVoiceChat';
import './style.css';

const BONUS_ROW = 6;
const TOTAL_ROW = 14;

const QUICK_REACTIONS = ['🎉', '😂', '🔥', '😱', '👏', '❤️', '🎲', '😭'];
const CHAT_EMOJIS = [
  '😀', '😂', '😍', '🥳', '😎', '😱', '😭', '🔥',
  '🎉', '👏', '❤️', '🎲', '👍', '🙌', '🤩', '🍀',
];

function getRoomCodeFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return (params.get('room') || '').trim().toUpperCase();
}

export default function App() {
  const [connected, setConnected] = useState(socket.connected);
  const [mySocketId, setMySocketId] = useState(socket.id || '');
  const [playerName, setPlayerName] = useState(
    () => localStorage.getItem('yatzee_name') || ''
  );
  const [joinCode, setJoinCode] = useState(() => getRoomCodeFromUrl());
  const [gameType, setGameType] = useState('Double Bonus');
  const [matchType, setMatchType] = useState('single'); // 'single' | 'bo3'
  const [roomState, setRoomState] = useState(null);
  const [rollPacket, setRollPacket] = useState(null);
  const [isAnimating, setIsAnimating] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [floatingReactions, setFloatingReactions] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [showLeaderboardModal, setShowLeaderboardModal] = useState(false);
  const [diceTheme, setDiceTheme] = useState(() => loadSavedDiceTheme());
  const [showDiceStudio, setShowDiceStudio] = useState(false);
  const [celebration, setCelebration] = useState(null);
  const [chatPopup, setChatPopup] = useState(null);
  const [lastScoredCell, setLastScoredCell] = useState(null);
  const [scoreDrawerOpen, setScoreDrawerOpen] = useState(false);
  const [drawerProgress, setDrawerProgress] = useState(0); // 0 = closed (off-right), 1 = open (over board)
  const [isDraggingDrawer, setIsDraggingDrawer] = useState(false);

  const chatEndRef = useRef(null);
  const toastTimerRef = useRef(null);
  const celebrationTimerRef = useRef(null);
  const chatPopupTimerRef = useRef(null);
  const peekTimerRef = useRef(null);
  const soundEnabledRef = useRef(true);
  const dragRef = useRef(null);
  const activeRoomRef = useRef(null); // { code, playerName } for auto-rejoin after screen lock / reconnect

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const triggerCelebration = (type, icon, title, subtitle) => {
    setCelebration({ id: Date.now(), type, icon, title, subtitle });
    if (soundEnabledRef.current) {
      if (type === 'yatzee') playYatzeeSound();
      else if (type === 'triple') playTripleBonusSound();
      else playDoubleBonusSound();
    }
    if (celebrationTimerRef.current) clearTimeout(celebrationTimerRef.current);
    celebrationTimerRef.current = setTimeout(() => setCelebration(null), 2900);
  };

  const handleChangeDiceTheme = (nextTheme) => {
    setDiceTheme(nextTheme);
    saveDiceTheme(nextTheme);
  };

  const openScoreDrawer = () => {
    setIsDraggingDrawer(false);
    setScoreDrawerOpen(true);
    setDrawerProgress(1);
  };

  const closeScoreDrawer = () => {
    setIsDraggingDrawer(false);
    setScoreDrawerOpen(false);
    setDrawerProgress(0);
  };

  const {
    inVoice,
    muted,
    voicePeerIds,
    voiceError,
    joinVoice,
    leaveVoice,
    toggleMute,
  } = useVoiceChat(socket, Boolean(roomState));

  const showToast = (msg) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(''), 3500);
  };

  useEffect(() => {
    const rejoinIfNeeded = () => {
      const active = activeRoomRef.current;
      if (!active || !socket.connected) return;
      socket.emit(
        'room:join',
        { code: active.code, playerName: active.playerName },
        (res) => {
          if (res && res.ok) {
            setMySocketId(socket.id);
            setRoomState(res.state);
          }
        }
      );
    };

    const onConnect = () => {
      setConnected(true);
      setMySocketId(socket.id);
      rejoinIfNeeded();
    };
    const onDisconnect = () => {
      setConnected(false);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (!socket.connected) {
          socket.connect();
        } else {
          rejoinIfNeeded();
        }
      }
    };
    const onRoomState = (state) => {
      setRoomState(state);
    };
    const onReturnedToLobby = ({ state }) => {
      if (peekTimerRef.current) {
        clearTimeout(peekTimerRef.current);
        peekTimerRef.current = null;
      }
      closeScoreDrawer();
      setRollPacket(null);
      setRoomState(state);
      showToast('Returned to lobby — all players are still connected!');
    };
    const onRolled = ({ roll, state }) => {
      if (peekTimerRef.current) {
        clearTimeout(peekTimerRef.current);
        peekTimerRef.current = null;
      }
      setRoomState(state);
      setRollPacket(roll);
      closeScoreDrawer();

      // Celebrate rolling a Yatzee (all 5 dice equal!) once the dice settle (~1.5s)
      if (
        roll &&
        Array.isArray(roll.values) &&
        roll.values.length === 5 &&
        roll.values[0] > 0 &&
        roll.values.every((v) => v === roll.values[0])
      ) {
        const roller = state.players[state.currentPlayerIndex]?.name || 'Player';
        setTimeout(() => {
          triggerCelebration(
            'yatzee',
            '🎉🎲🎉',
            'YATZEE ROLL!!',
            `${roller} rolled five ${roll.values[0]}s!`
          );
        }, 1450);
      }
    };
    const onScored = ({ scored, state }) => {
      setRoomState(state);
      if (scored) {
        const label = state.scoreLabels[scored.rowIndex] || 'category';
        const multTag =
          scored.multiplier >= 4
            ? ` 🔥 (${scored.multiplier}x MULTI-STREAK!)`
            : scored.multiplier === 3
              ? ' 🔥 (3x TRIPLE BONUS!)'
              : scored.multiplier === 2
                ? ' ✨ (2x Double Bonus!)'
                : '';
        showToast(
          `${scored.playerName} scored ${scored.points} on ${label}!${multTag}`
        );

        // Highlight the newly scored cell on the scorecard
        setLastScoredCell({
          rowIndex: scored.rowIndex,
          playerIndex: scored.scorerIndex,
        });
        setTimeout(() => setLastScoredCell(null), 3200);

        // Exciting celebration & fanfare for Yatzee, Triple Bonus, or Double Bonus!
        if (scored.rowIndex === 12 && scored.points > 0) {
          triggerCelebration(
            'yatzee',
            '🏆🎉🏆',
            'YATZEE!!',
            `${scored.playerName} scored +${scored.points} pts!`
          );
        } else if (scored.multiplier >= 3) {
          triggerCelebration(
            'triple',
            '🔥🔥🔥',
            scored.multiplier === 3
              ? '3× TRIPLE BONUS!!'
              : `${scored.multiplier}× MULTI-STREAK!!`,
            `${scored.playerName} scored +${scored.points} on ${label}!`
          );
        } else if (scored.multiplier === 2) {
          triggerCelebration(
            'double',
            '✨✨',
            '2× DOUBLE BONUS!',
            `${scored.playerName} scored +${scored.points} on ${label}!`
          );
        }

        // If the OTHER player scored, temporarily slide the Scorecard open so you see their score!
        const scoredByOther =
          scored.scorerSocketId && scored.scorerSocketId !== socket.id;
        if (scoredByOther && window.innerWidth <= 920) {
          openScoreDrawer();
          if (peekTimerRef.current) clearTimeout(peekTimerRef.current);
          peekTimerRef.current = setTimeout(() => {
            closeScoreDrawer();
            peekTimerRef.current = null;
          }, 2800);
        } else {
          closeScoreDrawer();
        }
      } else {
        closeScoreDrawer();
      }
    };
    const onUndone = ({ undoneBy, state }) => {
      setRoomState(state);
      showToast(`↩️ ${undoneBy} undid their score to choose another category.`);
    };
    const onChatMessage = (msg) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        return { ...prev, chat: [...(prev.chat || []), msg] };
      });
      // Show a pop-up banner for incoming chat messages
      setChatPopup(msg);
      if (chatPopupTimerRef.current) clearTimeout(chatPopupTimerRef.current);
      chatPopupTimerRef.current = setTimeout(() => setChatPopup(null), 4200);
      const myName = activeRoomRef.current?.playerName || '';
      if (
        soundEnabledRef.current &&
        msg.sender &&
        msg.sender.toLowerCase() !== myName.toLowerCase()
      ) {
        playChatPopSound();
      }
    };
    const onEmojiReaction = (reaction) => {
      const enriched = {
        ...reaction,
        leftPct: 14 + Math.floor(Math.random() * 72),
      };
      setFloatingReactions((prev) => [...prev, enriched]);
      setTimeout(() => {
        setFloatingReactions((prev) => prev.filter((r) => r.id !== reaction.id));
      }, 2400);
    };
    const onLeaderboardUpdate = ({ entries }) => {
      setLeaderboard(entries || []);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('room:state', onRoomState);
    socket.on('room:returnedToLobby', onReturnedToLobby);
    socket.on('game:rolled', onRolled);
    socket.on('game:scored', onScored);
    socket.on('game:undone', onUndone);
    socket.on('chat:message', onChatMessage);
    socket.on('emoji:reaction', onEmojiReaction);
    socket.on('leaderboard:update', onLeaderboardUpdate);
    document.addEventListener('visibilitychange', onVisibilityChange);

    if (socket.connected) {
      setConnected(true);
      setMySocketId(socket.id);
    }

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('room:state', onRoomState);
      socket.off('room:returnedToLobby', onReturnedToLobby);
      socket.off('game:rolled', onRolled);
      socket.off('game:scored', onScored);
      socket.off('game:undone', onUndone);
      socket.off('chat:message', onChatMessage);
      socket.off('emoji:reaction', onEmojiReaction);
      socket.off('leaderboard:update', onLeaderboardUpdate);
    };
  }, []);

  useEffect(() => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [roomState?.chat?.length]);

  const saveName = (name) => {
    setPlayerName(name);
    localStorage.setItem('yatzee_name', name);
  };

  const handleCreateRoom = (e) => {
    e.preventDefault();
    setErrorMsg('');
    const name = playerName.trim() || 'Herve';
    saveName(name);

    socket.emit('room:create', { playerName: name, gameType, matchType }, (res) => {
      if (!res || !res.ok) {
        setErrorMsg(res?.error || 'Could not create room.');
        return;
      }
      activeRoomRef.current = { code: res.code, playerName: name };
      setMySocketId(socket.id);
      setRoomState(res.state);
      const url = new URL(window.location.href);
      url.searchParams.set('room', res.code);
      window.history.replaceState({}, '', url.toString());
    });
  };

  const handleJoinRoom = (e) => {
    e.preventDefault();
    setErrorMsg('');
    const name = playerName.trim() || 'Lea';
    const code = joinCode.trim().toUpperCase();
    if (!code) {
      setErrorMsg('Please enter a room code.');
      return;
    }
    saveName(name);

    socket.emit('room:join', { code, playerName: name }, (res) => {
      if (!res || !res.ok) {
        setErrorMsg(res?.error || 'Could not join room.');
        return;
      }
      activeRoomRef.current = { code: res.code, playerName: name };
      setMySocketId(socket.id);
      setRoomState(res.state);
      const url = new URL(window.location.href);
      url.searchParams.set('room', res.code);
      window.history.replaceState({}, '', url.toString());
    });
  };

  const handleLeaveRoom = () => {
    activeRoomRef.current = null;
    if (inVoice) leaveVoice();
    socket.emit('room:leave');
    setRoomState(null);
    setRollPacket(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  };

  const handleCopyInvite = async () => {
    if (!roomState) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${roomState.code}`;
    // Use native mobile share sheet when available on phones
    if (navigator.share && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
      try {
        await navigator.share({
          title: 'Join my Yatzee 3D game!',
          text: `Come play Yatzee 3D — Room ${roomState.code}`,
          url,
        });
        return;
      } catch {
        // Fall through to clipboard copy if dismissed
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      showToast(`Share this link: ${url}`);
    }
  };

  const handleStartGame = () => {
    setErrorMsg('');
    socket.emit('room:start', {}, (res) => {
      if (res && !res.ok) setErrorMsg(res.error);
    });
  };

  const handleNextMatchGame = () => {
    setErrorMsg('');
    socket.emit('room:nextMatchGame', {}, (res) => {
      if (res && !res.ok) setErrorMsg(res.error);
    });
  };

  const handleReturnToLobby = () => {
    setErrorMsg('');
    socket.emit('room:returnToLobby', {}, (res) => {
      if (res && !res.ok) setErrorMsg(res.error);
    });
  };

  const handleRoll = () => {
    if (isAnimating) return;
    setErrorMsg('');
    socket.emit('game:roll', {}, (res) => {
      if (res && !res.ok) setErrorMsg(res.error);
    });
  };

  const handleToggleHold = (dieIndex) => {
    if (isAnimating) return;
    socket.emit('game:toggleHold', { dieIndex }, (res) => {
      if (res && !res.ok) setErrorMsg(res.error);
    });
  };

  const handleSelectScore = (rowIndex) => {
    if (isAnimating) return;
    socket.emit('game:selectScore', { rowIndex }, (res) => {
      if (res && !res.ok) setErrorMsg(res.error);
    });
  };

  const handleUndoScore = () => {
    if (isAnimating) return;
    setErrorMsg('');
    socket.emit('game:undoScore', {}, (res) => {
      if (res && !res.ok) setErrorMsg(res.error);
    });
  };

  const handleSendChat = (e) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    socket.emit('chat:send', { text: chatInput });
    setChatInput('');
    setShowEmojiPicker(false);
  };

  const handleQuickReact = (emoji) => {
    socket.emit('emoji:react', { emoji });
  };

  const handleTouchStart = (e) => {
    if (window.innerWidth > 920 || e.touches.length !== 1) return;
    dragRef.current = {
      startX: e.touches[0].clientX,
      startY: e.touches[0].clientY,
      startTime: Date.now(),
      initialOpen: scoreDrawerOpen,
      axis: null, // 'x' | 'y'
      lastProgress: scoreDrawerOpen ? 1 : 0,
    };
  };

  const handleTouchMove = (e) => {
    const d = dragRef.current;
    if (!d || window.innerWidth > 920 || e.touches.length !== 1) return;

    const dx = e.touches[0].clientX - d.startX;
    const dy = e.touches[0].clientY - d.startY;

    if (!d.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      d.axis = Math.abs(dx) > Math.abs(dy) * 1.1 ? 'x' : 'y';
      if (d.axis === 'x') {
        setIsDraggingDrawer(true);
      }
    }

    if (d.axis !== 'x') return;

    const width = Math.max(window.innerWidth, 320);
    // Swipe left (dx < 0) pulls scorecard in over the board; swipe right (dx > 0) pushes it away
    const raw = d.initialOpen ? 1 - dx / width : -dx / width;
    const progress = Math.max(0, Math.min(1, raw));
    d.lastProgress = progress;
    setDrawerProgress(progress);
  };

  const handleTouchEnd = (e) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d || d.axis !== 'x') return;

    const endX = e.changedTouches[0]?.clientX ?? d.startX;
    const dx = endX - d.startX;
    const dt = Math.max(Date.now() - d.startTime, 1);
    const velocity = dx / dt; // px/ms (negative = fast flick left)

    let shouldOpen;
    if (d.initialOpen) {
      shouldOpen = !(d.lastProgress < 0.78 || velocity > 0.35);
    } else {
      shouldOpen = d.lastProgress > 0.22 || velocity < -0.35;
    }

    if (shouldOpen) openScoreDrawer();
    else closeScoreDrawer();
  };

  const isHost = Boolean(roomState && roomState.hostSocketId === mySocketId);
  const isMyTurn = Boolean(
    roomState &&
    roomState.status === 'playing' &&
    roomState.currentPlayerSocketId === mySocketId
  );
  const currentPlayer =
    roomState && roomState.players[roomState.currentPlayerIndex];

  const canHoldNow =
    isMyTurn &&
    !isAnimating &&
    roomState &&
    roomState.rollsUsed > 0 &&
    roomState.rollsUsed < roomState.maxRolls;

  const canRollNow =
    isMyTurn && !isAnimating && roomState && roomState.canRoll;

  const canUndoNow = Boolean(
    roomState &&
    !isAnimating &&
    roomState.canUndoSocketId &&
    roomState.canUndoSocketId === mySocketId
  );

  const rollsLeft = roomState
    ? Math.max(0, roomState.maxRolls - roomState.rollsUsed)
    : 0;

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <TitleDie3D size={44} theme={diceTheme} />
          <h1>Yatzee 3D</h1>
          {roomState && (
            <span className="room-pill">Room {roomState.code}</span>
          )}
        </div>

        <div className="top-actions">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setShowDiceStudio(true)}
            title="Design custom 3D dice colors and effects"
          >
            🎨 Dice
          </button>

          <button
            type="button"
            className="btn-ghost"
            onClick={() => setShowLeaderboardModal(true)}
            title="View all-time Top Scorers"
          >
            🏆 Top Scorers
          </button>

          <button
            type="button"
            className="btn-ghost"
            onClick={() => setSoundEnabled((s) => !s)}
            title="Toggle dice sound"
          >
            {soundEnabled ? '🔊 SFX' : '🔇 SFX'}
          </button>

          {roomState && (
            <>
              {!inVoice ? (
                <button
                  type="button"
                  className="btn-voice"
                  onClick={joinVoice}
                  title="Join live audio chat"
                >
                  🎙️ Join Voice
                  {voicePeerIds.length > 0 ? ` (${voicePeerIds.length})` : ''}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className={`btn-voice ${muted ? 'btn-voice-muted' : 'btn-voice-live'}`}
                    onClick={toggleMute}
                  >
                    {muted ? '🔇 Unmute' : '🎙️ Live'}
                  </button>
                  <button
                    type="button"
                    className="btn-voice-leave"
                    onClick={leaveVoice}
                    title="Leave audio chat"
                  >
                    📞 Leave Voice
                  </button>
                </>
              )}

              <button
                type="button"
                className="btn-secondary"
                onClick={handleCopyInvite}
              >
                {copiedLink ? '✓ Link Copied!' : '📋 Invite'}
              </button>
              {isHost && roomState.status !== 'lobby' && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={handleReturnToLobby}
                  title="Return everyone to the lobby without disconnecting players"
                >
                  🏠 Lobby
                </button>
              )}
              <button
                type="button"
                className="btn-ghost"
                onClick={handleLeaveRoom}
              >
                Leave
              </button>
            </>
          )}

          <span className={`conn-badge ${connected ? 'online' : 'offline'}`}>
            <span className="conn-dot" />
            {connected ? 'Connected' : 'Reconnecting…'}
          </span>
        </div>
      </header>

      {(errorMsg || voiceError) && (
        <div className="banner banner-error">{errorMsg || voiceError}</div>
      )}
      {toastMsg && <div className="banner banner-toast">{toastMsg}</div>}

      {/* LANDING / CREATE OR JOIN */}
      {!roomState && (
        <main className="landing-wrap">
          <div className="landing-stack">
            <div className="card landing-card">
              <h2>Play 3D Yatzee Together</h2>
              <p className="muted">
                Create a room and send the invite link to play live with synced 3D
                physics dice, voice chat, and emoji reactions.
              </p>

              <div className="field">
                <label htmlFor="player-name">Your Name</label>
                <input
                  id="player-name"
                  type="text"
                  placeholder="e.g. Herve or Lea"
                  value={playerName}
                  onChange={(e) => saveName(e.target.value)}
                  maxLength={20}
                />
              </div>

              <div className="landing-split">
                <form className="panel" onSubmit={handleCreateRoom}>
                  <h3>Create a New Room</h3>
                  <div className="field">
                    <label htmlFor="game-mode">Scoring Mode</label>
                    <select
                      id="game-mode"
                      value={gameType}
                      onChange={(e) => setGameType(e.target.value)}
                    >
                      <option value="Simple">Simple (Classic 1x)</option>
                      <option value="Double Bonus">
                        Double Bonus (2x on 1st roll combos)
                      </option>
                      <option value="Triple Bonus">
                        Triple Bonus (2x on 1st roll, 3x on next streak!)
                      </option>
                      <option value="Multi-Streak">
                        Multi-Streak (2x → 3x → 4x → 5x... each streak +1!)
                      </option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="match-format">Match Format</label>
                    <select
                      id="match-format"
                      value={matchType}
                      onChange={(e) => setMatchType(e.target.value)}
                    >
                      <option value="single">Single Game</option>
                      <option value="bo3">Best of 3 (First to 2 Wins)</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="btn-primary full-width"
                    disabled={!connected}
                  >
                    Create Room
                  </button>
                </form>

                <form className="panel" onSubmit={handleJoinRoom}>
                  <h3>Join with Room Code</h3>
                  <div className="field">
                    <label htmlFor="room-code">Room Code</label>
                    <input
                      id="room-code"
                      type="text"
                      placeholder="e.g. K7MP"
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                      maxLength={6}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn-secondary full-width"
                    disabled={!connected}
                  >
                    Join Room
                  </button>
                </form>
              </div>
            </div>

            <div className="card landing-card">
              <h3 className="lb-heading">🏆 Top Scorers</h3>
              <Leaderboard entries={leaderboard} compact />
            </div>
          </div>
        </main>
      )}

      {/* LOBBY WAITING SCREEN */}
      {roomState && roomState.status === 'lobby' && (
        <main className="landing-wrap">
          <div className="card lobby-card">
            <div className="lobby-header">
              <div>
                <h2>Room {roomState.code}</h2>
                <p className="muted">
                  Share the invite link or room code so everyone can join.
                </p>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleCopyInvite}
              >
                {copiedLink ? '✓ Copied!' : '📋 Copy Invite Link'}
              </button>
            </div>

            <div className="lobby-players">
              <h3>Players ({roomState.players.length}/6)</h3>
              <ul>
                {roomState.players.map((p) => (
                  <li key={p.id}>
                    <span className={`dot ${p.connected ? 'on' : 'off'}`} />
                    <span>{p.name}</span>
                    {voicePeerIds.includes(p.socketId) && (
                      <span className="tag tag-voice" title="In voice chat">
                        🎙️ Voice
                      </span>
                    )}
                    {p.socketId === roomState.hostSocketId && (
                      <span className="tag">Host</span>
                    )}
                    {p.socketId === mySocketId && (
                      <span className="tag tag-you">You</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            <div className="lobby-mode">
              <span>Mode: </span>
              {isHost ? (
                <select
                  value={roomState.gameType}
                  onChange={(e) =>
                    socket.emit('room:setGameType', {
                      gameType: e.target.value,
                    })
                  }
                >
                  <option value="Simple">Simple (Classic 1x)</option>
                  <option value="Double Bonus">
                    Double Bonus (2x on 1st roll combos)
                  </option>
                  <option value="Triple Bonus">
                    Triple Bonus (2x on 1st roll, 3x on next streak!)
                  </option>
                  <option value="Multi-Streak">
                    Multi-Streak (2x → 3x → 4x → 5x... each streak +1!)
                  </option>
                </select>
              ) : (
                <strong>{roomState.gameType}</strong>
              )}
            </div>

            <div className="lobby-mode">
              <span>Match: </span>
              {isHost ? (
                <select
                  value={roomState.matchType}
                  onChange={(e) =>
                    socket.emit('room:setMatchType', {
                      matchType: e.target.value,
                    })
                  }
                >
                  <option value="single">Single Game</option>
                  <option value="bo3">Best of 3 (First to 2 Wins)</option>
                </select>
              ) : (
                <strong>
                  {roomState.matchType === 'bo3'
                    ? 'Best of 3 (First to 2 Wins)'
                    : 'Single Game'}
                </strong>
              )}
            </div>

            {isHost ? (
              <button
                type="button"
                className="btn-primary full-width"
                onClick={handleStartGame}
              >
                Start Game ({roomState.players.length}{' '}
                {roomState.players.length === 1 ? 'player' : 'players'})
              </button>
            ) : (
              <p className="muted center">
                Waiting for the host to start the game…
              </p>
            )}
          </div>
        </main>
      )}

      {/* ACTIVE GAME & FINISHED SCREEN */}
      {roomState && roomState.status !== 'lobby' && (
        <main
          className="game-shell"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          {/* Mobile Board / Scorecard Toggle with live thumb-tracked slider */}
          <div className="mobile-tab-bar" role="tablist" aria-label="Game view">
            <div
              className="mobile-tab-slider"
              style={{
                transform: `translateX(${drawerProgress * 100}%)`,
                transition: isDraggingDrawer
                  ? 'none'
                  : 'transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)',
              }}
              aria-hidden="true"
            />
            <button
              type="button"
              role="tab"
              aria-selected={!scoreDrawerOpen}
              className={`mobile-tab-btn ${drawerProgress < 0.5 ? 'active' : ''}`}
              onClick={closeScoreDrawer}
            >
              🎲 Dice Board
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scoreDrawerOpen}
              className={`mobile-tab-btn ${drawerProgress >= 0.5 ? 'active' : ''}`}
              onClick={openScoreDrawer}
            >
              📋 Scorecard
              {isMyTurn && !isAnimating && roomState.rollsUsed > 0 && (
                <span className="mobile-tab-badge">Pick!</span>
              )}
            </button>
          </div>

          {/* Mobile dimmed backdrop behind the sliding Scorecard drawer */}
          <div
            className={`mobile-drawer-backdrop ${drawerProgress > 0.01 ? 'visible' : ''}`}
            style={{
              opacity: drawerProgress * 0.68,
              transition: isDraggingDrawer ? 'none' : 'opacity 0.32s ease',
            }}
            onClick={closeScoreDrawer}
            aria-hidden="true"
          />

          {/* Subtle right-edge grab handle hinting you can pull the Scorecard over the board */}
          {!scoreDrawerOpen && !isDraggingDrawer && (
            <button
              type="button"
              className="mobile-edge-handle"
              onClick={openScoreDrawer}
              aria-label="Slide Scorecard over board"
            >
              <span>‹</span>
              <span>📋</span>
            </button>
          )}

          <div className="game-layout">
            <section className="stage-col">
              <div className="turn-bar">
                {roomState.status === 'round_over' ? (
                  <div className="winner-banner">
                    <span>
                      🎉 Game {roomState.gameNumber} Winner:{' '}
                      <strong>{roomState.lastGameWinners.join(' & ')}</strong>
                      {' · '}
                      <span className="series-inline">
                        {roomState.players
                          .map((p) => `${p.name} ${p.matchWins}`)
                          .join(' – ')}
                      </span>
                    </span>
                    {isHost ? (
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={handleNextMatchGame}
                      >
                        🎲 Start Game {roomState.gameNumber + 1}
                      </button>
                    ) : (
                      <span className="muted">
                        Waiting for host to start Game {roomState.gameNumber + 1}…
                      </span>
                    )}
                  </div>
                ) : roomState.status === 'finished' ? (
                  <div className="winner-banner">
                    <span>
                      🏆{' '}
                      {roomState.matchType === 'bo3'
                        ? 'Best of 3 Champion: '
                        : 'Game Over! Winner: '}
                      <strong>{roomState.winners.join(' & ')}</strong>
                      {roomState.matchType === 'bo3' && (
                        <span className="series-inline">
                          {' ('}
                          {roomState.players
                            .map((p) => `${p.name} ${p.matchWins}`)
                            .join(' – ')}
                          {')'}
                        </span>
                      )}
                    </span>
                    {isHost && (
                      <div className="turn-actions">
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={handleReturnToLobby}
                        >
                          🏠 Lobby
                        </button>
                        <button
                          type="button"
                          className="btn-primary"
                          onClick={handleStartGame}
                        >
                          {roomState.matchType === 'bo3'
                            ? 'New Best of 3'
                            : 'Play Again'}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="turn-info">
                      <span className="turn-indicator">
                        {isMyTurn
                          ? 'Your turn!'
                          : `${currentPlayer?.name || 'Player'}'s turn`}
                      </span>
                      <span className="roll-counter">
                        Roll {roomState.rollsUsed} / {roomState.maxRolls}
                      </span>
                      {roomState.matchType === 'bo3' && (
                        <span className="series-badge">
                          🏆 Bo3 · Game {roomState.gameNumber}/3
                        </span>
                      )}
                      {roomState.tripleBonusReady && (
                        <span className="triple-badge">
                          🔥 {roomState.nextStreakMultiplier || 3}x Bonus Ready!
                        </span>
                      )}
                      {roomState.tripleBonusActive && !isAnimating && (
                        <span className="triple-badge">
                          🔥 {roomState.bonusMultiplier}x{' '}
                          {roomState.bonusMultiplier === 3
                            ? 'TRIPLE BONUS!'
                            : 'STREAK BONUS!'}
                        </span>
                      )}
                      {roomState.doubleBonusActive && !isAnimating && (
                        <span className="double-badge">2x Doublebonus!</span>
                      )}
                    </div>
                    <div className="turn-actions">
                      {canUndoNow && (
                        <button
                          type="button"
                          className="btn-undo"
                          onClick={handleUndoScore}
                          title="Undo your last score before the next player rolls"
                        >
                          ↩️ Undo Score
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-primary btn-roll"
                        onClick={handleRoll}
                        disabled={!canRollNow}
                      >
                        {isAnimating
                          ? 'Rolling…'
                          : roomState.rollsUsed === 0
                            ? '🎲 Roll Dice'
                            : `🎲 Roll Again (${rollsLeft} left)`}
                      </button>
                      {isMyTurn && !isAnimating && roomState.rollsUsed > 0 && (
                        <button
                          type="button"
                          className="btn-secondary mobile-pick-score"
                          onClick={openScoreDrawer}
                        >
                          📋 Pick Score →
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* 3D Dice Tray + Floating Emoji Reactions Overlay */}
              <div className="tray-stage">
                <DiceTray3D
                  diceValues={roomState.dice}
                  holdMask={roomState.holdMask}
                  rollPacket={rollPacket}
                  finalStates={roomState.finalStates}
                  canHold={canHoldNow}
                  soundEnabled={soundEnabled}
                  diceTheme={diceTheme}
                  onToggleHold={handleToggleHold}
                  onAnimationStateChange={setIsAnimating}
                />

                <div className="emoji-overlay" aria-hidden="true">
                  {floatingReactions.map((r) => (
                    <div
                      key={r.id}
                      className="floating-emoji"
                      style={{ left: `${r.leftPct}%` }}
                    >
                      <span className="floating-emoji-char">{r.emoji}</span>
                      <span className="floating-emoji-sender">{r.sender}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Quick Emoji Reaction Bar */}
              <div className="reaction-bar">
                <span className="reaction-label">React:</span>
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="btn-reaction"
                    onClick={() => handleQuickReact(emoji)}
                    title={`Send ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>

              {/* Accessible die pills underneath for quick hold/status */}
              <div className="dice-pills">
                {roomState.dice.map((val, idx) => {
                  const held = Boolean(roomState.holdMask[idx]);
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={`die-pill ${held ? 'held' : ''}`}
                      disabled={!canHoldNow}
                      onClick={() => handleToggleHold(idx)}
                    >
                      <span className="die-pill-val">
                        {isAnimating ? '·' : val || '–'}
                      </span>
                      <span className="die-pill-sub">
                        {held ? 'HELD' : canHoldNow ? 'Hold' : `Die ${idx + 1}`}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Live Room Chat with Emoji Picker */}
              <div className="card chat-card">
                <div className="chat-messages">
                  {(!roomState.chat || roomState.chat.length === 0) && (
                    <p className="muted chat-empty">
                      Say hi to your opponent here!
                    </p>
                  )}
                  {(roomState.chat || []).map((m) => (
                    <div key={m.id} className="chat-line">
                      <strong>{m.sender}:</strong> <span>{m.text}</span>
                    </div>
                  ))}
                  <div ref={chatEndRef} />
                </div>

                {showEmojiPicker && (
                  <div className="emoji-picker-strip">
                    {CHAT_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        className="btn-emoji-pick"
                        onClick={() => setChatInput((prev) => prev + em)}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}

                <form className="chat-form" onSubmit={handleSendChat}>
                  <button
                    type="button"
                    className="btn-ghost btn-emoji-toggle"
                    onClick={() => setShowEmojiPicker((v) => !v)}
                    title="Insert emoji"
                  >
                    😊
                  </button>
                  <input
                    type="text"
                    placeholder="Type a message…"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    maxLength={300}
                  />
                  <button type="submit" className="btn-secondary">
                    Send
                  </button>
                </form>
              </div>
            </section>

            {/* SCORECARD (3D Wood & Green Velvet Board — slides over game on mobile!) */}
            <aside
              className={`score-col ${isDraggingDrawer ? 'is-dragging' : ''}`}
              style={{ '--drawer-offset': `${(1 - drawerProgress) * 100}%` }}
            >
              <div className="score-board-frame">
                <span className="brass-stud stud-tl" aria-hidden="true" />
                <span className="brass-stud stud-tr" aria-hidden="true" />
                <span className="brass-stud stud-bl" aria-hidden="true" />
                <span className="brass-stud stud-br" aria-hidden="true" />
                <div className="score-board-velvet">
                  <div className="score-header">
                    <h3>Scorecard</h3>
                    <div className="score-header-right">
                      <span className="mode-pill">{roomState.gameType}</span>
                      <button
                        type="button"
                        className="btn-ghost mobile-close-drawer"
                        onClick={closeScoreDrawer}
                        aria-label="Close Scorecard"
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  <table className="score-table">
                    <thead>
                      <tr>
                        <th>Category</th>
                        {roomState.players.map((p, idx) => {
                          const active =
                            roomState.status === 'playing' &&
                            idx === roomState.currentPlayerIndex;
                          const onVoice = voicePeerIds.includes(p.socketId);
                          return (
                            <th
                              key={p.id}
                              className={active ? 'player-active' : 'player-idle'}
                            >
                              <span
                                className={`dot ${p.connected ? 'on' : 'off'}`}
                              />
                              {p.name}
                              {roomState.matchType === 'bo3' && (
                                <span
                                  className="match-wins-pip"
                                  title={`Best of 3 wins: ${p.matchWins}/2`}
                                >
                                  ★{p.matchWins}
                                </span>
                              )}
                              {p.bonusStreak >= 1 && (
                                <span
                                  className="voice-mini"
                                  title={`Next 1st-roll combo is ${
                                    roomState.gameType === 'Multi-Streak'
                                      ? 2 + p.bonusStreak
                                      : 3
                                  }x bonus!`}
                                >
                                  🔥
                                  {roomState.gameType === 'Multi-Streak'
                                    ? `${2 + p.bonusStreak}x`
                                    : ''}
                                </span>
                              )}
                              {onVoice && (
                                <span className="voice-mini" title="In voice chat">
                                  🎙️
                                </span>
                              )}
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {roomState.scoreLabels.map((label, rIdx) => {
                        const isBonus = rIdx === BONUS_ROW;
                        const isTotal = rIdx === TOTAL_ROW;
                        const clickable =
                          isMyTurn &&
                          !isAnimating &&
                          Boolean(roomState.enableClick[rIdx]);
                        const previewVal =
                          !isAnimating && roomState.enableClick[rIdx]
                            ? roomState.scorePreview[rIdx]
                            : '';

                        return (
                          <tr
                            key={label}
                            className={
                              isBonus
                                ? 'row-bonus'
                                : isTotal
                                  ? 'row-total'
                                  : clickable
                                    ? 'row-clickable'
                                    : ''
                            }
                          >
                            <td
                              className="cat-cell"
                              onClick={
                                clickable ? () => handleSelectScore(rIdx) : undefined
                              }
                            >
                              <span>{label}</span>
                              {clickable && (
                                <span className="preview-chip">+{previewVal}</span>
                              )}
                            </td>
                            {roomState.players.map((p, pIdx) => {
                              const cellVal = p.scores[rIdx];
                              const isActivePlayerCell =
                                pIdx === roomState.currentPlayerIndex &&
                                clickable &&
                                cellVal === '';
                              const isJustScored = Boolean(
                                lastScoredCell &&
                                  lastScoredCell.rowIndex === rIdx &&
                                  lastScoredCell.playerIndex === pIdx
                              );
                              return (
                                <td
                                  key={p.id}
                                  className={`val-cell ${
                                    isActivePlayerCell ? 'val-preview' : ''
                                  } ${isJustScored ? 'cell-just-scored' : ''}`}
                                  onClick={
                                    isActivePlayerCell
                                      ? () => handleSelectScore(rIdx)
                                      : undefined
                                  }
                                >
                                  {isActivePlayerCell ? previewVal : cellVal}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </aside>
          </div>
        </main>
      )}

      {/* CHAT POP-UP NOTIFICATION BANNER */}
      {chatPopup && (
        <div
          className="chat-popup-banner"
          role="status"
          onClick={() => setChatPopup(null)}
        >
          <span className="chat-popup-icon">💬</span>
          <div className="chat-popup-body">
            <strong>{chatPopup.sender}</strong>
            <span>{chatPopup.text}</span>
          </div>
          <span className="chat-popup-close">✕</span>
        </div>
      )}

      {/* CELEBRATION OVERLAY (Double Bonus, Triple Bonus, Yatzee!) */}
      <CelebrationOverlay celebration={celebration} />

      {/* DICE ART STUDIO MODAL */}
      {showDiceStudio && (
        <DiceStudioModal
          theme={diceTheme}
          onChangeTheme={handleChangeDiceTheme}
          onClose={() => setShowDiceStudio(false)}
        />
      )}

      {/* TOP SCORERS MODAL */}
      {showLeaderboardModal && (
        <div
          className="modal-backdrop"
          onClick={() => setShowLeaderboardModal(false)}
        >
          <div className="card modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>🏆 All-Time Top Scorers</h2>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setShowLeaderboardModal(false)}
              >
                ✕
              </button>
            </div>
            <Leaderboard entries={leaderboard} />
          </div>
        </div>
      )}
    </div>
  );
}
