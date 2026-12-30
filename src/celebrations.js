import React from 'react';

function playNotes(notes, type = 'triangle', volume = 0.14) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    notes.forEach(([freq, startOffset, duration]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);

      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.linearRampToValueAtTime(volume, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    });

    const maxEnd = Math.max(...notes.map(([, s, d]) => s + d));
    setTimeout(() => ctx.close().catch(() => {}), (maxEnd + 0.4) * 1000);
  } catch {
    // Ignore browser autoplay restrictions
  }
}

export function playDoubleBonusSound() {
  // Sparkly ascending C-major arpeggio
  playNotes(
    [
      [523.25, 0.0, 0.22],  // C5
      [659.25, 0.09, 0.22], // E5
      [783.99, 0.18, 0.24], // G5
      [1046.5, 0.27, 0.45], // C6
    ],
    'triangle',
    0.16
  );
}

export function playTripleBonusSound() {
  // High-energy electric triple fanfare
  playNotes(
    [
      [587.33, 0.0, 0.18],  // D5
      [739.99, 0.08, 0.18], // F#5
      [880.0, 0.16, 0.18],  // A5
      [1174.66, 0.24, 0.25], // D6
      [1479.98, 0.34, 0.5],  // F#6
    ],
    'sawtooth',
    0.11
  );
}

export function playYatzeeSound() {
  // Grand jackpot Yatzee celebration fanfare!
  playNotes(
    [
      [523.25, 0.0, 0.16],   // C5
      [659.25, 0.08, 0.16],  // E5
      [783.99, 0.16, 0.16],  // G5
      [1046.5, 0.25, 0.24],  // C6
      [783.99, 0.38, 0.15],  // G5
      [1046.5, 0.48, 0.22],  // C6
      [1318.51, 0.58, 0.35], // E6
      [1567.98, 0.68, 0.65], // G6
      [2093.0, 0.78, 0.75],  // C7
    ],
    'triangle',
    0.18
  );
}

export function playChatPopSound() {
  playNotes(
    [
      [680, 0.0, 0.07],
      [920, 0.05, 0.09],
    ],
    'sine',
    0.09
  );
}

const CONFETTI_COLORS = [
  '#f6d38b', '#38d989', '#ff5252', '#00f5ff', '#ff2e93', '#ffd740', '#a78bfa',
];

export function CelebrationOverlay({ celebration }) {
  if (!celebration) return null;

  const pieces = Array.from({ length: celebration.type === 'yatzee' ? 42 : 26 }, (_, i) => ({
    id: i,
    left: `${(i * 19 + 7) % 96}%`,
    delay: `${(i % 7) * 0.06}s`,
    duration: `${1.5 + (i % 5) * 0.25}s`,
    color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    rotate: `${(i * 47) % 360}deg`,
  }));

  return (
    <div className={`celebration-overlay celebration-${celebration.type}`} aria-live="polite">
      <div className="confetti-layer" aria-hidden="true">
        {pieces.map((p) => (
          <span
            key={p.id}
            className="confetti-piece"
            style={{
              left: p.left,
              background: p.color,
              animationDelay: p.delay,
              animationDuration: p.duration,
              transform: `rotate(${p.rotate})`,
            }}
          />
        ))}
      </div>

      <div className="celebration-card">
        <div className="celebration-icon">{celebration.icon}</div>
        <div className="celebration-title">{celebration.title}</div>
        {celebration.subtitle && (
          <div className="celebration-sub">{celebration.subtitle}</div>
        )}
      </div>
    </div>
  );
}
