// Die ganze App: Kategorien wählen (mit / ohne / ausser) und daraus einen Mix in Spotify machen.
import { filterSongs } from "./filter.js";
import * as spotify from "./spotify.js";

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

function setStatus(text, { error = false, link = null } = {}) {
  const el = $("status");
  el.textContent = text;
  el.className = "status" + (error ? " error" : "");
  el.hidden = !text;
  if (link) {
    const a = document.createElement("a");
    a.href = link;
    a.textContent = "Mix öffnen";
    el.append(" ", a);
  }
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

async function createMix() {
  if (busy) return;
  busy = true;
  render();
  try {
    if (!spotify.isLoggedIn()) {
      sessionStorage.setItem("after_login", "1");
      setStatus("Einmalig bei Spotify anmelden ...");
      await spotify.login(); // verlässt die Seite und kommt zurück
      return;
    }
    setStatus("Mix wird erstellt ...");
    const uris = filterSongs(data.songs, currentRule()).map((s) => s.uri);
    const id = await spotify.createMix(`${data.prefix}Mix`, shuffleOn() ? shuffled(uris) : uris);
    const link = `spotify:playlist:${id}`;
    setStatus("Fertig! Spotify geht nicht auf?", { link });
    location.href = link;
  } catch (e) {
    setStatus("Hat nicht geklappt: " + e.message, { error: true });
  } finally {
    busy = false;
    render();
  }
}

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

async function main() {
  // Alte Adressen aus früheren Versionen (z.B. #/liste/...) aufräumen
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  watchForUpdates();
  try {
    await spotify.handleRedirect();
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
  $("logout").addEventListener("click", () => { spotify.logout(); location.reload(); });
  render();
}

main();
