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
  const res = await fetch(TOKEN_URL, {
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

async function accessToken() {
  if (Date.now() > Number(localStorage.getItem("expires_at") || 0)) {
    await requestToken({ grant_type: "refresh_token", refresh_token: localStorage.getItem("refresh_token") });
  }
  return localStorage.getItem("access_token");
}

async function api(path, method = "GET", body) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error((data && data.error && data.error.message) || `Spotify-Fehler ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------- Mix ----------
// Jeder Mix ist eine NEUE Playlist. Früher wurde immer dieselbe neu gefüllt, aber die
// Spotify-App merkt sich den Inhalt einer Playlist, die sie schon kennt, und zeigte darum
// manchmal zuerst noch den alten Mix. Eine neue Playlist kann sie noch nicht gespeichert haben.
// Der vorherige Mix wird danach aus der Bibliothek entfernt, damit es immer nur einen gibt.

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Mix-Playlists, die diese App angelegt hat (nur die darf sie wieder entfernen)
function ownMixes() {
  const ids = JSON.parse(localStorage.getItem("mix_ids") || "[]");
  const old = localStorage.getItem("mix_playlist_id"); // aus früheren Versionen
  return old && !ids.includes(old) ? [old, ...ids] : ids;
}

function saveMixes(ids) {
  localStorage.setItem("mix_ids", JSON.stringify(ids));
  localStorage.removeItem("mix_playlist_id");
}

async function removeOldMixes(name, keepId) {
  for (const id of ownMixes()) {
    if (id === keepId) continue;
    try {
      const pl = await api(`/playlists/${id}?fields=name`);
      // Umbenannt heisst: sie will ihn behalten. Dann nicht anrühren.
      if (pl.name === name) await api(`/me/library?uris=${encodeURIComponent(`spotify:playlist:${id}`)}`, "DELETE");
    } catch (e) {
      if (e.status !== 404) continue; // z.B. kein Netz: beim nächsten Mix nochmals versuchen
    }
    saveMixes(ownMixes().filter((x) => x !== id));
  }
}

// Spotify braucht manchmal einen Moment. Erst weitermachen, wenn wirklich alle Songs drin sind.
async function waitUntilComplete(id, uris) {
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt) await wait(400 * attempt);
    const page = await api(`/playlists/${id}/items?limit=1`);
    if (page && page.total === uris.length) return;
  }
  throw new Error("Spotify hat nicht alle Songs übernommen. Bitte nochmals versuchen.");
}

// Neuen Mix anlegen, füllen und prüfen. Gibt die Playlist-ID zurück.
export async function createMix(name, uris) {
  const pl = await api("/me/playlists", "POST", { name, public: false, description: "Mit der App erstellt." });
  saveMixes([...ownMixes(), pl.id]); // sofort merken, damit auch ein abgebrochener Mix später verschwindet
  for (let i = 0; i < uris.length; i += 100) {
    await api(`/playlists/${pl.id}/items`, "POST", { uris: uris.slice(i, i + 100) });
  }
  await waitUntilComplete(pl.id, uris);
  await removeOldMixes(name, pl.id);
  return pl.id;
}
