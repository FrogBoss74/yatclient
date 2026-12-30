import React, { useState } from 'react';
import { DICE_PRESETS, DEFAULT_DICE_THEME } from './diceThemes';
import TitleDie3D from './TitleDie3D';

export default function DiceStudioModal({ theme, onChangeTheme, onClose }) {
  const [jsonText, setJsonText] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const updateField = (field, value) => {
    onChangeTheme({ ...theme, id: 'custom', name: 'Custom Design', [field]: value });
  };

  const handleExportJson = async () => {
    const str = JSON.stringify(theme, null, 2);
    setJsonText(str);
    try {
      await navigator.clipboard.writeText(str);
      setStatusMsg('Theme JSON copied to clipboard!');
      setTimeout(() => setStatusMsg(''), 2500);
    } catch {
      setStatusMsg('Theme JSON ready below — copy it to share!');
    }
  };

  const handleImportJson = () => {
    try {
      const parsed = JSON.parse(jsonText);
      onChangeTheme({ ...DEFAULT_DICE_THEME, ...parsed });
      setStatusMsg('Theme imported!');
      setTimeout(() => setStatusMsg(''), 2500);
    } catch {
      setStatusMsg('Invalid JSON — please check the format.');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="card modal-card studio-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>🎨 Dice Art Studio</h2>
          <button type="button" className="btn-ghost" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="studio-preview-row">
          <div className="studio-preview-box">
            <TitleDie3D size={92} theme={theme} />
          </div>
          <div className="studio-preview-info">
            <strong>{theme.name}</strong>
            <p className="muted">
              Design custom dice colors, finishes, pip shapes, and glow effects.
              Changes apply live to the 3D board!
            </p>
          </div>
        </div>

        <div className="studio-section">
          <label className="studio-label">Designer Presets</label>
          <div className="preset-grid">
            {DICE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`preset-chip ${theme.id === p.id ? 'active' : ''}`}
                onClick={() => onChangeTheme(p)}
              >
                <span
                  className="preset-swatch"
                  style={{
                    background: p.bodyColor,
                    borderColor: p.pipColor,
                  }}
                >
                  <span style={{ background: p.acePipColor }} />
                </span>
                <span>{p.name}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="studio-section studio-colors">
          <div className="color-field">
            <label>Body Color</label>
            <input
              type="color"
              value={theme.bodyColor}
              onChange={(e) => updateField('bodyColor', e.target.value)}
            />
          </div>
          <div className="color-field">
            <label>Pip Color</label>
            <input
              type="color"
              value={theme.pipColor}
              onChange={(e) => updateField('pipColor', e.target.value)}
            />
          </div>
          <div className="color-field">
            <label>Ace (1) Pip</label>
            <input
              type="color"
              value={theme.acePipColor}
              onChange={(e) => updateField('acePipColor', e.target.value)}
            />
          </div>
          <div className="color-field">
            <label>Held Tint</label>
            <input
              type="color"
              value={theme.heldColor}
              onChange={(e) => updateField('heldColor', e.target.value)}
            />
          </div>
          <div className="color-field">
            <label>Glow Color</label>
            <input
              type="color"
              value={theme.emissiveColor}
              onChange={(e) => updateField('emissiveColor', e.target.value)}
            />
          </div>
        </div>

        <div className="studio-section studio-sliders">
          <div className="slider-field">
            <label>
              Surface Finish ({theme.roughness < 0.25 ? 'Glossy' : theme.roughness < 0.55 ? 'Satin' : 'Matte'})
            </label>
            <input
              type="range"
              min="0.05"
              max="0.9"
              step="0.05"
              value={theme.roughness}
              onChange={(e) => updateField('roughness', parseFloat(e.target.value))}
            />
          </div>
          <div className="slider-field">
            <label>Metallic ({Math.round(theme.metalness * 100)}%)</label>
            <input
              type="range"
              min="0"
              max="0.95"
              step="0.05"
              value={theme.metalness}
              onChange={(e) => updateField('metalness', parseFloat(e.target.value))}
            />
          </div>
          <div className="slider-field">
            <label>Glow Intensity ({Math.round(theme.emissiveIntensity * 100)}%)</label>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={theme.emissiveIntensity}
              onChange={(e) => updateField('emissiveIntensity', parseFloat(e.target.value))}
            />
          </div>
        </div>

        <div className="studio-section studio-selects">
          <div className="field">
            <label>Pip Shape</label>
            <select
              value={theme.pipStyle}
              onChange={(e) => updateField('pipStyle', e.target.value)}
            >
              <option value="classic">Classic Dots</option>
              <option value="ringed">Ringed Luxury</option>
              <option value="diamond">Diamond Cut</option>
            </select>
          </div>
          <div className="field">
            <label>Visual Effect</label>
            <select
              value={theme.effect}
              onChange={(e) => updateField('effect', e.target.value)}
            >
              <option value="none">Clean Classic</option>
              <option value="sparkle">Gold Sparkle</option>
              <option value="neon">Neon Aura</option>
            </select>
          </div>
        </div>

        <div className="studio-section studio-json">
          <div className="studio-json-actions">
            <button type="button" className="btn-secondary" onClick={handleExportJson}>
              📋 Export Theme JSON
            </button>
            {jsonText && (
              <button type="button" className="btn-primary" onClick={handleImportJson}>
                Apply JSON
              </button>
            )}
          </div>
          {statusMsg && <p className="studio-status">{statusMsg}</p>}
          {jsonText !== '' && (
            <textarea
              className="studio-textarea"
              rows={4}
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              placeholder="Paste theme JSON here..."
            />
          )}
        </div>
      </div>
    </div>
  );
}
