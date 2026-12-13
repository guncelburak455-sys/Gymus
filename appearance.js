// appearance.js — theme (system / light / dark), accent colour, avatars.
//
// The choice is per device (localStorage), so everyone can make Gymus look
// the way they like without affecting anyone else. index.html applies the
// saved choice inline before first paint; this module keeps it in sync when
// the user changes it in the menu or the phone theme flips.

const KEY = 'gymus-appearance';

export const ACCENTS = [
  { id: 'sage', label: 'Sage', swatch: '#7D9B76' },
  { id: 'ocean', label: 'Ocean', swatch: '#5B84AE' },
  { id: 'terracotta', label: 'Terracotta', swatch: '#C07856' },
  { id: 'violet', label: 'Violet', swatch: '#8B7BB8' },
];

export function readAppearance() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      theme: ['system', 'light', 'dark'].includes(saved.theme) ? saved.theme : 'system',
      accent: ACCENTS.some(a => a.id === saved.accent) ? saved.accent : 'sage',
    };
  } catch {
    return { theme: 'system', accent: 'sage' };
  }
}

function resolvedTheme(theme) {
  if (theme !== 'system') return theme;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyAppearance(appearance = readAppearance()) {
  const theme = resolvedTheme(appearance.theme);
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.accent = appearance.accent;
  document.documentElement.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#171512' : '#FAF9F6');
  return appearance;
}

let watchingSystem = false;

export function setAppearance(partial) {
  const next = { ...readAppearance(), ...partial };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  applyAppearance(next);
  if (!watchingSystem && window.matchMedia) {
    watchingSystem = true;
    window.matchMedia('(prefers-color-scheme: dark)')
      .addEventListener?.('change', () => applyAppearance());
  }
  return next;
}

// ── Avatars ──────────────────────────────────────────────────────────────────
// Initials on a soft colour derived from the name, so the same person always
// gets the same colour in chat, music and the leaderboard.

export function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1]?.[0] || '')).toUpperCase();
}

export function avatarStyle(name) {
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  const hue = hash % 360;
  return {
    background: `hsl(${hue} 45% 86%)`,
    color: `hsl(${hue} 40% 32%)`,
  };
}

// Small haptic tick where the platform supports it (Android; iOS ignores it).
export function buzz(pattern = 10) {
  try { navigator.vibrate?.(pattern); } catch { /* unsupported */ }
}
