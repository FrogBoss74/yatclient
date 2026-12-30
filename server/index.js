const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');
const { RoomGame, GAMETYPE, MATCHTYPE } = require('./gameEngine');
const { loadLeaderboard, recordGameScores } = require('./leaderboard');

const PORT = process.env.PORT || 8000;
const app = express();

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

// Health check for Render / Railway / local checks
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

// Top Scorers leaderboard endpoint
app.get('/api/leaderboard', (_req, res) => {
  res.json({ entries: loadLeaderboard() });
});

// Serve built React client in production (when build/ exists)
const buildDir = path.join(__dirname, '..', 'build');
if (fs.existsSync(buildDir)) {
  app.use(express.static(buildDir));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/socket.io') || req.path.startsWith('/api')) {
      return next();
    }
    res.sendFile(path.join(buildDir, 'index.html'));
  });
}

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: true,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

/** @type {Map<string, RoomGame>} */
const rooms = new Map();
/** @type {Map<string, string>} socketId -> roomCode */
const socketToRoom = new Map();
/** @type {Map<string, Set<string>>} roomCode -> Set<socketId> currently in voice chat */
const voiceRooms = new Map();

function getVoiceSet(code) {
  if (!voiceRooms.has(code)) voiceRooms.set(code, new Set());
  return voiceRooms.get(code);
}

function broadcastVoicePeers(code) {
  const set = voiceRooms.get(code);
  io.to(code).emit('voice:peers', { peerIds: set ? Array.from(set) : [] });
}

function removeFromVoice(socketId, code) {
  const set = voiceRooms.get(code);
  if (set && set.has(socketId)) {
    set.delete(socketId);
    io.to(code).emit('voice:peerLeft', { socketId });
    broadcastVoicePeers(code);
  }
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // avoids 0/O/1/I confusion
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return Math.random().toString(36).slice(2, 6).toUpperCase();
}

function broadcastState(room) {
  io.to(room.code).emit('room:state', room.getPublicState());
}

function cleanupEmptyRoom(code) {
  const room = rooms.get(code);
  if (!room || !room.isEmpty()) return;
  setTimeout(() => {
    const current = rooms.get(code);
    if (current && current.isEmpty()) {
      rooms.delete(code);
      voiceRooms.delete(code);
      console.log(`Room ${code} cleaned up (empty).`);
    }
  }, 5 * 60 * 1000);
}

io.on('connection', (socket) => {
  console.log(`Client connected: ${socket.id}`);

  // Send current top scorers leaderboard on connect
  socket.emit('leaderboard:update', { entries: loadLeaderboard() });

  socket.on('room:create', ({ playerName, gameType, matchType }, ack) => {
    const code = generateRoomCode();
    const room = new RoomGame(
      code,
      socket.id,
      playerName || 'Herve',
      gameType || GAMETYPE.doublebonus,
      matchType || MATCHTYPE.single
    );
    rooms.set(code, room);
    socketToRoom.set(socket.id, code);
    socket.join(code);

    console.log(`Room ${code} created by ${playerName} (${socket.id})`);
    if (typeof ack === 'function') {
      ack({ ok: true, code, state: room.getPublicState() });
    }
    broadcastState(room);
    broadcastVoicePeers(code);
  });

  socket.on('room:join', ({ code, playerName }, ack) => {
    const normalized = String(code || '').trim().toUpperCase();
    const room = rooms.get(normalized);
    if (!room) {
      if (typeof ack === 'function') ack({ ok: false, error: `Room "${normalized}" not found.` });
      return;
    }

    const player = room.addPlayer(socket.id, playerName || 'Lea');
    if (!player) {
      if (typeof ack === 'function') {
        ack({ ok: false, error: 'Cannot join room (game already started or room is full).' });
      }
      return;
    }

    socketToRoom.set(socket.id, normalized);
    socket.join(normalized);

    console.log(`${player.name} joined room ${normalized}`);
    if (typeof ack === 'function') {
      ack({ ok: true, code: normalized, state: room.getPublicState() });
    }
    broadcastState(room);
    broadcastVoicePeers(normalized);
  });

  socket.on('room:setGameType', ({ gameType }) => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room || room.hostSocketId !== socket.id || room.status !== 'lobby') return;
    room.setGameType(gameType);
    broadcastState(room);
  });

  socket.on('room:setMatchType', ({ matchType }) => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room || room.hostSocketId !== socket.id || room.status !== 'lobby') return;
    room.setMatchType(matchType);
    broadcastState(room);
  });

  socket.on('room:start', (_payload, ack) => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    if (room.hostSocketId !== socket.id) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Only the host can start the game.' });
      return;
    }
    room.startGame();
    if (typeof ack === 'function') ack({ ok: true });
    broadcastState(room);
  });

  socket.on('room:nextMatchGame', (_payload, ack) => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    if (room.hostSocketId !== socket.id) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Only the host can start the next game.' });
      return;
    }
    room.startNextMatchGame();
    if (typeof ack === 'function') ack({ ok: true });
    broadcastState(room);
  });

  socket.on('room:returnToLobby', (_payload, ack) => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    if (room.hostSocketId !== socket.id) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Only the host can return to the lobby.' });
      return;
    }
    room.returnToLobby();
    if (typeof ack === 'function') ack({ ok: true });
    io.to(room.code).emit('room:returnedToLobby', { state: room.getPublicState() });
  });

  socket.on('game:roll', (_payload, ack) => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;

    const result = room.rollDice(socket.id);
    if (result.error) {
      if (typeof ack === 'function') ack({ ok: false, error: result.error });
      return;
    }

    io.to(room.code).emit('game:rolled', {
      roll: result.roll,
      state: room.getPublicState(),
    });
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('game:toggleHold', ({ dieIndex }, ack) => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;

    const result = room.toggleHold(socket.id, dieIndex);
    if (result.error) {
      if (typeof ack === 'function') ack({ ok: false, error: result.error });
      return;
    }

    broadcastState(room);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('game:selectScore', ({ rowIndex }, ack) => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;

    const result = room.selectScore(socket.id, rowIndex);
    if (result.error) {
      if (typeof ack === 'function') ack({ ok: false, error: result.error });
      return;
    }

    const publicState = room.getPublicState();
    io.to(room.code).emit('game:scored', {
      scored: result.scored,
      state: publicState,
    });

    // Record scores to persistent Top Scorers board when a game finishes
    if (result.scored && result.scored.gameOver) {
      const updated = recordGameScores(publicState.players, publicState.gameType);
      io.emit('leaderboard:update', { entries: updated });
    }

    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('game:undoScore', (_payload, ack) => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;

    const result = room.undoLastScore(socket.id);
    if (result.error) {
      if (typeof ack === 'function') ack({ ok: false, error: result.error });
      return;
    }

    io.to(room.code).emit('game:undone', {
      undoneBy: result.undoneBy,
      state: room.getPublicState(),
    });
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('chat:send', ({ text }) => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;

    const msg = room.addChatMessage(socket.id, text);
    if (msg) {
      io.to(room.code).emit('chat:message', msg);
    }
  });

  // Live floating emoji reactions
  socket.on('emoji:react', ({ emoji }) => {
    const code = socketToRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;

    const cleanEmoji = String(emoji || '').trim().slice(0, 8);
    if (!cleanEmoji) return;

    const player = room.players.find((p) => p.socketId === socket.id);
    io.to(room.code).emit('emoji:reaction', {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender: player ? player.name : 'Player',
      emoji: cleanEmoji,
      timestamp: Date.now(),
    });
  });

  // WebRTC Audio Chat signaling
  socket.on('voice:join', (_payload, ack) => {
    const code = socketToRoom.get(socket.id);
    if (!code) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Join a room first.' });
      return;
    }
    const set = getVoiceSet(code);
    const existingPeers = Array.from(set).filter((id) => id !== socket.id);
    set.add(socket.id);
    broadcastVoicePeers(code);
    if (typeof ack === 'function') {
      ack({ ok: true, peers: existingPeers });
    }
  });

  socket.on('voice:leave', () => {
    const code = socketToRoom.get(socket.id);
    if (!code) return;
    removeFromVoice(socket.id, code);
  });

  socket.on('voice:offer', ({ targetId, sdp }) => {
    if (!targetId || !sdp) return;
    io.to(targetId).emit('voice:offer', { fromId: socket.id, sdp });
  });

  socket.on('voice:answer', ({ targetId, sdp }) => {
    if (!targetId || !sdp) return;
    io.to(targetId).emit('voice:answer', { fromId: socket.id, sdp });
  });

  socket.on('voice:ice', ({ targetId, candidate }) => {
    if (!targetId || !candidate) return;
    io.to(targetId).emit('voice:ice', { fromId: socket.id, candidate });
  });

  socket.on('room:leave', () => {
    const code = socketToRoom.get(socket.id);
    if (!code) return;
    removeFromVoice(socket.id, code);
    socket.leave(code);
    socketToRoom.delete(socket.id);
    const room = rooms.get(code);
    if (room) {
      room.markDisconnected(socket.id);
      broadcastState(room);
      cleanupEmptyRoom(code);
    }
  });

  socket.on('disconnect', () => {
    const code = socketToRoom.get(socket.id);
    socketToRoom.delete(socket.id);
    if (!code) return;
    removeFromVoice(socket.id, code);
    const room = rooms.get(code);
    if (room) {
      room.markDisconnected(socket.id);
      broadcastState(room);
      cleanupEmptyRoom(code);
    }
    console.log(`Client disconnected: ${socket.id}`);
  });
});

server.listen(PORT, () => {
  console.log(`Yatzee 3D server listening on http://localhost:${PORT}`);
});
