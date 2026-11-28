import * as api from "./api.js";
import { Prefs, Seen, Watchlist } from "./store.js";

/* =====================================================================
 *  Helpers
 * ===================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const fmt = new Intl.NumberFormat("en-US");
const norm = (s) => String(s || "")
  .normalize("NFD").replace(/\p{Diacritic}/gu, "")
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const icon = (id, cls = "") => `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
const year = (d) => (d ? d.slice(0, 4) : "");
const keyOf = (item) => `${item.type}:${item.id}`;
const noun = (type, n) => (type === "movie" ? (n === 1 ? "movie" : "movies") : (n === 1 ? "show" : "shows"));
function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/* =====================================================================
 *  Services
 * ===================================================================== */

// Provider ids change occasionally (e.g. HBO Max → Max → HBO Max), so each
// default carries a name pattern to fall back on.
const DEFAULT_SERVICES = [
  { id: 8, match: /^netflix$/i },
  { id: 1899, match: /^(hbo )?max$/i },
  { id: 15, match: /^hulu$/i },
  { id: 337, match: /^disney ?(plus|\+)$/i },
  { id: 9, match: /^amazon prime video$/i },
  { id: 350, match: /^apple tv( ?(plus|\+))?$/i },
  { id: 531, match: /^paramount ?(plus|\+)$/i },
  { id: 386, match: /^peacock( premium)?$/i },
];

const NICE_NAMES = {
  "Amazon Prime Video": "Prime Video",
  "Disney Plus": "Disney+",
  "Paramount Plus": "Paramount+",
  "Paramount Plus Premium": "Paramount+ Premium",
  "Apple TV Plus": "Apple TV+",
  "Peacock Premium": "Peacock",
  "Peacock Premium Plus": "Peacock Plus",
};
const niceName = (n) => NICE_NAMES[n] || n;

/* =====================================================================
 *  State
 * ===================================================================== */

const state = {
  type: Prefs.get("type") === "tv" ? "tv" : "movie",
  genre: "",
  hideSeen: Boolean(Prefs.get("hideSeen")),
  query: "",
  providers: [],
  providerById: new Map(),
  genreNames: { movie: new Map(), tv: new Map() },
  columns: new Map(), // providerId -> Column
};
state.genre = Prefs.get("genre")[state.type] || "";

const titles = new Map(); // "movie:123" -> item (for the detail panel)

const board = $("#board");

function defaultServices() {
  return DEFAULT_SERVICES
    .map((d) => (state.providerById.has(d.id) ? d.id : state.providers.find((p) => d.match.test(p.name))?.id))
    .filter((id, i, a) => id && a.indexOf(id) === i);
}

function currentServices() {
  const saved = Prefs.get("services");
  return (Array.isArray(saved) ? saved : defaultServices()).filter((id) => state.providerById.has(id));
}

/* =====================================================================
 *  Cards
 * ===================================================================== */

function posterImg(path, cls, w, sizes = ["w92", "w185"]) {
  if (!path) return `<span class="${cls} poster-empty" aria-hidden="true"></span>`;
  return `<img class="${cls}" src="${api.img(path, sizes[0])}" srcset="${api.img(path, sizes[0])} 1x, ${api.img(path, sizes[1])} 2x"
    width="${w}" height="${Math.round(w * 1.5)}" loading="lazy" decoding="async" alt="">`;
}

function ratingHTML(item) {
  if (!item.votes) return `<span class="rating none">No rating</span>`;
  return `<span class="rating" title="${esc(fmt.format(item.votes))} votes on TMDB">${icon("i-star")}${item.rating.toFixed(1)}</span>`;
}

function cardHTML(item) {
  const key = keyOf(item);
  const seen = Seen.has(key);
  const wl = Watchlist.has(key);
  return `<li class="card${seen ? " seen" : ""}${wl ? " wl" : ""}" data-key="${key}" data-norm="${esc(norm(item.title))}">
    <button type="button" class="card-main" data-action="open">
      ${posterImg(item.poster, "poster", 46)}
      <span class="card-text">
        <span class="card-title">${esc(item.title)}</span>
        <span class="card-meta">${year(item.date) ? `<span>${year(item.date)}</span>` : ""}${ratingHTML(item)}</span>
      </span>
    </button>
    <span class="card-actions">
      <button type="button" class="act act-seen" data-action="seen" aria-pressed="${seen}" aria-label="${seen ? "Seen" : "Mark as seen"}: ${esc(item.title)}" title="${seen ? "Seen — tap to undo" : "Mark as seen"}">${icon(seen ? "i-check" : "i-eye")}</button>
      <button type="button" class="act act-wl" data-action="watchlist" aria-pressed="${wl}" aria-label="${wl ? "On watchlist" : "Add to watchlist"}: ${esc(item.title)}" title="${wl ? "On watchlist — tap to remove" : "Add to watchlist"}">${icon(wl ? "i-bookmark-fill" : "i-bookmark")}</button>
    </span>
  </li>`;
}

function refreshCardFlags(key) {
  const seen = Seen.has(key);
  const wl = Watchlist.has(key);
  const t = titles.get(key)?.title || "";
  for (const card of $$(`.card[data-key="${key}"]`)) {
    card.classList.toggle("seen", seen);
    card.classList.toggle("wl", wl);
    const s = $(".act-seen", card);
    s.setAttribute("aria-pressed", seen);
    s.setAttribute("aria-label", `${seen ? "Seen" : "Mark as seen"}: ${t}`);
    s.title = seen ? "Seen — tap to undo" : "Mark as seen";
    $("use", s).setAttribute("href", seen ? "#i-check" : "#i-eye");
    const w = $(".act-wl", card);
    w.setAttribute("aria-pressed", wl);
    w.setAttribute("aria-label", `${wl ? "On watchlist" : "Add to watchlist"}: ${t}`);
    w.title = wl ? "On watchlist — tap to remove" : "Add to watchlist";
    $("use", w).setAttribute("href", wl ? "#i-bookmark-fill" : "#i-bookmark");
  }
  if (detail.key === key) renderDetailActions();
  for (const col of state.columns.values()) col.afterVisibilityChange();
}

function toggleSeen(key) {
  const now = Seen.toggle(key);
  refreshCardFlags(key);
  if (now && state.hideSeen) {
    toast(`Marked “${titles.get(key)?.title || "title"}” as seen`, { action: "Undo", onAction: () => { Seen.toggle(key); refreshCardFlags(key); } });
  }
}
function toggleWatchlist(key) {
  Watchlist.toggle(key);
  refreshCardFlags(key);
}

/* =====================================================================
 *  Column
 * ===================================================================== */

const SKELETON = Array.from({ length: 7 }, () => `<li class="card skel" aria-hidden="true"><span class="poster"></span><span class="card-text"><span class="bar"></span><span class="bar short"></span></span></li>`).join("");
const MAX_EMPTY_AUTOLOADS = 4;

class Column {
  constructor(provider) {
    this.p = provider;
    this.sort = Prefs.get("sorts")[provider.id] || "popularity";
    this.token = 0;
    this.matchIndex = -1;

    const name = niceName(provider.name);
    const el = document.createElement("section");
    el.className = "column";
    el.dataset.provider = provider.id;
    el.setAttribute("aria-label", name);
    el.innerHTML = `
      <header class="col-head">
        ${provider.logo ? `<img class="col-logo" src="${api.img(provider.logo, "w92")}" width="36" height="36" alt="">` : `<span class="col-logo"></span>`}
        <div class="col-title">
          <h2>${esc(name)}</h2>
          <span class="col-count">&nbsp;</span>
        </div>
        <label class="col-sort select-wrap small">
          <span class="sr-only">Sort ${esc(name)} by</span>
          <select>${Object.entries(api.SORTS).map(([k, v]) => `<option value="${k}"${k === this.sort ? " selected" : ""}>${v.label}</option>`).join("")}</select>
        </label>
        <button type="button" class="col-matches" hidden></button>
      </header>
      <ul class="col-list" role="list"></ul>
      <div class="col-foot"></div>
      <div class="sentinel" aria-hidden="true"></div>`;
    this.el = el;
    this.list = $(".col-list", el);
    this.foot = $(".col-foot", el);
    this.count = $(".col-count", el);
    this.matchBtn = $(".col-matches", el);
    this.sentinel = $(".sentinel", el);

    $("select", el).addEventListener("change", (e) => {
      this.sort = e.target.value;
      Prefs.set("sorts", { ...Prefs.get("sorts"), [provider.id]: this.sort });
      this.reset();
    });
    this.matchBtn.addEventListener("click", () => this.nextMatch());
    this.foot.addEventListener("click", (e) => {
      const a = e.target.closest("[data-foot]")?.dataset.foot;
      if (a === "retry") { this.error = null; this.loadMore({ manual: true }); }
      if (a === "more") { this.emptyStreak = 0; this.loadMore({ manual: true }); }
    });

    this.io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) this.loadMore();
    }, { root: el, rootMargin: "0px 0px 900px 0px" });
    this.io.observe(this.sentinel);
  }

  destroy() {
    this.token++;
    this.io.disconnect();
    this.el.remove();
  }

  reset() {
    this.token++;
    this.items = [];
    this.ids = new Set();
    this.page = 0;
    this.totalPages = 1;
    this.total = null;
    this.loading = false;
    this.error = null;
    this.emptyStreak = 0;
    this.matchIndex = -1;
    this.list.replaceChildren();
    this.el.scrollTop = 0;
    this.renderCount();
    this.renderMatches();
    this.loadMore();
  }

  get done() { return this.page >= this.totalPages; }

  visibleCount() {
    return state.hideSeen ? this.items.filter((i) => !Seen.has(keyOf(i))).length : this.items.length;
  }

  async loadMore({ manual = false } = {}) {
    if (this.loading || this.done) return;
    if (!manual && (this.error || this.emptyStreak >= MAX_EMPTY_AUTOLOADS)) return;
    const token = this.token;
    this.loading = true;
    this.error = null;
    this.renderFoot();
    try {
      const data = await api.discover(state.type, this.p.id, { sort: this.sort, genre: state.genre, page: this.page + 1 });
      if (token !== this.token) return;
      this.page = data.page || this.page + 1;
      this.totalPages = data.totalPages;
      this.total = data.totalResults;
      const fresh = data.results.filter((r) => !this.ids.has(r.id));
      for (const r of fresh) { this.ids.add(r.id); titles.set(keyOf(r), r); }
      this.items.push(...fresh);
      if (fresh.length) {
        const tpl = document.createElement("template");
        tpl.innerHTML = fresh.map(cardHTML).join("");
        if (state.query) for (const c of tpl.content.children) markMatch(c);
        this.list.append(tpl.content);
      }
      const visibleNew = state.hideSeen ? fresh.filter((r) => !Seen.has(keyOf(r))).length : fresh.length;
      this.emptyStreak = visibleNew ? 0 : this.emptyStreak + 1;
    } catch (err) {
      if (token !== this.token) return;
      this.error = err;
      if (err.kind === "auth") showSetup(err.message);
    } finally {
      if (token === this.token) {
        this.loading = false;
        this.renderCount();
        this.renderFoot();
        this.renderMatches();
        requestAnimationFrame(() => this.maybeFill());
      }
    }
  }

  // IntersectionObserver only fires on *changes*; if the sentinel is still in
  // range after a page lands (short page, hidden "seen" titles), keep going.
  maybeFill() {
    if (this.loading || this.done || this.error || this.emptyStreak >= MAX_EMPTY_AUTOLOADS) return;
    const s = this.sentinel.getBoundingClientRect();
    const r = this.el.getBoundingClientRect();
    if (s.top - r.bottom < 900) this.loadMore();
  }

  afterVisibilityChange() {
    this.renderFoot();
    this.renderMatches();
    requestAnimationFrame(() => this.maybeFill());
  }

  renderCount() {
    this.count.textContent = this.total == null
      ? (this.error ? "Unavailable" : "Loading…")
      : `${fmt.format(this.total)} ${noun(state.type, this.total)}`;
  }

  renderFoot() {
    const name = esc(niceName(this.p.name));
    let html = "";
    if (this.error) {
      const msg = this.error.kind === "ratelimit"
        ? "TMDB is busy (rate limit). Give it a few seconds."
        : esc(this.error.message || "Something went wrong.");
      html = `<div class="state state-error"><p>${msg}</p><button type="button" class="btn small" data-foot="retry">Retry</button></div>`;
    } else if (this.loading && !this.items.length) {
      html = `<ul class="col-list" aria-hidden="true">${SKELETON}</ul><span class="sr-only">Loading ${name}</span>`;
    } else if (this.loading) {
      html = `<div class="state state-loading"><span class="spinner" aria-hidden="true"></span>Loading more…</div>`;
    } else if (this.total === 0) {
      const g = state.genre ? `${esc(state.genreNames[state.type].get(Number(state.genre)) || "")} ` : "";
      html = `<div class="state state-empty"><p>No ${g}${noun(state.type, 2)} on ${name} right now.</p>${g ? `<p class="muted small">Try “All genres”.</p>` : ""}</div>`;
    } else if (this.items.length && !this.visibleCount() && (this.done || this.emptyStreak >= MAX_EMPTY_AUTOLOADS)) {
      html = `<div class="state state-empty"><p>Everything loaded here is marked seen.</p>${this.done ? "" : `<button type="button" class="btn small" data-foot="more">Keep looking</button>`}</div>`;
    } else if (this.emptyStreak >= MAX_EMPTY_AUTOLOADS) {
      html = `<div class="state"><p class="muted small">Skipping lots of seen titles…</p><button type="button" class="btn small" data-foot="more">Load more</button></div>`;
    } else if (this.done && this.items.length) {
      html = `<div class="state state-end">That's everything${this.totalPages >= 500 ? " TMDB will list" : ""}.</div>`;
    }
    this.foot.innerHTML = html;
  }

  renderMatches() {
    if (!state.query) { this.matchBtn.hidden = true; return; }
    const n = this.matchCards().length;
    this.matchBtn.hidden = false;
    this.matchBtn.classList.toggle("none", !n);
    this.matchBtn.textContent = n ? `${n} match${n === 1 ? "" : "es"} ↓` : "No matches loaded";
    this.matchBtn.disabled = !n;
  }

  matchCards() {
    return $$(".card.match", this.list).filter((c) => !(state.hideSeen && c.classList.contains("seen")));
  }

  nextMatch() {
    const cards = this.matchCards();
    if (!cards.length) return;
    this.matchIndex = (this.matchIndex + 1) % cards.length;
    const card = cards[this.matchIndex];
    const head = $(".col-head", this.el).offsetHeight;
    this.el.scrollTo({ top: card.offsetTop - head - 8, behavior: "smooth" });
    scrollColumnIntoView(this);
    card.classList.remove("flash");
    void card.offsetWidth;
    card.classList.add("flash");
  }
}

function scrollColumnIntoView(col) {
  const b = board.getBoundingClientRect();
  const c = col.el.getBoundingClientRect();
  if (c.left < b.left || c.right > b.right) {
    board.scrollTo({ left: board.scrollLeft + c.left - b.left - 12, behavior: "smooth" });
  }
}

/* =====================================================================
 *  Board
 * ===================================================================== */

function boardMessage(html) {
  for (const col of state.columns.values()) col.destroy();
  state.columns.clear();
  board.innerHTML = `<div class="board-msg">${html}</div>`;
}

function boardSkeleton() {
  board.innerHTML = Array.from({ length: 6 }, () => `<section class="column ghost" aria-hidden="true">
    <header class="col-head"><span class="col-logo"></span><div class="col-title"><span class="bar"></span><span class="bar short"></span></div></header>
    <ul class="col-list">${SKELETON}</ul></section>`).join("");
}

function syncColumns() {
  const ids = currentServices();
  $(".board-msg", board)?.remove();
  $$(".column.ghost", board).forEach((g) => g.remove());
  for (const [id, col] of state.columns) {
    if (!ids.includes(id)) { col.destroy(); state.columns.delete(id); }
  }
  if (!ids.length) {
    boardMessage(`<h2>No services selected</h2><p>Pick the services you pay for and they'll show up here as columns.</p>
      <button type="button" class="btn btn-primary" data-board="services">Choose my services</button>`);
    return;
  }
  for (const id of ids) {
    let col = state.columns.get(id);
    const isNew = !col;
    if (isNew) { col = new Column(state.providerById.get(id)); state.columns.set(id, col); }
    board.append(col.el); // append moves existing nodes, so this also reorders
    if (isNew) col.reset();
  }
}

function resetAll() {
  for (const col of state.columns.values()) col.reset();
}

board.addEventListener("click", (e) => {
  if (e.target.closest("[data-board=services]")) return openServices();
  if (e.target.closest("[data-board=retry]")) return boot();
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const key = btn.closest(".card")?.dataset.key;
  if (!key) return;
  const action = btn.dataset.action;
  if (action === "open") openDetail(titles.get(key));
  else if (action === "seen") toggleSeen(key);
  else if (action === "watchlist") toggleWatchlist(key);
});

/* =====================================================================
 *  Search: highlight loaded titles + ask TMDB who carries it
 * ===================================================================== */

const searchInput = $("#search");
const searchPanel = $("#search-panel");
let searchSeq = 0;

function queryMatches(text) {
  return state.query.split(" ").every((w) => text.includes(w));
}

function markMatch(card) {
  card.classList.toggle("match", Boolean(state.query) && queryMatches(card.dataset.norm));
}

function applyHighlight() {
  board.classList.toggle("searching", Boolean(state.query));
  for (const card of $$(".card[data-key]", board)) markMatch(card);
  for (const col of state.columns.values()) { col.matchIndex = -1; col.renderMatches(); }
}

const remoteSearch = debounce(async (raw) => {
  const seq = ++searchSeq;
  const q = raw.trim();
  if (q.length < 2) return hideSearchPanel();
  showSearchPanel(`<div class="sp-state"><span class="spinner"></span> Searching TMDB…</div>`);
  try {
    const results = await api.search(state.type, q);
    if (seq !== searchSeq) return;
    if (!results.length) {
      showSearchPanel(`<div class="sp-state">No ${noun(state.type, 2)} found for “${esc(q)}”.</div>`);
      return;
    }
    for (const r of results) titles.set(keyOf(r), r);
    showSearchPanel(`<p class="sp-head">Where to stream it <span class="muted">· ${state.type === "movie" ? "Movies" : "TV"}</span></p>
      <ul class="sp-list">${results.map((r) => `
        <li class="sp-row" data-key="${keyOf(r)}">
          <button type="button" class="sp-open" data-sp="open">
            ${posterImg(r.poster, "sp-poster", 34)}
            <span class="sp-text"><span class="sp-title">${esc(r.title)}</span><span class="muted small">${year(r.date) || "—"}</span></span>
          </button>
          <span class="sp-providers"><span class="muted small">Checking…</span></span>
        </li>`).join("")}</ul>`);
    results.forEach(async (r) => {
      let html;
      try {
        const wp = await api.watchProviders(r.type, r.id);
        html = providerChips(wp.flatrate);
      } catch {
        html = `<span class="muted small">Couldn't check</span>`;
      }
      if (seq !== searchSeq) return;
      const slot = $(`.sp-row[data-key="${keyOf(r)}"] .sp-providers`, searchPanel);
      if (slot) slot.innerHTML = html;
    });
  } catch (err) {
    if (seq !== searchSeq) return;
    showSearchPanel(`<div class="sp-state error">${esc(err.message)}</div>`);
  }
}, 400);

function providerChips(list) {
  if (!list.length) return `<span class="muted small">Not on a subscription service</span>`;
  const mine = new Set(currentServices());
  const sorted = [...list].sort((a, b) => mine.has(b.id) - mine.has(a.id));
  return sorted.slice(0, 6).map((p) => {
    const own = mine.has(p.id);
    const name = esc(niceName(p.name));
    const logo = p.logo ? `<img src="${api.img(p.logo, "w45")}" srcset="${api.img(p.logo, "w45")} 1x, ${api.img(p.logo, "w92")} 2x" width="22" height="22" alt="${name}" loading="lazy">` : `<b>${name[0]}</b>`;
    return own
      ? `<button type="button" class="chip mine" data-sp="col" data-provider="${p.id}" title="${name} — show column">${logo}</button>`
      : `<span class="chip" title="${name}">${logo}</span>`;
  }).join("") + (sorted.length > 6 ? `<span class="muted small">+${sorted.length - 6}</span>` : "");
}

function showSearchPanel(html) {
  searchPanel.innerHTML = html;
  searchPanel.hidden = false;
  searchInput.setAttribute("aria-expanded", "true");
}
function hideSearchPanel() {
  searchPanel.hidden = true;
  searchInput.setAttribute("aria-expanded", "false");
}

function onSearchInput() {
  state.query = norm(searchInput.value);
  applyHighlight();
  remoteSearch(searchInput.value);
}

searchInput.addEventListener("input", onSearchInput);
searchInput.addEventListener("focus", () => { if (searchInput.value.trim().length >= 2 && searchPanel.innerHTML) showSearchPanel(searchPanel.innerHTML); });
searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!searchPanel.hidden) hideSearchPanel();
    else { searchInput.value = ""; onSearchInput(); searchInput.blur(); }
  } else if (e.key === "Enter") {
    $(".sp-open", searchPanel)?.click();
  }
});
searchPanel.addEventListener("click", (e) => {
  const el = e.target.closest("[data-sp]");
  if (!el) return;
  if (el.dataset.sp === "open") {
    hideSearchPanel();
    openDetail(titles.get(el.closest(".sp-row").dataset.key));
  } else if (el.dataset.sp === "col") {
    hideSearchPanel();
    const col = state.columns.get(Number(el.dataset.provider));
    if (col) { scrollColumnIntoView(col); col.nextMatch(); col.el.classList.add("flash-col"); setTimeout(() => col.el.classList.remove("flash-col"), 900); }
  }
});
document.addEventListener("pointerdown", (e) => {
  if (!searchPanel.hidden && !e.target.closest(".search")) hideSearchPanel();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !e.target.closest("input, select, textarea, dialog")) {
    e.preventDefault();
    searchInput.focus();
  }
});

/* =====================================================================
 *  Detail panel
 * ===================================================================== */

const detailDlg = $("#detail");
const detailBody = $("#detail-body");
const detail = { key: null, seq: 0 };

function openDetail(item) {
  if (!item) return;
  const key = keyOf(item);
  detail.key = key;
  const seq = ++detail.seq;
  const genres = item.genres.map((g) => state.genreNames[item.type].get(g)).filter(Boolean);
  const meta = [year(item.date), item.type === "movie" ? "Movie" : "TV series"].filter(Boolean);
  detailBody.innerHTML = `
    <button type="button" class="icon-btn sheet-close" aria-label="Close" data-d="close">${icon("i-close")}</button>
    <div class="detail-top">
      ${posterImg(item.poster, "detail-poster", 110, ["w185", "w342"])}
      <div class="detail-head">
        <h2 id="detail-title">${esc(item.title)}</h2>
        <p class="muted">${esc(meta.join(" · "))}</p>
        <p class="detail-rating">${item.votes ? `${icon("i-star")}<b>${item.rating.toFixed(1)}</b><span class="muted"> / 10 · ${fmt.format(item.votes)} votes</span>` : `<span class="muted">Not yet rated on TMDB</span>`}</p>
        ${genres.length ? `<p class="detail-genres">${genres.map((g) => `<span>${esc(g)}</span>`).join("")}</p>` : ""}
        <div class="detail-actions"></div>
      </div>
    </div>
    <p class="detail-overview">${esc(item.overview) || `<span class="muted">No synopsis available.</span>`}</p>
    <h3 class="eyebrow">Streaming on (US, subscription)</h3>
    <div class="detail-providers"><div class="sp-state"><span class="spinner"></span> Checking services…</div></div>
    <p class="detail-links small muted">
      <a href="https://www.themoviedb.org/${item.type}/${item.id}" target="_blank" rel="noopener">TMDB page</a>
      <span class="jw-link"></span>
    </p>`;
  renderDetailActions();
  if (!detailDlg.open) detailDlg.showModal();
  $(".sheet-close", detailBody).focus();

  api.watchProviders(item.type, item.id).then((wp) => {
    if (seq !== detail.seq) return;
    const mine = new Set(currentServices());
    const row = (p, tag) => {
      const own = mine.has(p.id);
      const name = esc(niceName(p.name));
      const inner = `${p.logo ? `<img src="${api.img(p.logo, "w45")}" srcset="${api.img(p.logo, "w45")} 1x, ${api.img(p.logo, "w92")} 2x" width="32" height="32" alt="" loading="lazy">` : `<span class="logo-empty"></span>`}
        <span class="dp-name">${name}${tag ? ` <span class="muted small">${tag}</span>` : ""}</span>
        ${own ? `<span class="pill">In your columns</span>` : ""}`;
      return own && state.columns.has(p.id)
        ? `<li><button type="button" class="dp-row mine" data-d="col" data-provider="${p.id}">${inner}</button></li>`
        : `<li><span class="dp-row">${inner}</span></li>`;
    };
    const list = [...wp.flatrate].sort((a, b) => mine.has(b.id) - mine.has(a.id));
    let html = list.length
      ? `<ul class="dp-list">${list.map((p) => row(p)).join("")}</ul>`
      : `<p class="muted">Not currently on any subscription service in the US.</p>`;
    if (wp.free.length) html += `<ul class="dp-list">${wp.free.map((p) => row(p, "free with ads")).join("")}</ul>`;
    $(".detail-providers", detailBody).innerHTML = html;
    if (wp.link) $(".jw-link", detailBody).innerHTML = ` · <a href="${esc(wp.link)}" target="_blank" rel="noopener">All options</a> · Availability data from JustWatch`;
    else $(".jw-link", detailBody).textContent = " · Availability data from JustWatch";
  }).catch((err) => {
    if (seq !== detail.seq) return;
    $(".detail-providers", detailBody).innerHTML = `<div class="state state-error"><p>${esc(err.message)}</p></div>`;
  });
}

function renderDetailActions() {
  const slot = $(".detail-actions", detailBody);
  if (!slot || !detail.key) return;
  const seen = Seen.has(detail.key);
  const wl = Watchlist.has(detail.key);
  slot.innerHTML = `
    <button type="button" class="btn small toggle" data-d="seen" aria-pressed="${seen}">${icon(seen ? "i-check" : "i-eye")}${seen ? "Seen" : "Mark as seen"}</button>
    <button type="button" class="btn small toggle" data-d="watchlist" aria-pressed="${wl}">${icon(wl ? "i-bookmark-fill" : "i-bookmark")}${wl ? "On watchlist" : "Watchlist"}</button>`;
}

detailDlg.addEventListener("click", (e) => {
  if (e.target === detailDlg) return detailDlg.close(); // backdrop
  const el = e.target.closest("[data-d]");
  if (!el) return;
  const a = el.dataset.d;
  if (a === "close") detailDlg.close();
  else if (a === "seen") toggleSeen(detail.key);
  else if (a === "watchlist") toggleWatchlist(detail.key);
  else if (a === "col") {
    detailDlg.close();
    const col = state.columns.get(Number(el.dataset.provider));
    if (col) scrollColumnIntoView(col);
  }
});
detailDlg.addEventListener("close", () => { detail.key = null; });

/* =====================================================================
 *  Service picker
 * ===================================================================== */

const svcDlg = $("#services");
let draft = [];

function logoImg(p, size = 28) {
  return p.logo
    ? `<img src="${api.img(p.logo, "w45")}" srcset="${api.img(p.logo, "w45")} 1x, ${api.img(p.logo, "w92")} 2x" width="${size}" height="${size}" alt="" loading="lazy">`
    : `<span class="logo-empty"></span>`;
}

function renderServices() {
  const sel = $("#svc-selected");
  $("#svc-count").textContent = `· ${draft.length}`;
  sel.innerHTML = draft.length ? draft.map((id, i) => {
    const p = state.providerById.get(id);
    return `<li class="svc-row" data-id="${id}">
      ${logoImg(p)}<span class="svc-name">${esc(niceName(p.name))}</span>
      <button type="button" class="icon-btn small" data-svc="up" aria-label="Move ${esc(niceName(p.name))} earlier" ${i === 0 ? "disabled" : ""}>${icon("i-up")}</button>
      <button type="button" class="icon-btn small" data-svc="down" aria-label="Move ${esc(niceName(p.name))} later" ${i === draft.length - 1 ? "disabled" : ""}>${icon("i-down")}</button>
      <button type="button" class="icon-btn small" data-svc="remove" aria-label="Remove ${esc(niceName(p.name))}">${icon("i-close")}</button>
    </li>`;
  }).join("") : `<li class="muted small svc-empty">No columns yet. Add a service below.</li>`;
  renderAllServices();
}

function renderAllServices() {
  const f = norm($("#svc-filter").value);
  const chosen = new Set(draft);
  const list = state.providers.filter((p) => !chosen.has(p.id) && (!f || norm(p.name).includes(f) || norm(niceName(p.name)).includes(f)));
  $("#svc-all").innerHTML = list.length
    ? list.map((p) => `<li><button type="button" class="svc-row svc-add" data-svc="add" data-id="${p.id}">${logoImg(p)}<span class="svc-name">${esc(niceName(p.name))}</span><span class="plus" aria-hidden="true">+</span></button></li>`).join("")
    : `<li class="muted small svc-empty">${f ? "No services match." : "All services added."}</li>`;
}

function openServices() {
  if (!state.providers.length) return;
  draft = currentServices();
  $("#svc-filter").value = "";
  renderServices();
  svcDlg.returnValue = "";
  svcDlg.showModal();
}

svcDlg.addEventListener("click", (e) => {
  if (e.target === svcDlg) return svcDlg.close("cancel");
  const b = e.target.closest("[data-svc]");
  if (!b) return;
  const id = Number(b.closest("[data-id]").dataset.id);
  const i = draft.indexOf(id);
  const a = b.dataset.svc;
  if (a === "add") draft.push(id);
  if (a === "remove") draft.splice(i, 1);
  if (a === "up" && i > 0) [draft[i - 1], draft[i]] = [draft[i], draft[i - 1]];
  if (a === "down" && i < draft.length - 1) [draft[i + 1], draft[i]] = [draft[i], draft[i + 1]];
  renderServices();
  // keep focus on the moved row's same control so keyboard reordering is fluid
  if (a === "up" || a === "down") $(`#svc-selected [data-id="${id}"] [data-svc="${a}"]`)?.focus();
});
$("#svc-filter").addEventListener("input", renderAllServices);
$("#svc-filter").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("#svc-all [data-svc=add]")?.click(); }
});
$("#svc-reset").addEventListener("click", () => { draft = defaultServices(); renderServices(); });
svcDlg.addEventListener("close", () => {
  if (svcDlg.returnValue !== "save") return;
  Prefs.set("services", [...draft]);
  syncColumns();
  applyHighlight();
});
$("#open-services").addEventListener("click", openServices);

/* =====================================================================
 *  Global controls
 * ===================================================================== */

function renderTypeToggle() {
  for (const b of $$(".seg [data-type]")) b.setAttribute("aria-checked", String(b.dataset.type === state.type));
  searchInput.placeholder = `Search ${state.type === "movie" ? "movies" : "TV shows"} on all services`;
}

function renderGenres() {
  const sel = $("#genre");
  const list = [...state.genreNames[state.type]].sort((a, b) => a[1].localeCompare(b[1]));
  sel.innerHTML = `<option value="">All genres</option>` + list.map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join("");
  if (state.genre && !state.genreNames[state.type].has(Number(state.genre))) state.genre = "";
  sel.value = state.genre;
}

$(".seg").addEventListener("click", (e) => {
  const t = e.target.closest("[data-type]")?.dataset.type;
  if (!t || t === state.type) return;
  state.type = t;
  state.genre = Prefs.get("genre")[t] || "";
  Prefs.set("type", t);
  renderTypeToggle();
  renderGenres();
  resetAll();
  if (searchInput.value.trim().length >= 2) remoteSearch(searchInput.value);
});
$(".seg").addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const next = state.type === "movie" ? "tv" : "movie";
  $(`.seg [data-type=${next}]`).click();
  $(`.seg [data-type=${next}]`).focus();
});

$("#genre").addEventListener("change", (e) => {
  state.genre = e.target.value;
  Prefs.set("genre", { ...Prefs.get("genre"), [state.type]: state.genre });
  resetAll();
});

const hideSeenBox = $("#hide-seen");
hideSeenBox.checked = state.hideSeen;
board.classList.toggle("hide-seen", state.hideSeen);
hideSeenBox.addEventListener("change", () => {
  state.hideSeen = hideSeenBox.checked;
  Prefs.set("hideSeen", state.hideSeen);
  board.classList.toggle("hide-seen", state.hideSeen);
  for (const col of state.columns.values()) { col.emptyStreak = 0; col.afterVisibilityChange(); }
});

/* ---------- theme ---------- */

const THEMES = ["auto", "light", "dark"];
function applyTheme() {
  const t = Prefs.get("theme");
  document.documentElement.dataset.theme = t;
  const b = $("#theme");
  b.setAttribute("aria-label", `Theme: ${t}`);
  b.title = `Theme: ${t}`;
  $("use", b).setAttribute("href", t === "light" ? "#i-sun" : t === "dark" ? "#i-moon" : "#i-auto");
}
$("#theme").addEventListener("click", () => {
  const t = Prefs.get("theme");
  Prefs.set("theme", THEMES[(THEMES.indexOf(t) + 1) % THEMES.length]);
  applyTheme();
});

/* ---------- toast ---------- */

const toastEl = $("#toast");
let toastTimer;
function toast(msg, { action, onAction, ms = 4000 } = {}) {
  toastEl.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button" class="link">${esc(action)}</button>` : ""}`;
  toastEl.hidden = false;
  if (action) $("button", toastEl).onclick = () => { onAction(); toastEl.hidden = true; };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, ms);
}
api.events.addEventListener("ratelimit", (e) => {
  toast(`TMDB rate limit reached. Retrying in ${Math.ceil(e.detail.delay / 1000)}s…`, { ms: e.detail.delay + 1500 });
});

/* =====================================================================
 *  Setup (no key / bad key)
 * ===================================================================== */

const setup = $("#setup");
function showSetup(message) {
  boardMessage("");
  board.hidden = true;
  setup.hidden = false;
  document.body.classList.add("needs-setup");
  const err = $("#setup-error");
  err.hidden = !message;
  err.textContent = message
    ? `${message}${api.keyIsFromConfig() ? " The key in config.js may be wrong or revoked; you can paste your own here." : ""}`
    : "";
  $("#setup-key").focus();
}
function hideSetup() {
  setup.hidden = true;
  board.hidden = false;
  document.body.classList.remove("needs-setup");
}

$("#setup-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const key = $("#setup-key").value.trim();
  if (!key) return;
  const btn = $("#setup-form button");
  btn.disabled = true;
  btn.textContent = "Checking…";
  const previous = api.hasLocalKey() ? api.getKey() : "";
  api.setLocalKey(key);
  try {
    await api.get("/authentication", {}, { cache: false });
    $("#setup-key").value = "";
    boot();
  } catch (err) {
    api.setLocalKey(previous);
    showSetup(err.kind === "auth" ? "TMDB didn't accept that key. Check you copied all of it." : err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Save & load";
  }
});

const changeKey = $("#change-key");
changeKey.addEventListener("click", () => {
  if (!confirm("Forget the TMDB key saved in this browser?")) return;
  api.setLocalKey("");
  boot();
});

/* =====================================================================
 *  Boot
 * ===================================================================== */

async function boot() {
  changeKey.hidden = !api.hasLocalKey();
  if (!api.getKey()) return showSetup();
  hideSetup();
  boardSkeleton();
  try {
    const [providers, mg, tg] = await Promise.all([api.providers(), api.genres("movie"), api.genres("tv")]);
    state.providers = providers;
    state.providerById = new Map(providers.map((p) => [p.id, p]));
    state.genreNames.movie = new Map(mg.map((g) => [g.id, g.name]));
    state.genreNames.tv = new Map(tg.map((g) => [g.id, g.name]));
  } catch (err) {
    if (err.kind === "auth") return showSetup(err.message);
    boardMessage(`<h2>Couldn't load services</h2><p>${esc(err.message)}</p>
      <button type="button" class="btn btn-primary" data-board="retry">Try again</button>`);
    return;
  }
  renderGenres();
  for (const col of state.columns.values()) col.destroy();
  state.columns.clear();
  board.innerHTML = "";
  syncColumns();
  applyHighlight();
}

applyTheme();
renderTypeToggle();
api.pruneCache(0, { expiredOnly: true });
boot();
