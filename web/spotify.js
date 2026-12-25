// Login und Spotify-Aufrufe für die Web-App (läuft im Browser ihres Handys).
//
// Login-Verfahren: "Authorization Code mit PKCE". Das ist der von Spotify
// empfohlene Weg für Apps ohne eigenen Server: Es braucht nur die Client-ID,
// KEIN Client-Secret. Das Secret bleibt also nur auf deinem Mac.
//
// Die Login-Daten (Token) werden nur im Browser ihres Handys gespeichert.

const AUTH_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const API = "https://api.spotify.com/v1";
const SCOPES = "playlist-modify-private playlist-modify-public playlist-read-private";

const clientId = () => (window.APP_CONFIG || {}).clientId;
// Die Adresse der Web-App selbst. Genau diese muss im Dashboard als Redirect URI stehen.
// Auch sortieren.html meldet sich über diese Adresse an.
const redirectUri = () => location.origin + location.pathname.replace(/[^/]*$/, "");

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomString(length) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const values = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(values, (v) => chars[v % chars.length]).join("");
}

export function isLoggedIn() {
  const granted = (localStorage.getItem("granted_scope") || "").split(" ");
  return !!localStorage.getItem("refresh_token") &&
    SCOPES.split(" ").every((s) => granted.includes(s));
}

export function logout() {
  ["access_token", "refresh_token", "expires_at", "granted_scope"].forEach((k) =>
    localStorage.removeItem(k));
}

// Schritt 1: zu Spotify weiterleiten
export async function login() {
  if (!clientId()) throw new Error("Keine Client-ID (web/config.js fehlt).");
  const verifier = randomString(64);
  localStorage.setItem("pkce_verifier", verifier);
  const challenge = base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId(),
    scope: SCOPES,
    code_challenge_method: "S256",
    code_challenge: challenge,
    redirect_uri: redirectUri(),
  });
  location.href = `${AUTH_URL}?${params}`;
}

async function requestToken(body) {
  const res = await fetchWithTimeout(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId(), ...body }),
  });
  const data = await res.json();
  if (!res.ok && body.grant_type === "refresh_token" && data.error === "invalid_grant") {
    logout(); // Zugriff abgelaufen oder entzogen: beim nächsten Tippen neu anmelden
    throw new Error("Die Anmeldung ist abgelaufen. Tippe nochmals, um dich neu anzumelden.");
  }
  if (!res.ok) throw new Error(data.error_description || data.error || "Login fehlgeschlagen");
  localStorage.setItem("access_token", data.access_token);
  localStorage.setItem("expires_at", String(Date.now() + (data.expires_in - 60) * 1000));
  if (data.refresh_token) localStorage.setItem("refresh_token", data.refresh_token);
  if (data.scope) localStorage.setItem("granted_scope", data.scope);
}

// Schritt 2: Spotify schickt sie mit ?code=... zurück. Diesen Code gegen ein Token tauschen.
export async function handleRedirect() {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  const error = params.get("error");
  if (!code && !error) return;
  history.replaceState(null, "", redirectUri()); // Adresse wieder aufräumen
  if (error) throw new Error("Login abgebrochen");
  await requestToken({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(),
    code_verifier: localStorage.getItem("pkce_verifier"),
  });
  localStorage.removeItem("pkce_verifier");
}

// Nur eine Erneuerung gleichzeitig: Spotify tauscht dabei das Refresh-Token aus,
// zwei parallele Anfragen würden sich gegenseitig ungültig machen.
let refreshing = null;

async function accessToken() {
  if (Date.now() > Number(localStorage.getItem("expires_at") || 0)) {
    refreshing ||= timed("Anmeldung erneuern", () =>
      requestToken({ grant_type: "refresh_token", refresh_token: localStorage.getItem("refresh_token") }))
      .finally(() => { refreshing = null; });
    await refreshing;
  }
  return localStorage.getItem("access_token");
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Zeitmessung für die Diagnose: recorder bekommt (Schritt, Dauer in ms, Ergebnis)
let recorder = null;
export const setRecorder = (fn) => { recorder = fn; };

async function timed(step, run) {
  const t0 = Date.now();
  try {
    const result = await run();
    if (recorder) recorder(step, Date.now() - t0, "ok");
    return result;
  } catch (e) {
    if (recorder) recorder(step, Date.now() - t0, e.detail || e.message);
    throw e;
  }
}

// Kommt man auf dem iPhone in die App zurück, kann die erste Anfrage auf einer toten
// Verbindung hängen bleiben. Darum hat jede Anfrage eine Zeitgrenze.
async function fetchWithTimeout(url, options, ms = 12000) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: abort.signal });
  } catch (e) {
    const err = new Error(e.name === "AbortError" ? "Spotify antwortet nicht. Bitte nochmals versuchen."
      : "Keine Verbindung zu Spotify. Bitte nochmals versuchen.");
    err.network = true;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function apiOnce(path, method, body, ms) {
  const res = await fetchWithTimeout(API + path, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }, ms);
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = (data && data.error && data.error.message) || "";
    const err = new Error(res.status >= 500 ? `Spotify hat gerade eine Störung (Fehler ${res.status}). Bitte gleich nochmals versuchen.`
      : detail || `Spotify-Fehler ${res.status}`);
    err.detail = `${res.status} ${detail}`; // für die Diagnose
    err.status = res.status;
    err.retryAfter = Number(res.headers.get("Retry-After")) || 2;
    throw err;
  }
  return data;
}

// step = Name für die Diagnose. Zu viele Anfragen (429) oder Störung bei Spotify (5xx): kurz
// warten, dann nochmals. Ein POST könnte trotz Fehler angekommen sein, darum wird er nur bei
// 429 wiederholt, ausser der Aufrufer sagt mit repeatPost, dass doppelt nicht schadet.
async function api(step, path, method = "GET", body, { tries = 3, repeatPost = false } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await timed(step, () => apiOnce(path, method, body, method === "POST" ? 12000 : 4000));
    } catch (e) {
      if (attempt >= tries - 1) throw e;
      if (e.status === 429 && e.retryAfter <= 10) await wait(e.retryAfter * 1000);
      else if (e.status >= 500 && (method !== "POST" || repeatPost)) await wait(500 + 1000 * attempt);
      else if (!e.network || method === "POST") throw e;
    }
  }
}

// ---------- Sortieren (sortieren.js) ----------

// Alle Songs einer eigenen Playlist, ohne Podcasts, lokale Dateien und doppelte
export async function playlistSongs(id) {
  const found = new Map();
  for (let offset = 0; ; offset += 50) {
    const page = await api("Playlist lesen", `/playlists/${id}/items?limit=50&offset=${offset}`);
    for (const entry of page.items) {
      const s = entry.item || entry.track;
      if (!s || s.type !== "track" || s.is_local || entry.is_local) continue;
      found.set(s.uri, { uri: s.uri, title: s.name, artist: s.artists.map((a) => a.name).join(", ") });
    }
    if (!page.next) return [...found.values()];
  }
}

export const addToPlaylist = (id, uri) =>
  api("Song hinzufügen", `/playlists/${id}/items`, "POST", { uris: [uri] });

export const removeFromPlaylist = (id, uri) =>
  api("Song entfernen", `/playlists/${id}/items`, "DELETE", { items: [{ uri }] });

// ---------- Mix ----------
// Ein Mix ist einmalig: Jedes Mal entsteht eine neue Playlist. Der vorherige Mix wird aus der
// Bibliothek genommen, darum liegt dort höchstens der aktuelle.
// WICHTIG: Eine Playlist erst aus der Bibliothek nehmen, wenn sie fertig ist. Sonst lehnt
// Spotify das Hinzufügen der Songs ab ("An unexpected error occurred", 22.12. auf dem iPhone).

const libraryPath = (id) => `/me/library?uris=${encodeURIComponent(`spotify:playlist:${id}`)}`;

// Mixe, die diese App angelegt hat und die noch in der Bibliothek liegen
function ownMixes() {
  const ids = JSON.parse(localStorage.getItem("mix_ids") || "[]");
  const old = localStorage.getItem("mix_playlist_id"); // aus früheren Versionen
  return old && !ids.includes(old) ? [old, ...ids] : ids;
}

function saveMixes(ids) {
  localStorage.setItem("mix_ids", JSON.stringify(ids));
  localStorage.removeItem("mix_playlist_id");
}

let building = false; // solange ein Mix entsteht, fasst warmUp() die Bibliothek nicht an

// Frühere Mixe aus der Bibliothek nehmen, ausser keepId. Umbenannte bleiben, die wollte
// jemand behalten. Klappt etwas nicht, kommt es beim nächsten Mal wieder dran.
async function removeOldMixes(names, keepId, stop = () => false) {
  for (const id of ownMixes()) {
    if (id === keepId) continue;
    try {
      const pl = await api("Alten Mix prüfen", `/playlists/${id}?fields=name`, "GET", undefined, { tries: 1 });
      if (stop()) return;
      if (names.includes(pl.name)) await api("Alten Mix entfernen", libraryPath(id), "DELETE", undefined, { tries: 1 });
    } catch (e) {
      if (e.status !== 404) continue;
    }
    saveMixes(ownMixes().filter((x) => x !== id));
  }
}

// Beim Öffnen der App: Verbindung und Anmeldung auffrischen und alte Mixe aufräumen.
export async function warmUp(names, keepId) {
  const recent = await api("Verbindung aufwärmen", "/me/playlists?limit=10");
  // Leere Reste, die entstehen, wenn Spotify beim Anlegen einen Fehler meldet und die Playlist trotzdem macht
  for (const pl of (recent && recent.items) || []) {
    if (building || preparing) return;
    const songs = pl && (pl.items || pl.tracks);
    // Eigene Mixe nie nach dieser Zahl beurteilen: Sie kann bei Spotify noch nachhinken
    const known = pl && (ownMixes().includes(pl.id) || pl.id === (spare() || {}).id);
    if (songs && !known && songs.total === 0 && [...names, SPARE_NAME].includes(pl.name)) {
      await api("Leeren Mix entfernen", libraryPath(pl.id), "DELETE", undefined, { tries: 1 }).catch(() => {});
    }
  }
  if (!building) await removeOldMixes(names, keepId, () => building);
  if (!building) prepareNext();
}

async function songCount(id) {
  const page = await api("Songs zählen", `/playlists/${id}/items?limit=1`);
  return page ? page.total : 0;
}

// Songs anhängen. Meldet Spotify einen Fehler, zuerst nachzählen, ob sie trotzdem angekommen
// sind. Sonst wären sie nach dem Wiederholen doppelt drin.
async function addSongs(id, uris, start) {
  const chunk = uris.slice(start, start + 100);
  for (let attempt = 0; ; attempt++) {
    try {
      return await api(`Songs ab ${start + 1}`, `/playlists/${id}/items`, "POST", { uris: chunk });
    } catch (e) {
      // 404: Spotify kennt die eben angelegte Playlist noch nicht überall
      if (attempt >= 2 || !(e.network || e.status >= 500 || e.status === 404)) throw e;
      await wait(700 + 1000 * attempt);
      const count = await songCount(id).catch(() => null);
      if (count === start + chunk.length) return null;
      if (count !== start && count !== null) throw e; // unklarer Stand: lieber abbrechen als doppelte Songs
      if (count === null && e.status !== 404) throw e;
    }
  }
}

// Spotify braucht manchmal einen Moment. Erst weitermachen, wenn wirklich alle Songs drin sind.
async function waitUntilComplete(id, count) {
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt) await wait(400 * attempt);
    if (await songCount(id) === count) return;
  }
  throw new Error("Spotify hat nicht alle Songs übernommen. Bitte nochmals versuchen.");
}

// Eine ganz neue Playlist kennt die Spotify-App manchmal noch nicht ("nicht verfügbar"), und
// dann hilft auch späteres Öffnen nicht mehr. Darum liegt für den nächsten Mix immer schon eine
// leere Playlist bereit, die Spotify längst kennt. Beim Tippen kommen nur noch die Songs hinein.
const SPARE_NAME = "Nächster Mix (von der App)";
const MIN_AGE_MS = 6000; // falls doch keine bereitlag
const SETTLE_MS = 1500;  // damit die Songs beim Öffnen schon da sind

async function newPlaylist(name) {
  const { id } = await api("Playlist anlegen", "/me/playlists", "POST",
    { name, public: false, description: "Mit der App erstellt." }, { repeatPost: true });
  return { id, t: Date.now() };
}

const spare = () => JSON.parse(localStorage.getItem("mix_spare") || "null");

let preparing = null;
function prepareNext() {
  if (preparing || spare()) return;
  preparing = newPlaylist(SPARE_NAME)
    .then((s) => localStorage.setItem("mix_spare", JSON.stringify(s)))
    .catch(() => {}) // dann eben beim nächsten Mal
    .finally(() => { preparing = null; });
}

async function fill(id, uris) {
  saveMixes([...ownMixes(), id]); // sofort merken, damit auch ein abgebrochener Mix später verschwindet
  for (let i = 0; i < uris.length; i += 100) await addSongs(id, uris, i);
  await waitUntilComplete(id, uris.length);
}

// Neuen Mix füllen und prüfen. Gibt die Playlist-ID zurück.
export async function createMix(name, uris, oldNames = [name]) {
  building = true;
  try {
    if (preparing) await preparing;
    const prepared = spare();
    localStorage.removeItem("mix_spare");
    let mix = prepared;
    if (prepared) {
      try {
        await api("Mix benennen", `/playlists/${mix.id}`, "PUT", { name });
        await fill(mix.id, uris);
      } catch (e) {
        mix = null; // z.B. inzwischen in Spotify gelöscht
      }
    }
    if (!mix) {
      mix = await newPlaylist(name);
      await fill(mix.id, uris);
    }
    // Die Pause fürs Aufräumen und Vorbereiten nutzen, aber nie länger darauf warten
    removeOldMixes(oldNames, mix.id).catch(() => {});
    prepareNext();
    await wait(Math.max(SETTLE_MS, MIN_AGE_MS - (Date.now() - mix.t)));
    if (recorder) recorder("Alter der Playlist beim Öffnen", Date.now() - mix.t, "ok");
    return mix.id;
  } finally {
    building = false;
    prepareNext(); // auch nach einem Fehler, damit der nächste Versuch nicht bei null beginnt
  }
}
