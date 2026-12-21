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
const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, "");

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
    if (recorder) recorder(step, Date.now() - t0, e.message);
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
    const err = new Error((data && data.error && data.error.message) || `Spotify-Fehler ${res.status}`);
    err.status = res.status;
    err.retryAfter = Number(res.headers.get("Retry-After")) || 2;
    throw err;
  }
  return data;
}

// step = Name für die Diagnose. Zu viele Anfragen (429): kurz warten, dann nochmals.
// Bei Netzfehlern nur wiederholen, was man gefahrlos zweimal schicken kann (also kein POST).
async function api(step, path, method = "GET", body) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await timed(step, () => apiOnce(path, method, body, method === "POST" ? 12000 : 4000));
    } catch (e) {
      if (attempt >= 2) throw e;
      if (e.status === 429 && e.retryAfter <= 10) await wait(e.retryAfter * 1000);
      else if (!e.network || method === "POST") throw e;
    }
  }
}

// ---------- Mix ----------
// Ein Mix ist einmalig: eine neue Playlist, die gleich nach dem Anlegen wieder aus der
// Bibliothek genommen wird. Es gibt sie weiterhin (Öffnen über den Link geht), aber sie
// verstopft die Bibliothek nicht. Und die Spotify-App erfährt nicht schon von der Playlist,
// solange sie noch leer ist.
// Wer einen Mix behalten will, speichert ihn in Spotify selbst.

const libraryPath = (id) => `/me/library?uris=${encodeURIComponent(`spotify:playlist:${id}`)}`;

// Mixe, die noch aus der Bibliothek müssen (aus früheren Versionen oder weil es nicht geklappt hat)
function pendingMixes() {
  const ids = JSON.parse(localStorage.getItem("mix_ids") || "[]");
  const old = localStorage.getItem("mix_playlist_id");
  return old && !ids.includes(old) ? [old, ...ids] : ids;
}

function savePending(ids) {
  localStorage.setItem("mix_ids", JSON.stringify(ids));
  localStorage.removeItem("mix_playlist_id");
}

const forget = (id) => savePending(pendingMixes().filter((x) => x !== id));

// Beim Öffnen der App: Verbindung und Anmeldung auffrischen und alte Mixe aufräumen.
// Umbenannte Mixe bleiben, die wollte jemand behalten.
export async function warmUp(names) {
  await api("Verbindung aufwärmen", "/me/playlists?limit=1");
  for (const id of pendingMixes()) {
    try {
      const pl = await api("Alten Mix prüfen", `/playlists/${id}?fields=name`);
      if (names.includes(pl.name)) await api("Alten Mix entfernen", libraryPath(id), "DELETE");
      forget(id);
    } catch (e) {
      if (e.status === 404) forget(id);
    }
  }
}

// Spotify braucht manchmal einen Moment. Erst weitermachen, wenn wirklich alle Songs drin sind.
async function waitUntilComplete(id, count) {
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt) await wait(400 * attempt);
    const page = await api("Songs zählen", `/playlists/${id}/items?limit=1`);
    if (page && page.total === count) return;
  }
  throw new Error("Spotify hat nicht alle Songs übernommen. Bitte nochmals versuchen.");
}

// Neuen Mix anlegen, füllen und prüfen. Gibt die Playlist-ID zurück.
// keepInLibrary und waitMs braucht nur der Test in diag.js.
export async function createMix(name, uris, { keepInLibrary = false, waitMs = 0 } = {}) {
  const { id } = await api("Playlist anlegen", "/me/playlists", "POST",
    { name, public: false, description: "Mit der App erstellt." });
  savePending([...pendingMixes(), id]); // falls etwas abbricht, räumt warmUp() später auf

  if (!keepInLibrary) await api("Aus Bibliothek nehmen", libraryPath(id), "DELETE");
  for (let i = 0; i < uris.length; i += 100) {
    await api(`Songs ab ${i + 1}`, `/playlists/${id}/items`, "POST", { uris: uris.slice(i, i + 100) });
  }
  await waitUntilComplete(id, uris.length);

  if (!keepInLibrary) forget(id);
  if (waitMs) await wait(waitMs);
  return id;
}
