/* =====================================================================
 *  STREAMBOARD CONFIG
 *  ---------------------------------------------------------------------
 *  ⚠  EVERYTHING IN THIS FILE IS PUBLIC.
 *  This is a static site: whatever you put here is downloaded by every
 *  visitor and is visible in the page source and in network requests.
 *
 *  Paste your TMDB credential below. Either form works:
 *    • the v3 "API Key"                 (32 hex chars)
 *    • the v4 "API Read Access Token"   (long string starting "eyJ")
 *  Both are read-only for the endpoints this app uses. Never put a TMDB
 *  session ID, account password, or any other secret in this file.
 *
 *  Leave it empty ("") if you'd rather not publish a key: each visitor
 *  will then be asked to paste their own, which is kept only in their
 *  browser's localStorage.
 *
 *  Get a key: https://www.themoviedb.org/settings/api
 * ===================================================================== */

export const CONFIG = {
  TMDB_API_KEY: "",

  // Watch-provider availability is per country. The app is built for US.
  REGION: "US",
  LANGUAGE: "en-US",

  // How long API responses are reused from localStorage before refetching.
  CACHE_TTL_HOURS: 24,
};
