// TMDB client: auth, a small request queue, 429 back-off, and a 24h
// localStorage cache that also serves stale data when the network fails.

import { CONFIG } from "../config.js";
import { readJSON, writeJSON, remove } from "./store.js";

const BASE = "https://api.themoviedb.org/3";
export const IMG = "https://image.tmdb.org/t/p/";
const TTL = (CONFIG.CACHE_TTL_HOURS ?? 24) * 3600 * 1000;
const CACHE_PREFIX = "sb:c:";
const CACHE_VERSION = 1;
const MAX_CONCURRENT = 4;
const MAX_RETRIES = 4;

export class ApiError extends Error {
  constructor(message, { status = 0, kind = "http" } = {}) {
    super(message);
    this.status = status;
    this.kind = kind; // "auth" | "ratelimit" | "network" | "http"
  }
}

/* ---------- credentials ---------- */

// A key pasted into the setup screen wins over config.js, so a visitor can
// recover from a revoked/wrong published key without a redeploy.
const localKey = () => (readJSON("apiKey", "") || "").trim();
const configKey = () => (CONFIG.TMDB_API_KEY || "").trim();
export function getKey() {
  return localKey() || configKey();
}
export function keyIsFromConfig() {
  return !localKey() && Boolean(configKey());
}
export function hasLocalKey() {
  return Boolean(localKey());
}
export function setLocalKey(k) {
  if (k) writeJSON("apiKey", k.trim()); else remove("apiKey");
}

/* ---------- events (rate-limit notices for the UI) ---------- */

export const events = new EventTarget();

/* ---------- cache ---------- */

function cacheKey(path, params) {
  const qs = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");
  return `${CACHE_PREFIX}${CACHE_VERSION}:${path}?${qs}`;
}

function cacheRead(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { t, d } = JSON.parse(raw);
    return { data: d, fresh: Date.now() - t < TTL };
  } catch { return null; }
}

function cacheWrite(key, data) {
  const payload = JSON.stringify({ t: Date.now(), d: data });
  try {
    localStorage.setItem(key, payload);
  } catch {
    // Quota exceeded: drop the oldest half of our cache entries, try once more.
    pruneCache(0.5);
    try { localStorage.setItem(key, payload); } catch { /* give up quietly */ }
  }
}

export function pruneCache(fraction = 1, { expiredOnly = false } = {}) {
  try {
    const entries = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(CACHE_PREFIX)) continue;
      let t = 0;
      try { t = JSON.parse(localStorage.getItem(k)).t || 0; } catch { /* corrupt */ }
      entries.push([k, t]);
    }
    entries.sort((a, b) => a[1] - b[1]);
    const doomed = expiredOnly
      ? entries.filter(([k, t]) => Date.now() - t > TTL * 3 || !k.startsWith(`${CACHE_PREFIX}${CACHE_VERSION}:`))
      : entries.slice(0, Math.ceil(entries.length * fraction));
    doomed.forEach(([k]) => localStorage.removeItem(k));
  } catch { /* storage unavailable */ }
}

/* ---------- request queue ---------- */

let active = 0;
let pausedUntil = 0;
const waiting = [];
const inflight = new Map();

function pump() {
  if (active >= MAX_CONCURRENT || !waiting.length) return;
  const wait = pausedUntil - Date.now();
  if (wait > 0) { setTimeout(pump, wait); return; }
  active++;
  const job = waiting.shift();
  job().finally(() => { active--; pump(); });
  pump();
}

function enqueue(fn) {
  return new Promise((resolve, reject) => {
    waiting.push(() => fn().then(resolve, reject));
    pump();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJSON(path, params) {
  const key = getKey();
  if (!key) throw new ApiError("No TMDB API key configured.", { kind: "auth" });

  const url = new URL(BASE + path);
  const headers = { Accept: "application/json" };
  // v4 read tokens are JWTs; v3 keys are 32 hex chars.
  if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;
  else url.searchParams.set("api_key", key);
  for (const [k, v] of Object.entries(params)) {
    if (v !== "" && v != null) url.searchParams.set(k, v);
  }

  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(url, { headers });
    } catch {
      throw new ApiError("Couldn't reach TMDB. Check your connection.", { kind: "network" });
    }
    if (res.ok) return res.json();

    if (res.status === 401) {
      throw new ApiError("TMDB rejected the API key.", { status: 401, kind: "auth" });
    }
    if (res.status === 429 || res.status >= 500) {
      if (attempt >= MAX_RETRIES) {
        throw new ApiError(
          res.status === 429 ? "TMDB is rate-limiting requests. Try again in a moment." : `TMDB error (${res.status}).`,
          { status: res.status, kind: res.status === 429 ? "ratelimit" : "http" },
        );
      }
      const retryAfter = Number(res.headers.get("Retry-After"));
      const delay = (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0)
        || Math.min(8000, 1000 * 2 ** attempt) + Math.random() * 300;
      if (res.status === 429) {
        // Pause the whole queue, not just this request.
        pausedUntil = Math.max(pausedUntil, Date.now() + delay);
        events.dispatchEvent(new CustomEvent("ratelimit", { detail: { delay } }));
      }
      await sleep(delay);
      continue;
    }
    let msg = `TMDB error (${res.status}).`;
    try { msg = (await res.json()).status_message || msg; } catch { /* not json */ }
    throw new ApiError(msg, { status: res.status });
  }
}

/** GET with cache + de-duplication. `transform` shrinks the payload before caching. */
export async function get(path, params = {}, { transform = (x) => x, cache = true } = {}) {
  params = { language: CONFIG.LANGUAGE, ...params };
  const ck = cacheKey(path, params);
  const cached = cache ? cacheRead(ck) : null;
  if (cached?.fresh) return cached.data;
  if (inflight.has(ck)) return inflight.get(ck);

  const p = enqueue(() => fetchJSON(path, params))
    .then((json) => {
      const data = transform(json);
      if (cache) cacheWrite(ck, data);
      return data;
    })
    .catch((err) => {
      // Serve stale data rather than an error when we have it (offline, 5xx, 429).
      if (cached && err.kind !== "auth") return cached.data;
      throw err;
    })
    .finally(() => inflight.delete(ck));
  inflight.set(ck, p);
  return p;
}

/* ---------- endpoints ---------- */

const REGION = CONFIG.REGION || "US";
const today = () => new Date().toISOString().slice(0, 10);

export async function providers() {
  const trim = (j) => (j.results || []).map((p) => ({
    id: p.provider_id,
    name: p.provider_name,
    logo: p.logo_path,
    prio: p.display_priorities?.[REGION] ?? p.display_priority ?? 999,
  }));
  const [m, t] = await Promise.all([
    get("/watch/providers/movie", { watch_region: REGION }, { transform: trim }),
    get("/watch/providers/tv", { watch_region: REGION }, { transform: trim }).catch(() => []),
  ]);
  const byId = new Map();
  for (const p of [...m, ...t]) {
    const prev = byId.get(p.id);
    if (!prev || p.prio < prev.prio) byId.set(p.id, p);
  }
  return [...byId.values()].sort((a, b) => a.prio - b.prio || a.name.localeCompare(b.name));
}

export function genres(type) {
  return get(`/genre/${type}/list`, {}, { transform: (j) => j.genres || [] });
}

export const SORTS = {
  popularity: { label: "Popularity" },
  rating: { label: "Rating" },
  newest: { label: "Newest" },
  az: { label: "A–Z" },
};

function sortParams(type, sort) {
  const date = type === "movie" ? "primary_release_date" : "first_air_date";
  switch (sort) {
    case "rating":
      // Without a vote floor, "top rated" is dominated by 1-vote 10/10s.
      return { sort_by: "vote_average.desc", "vote_count.gte": type === "movie" ? 200 : 100 };
    case "newest":
      return { sort_by: `${date}.desc`, [`${date}.lte`]: today() };
    case "az":
      return { sort_by: type === "movie" ? "title.asc" : "name.asc" };
    default:
      return { sort_by: "popularity.desc" };
  }
}

export function trimTitle(type, r) {
  return {
    id: r.id,
    type,
    title: r.title ?? r.name ?? "Untitled",
    date: r.release_date ?? r.first_air_date ?? "",
    poster: r.poster_path || null,
    rating: r.vote_average || 0,
    votes: r.vote_count || 0,
    overview: r.overview || "",
    genres: r.genre_ids || [],
  };
}

export function discover(type, providerId, { sort = "popularity", genre = "", page = 1 } = {}) {
  return get(`/discover/${type}`, {
    with_watch_providers: providerId,
    watch_region: REGION,
    with_watch_monetization_types: "flatrate",
    include_adult: "false",
    with_genres: genre,
    page,
    ...sortParams(type, sort),
  }, {
    transform: (j) => ({
      page: j.page,
      totalPages: Math.min(j.total_pages || 0, 500), // TMDB caps discover at 500 pages
      totalResults: j.total_results || 0,
      results: (j.results || []).map((r) => trimTitle(type, r)),
    }),
  });
}

export function watchProviders(type, id) {
  return get(`/${type}/${id}/watch/providers`, {}, {
    transform: (j) => {
      const r = j.results?.[REGION] || {};
      const slim = (list) => (list || []).map((p) => ({ id: p.provider_id, name: p.provider_name, logo: p.logo_path }));
      const flatrate = slim(r.flatrate);
      const paid = new Set(flatrate.map((p) => p.id));
      const free = slim([...(r.free || []), ...(r.ads || [])])
        .filter((p, i, a) => !paid.has(p.id) && a.findIndex((q) => q.id === p.id) === i);
      return { link: r.link || null, flatrate, free };
    },
  });
}

export function search(type, query) {
  return get(`/search/${type}`, { query, include_adult: "false", page: 1 }, {
    transform: (j) => (j.results || []).slice(0, 8).map((r) => trimTitle(type, r)),
  });
}

export function img(path, size) {
  return path ? `${IMG}${size}${path}` : "";
}
