// Small, failure-tolerant wrappers around localStorage.
// Private windows, blocked storage or a full quota must never break the app,
// so every access is guarded and falls back to in-memory values.

const PREFIX = "sb:";
const memory = new Map();

export function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw == null) return memory.has(key) ? memory.get(key) : fallback;
    return JSON.parse(raw);
  } catch {
    return memory.has(key) ? memory.get(key) : fallback;
  }
}

export function writeJSON(key, value) {
  memory.set(key, value);
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function remove(key) {
  memory.delete(key);
  try { localStorage.removeItem(PREFIX + key); } catch { /* ignore */ }
}

/* ---------- user preferences ---------- */

const PREF_DEFAULTS = {
  type: "movie",            // "movie" | "tv"
  genre: { movie: "", tv: "" },
  hideSeen: false,
  services: null,           // ordered provider ids; null = defaults
  sorts: {},                // { [providerId]: sortKey }
  theme: "auto",            // "auto" | "light" | "dark"
};

let prefs = { ...PREF_DEFAULTS, ...readJSON("prefs", {}) };
prefs.genre = { ...PREF_DEFAULTS.genre, ...(prefs.genre || {}) };

export const Prefs = {
  get: (k) => prefs[k],
  set(k, v) {
    prefs = { ...prefs, [k]: v };
    writeJSON("prefs", prefs);
  },
};

/* ---------- seen / watchlist ---------- */
// Keyed "movie:123" / "tv:456" because TMDB ids are only unique per type.

function makeSet(name) {
  let set = new Set(readJSON(name, []));
  return {
    has: (k) => set.has(k),
    toggle(k) {
      if (set.has(k)) set.delete(k); else set.add(k);
      writeJSON(name, [...set]);
      return set.has(k);
    },
    get size() { return set.size; },
  };
}

export const Seen = makeSet("seen");
export const Watchlist = makeSet("watchlist");
