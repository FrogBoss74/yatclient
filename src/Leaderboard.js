import React from 'react';

function formatDate(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

export default function Leaderboard({ entries, compact = false }) {
  const list = (entries || []).slice(0, compact ? 5 : 15);

  return (
    <div className="leaderboard">
      {list.length === 0 ? (
        <p className="muted center">
          No completed games yet — finish a match to claim #1!
        </p>
      ) : (
        <table className="lb-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Player</th>
              <th>Score</th>
              <th>Mode</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            {list.map((entry, idx) => (
              <tr key={entry.id || idx} className={idx === 0 ? 'lb-first' : ''}>
                <td className="lb-rank">
                  {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}
                </td>
                <td className="lb-name">{entry.name}</td>
                <td className="lb-score">{entry.score}</td>
                <td className="lb-mode">{entry.gameType}</td>
                <td className="lb-date">{formatDate(entry.date)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
