# Streamboard

See what's streaming on each of your services, side by side: one column per service, each with its own scroll and sort.

Static site: plain HTML, CSS and vanilla JS modules. No build step, no backend. Data comes from [TMDB](https://www.themoviedb.org/), and streaming availability comes from [JustWatch](https://www.justwatch.com/) via TMDB.

```
streamboard/
├── index.html      page shell, dialogs, attribution
├── config.js       ← your TMDB key goes here (PUBLIC)
├── css/styles.css  light/dark theme, desktop + phone layout
└── js/
    ├── api.js      TMDB client: request queue, 429 back-off, 24h localStorage cache
    ├── store.js    prefs, seen, watchlist (localStorage)
    └── app.js      columns, search, detail panel, service picker
```

## Setup

1. Get a free key: create a TMDB account, then go to **Settings → API** (<https://www.themoviedb.org/settings/api>).
2. Open `config.js` and paste either the **API Key** (v3, 32 characters) or the **API Read Access Token** (v4, starts with `eyJ`):
   ```js
   TMDB_API_KEY: "paste-it-here",
   ```
3. Serve the folder over HTTP. ES modules don't load from `file://`:
   ```sh
   python3 -m http.server 8000   # from the repo root, then open http://localhost:8000
   ```

If you leave `TMDB_API_KEY` empty, the app shows a setup screen where each visitor pastes their own key. That key is kept only in their browser's localStorage, and a key pasted there overrides the one in `config.js`.

### About the public API key

On a static site, any key you ship is readable by every visitor, in the page source and in network requests. There's no way to hide it without a server, and this project deliberately doesn't use one. The tradeoff is acceptable here because:

- The key only reads public catalog data. This app never creates a TMDB session, so the key can't touch anyone's account.
- The worst case is someone else using your quota. TMDB's limits are generous, the 24h cache keeps this app's own usage low, and you can regenerate the key in TMDB settings at any time.
- Never put a TMDB session ID, a password, or any other kind of secret in `config.js`.

If that's still too much exposure, leave the key blank and let each visitor bring their own.

## Deploying to GitHub Pages

The app sits at the repo root, and `.nojekyll` tells Pages to serve the files as-is.

1. Commit `config.js` with your key (or blank, see above) and push.
2. In the repo, go to **Settings → Pages → Build and deployment**: Source **Deploy from a branch**, branch `main`, folder `/ (root)`.
3. The app is then served at `https://<user>.github.io/streamboard/`.

All paths are relative, so it also works at a root domain or on any static host.

## Features

- **Columns per service.** Each has a sticky header with logo, name and title count, plus its own sort (popularity, rating, newest, A–Z). Sort is done server-side by TMDB, so infinite scroll stays correct, and it's remembered per column.
- **Infinite scroll** per column, with lazy-loaded posters (`w92`, `w185` on retina screens).
- **Choose my services.** Add, remove and reorder columns. The default set is Netflix, Max, Hulu, Disney+, Prime Video, Apple TV+, Paramount+ and Peacock. The defaults match on provider ID, with a name fallback in case TMDB renumbers a provider.
- **Movies / TV toggle** and **genre filter** (remembered separately for movies and TV).
- **Search.** Matching titles that are already loaded get highlighted in every column, and each column header shows a "N matches ↓" button that jumps to them. A dropdown also asks TMDB which subscription services carry each result, including titles not loaded yet. Your services are ringed, and clicking one jumps to its column. Press `/` to focus search.
- **Seen / Watchlist** buttons on every title and in the detail panel. "Hide seen" removes seen titles and keeps loading pages until the column fills.
- **Detail panel.** Synopsis, rating, genres, and every US subscription service carrying the title (plus free-with-ads services), with your own services highlighted.
- **States.** Skeletons while loading, per-column error with Retry, empty states, end-of-list, and an invalid-key screen. On HTTP 429 the whole request queue pauses and backs off (honouring `Retry-After` when it's readable), and a toast says it's retrying. On network errors or 5xx, stale cached data is served when available.
- **Dark mode** follows the system, with a manual auto/light/dark toggle.
- **Phone layout.** About 1.2 columns visible, with horizontal snap scrolling, a bottom-sheet detail panel and a compact toolbar.

## Attribution

The footer carries the TMDB logo and the required notice ("This product uses the TMDB API but is not endorsed or certified by TMDB."), plus "Streaming availability data provided by JustWatch". The detail panel repeats the JustWatch credit next to the availability list. Keep both if you fork this.

## Ideas for v2

- **Watchlist view.** A dedicated column or page for watchlisted titles, with their current services.
- **Import/export or sync** of seen/watchlist/prefs (a JSON file, or a GitHub Gist), so they follow you across devices.
- **Region picker.** The API layer already takes `REGION`, and the UI could expose it.
- **Search across all loaded pages and remotely per column.** Today the highlight only covers loaded titles. A per-column remote check (`with_watch_providers` + a title search) could find matches deeper in a list.
- **Leaving soon / new this week** columns or badges (TMDB doesn't expose leaving dates, so this needs another source).
- **Ad-tier awareness.** Treat "Netflix Standard with Ads" and similar as the same column, and merge Peacock Premium with Premium Plus.
- **Smarter de-duplication.** Optionally hide titles you already saw in a column to the left.
- **Virtualised lists** for very long sessions. Hundreds of rows per column are fine, but thousands start to cost memory.
- **Drag-to-reorder** columns directly on the board (the picker uses up/down buttons, which work everywhere).
- **Offline/PWA.** A service worker for the app shell and posters.
- **Tests.** Unit tests for the API/cache layer, and Playwright tests against a mocked TMDB (that's how this version was checked by hand).
