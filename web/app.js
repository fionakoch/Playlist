// Die ganze App: Kategorien wählen (mit / ohne / ausser) und daraus einen Mix in Spotify machen.
import { filterSongs } from "./filter.js";
import * as spotify from "./spotify.js";
import * as diag from "./diag.js";

const $ = (id) => document.getElementById(id);

let data = null;
let busy = false;
// Pro Kategorie "in", "out" oder nichts, und pro "out"-Kategorie die Ausnahmen
let state = JSON.parse(localStorage.getItem("filter_state") || '{"modes":{},"unless":{}}');

function currentRule() {
  const include = [], exclude = [];
  for (const c of data.categories) {
    const mode = state.modes[c.name];
    if (mode === "in") include.push(c.name);
    if (mode === "out") exclude.push({ tag: c.name, unless: state.unless[c.name] || [] });
  }
  return { include, exclude };
}

// Die Auswahl in Worten, z.B. "Alles, ohne hip-hop (ausser 🐐)"
function describe(rule) {
  const out = rule.exclude.map((e) => e.tag + (e.unless.length ? ` (ausser ${e.unless.join(", ")})` : ""));
  return (rule.include.join(", ") || "Alles") + (out.length ? `, ohne ${out.join(", ")}` : "");
}

function setStatus(text, { error = false } = {}) {
  const el = $("status");
  el.textContent = text;
  el.className = "status" + (error ? " error" : "");
  el.hidden = !text;
}

function changed() {
  localStorage.setItem("filter_state", JSON.stringify(state));
  if (!busy) setStatus("");
  render();
}

function chip(name, cls, onClick) {
  const b = document.createElement("button");
  b.className = `chip ${cls}`;
  b.textContent = name;
  b.addEventListener("click", onClick);
  return b;
}

function render() {
  $("chips").replaceChildren(...data.categories.map((c) => {
    const mode = state.modes[c.name];
    const b = chip(c.name, mode || "", () => {
      // egal -> mit -> ohne -> egal
      if (!mode) state.modes[c.name] = "in";
      else if (mode === "in") state.modes[c.name] = "out";
      else delete state.modes[c.name];
      changed();
    });
    b.setAttribute("aria-label", `${c.name}: ${mode === "in" ? "mit" : mode === "out" ? "ohne" : "egal"}`);
    return b;
  }));

  // Für jede "ohne"-Kategorie: Ausnahmen wählen
  $("exceptions").replaceChildren(...data.categories.filter((c) => state.modes[c.name] === "out").map((c) => {
    const unless = state.unless[c.name] || [];
    const box = document.createElement("div");
    box.className = "exception";
    const p = document.createElement("p");
    const b = document.createElement("b");
    b.textContent = c.name;
    p.append("Ohne ", b, ", ausser der Song ist auch in:");
    const row = document.createElement("div");
    row.className = "chips";
    row.append(...data.categories.filter((o) => o.name !== c.name).map((o) => {
      const on = unless.includes(o.name);
      const x = chip(o.name, on ? "unless" : "", () => {
        state.unless[c.name] = on ? unless.filter((n) => n !== o.name) : [...unless, o.name];
        changed();
      });
      x.setAttribute("aria-pressed", String(on));
      return x;
    }));
    box.append(p, row);
    return box;
  }));

  const rule = currentRule();
  const n = filterSongs(data.songs, rule).length;
  $("count").textContent = `${n} ${n === 1 ? "Song" : "Songs"}`;
  $("rule").textContent = describe(rule);
  $("create").disabled = busy || n === 0;
  $("create").textContent = busy ? "Einen Moment ..." : readyMix() ? "Mix nochmals öffnen" : "Mix in Spotify öffnen";
  $("again").hidden = busy || !readyMix();
  $("reset").hidden = !Object.keys(state.modes).length;
  $("shuffle").setAttribute("aria-pressed", String(shuffleOn()));
  $("logout").hidden = !spotify.isLoggedIn();
}

const shuffleOn = () => localStorage.getItem("shuffle") === "1";

function shuffled(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const mixUris = () => {
  const uris = filterSongs(data.songs, currentRule()).map((s) => s.uri);
  return shuffleOn() ? shuffled(uris) : uris;
};

// Der zuletzt erstellte Mix. Solange die Auswahl gleich bleibt, öffnet der Knopf wieder genau
// diesen, statt nochmals von vorne anzufangen.
const mixKey = () => JSON.stringify([currentRule(), shuffleOn(), data.generated]);
function readyMix() {
  const m = JSON.parse(localStorage.getItem("ready_mix") || "null");
  return m && m.key === mixKey() && Date.now() - m.t < 30 * 60 * 1000 ? m : null;
}

function openInSpotify(id) {
  diag.opened();
  location.href = `spotify:playlist:${id}`;
}

function needLogin() {
  if (spotify.isLoggedIn()) return false;
  sessionStorage.setItem("after_login", "1");
  setStatus("Einmalig bei Spotify anmelden ...");
  spotify.login().catch((e) => setStatus(e.message, { error: true })); // verlässt die Seite und kommt zurück
  return true;
}

async function createMix() {
  if (busy || needLogin()) return;
  const ready = readyMix();
  if (ready) {
    diag.start("nochmals geöffnet", 0);
    openInSpotify(ready.id);
    return;
  }
  busy = true;
  setStatus("Mix wird erstellt ...");
  render();
  const key = mixKey(), uris = mixUris();
  diag.start("normal", uris.length);
  try {
    const id = await spotify.createMix(`${data.prefix}Mix`, uris, mixNames());
    localStorage.setItem("ready_mix", JSON.stringify({ id, key, t: Date.now() }));
    setStatus("Fertig! Zeigt Spotify den Mix nicht an, mach unten einen neuen.");
    openInSpotify(id);
  } catch (e) {
    diag.failed(e.message);
    setStatus("Hat nicht geklappt: " + e.message, { error: true });
  } finally {
    busy = false;
    render();
  }
}

// Beim Öffnen und bei jeder Rückkehr: Anmeldung und Verbindung auffrischen, bevor jemand tippt.
let lastWarmUp = 0;
function warmUp() {
  if (busy || !spotify.isLoggedIn() || Date.now() - lastWarmUp < 20000) return;
  lastWarmUp = Date.now();
  const m = readyMix(); // den kann man noch einmal öffnen
  spotify.warmUp(mixNames(), m && m.id).catch(() => {}).finally(render);
}

// Diese Namen darf die App aufräumen ("Mix-Test" stammt aus der früheren Diagnose)
const mixNames = () => [`${data.prefix}Mix`, ...[1, 2, 3, 4, 5, 6].map((i) => `Mix-Test ${i}`)];

// Updates: beim Öffnen und bei jeder Rückkehr in die App nach einer neuen Version fragen.
// Ist eine da, lädt die Seite einmal neu (aber nicht, während ein Mix entsteht).
function watchForUpdates() {
  if (!("serviceWorker" in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register("sw.js").then((reg) => {
    reg.update();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") reg.update();
    });
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController && !reloaded && !busy) { reloaded = true; location.reload(); }
  });
}

// Die App bleibt auf dem Handy oft tagelang im Hintergrund offen. Beim Zurückkommen
// nachsehen, ob es neue Songs gibt (songs.json wird jede Woche automatisch erneuert).
async function reloadIfNewSongs() {
  try {
    const fresh = await (await fetch("songs.json", { cache: "no-cache" })).json();
    if (fresh.generated !== data.generated && !busy) location.reload();
  } catch (e) { /* offline: mit dem alten Stand weitermachen */ }
}

async function main() {
  // Alte Adressen aus früheren Versionen (z.B. #/liste/...) aufräumen
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  watchForUpdates();
  try {
    await spotify.handleRedirect();
    if (sessionStorage.getItem("after_login") === "sortieren" && spotify.isLoggedIn()) {
      sessionStorage.removeItem("after_login");
      location.replace("sortieren.html");
      return;
    }
    if (sessionStorage.getItem("after_login") && spotify.isLoggedIn()) {
      setStatus("Angemeldet. Tippe jetzt nochmals auf den Knopf.");
    }
  } catch (e) {
    setStatus(e.message, { error: true });
  }
  sessionStorage.removeItem("after_login");

  try {
    data = await (await fetch("songs.json", { cache: "no-cache" })).json();
  } catch (e) {
    $("create").disabled = true;
    setStatus("Die Songs konnten nicht geladen werden. Hast du Internet?", { error: true });
    return;
  }

  // Kategorien, die es nicht mehr gibt, aus der gespeicherten Auswahl entfernen
  const names = new Set(data.categories.map((c) => c.name));
  for (const k of Object.keys(state.modes)) if (!names.has(k)) delete state.modes[k];
  for (const k of Object.keys(state.unless)) state.unless[k] = state.unless[k].filter((n) => names.has(n));

  const owner = (data.prefix || "").replace(/[\s–-]+$/, "");
  $("subtitle").textContent = (owner ? `${owner} · ` : "") + `${data.songs.length} Songs`;
  $("create").addEventListener("click", createMix);
  $("reset").addEventListener("click", () => { state = { modes: {}, unless: {} }; changed(); });
  $("shuffle").addEventListener("click", () => {
    localStorage.setItem("shuffle", shuffleOn() ? "0" : "1");
    changed();
  });
  $("again").addEventListener("click", () => { localStorage.removeItem("ready_mix"); createMix(); });
  diag.init();
  $("logout").addEventListener("click", () => { spotify.logout(); location.reload(); });
  render();
  warmUp();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { render(); warmUp(); reloadIfNewSongs(); }
  });
}

main();
