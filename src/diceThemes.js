import * as THREE from 'three';

export const DICE_PRESETS = [
  {
    id: 'classic-ivory',
    name: 'Classic Ivory',
    bodyColor: '#fbf5e8',
    pipColor: '#181c20',
    acePipColor: '#b71c1c',
    heldColor: '#ffe599',
    emissiveColor: '#000000',
    emissiveIntensity: 0,
    roughness: 0.2,
    metalness: 0.05,
    pipStyle: 'classic',
    effect: 'none',
  },
  {
    id: 'royal-emerald',
    name: 'Royal Emerald',
    bodyColor: '#115e3a',
    pipColor: '#f6d38b',
    acePipColor: '#fff3c4',
    heldColor: '#2fb36d',
    emissiveColor: '#0a3a22',
    emissiveIntensity: 0.25,
    roughness: 0.16,
    metalness: 0.28,
    pipStyle: 'ringed',
    effect: 'sparkle',
  },
  {
    id: 'obsidian-gold',
    name: 'Obsidian Gold',
    bodyColor: '#1a1d24',
    pipColor: '#e8b954',
    acePipColor: '#ff5252',
    heldColor: '#3a3018',
    emissiveColor: '#241a06',
    emissiveIntensity: 0.2,
    roughness: 0.28,
    metalness: 0.55,
    pipStyle: 'diamond',
    effect: 'sparkle',
  },
  {
    id: 'rose-quartz',
    name: 'Rose Quartz',
    bodyColor: '#f7c6d9',
    pipColor: '#6b1d45',
    acePipColor: '#d81b60',
    heldColor: '#ffe0ec',
    emissiveColor: '#4a1230',
    emissiveIntensity: 0.15,
    roughness: 0.14,
    metalness: 0.18,
    pipStyle: 'ringed',
    effect: 'sparkle',
  },
  {
    id: 'ocean-sapphire',
    name: 'Ocean Sapphire',
    bodyColor: '#164b8a',
    pipColor: '#e6f4ff',
    acePipColor: '#64ffda',
    heldColor: '#3b82d6',
    emissiveColor: '#08254d',
    emissiveIntensity: 0.28,
    roughness: 0.15,
    metalness: 0.35,
    pipStyle: 'classic',
    effect: 'neon',
  },
  {
    id: 'neon-cyber',
    name: 'Neon Cyber',
    bodyColor: '#14102b',
    pipColor: '#00f5ff',
    acePipColor: '#ff2e93',
    heldColor: '#2e1a5e',
    emissiveColor: '#2d0a5e',
    emissiveIntensity: 0.65,
    roughness: 0.18,
    metalness: 0.45,
    pipStyle: 'diamond',
    effect: 'neon',
  },
];

export const DEFAULT_DICE_THEME = DICE_PRESETS[0];

const STORAGE_KEY = 'yatzee_dice_theme_v1';

export function loadSavedDiceTheme() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_DICE_THEME;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_DICE_THEME, ...parsed };
  } catch {
    return DEFAULT_DICE_THEME;
  }
}

export function saveDiceTheme(theme) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(theme));
  } catch {
    // ignore storage errors
  }
}

export function createStyledPipTexture(value, theme = DEFAULT_DICE_THEME, size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const pipPositions = {
    1: [[0.5, 0.5]],
    2: [[0.27, 0.27], [0.73, 0.73]],
    3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
    4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
    5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
    6: [[0.27, 0.23], [0.73, 0.23], [0.27, 0.5], [0.73, 0.5], [0.27, 0.77], [0.73, 0.77]],
  };

  const scale = size / 256;
  const radius = (value === 1 ? 30 : 22) * scale;
  const color = value === 1 ? theme.acePipColor || '#b71c1c' : theme.pipColor || '#181c20';
  const style = theme.pipStyle || 'classic';

  if (theme.effect === 'neon') {
    ctx.shadowColor = color;
    ctx.shadowBlur = 14 * scale;
  }

  for (const [nx, ny] of pipPositions[value]) {
    const cx = nx * size;
    const cy = ny * size;

    if (style === 'diamond') {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4);
      const half = radius * 0.92;
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(-half, -half + 2 * scale, half * 2, half * 2);
      ctx.fillStyle = color;
      ctx.fillRect(-half, -half, half * 2, half * 2);
      ctx.restore();
    } else {
      // Subtle inset rim shadow
      ctx.beginPath();
      ctx.arc(cx, cy + 2 * scale, radius + 2 * scale, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fill();

      // Main pip
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();

      if (style === 'ringed') {
        ctx.beginPath();
        ctx.arc(cx, cy, radius * 1.18, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.6 * scale;
        ctx.stroke();
      }

      // Specular glint
      ctx.beginPath();
      ctx.arc(cx - radius * 0.25, cy - radius * 0.25, radius * 0.22, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fill();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
