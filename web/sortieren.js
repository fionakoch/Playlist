// Songs sortieren: ein Song nach dem anderen, pro Song die Playlists (Kategorien) wählen.
// Liest den aktuellen Stand direkt aus Spotify und speichert jede Änderung sofort dort.
// In die App (songs.json) kommt das mit dem nächsten "Songs aktualisieren".
// Aufbau und Tasten wie tagger/index.html.
import * as spotify from "./spotify.js";

const KEYS = "1234567890qwertzuiopasdfghjkl".split("");
const $ = (id) => document.getElementById(id);

let categories = []; // {name, playlist}
let songs = [];      // {uri, title, artist, tags: Set mit Kategorie-Namen}
let view = [];       // die Songs der gewählten Ansicht
let i = 0;
const seen = new Set(JSON.parse(localStorage.getItem("sort_seen") || "[]"));

const song = () => view[i];

function msg(text, err = false) {
  $("msg").textContent = text;
  $("msg").className = err ? "err" : "";
}

// ---------- Speichern ----------
// Nacheinander, damit keine Änderung eine andere überholt
let queue = Promise.resolve();
let pending = 0;

function setTag(s, c, on) {
  if (s.tags.has(c.name) === on) return;
  const mark = (value) => (value ? s.tags.add(c.name) : s.tags.delete(c.name));
  mark(on);
  pending++;
  msg("speichert ...");
  queue = queue
    .then(() => (on ? spotify.addToPlaylist(c.playlist, s.uri) : spotify.removeFromPlaylist(c.playlist, s.uri)))
    .then(() => { pending--; if (!pending) msg("gespeichert ✓"); })
    .catch((e) => {
      pending--;
      mark(!on); // die Anzeige soll zeigen, was wirklich in Spotify steht
      renderGrid();
      msg(`Nicht gespeichert: „${s.title}“ in ${c.name}. ${e.message}`, true);
    });
}

function toggle(c) {
  setTag(song(), c, !song().tags.has(c.name));
  renderGrid();
}

function copyPrevious() {
  if (i === 0) return;
  for (const c of categories) setTag(song(), c, view[i - 1].tags.has(c.name));
  renderGrid();
}

// ---------- Anzeige ----------
function renderGrid() {
  $("grid").replaceChildren(...categories.map((c, n) => {
    const on = song().tags.has(c.name);
    const b = document.createElement("button");
    b.className = "cat" + (on ? " on" : "");
    b.setAttribute("aria-pressed", String(on));
    const total = songs.filter((s) => s.tags.has(c.name)).length;
    const key = document.createElement("kbd"), count = document.createElement("small");
    key.textContent = KEYS[n] || "";
    count.textContent = `${total} ${total === 1 ? "Song" : "Songs"}`;
    b.append(key, c.name, count);
    b.addEventListener("click", () => toggle(c));
    return b;
  }));
}

function render() {
  const s = song(), done = seen.has(s.uri);
  $("pos").textContent = `Song ${i + 1} von ${view.length}`;
  $("state").textContent = done ? "erledigt" : "offen";
  $("state").className = "badge" + (done ? " done" : "");
  $("title").textContent = s.title;
  $("artist").textContent = s.artist;
  $("open").href = "https://open.spotify.com/track/" + s.uri.split(":").pop();
  $("prev").disabled = $("copy").disabled = i === 0;
  const finished = view.filter((x) => seen.has(x.uri)).length;
  $("bar").style.width = `${(100 * finished) / view.length}%`;
  $("count").textContent = `${finished} von ${view.length} erledigt`;
  renderGrid();
}

function go(to, play = true) {
  if (to < 0 || to >= view.length) return;
  i = to;
  if (!pending) msg("");
  render();
  if (controller) {
    controller.loadUri(song().uri);
    if (play && $("autoplay").checked) controller.play();
  }
}

function next() {
  seen.add(song().uri);
  localStorage.setItem("sort_seen", JSON.stringify([...seen]));
  if (i < view.length - 1) return go(i + 1);
  render();
  msg("Das war der letzte Song 🎉");
}

function jumpToOpen() {
  for (let k = 1; k <= view.length; k++) {
    const n = (i + k) % view.length;
    if (!seen.has(view[n].uri)) return go(n);
  }
  msg("Alle Songs sind erledigt 🎉");
}

// Ansicht wählen. Sie bleibt beim Sortieren gleich, auch wenn ein Song nicht mehr hineinpasst.
function show(value) {
  const list = value === "all" ? songs
    : value === "none" ? songs.filter((s) => !s.tags.size)
    : songs.filter((s) => s.tags.has(value.slice(3)));
  if (!list.length) {
    $("show").value = current;
    msg("Dort sind keine Songs.");
    return;
  }
  current = value;
  view = list;
  go(Math.max(view.findIndex((s) => !seen.has(s.uri)), 0), false);
}
let current = "all";

function fillShow() {
  const options = [["all", "Alle Songs"], ["none", "Nur Songs ohne Playlist"],
    ...categories.map((c) => [`in:${c.name}`, `Nur ${c.name}`])];
  $("show").replaceChildren(...options.map(([value, text]) => new Option(text, value)));
}

// ---------- Player ----------
// Offizielle Einbettung. Ohne Spotify-Login im Browser spielt sie nur kurze Ausschnitte.
let controller = null;
let position = 0;
function loadPlayer() {
  window.onSpotifyIframeApiReady = (api) => {
    api.createController($("embed"), { uri: song().uri, width: "100%", height: 80 }, (c) => {
      controller = c;
      c.addListener("playback_update", (e) => { position = e.data.position; });
      c.loadUri(song().uri); // inzwischen könnte schon der nächste Song dran sein
    });
  };
  const script = document.createElement("script");
  script.src = "https://open.spotify.com/embed/iframe-api/v1";
  document.head.append(script);
}

// ---------- Bedienung ----------
document.addEventListener("keydown", (e) => {
  if ($("work").hidden || e.metaKey || e.ctrlKey || e.altKey || e.target.tagName === "SELECT") return;
  const k = e.key.toLowerCase(), n = KEYS.indexOf(k);
  const action = n >= 0 && n < categories.length ? () => toggle(categories[n]) : {
    enter: next, arrowright: next,
    arrowleft: () => go(i - 1),
    "-": copyPrevious,
    " ": () => controller && controller.togglePlay(),
    arrowup: () => controller && controller.seek(Math.floor(position / 1000) + 30),
  }[k];
  if (!action || (e.repeat && k !== "arrowup")) return;
  e.preventDefault();
  action();
});
// Angeklickte Knöpfe sollen danach nicht die Enter-Taste schlucken
document.addEventListener("mouseup", (e) => { const el = e.target.closest("button, input"); if (el) el.blur(); });
// Klickt man in den Player, bekommt er die Tasten
window.addEventListener("blur", () => {
  setTimeout(() => document.body.classList.toggle("blurred", document.activeElement?.tagName === "IFRAME"));
});
window.addEventListener("focus", () => document.body.classList.remove("blurred"));
document.addEventListener("click", () => { document.body.classList.remove("blurred"); });
window.addEventListener("beforeunload", (e) => { if (pending) e.preventDefault(); });

$("prev").addEventListener("click", () => go(i - 1));
$("next").addEventListener("click", next);
$("jump").addEventListener("click", jumpToOpen);
$("copy").addEventListener("click", copyPrevious);
$("show").addEventListener("change", () => { $("show").blur(); show($("show").value); });
$("autoplay").checked = localStorage.getItem("sort_autoplay") === "1";
$("autoplay").addEventListener("change", () => localStorage.setItem("sort_autoplay", $("autoplay").checked ? "1" : "0"));
$("retry").addEventListener("click", () => location.reload());
$("login").addEventListener("click", () => {
  sessionStorage.setItem("after_login", "sortieren"); // app.js schickt danach hierher zurück
  spotify.login().catch((e) => { $("info").textContent = e.message; });
});

// ---------- Laden ----------
async function load() {
  if (!spotify.isLoggedIn()) {
    $("info").textContent = "Melde dich einmal mit deinem Spotify-Konto an. Danach kommt ein Song nach dem anderen, und du wählst, in welche Playlists er gehört.";
    $("login").hidden = false;
    return;
  }
  const data = await (await fetch("songs.json", { cache: "no-cache" })).json();
  categories = data.categories.filter((c) => c.playlist);

  // Master zuerst: Er bestimmt die Reihenfolge. Drei Playlists gleichzeitig, um Spotify nicht zu überlasten.
  const jobs = [data.master, ...categories.map((c) => c.playlist)];
  const lists = [];
  let started = 0, done = 0;
  const progress = () => { $("info").textContent = `Deine Playlists werden geladen ... ${done} von ${jobs.length}`; };
  progress();
  const worker = async () => {
    while (started < jobs.length) {
      const n = started++;
      lists[n] = await spotify.playlistSongs(jobs[n]);
      done++;
      progress();
    }
  };
  await Promise.all([worker(), worker(), worker()]);

  const byUri = new Map();
  lists.forEach((list, n) => {
    for (const s of list) {
      if (!byUri.has(s.uri)) byUri.set(s.uri, { ...s, tags: new Set() });
      if (n) byUri.get(s.uri).tags.add(categories[n - 1].name);
    }
  });
  songs = [...byUri.values()];
  if (!songs.length) { $("info").textContent = "In deinen Playlists sind noch keine Songs."; return; }

  fillShow();
  $("start").hidden = true;
  $("work").hidden = false;
  show("all");
  loadPlayer();
}

load().catch((e) => {
  $("info").textContent = "Hat nicht geklappt: " + e.message;
  $("login").hidden = spotify.isLoggedIn();
  $("retry").hidden = !spotify.isLoggedIn();
});
