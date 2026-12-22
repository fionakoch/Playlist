// Diagnose: misst jeden Schritt vom Tippen bis zum Öffnen von Spotify. Alles bleibt auf dem
// Handy, bis jemand "Bericht kopieren" tippt. Der Bericht enthält keine Zugangsdaten.
import * as spotify from "./spotify.js";

const $ = (id) => document.getElementById(id);
const VERSION = "v14";

const load = (key, fallback) => JSON.parse(localStorage.getItem(key) || fallback);
let runs = load("diag_runs", "[]");
let current = null; // der laufende Eintrag
let t0 = 0;
const save = () => localStorage.setItem("diag_runs", JSON.stringify(runs.slice(-15)));

export function start(kind, songs) {
  t0 = Date.now();
  current = { v: VERSION, at: new Date().toISOString().slice(5, 19), kind, songs, steps: [] };
  runs.push(current);
  save();
}

// Hinweise wie das Aufwärmen laufen auch ohne Tippen und gehören zu keinem Lauf
spotify.setRecorder((step, ms, result) => {
  if (!current || current.opened !== undefined) return;
  current.steps.push([step, ms, result]);
  save();
});

export function opened() {
  current.opened = Date.now() - t0;
  save();
}

export function failed(message) {
  current.error = message;
  current.total = Date.now() - t0;
  current = null;
  save();
}

function report() {
  const lines = [`App ${VERSION}, ${navigator.userAgent}`,
    `Home-Bildschirm-App: ${matchMedia("(display-mode: standalone)").matches || !!navigator.standalone}`];
  for (const r of runs.slice(-15)) {
    lines.push("", `${r.at} | ${r.v || "v12"} | ${r.kind} | ${r.songs} Songs`);
    for (const [step, ms, result] of r.steps) lines.push(`  ${step}: ${ms} ms${result === "ok" ? "" : ` (${result})`}`);
    if (r.opened !== undefined) lines.push(`  Spotify geöffnet nach ${r.opened} ms`);
    if (r.left !== undefined) lines.push(`  App verlassen ${r.left} ms später`);
    if (r.error) lines.push(`  FEHLER nach ${r.total} ms: ${r.error}`);
    if (r.answer) lines.push(`  Gesehen: ${r.answer}`);
  }
  return lines.join("\n");
}

export function init() {
  const paint = () => { $("diagLog").value = report(); };
  $("diagOpen").addEventListener("click", () => { $("diag").hidden = false; paint(); });
  $("diagClose").addEventListener("click", () => { $("diag").hidden = true; });
  $("diagCopy").addEventListener("click", async () => {
    paint();
    try {
      await navigator.clipboard.writeText(report());
      $("diagCopy").textContent = "Kopiert";
    } catch (e) {
      $("diagLog").select(); // dann von Hand kopieren
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && current && current.opened !== undefined && current.left === undefined) {
      current.left = Date.now() - t0 - current.opened;
      save();
    }
    if (document.visibilityState === "visible" && !$("diag").hidden) paint();
  });
}
