// Settings, API keys and lifetime stats: defaults, loading and saving.
export const CLASSIC_LETTERS = [...'ABCDEFGHIJKLMNOPRSTW'];
export const HARD_LETTERS = [...'QUVXYZ'];

export const DEFAULTS = {
  // Round
  timerSec: 120,          // 0 = untimed
  categoryCount: 12,
  roundsPerMatch: 0,      // 0 = endless
  hardLetters: false,
  repeatLetters: false,
  repeatCategories: false,
  // Scoring
  alliterationBonus: true,
  ignoreArticles: true,
  cancelMatches: false,
  noRepeatAnswers: false,
  strictness: 'standard', // lenient | standard | strict
  // AI
  skill: 'adaptive',      // adaptive | easy | medium | hard | perfect
  effort: 'low',          // low | medium | high
  opponent: { provider: 'none', model: '' },
  judge: { provider: 'same', model: '' }, // 'same' | 'self' | provider id
  customUrl: 'http://localhost:11434/v1',
  rememberKeys: false,
  // Categories
  disabledPacks: [],
  disabledCategories: [],
  customCategories: [],
  // Look and sound
  playerName: 'You',
  theme: 'dark',          // dark | light | system
  volume: 50,
};

export const PRESETS = {
  Classic: { timerSec: 120, categoryCount: 12, roundsPerMatch: 0 },
  Blitz: { timerSec: 45, categoryCount: 6, roundsPerMatch: 5 },
  'Best of 3': { timerSec: 120, categoryCount: 12, roundsPerMatch: 3 },
  Relaxed: { timerSec: 0, categoryCount: 8, roundsPerMatch: 0 },
};

const K = { settings: 'chategories.settings', keys: 'chategories.keys', stats: 'chategories.stats' };

function read(store, key, fallback) {
  try { return JSON.parse(store.getItem(key)) ?? fallback; } catch { return fallback; }
}
function write(store, key, value) {
  try { store.setItem(key, JSON.stringify(value)); } catch { /* private mode or full: carry on in memory */ }
}

/** Merge saved settings over the defaults, dropping unknown keys and wrong types. */
export function mergeSettings(saved) {
  const out = structuredClone(DEFAULTS);
  if (!saved || typeof saved !== 'object') return out;
  for (const [key, def] of Object.entries(DEFAULTS)) {
    const v = saved[key];
    if (v === undefined || v === null || typeof v !== typeof def || Array.isArray(v) !== Array.isArray(def)) continue;
    out[key] = typeof def === 'object' && !Array.isArray(def) ? { ...def, ...v } : v;
  }
  return out;
}

export const loadSettings = () => mergeSettings(read(localStorage, K.settings, null));
export const saveSettings = (s) => write(localStorage, K.settings, s);

/** Keys live in this tab only, unless the player asks for them to be remembered. */
export const loadKeys = () => ({ ...read(localStorage, K.keys, {}), ...read(sessionStorage, K.keys, {}) });
export function saveKeys(keys, remember) {
  write(sessionStorage, K.keys, keys);
  if (remember) write(localStorage, K.keys, keys);
  else try { localStorage.removeItem(K.keys); } catch { /* storage unavailable */ }
}

const NO_STATS = { rounds: 0, answers: 0, valid: 0, points: 0, bestRound: 0, matchesPlayed: 0, matchesWon: 0 };
export const loadStats = () => ({ ...NO_STATS, ...read(localStorage, K.stats, {}) });
export const saveStats = (s) => write(localStorage, K.stats, s);
