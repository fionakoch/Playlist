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
// Abspielen und Warteschlange brauchen die beiden "playback"-Rechte (und Spotify Premium).
// "streaming" + "user-read-email/private" braucht der Player, der direkt in der App spielt.
const SCOPES = "playlist-modify-private playlist-modify-public playlist-read-private " +
               "user-modify-playback-state user-read-playback-state " +
               "streaming user-read-email user-read-private";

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
  // Wer sich vor dem Abspielen-Update angemeldet hat, hat die neuen Rechte noch nicht.
  const granted = (localStorage.getItem("granted_scope") || "").split(" ");
  return !!localStorage.getItem("refresh_token") &&
    SCOPES.split(" ").every((s) => granted.includes(s));
}

export function logout() {
  ["access_token", "refresh_token", "expires_at", "mix_playlist_id", "granted_scope"].forEach((k) =>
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

export async function accessToken() {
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

// Ihre eigene "Mix"-Playlist finden oder einmalig anlegen.
async function mixPlaylistId(name) {
  const saved = localStorage.getItem("mix_playlist_id");
  if (saved) {
    try {
      await api(`/playlists/${saved}?fields=id`);
      return saved;
    } catch (e) {
      if (e.status !== 404) throw e; // gelöscht -> neu erstellen
    }
  }
  const pl = await api("/me/playlists", "POST", {
    name,
    public: false,
    description: "Wird von der App immer wieder neu gefüllt.",
  });
  localStorage.setItem("mix_playlist_id", pl.id);
  return pl.id;
}

// Mix-Playlist mit den gegebenen Songs füllen (max. 100 pro Anfrage). Gibt die Playlist-ID zurück.
export async function fillMix(name, uris) {
  const id = await mixPlaylistId(name);
  await api(`/playlists/${id}/items`, "PUT", { uris: uris.slice(0, 100) });
  for (let i = 100; i < uris.length; i += 100) {
    await api(`/playlists/${id}/items`, "POST", { uris: uris.slice(i, i + 100) });
  }
  return id;
}

// ---------- Abspielen und Warteschlange ----------
// Spotify spielt auf dem Gerät, auf dem die Spotify-App gerade läuft (Handy, Mac, Box).
// Läuft gerade nichts, nehmen wir das erste Gerät, das Spotify kennt. Gibt es keines,
// muss zuerst die Spotify-App geöffnet werden.

export class NoDeviceError extends Error {}

async function withDevice(run) {
  try {
    return await run("");
  } catch (e) {
    if (e.status !== 404) throw e; // 404 = kein aktives Gerät
  }
  const { devices } = await api("/me/player/devices");
  const device = (devices || []).find((d) => !d.is_restricted);
  if (!device) throw new NoDeviceError("Spotify ist auf keinem Gerät offen.");
  return run(`device_id=${encodeURIComponent(device.id)}`);
}

// Spielt den ersten Song und danach die übrigen (max. 100, so viel nimmt Spotify auf einmal).
// Mit deviceId spielt es genau dort (z.B. im Player in der App), sonst auf dem aktiven Gerät.
export async function play(uris, deviceId) {
  const body = { uris: uris.slice(0, 100) };
  if (!deviceId) return withDevice((q) => api(`/me/player/play${q ? "?" + q : ""}`, "PUT", body));
  const q = `device_id=${encodeURIComponent(deviceId)}`;
  try {
    return await api(`/me/player/play?${q}`, "PUT", body);
  } catch (e) {
    if (e.status !== 404) throw e;
    // Frisch gestarteter Player ist Spotify manchmal noch nicht bekannt: zuerst dorthin wechseln
    await api("/me/player", "PUT", { device_ids: [deviceId], play: false });
    return api(`/me/player/play?${q}`, "PUT", body);
  }
}

export function addToQueue(uri) {
  return withDevice((q) => api(`/me/player/queue?uri=${encodeURIComponent(uri)}${q ? "&" + q : ""}`, "POST"));
}

// ---------- Playlists lesen und ändern (nur eigene Playlists) ----------

const toSong = (t) => ({
  uri: t.uri,
  title: t.name,
  artist: (t.artists || []).map((a) => a.name).join(", "),
  image: ((t.album || {}).images || []).slice(-1).map((i) => i.url)[0], // kleinstes Cover
});

export async function playlistSongs(id) {
  const songs = [];
  let path = `/playlists/${id}/items?limit=50`;
  while (path) {
    const page = await api(path);
    for (const entry of page.items || []) {
      const t = entry.item || entry.track; // neues Feld "item", altes "track"
      if (t && t.type === "track" && t.uri) songs.push(toSong(t));
    }
    path = page.next ? page.next.replace(API, "") : null;
  }
  return songs;
}

export async function addSongs(id, uris) {
  for (let i = 0; i < uris.length; i += 100) {
    await api(`/playlists/${id}/items`, "POST", { uris: uris.slice(i, i + 100) });
  }
}

export async function removeSongs(id, uris) {
  for (let i = 0; i < uris.length; i += 100) {
    await api(`/playlists/${id}/items`, "DELETE", { items: uris.slice(i, i + 100).map((uri) => ({ uri })) });
  }
}

// Eigene Playlist mit diesem Namen finden (z.B. auf einem neuen Handy) oder neu anlegen.
export async function ownPlaylist(storageKey, name, description) {
  const saved = localStorage.getItem(storageKey);
  if (saved) {
    try {
      await api(`/playlists/${saved}?fields=id`);
      return saved;
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  const me = await api("/me");
  let path = "/me/playlists?limit=50";
  while (path) {
    const page = await api(path);
    const found = (page.items || []).find((p) => p && p.name === name && p.owner && p.owner.id === me.id);
    if (found) { localStorage.setItem(storageKey, found.id); return found.id; }
    path = page.next ? page.next.replace(API, "") : null;
  }
  const pl = await api("/me/playlists", "POST", { name, public: false, description });
  localStorage.setItem(storageKey, pl.id);
  return pl.id;
}

// ---------- Suche in ganz Spotify ----------
// Spotify gibt seit 2026 höchstens 10 Treffer pro Anfrage zurück, darum "Mehr laden" mit offset.
export async function search(query, offset = 0) {
  const params = new URLSearchParams({ q: query, type: "track", limit: "10", offset: String(offset) });
  const data = await api(`/search?${params}`);
  const tracks = data.tracks || { items: [], total: 0 };
  return { songs: tracks.items.filter(Boolean).map(toSong), more: !!tracks.next };
}

// ---------- Mini-Player ----------
export async function playerState() {
  return api("/me/player"); // null (204), wenn nichts läuft
}
export const pause = () => api("/me/player/pause", "PUT");
export const resume = () => withDevice((q) => api(`/me/player/play${q ? "?" + q : ""}`, "PUT"));
export const next = () => api("/me/player/next", "POST");
export const previous = () => api("/me/player/previous", "POST");
