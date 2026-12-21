// Player direkt in der App (Spotify "Web Playback SDK").
//
// Die App wird damit selbst zu einem Spotify-Gerät, so wie ein Lautsprecher.
// Braucht Spotify Premium. Auf dem iPhone muss der erste Song mit einem Tippen
// gestartet werden (Regel von Apple), darum wird der Player erst beim ersten
// Tippen erstellt. Klappt es nicht (z.B. Browser ohne Unterstützung), spielt
// die App wie bisher über die Spotify-App.

import { accessToken } from "./spotify.js";

const SDK_URL = "https://sdk.scdn.co/spotify-player.js";

let sdkReady = null;      // Promise: SDK-Skript geladen
let player = null;        // Spotify.Player
let deviceId = null;      // gesetzt, sobald der Player bereit ist
let failed = "";          // Grund, falls der Player hier nicht geht
let readyWaiters = [];
const listeners = new Set();

export const onState = (fn) => listeners.add(fn);
export const id = () => deviceId;
export const failure = () => failed;

// "app" = in der App abspielen (Standard), "spotify" = immer über die Spotify-App
export const target = () => localStorage.getItem("play_target") || "app";
export const setTarget = (t) => localStorage.setItem("play_target", t);

// Skript früh laden, damit beim ersten Tippen alles bereit ist.
export function preload() {
  if (sdkReady) return sdkReady;
  sdkReady = new Promise((resolve, reject) => {
    if (window.Spotify) return resolve();
    window.onSpotifyWebPlaybackSDKReady = resolve;
    const s = document.createElement("script");
    s.src = SDK_URL;
    s.async = true;
    s.onerror = () => reject(new Error("Player konnte nicht geladen werden"));
    document.head.appendChild(s);
  });
  sdkReady.catch((e) => { failed = e.message; });
  return sdkReady;
}

function settle(ok) {
  readyWaiters.forEach((w) => w(ok));
  readyWaiters = [];
}

// Muss direkt im Tipp-Handler aufgerufen werden (wegen iPhone-Autoplay-Regel).
// Gibt ein Promise zurück: die Geräte-ID des Players, oder null, wenn er hier nicht geht.
export function ensure(timeoutMs = 6000) {
  if (failed || target() !== "app") return Promise.resolve(null);
  if (deviceId) {
    player.activateElement && player.activateElement();
    return Promise.resolve(deviceId);
  }
  if (!window.Spotify) return Promise.resolve(null); // Skript noch nicht da: diesmal über Spotify-App
  if (!player) {
    player = new window.Spotify.Player({
      name: document.title || "Web-App",
      getOAuthToken: (cb) => accessToken().then(cb),
      volume: 1,
    });
    player.addListener("ready", ({ device_id }) => { deviceId = device_id; settle(true); });
    player.addListener("not_ready", () => { deviceId = null; });
    const fail = (why) => ({ message }) => {
      failed = `${why}: ${message}`;
      deviceId = null;
      settle(false);
    };
    player.addListener("initialization_error", fail("Browser wird nicht unterstützt"));
    player.addListener("authentication_error", fail("Anmeldung"));
    player.addListener("account_error", fail("Premium nötig"));
    player.addListener("player_state_changed", (s) => emit(s));
    // iPhone: Audio im selben Tippen freischalten
    if (player.activateElement) player.activateElement();
    player.connect().then((ok) => { if (!ok) { failed = "Verbindung abgelehnt"; settle(false); } });
  } else if (player.activateElement) {
    player.activateElement();
  }
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), timeoutMs);
    readyWaiters.push((ok) => { clearTimeout(t); resolve(ok ? deviceId : null); });
  });
}

// Status in dieselbe Form bringen wie GET /me/player, damit die Anzeige beides kann.
function emit(s) {
  if (!s) { listeners.forEach((fn) => fn(null)); return; }
  const t = s.track_window && s.track_window.current_track;
  const state = t ? {
    inApp: true,
    is_playing: !s.paused,
    progress_ms: s.position,
    duration_ms: s.duration,
    at: Date.now(),
    item: { uri: t.uri, name: t.name, artists: t.artists, album: t.album },
    device: { name: "Diese App" },
  } : null;
  listeners.forEach((fn) => fn(state));
}

export const active = () => !!deviceId;
export const toggle = () => player.togglePlay();
export const next = () => player.nextTrack();
export const previous = () => player.previousTrack();
export const seek = (ms) => player.seek(ms);
