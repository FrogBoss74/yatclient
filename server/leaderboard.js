const fs = require('fs');
const path = require('path');

const LEADERBOARD_PATH = path.join(__dirname, 'leaderboard.json');
const MAX_ENTRIES = 20;

function loadLeaderboard() {
  try {
    if (!fs.existsSync(LEADERBOARD_PATH)) return [];
    const raw = fs.readFileSync(LEADERBOARD_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLeaderboard(entries) {
  try {
    fs.writeFileSync(LEADERBOARD_PATH, JSON.stringify(entries, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to save leaderboard:', err.message);
  }
}

function recordGameScores(players, gameType) {
  const entries = loadLeaderboard();
  const now = new Date().toISOString();

  for (const p of players) {
    const total = Number(p.scores && p.scores[14]) || 0;
    if (total <= 0) continue;
    entries.push({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: p.name,
      score: total,
      gameType: gameType || 'Doublebonus',
      date: now,
    });
  }

  entries.sort((a, b) => b.score - a.score || new Date(b.date) - new Date(a.date));
  const trimmed = entries.slice(0, MAX_ENTRIES);
  saveLeaderboard(trimmed);
  return trimmed;
}

module.exports = {
  loadLeaderboard,
  recordGameScores,
};
