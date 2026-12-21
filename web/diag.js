// Diagnose: misst jeden Schritt vom Tippen bis zum Öffnen von Spotify und testet auf dem
// echten Handy, welche Art, einen Mix zu öffnen, zuverlässig ist. Alles bleibt auf dem Handy,
// bis jemand "Bericht kopieren" tippt. Der Bericht enthält keine Zugangsdaten.
import * as spotify from "./spotify.js";

const $ = (id) => document.getElementById(id);
const VERSION = "v12";

// Jede Art zweimal, abwechselnd
const METHODS = {
  A: { text: "in der Bibliothek, sofort öffnen", keepInLibrary: true },
  B: { text: "nicht in der Bibliothek, sofort öffnen" },
  C: { text: "nicht in der Bibliothek, 6 s warten", waitMs: 6000 },
};
const ORDER = ["A", "B", "C", "B", "A", "C"];
const ANSWERS = ["Alle Songs sofort da", "Zuerst leer, dann kamen die Songs", "Blieb leer",
                 "Lange geladen, dann richtig", "Falsche oder alte Songs", "Spotify ging nicht auf"];
const testName = (i) => `Mix-Test ${i + 1}`;
export const TEST_NAMES = ORDER.map((_, i) => testName(i));

const load = (key, fallback) => JSON.parse(localStorage.getItem(key) || fallback);
let runs = load("diag_runs", "[]");
let current = null; // der laufende Eintrag
let t0 = 0;
const save = () => localStorage.setItem("diag_runs", JSON.stringify(runs.slice(-15)));

export function start(kind, songs) {
  t0 = Date.now();
  current = { at: new Date().toISOString().slice(5, 19), kind, songs, steps: [] };
  runs.push(current);
  save();
}

// Hinweise wie das Aufwärmen laufen auch ohne Tippen und gehören zu keinem Lauf
spotify.setRecorder((step, ms, result) => {
  if (!current || current.opened) return;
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
    lines.push("", `${r.at} | ${r.kind} | ${r.songs} Songs`);
    for (const [step, ms, result] of r.steps) lines.push(`  ${step}: ${ms} ms${result === "ok" ? "" : ` (${result})`}`);
    if (r.opened !== undefined) lines.push(`  Spotify geöffnet nach ${r.opened} ms`);
    if (r.left !== undefined) lines.push(`  App verlassen ${r.left} ms später`);
    if (r.error) lines.push(`  FEHLER nach ${r.total} ms: ${r.error}`);
    if (r.answer) lines.push(`  Gesehen: ${r.answer}`);
  }
  return lines.join("\n");
}

export function init(app) {
  const done = () => load("diag_step", "0");

  function paint() {
    const step = done();
    const last = runs[runs.length - 1];
    const ask = !!(last && last.test && last.opened !== undefined && !last.answer);
    $("diagAsk").hidden = !ask;
    $("diagRun").hidden = ask || step >= ORDER.length;
    $("diagRun").disabled = app.isBusy();
    $("diagRun").textContent = app.isBusy() ? "Einen Moment ..." : `Test ${step + 1} von ${ORDER.length} starten`;
    $("diagText").textContent = ask ? "Was hast du in Spotify gesehen?"
      : step >= ORDER.length ? "Danke, fertig! Kopiere jetzt den Bericht und schick ihn in den Chat."
      : last && last.test && last.error ? `Hat nicht geklappt: ${last.error} Tippe nochmals.`
      : "Sechs kurze Tests, zusammen etwa 3 Minuten. Jeder öffnet einen Mix in Spotify. " +
        "Schau, ob die Songs da sind, komm dann hierher zurück und tippe an, was du gesehen hast.";
    $("diagLog").value = report();
  }

  async function runTest() {
    if (app.isBusy() || app.needLogin()) return;
    const step = done(), method = METHODS[ORDER[step]], uris = app.uris();
    start(`Test ${ORDER[step]}: ${method.text}`, uris.length);
    current.test = true;
    app.setBusy(true);
    paint();
    try {
      app.openInSpotify(await spotify.createMix(testName(step), uris, method));
    } catch (e) {
      failed(e.message);
    } finally {
      app.setBusy(false);
      paint();
    }
  }

  $("diagAsk").replaceChildren(...ANSWERS.map((text) => {
    const b = document.createElement("button");
    b.className = "chip";
    b.textContent = text;
    b.addEventListener("click", () => {
      runs[runs.length - 1].answer = text;
      localStorage.setItem("diag_step", String(done() + 1));
      save();
      paint();
    });
    return b;
  }));
  $("diagRun").addEventListener("click", runTest);
  $("diagOpen").addEventListener("click", () => { $("diag").hidden = false; paint(); });
  $("diagClose").addEventListener("click", () => { $("diag").hidden = true; });
  $("diagCopy").addEventListener("click", async () => {
    $("diagLog").value = report();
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
  // Hat iOS die App inzwischen neu geladen, direkt zur offenen Frage zurück
  const last = runs[runs.length - 1];
  if (last && last.test && last.opened !== undefined && !last.answer) { $("diag").hidden = false; paint(); }
}
