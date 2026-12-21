// Hauptlogik der Web-App: Daten laden, Seiten zeigen, abspielen.
// Seiten (über die Adresse): Start (#), Playlist (#/liste/<name>), Suche (#/suche), Mix (#/mix)
import { filterSongs } from "./filter.js";
import * as spotify from "./spotify.js";
import * as inApp from "./player.js";
import { icon, fillIcons } from "./icons.js";

const $ = (id) => document.getElementById(id);

let data = null;
// Mix-Filter: pro Kategorie "in", "out" oder nichts, und pro "out"-Kategorie die Ausnahmen
let state = JSON.parse(localStorage.getItem("filter_state") || '{"modes":{},"unless":{}}');
const saveState = () => localStorage.setItem("filter_state", JSON.stringify(state));

function currentRule() {
  const include = [], exclude = [];
  for (const c of data.categories) {
    const mode = state.modes[c.name];
    if (mode === "in") include.push(c.name);
    if (mode === "out") exclude.push({ tag: c.name, unless: state.unless[c.name] || [] });
  }
  return { include, exclude };
}

const ownerName = () => (data.prefix || "").replace(/^Für\s+/i, "").replace(/[\s–-]+$/, "");

// ---------- Cover ----------
// Spotify-Bild-Adressen gibt es in mehreren Grössen; songs.json hat die kleinste (64 px).
const sized = (url, px) => !url ? url
  : url.replace(/ab67616d0000(4851|1e02|b273)/, px > 300 ? "ab67616d0000b273" : px > 64 ? "ab67616d00001e02" : "ab67616d00004851");

function hue(text) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % 360;
}

function imagesOf(songs, n = 4) {
  const seen = [];
  for (const s of songs) {
    if (s.image && !seen.includes(s.image)) seen.push(s.image);
    if (seen.length === n) break;
  }
  return seen;
}

// Cover-Element: 4 Bilder = Mosaik, 1 Bild = Bild, sonst Farbverlauf mit Buchstabe/Icon
function coverEl({ images = [], name = "", px = 64, iconName = null, gradient = null }) {
  const el = document.createElement("div");
  el.className = "cover";
  const img = (url) => {
    const i = document.createElement("img");
    i.src = sized(url, px); i.alt = ""; i.loading = "lazy"; i.decoding = "async";
    // Bild nicht ladbar (z.B. offline): stattdessen Farbe mit Buchstabe bzw. Noten-Icon
    i.addEventListener("error", () => {
      if (el.dataset.fallback) return;
      el.dataset.fallback = "1";
      const repl = name ? coverEl({ name, iconName, gradient }) : songCover({});
      el.classList.forEach((c) => c !== "mosaic" && repl.classList.add(c));
      el.replaceWith(repl);
    });
    return i;
  };
  if (!iconName && images.length >= 4) {
    el.classList.add("mosaic");
    images.slice(0, 4).forEach((u) => el.appendChild(img(u)));
  } else if (!iconName && images.length) {
    el.appendChild(img(images[0]));
  } else {
    const h = hue(name);
    el.style.background = gradient || `linear-gradient(135deg, hsl(${h} 60% 45%), hsl(${(h + 40) % 360} 55% 25%))`;
    if (iconName) el.innerHTML = icon(iconName, 24);
    else {
      const l = document.createElement("span");
      l.className = "letter";
      l.textContent = [...name][0] ? [...name][0].toUpperCase() : "♪";
      el.appendChild(l);
    }
  }
  return el;
}

const FAV_GRADIENT = "linear-gradient(135deg, #450af5, #8e8ee5 60%, #c4efd9)";

function songCover(song, px = 64) {
  if (song.image) return coverEl({ images: [song.image], px });
  const el = document.createElement("div");
  el.className = "cover";
  el.innerHTML = icon("note", 20);
  el.style.color = "#7f7f7f";
  return el;
}

function listCover(key, px) {
  if (key === "favoriten") {
    const el = coverEl({ name: "Favoriten", iconName: "heartOn", gradient: FAV_GRADIENT });
    el.querySelector(".ic").setAttribute("width", "40%");
    el.querySelector(".ic").setAttribute("height", "40%");
    return el;
  }
  const list = listFor(key);
  return coverEl({ images: list ? imagesOf(list.songs) : [], name: list ? list.title : key, px });
}

// ---------- Listen ----------
function listFor(key) {
  if (key === "alle") return { title: "Alles", songs: data.songs, playlist: data.master };
  if (key === "mix") return { title: "Eigener Mix", songs: filterSongs(data.songs, currentRule()), playlist: null };
  if (key === "favoriten") return { title: "Favoriten", songs: favSongs || [], playlist: favId };
  const cat = data.categories.find((c) => c.name === key);
  if (!cat) return null;
  return { title: cat.name, songs: data.songs.filter((s) => s.tags.includes(cat.name)), playlist: cat.playlist };
}

// "Hotel California - 2013 Remaster" -> "Hotel California" (wie es die Spotify-App meist zeigt)
const cleanTitle = (t) => (t || "").replace(/\s+-\s+(\d{4}\s+)?(Remaster(ed)?|Remastered Version|Mono|Stereo)(\s+\d{4})?(\s+Version)?$/i, "");

const listLink = (key) => `#/liste/${encodeURIComponent(key)}`;
const songsLabel = (n) => `${n} ${n === 1 ? "Song" : "Songs"}`;

// ---------- Hinweis oben ----------
// Wie in Spotify unten über dem Player: kurz hochgleiten, stehen bleiben, wegblenden.
let toastTimer = null;
function toast(text, error = false, song = null) {
  const el = $("toast");
  el.className = "toast" + (error ? " error" : "");
  el.innerHTML = "";
  if (song) {
    const c = songCover(song);
    c.classList.add("tcv");
    el.appendChild(c);
  }
  const t = document.createElement("span");
  t.textContent = text;
  el.appendChild(t);
  el.hidden = false;
  void el.offsetWidth; // Animation neu starten
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove("show");
    toastTimer = setTimeout(() => { el.hidden = true; }, 250);
  }, error ? 5000 : 2200);
}

// Vor dem ersten Abspielen einmal bei Spotify anmelden; danach geht es auf derselben Seite weiter.
function ensureLogin() {
  if (spotify.isLoggedIn()) return true;
  sessionStorage.setItem("return_hash", location.hash);
  toast("Einmalig bei Spotify anmelden ...");
  spotify.login().catch((e) => toast(e.message, true));
  return false;
}

function reportError(e, uri) {
  if (e instanceof spotify.NoDeviceError) {
    toast("Kein Spotify-Gerät gefunden. Spotify öffnet sich, dann nochmals tippen.", true);
    setTimeout(() => { location.href = `spotify:track:${(uri || "").split(":").pop()}`; }, 1200);
  } else if (e.status === 403) {
    toast("Spotify erlaubt das nur mit Premium (oder der Account ist nicht freigeschaltet).", true);
  } else {
    toast("Hat nicht geklappt: " + e.message, true);
  }
}

// ---------- Abspielen ----------
// Zuerst im Player in der App, sonst auf dem Gerät mit der Spotify-App.
// Muss direkt aus einem Tippen aufgerufen werden (wegen iPhone).
let playingUri = null;
let playingFrom = "";

function shuffleOn() { return localStorage.getItem("shuffle") === "1"; }
function shuffled(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function playSongs(songs, from = "") {
  if (!songs.length) return;
  if (!ensureLogin()) return;
  const device = inApp.ensure(); // im selben Tippen, sonst blockt das iPhone den Ton
  playingFrom = from;
  startPlaying(songs, device);
}

async function startPlaying(songs, devicePromise) {
  const first = songs[0];
  const uris = songs.slice(0, 100).map((s) => s.uri);
  if (!inApp.active() && inApp.target() === "app" && !inApp.failure()) toast("Player startet ...");
  const deviceId = await devicePromise;
  try {
    await spotify.play(uris, deviceId || undefined);
  } catch (e) {
    if (!deviceId) return reportError(e, first.uri);
    // Player in der App klappt nicht: über die Spotify-App versuchen
    try { await spotify.play(uris); } catch (e2) { return reportError(e2, first.uri); }
  }
  playingUri = first.uri;
  markPlaying();
  showPlayerSoon({ item: { uri: first.uri, name: first.title, artists: [{ name: first.artist }],
                           album: { images: first.image ? [{ url: sized(first.image, 640) }] : [] } },
                   is_playing: true, progress_ms: 0, duration_ms: 0, at: Date.now() });
}

function playList(list, from) {
  playSongs(shuffleOn() ? shuffled(list.songs) : list.songs, from);
}

async function queueSong(song) {
  if (!ensureLogin()) return;
  try {
    await spotify.addToQueue(song.uri);
    toast("Zur Warteschlange hinzugefügt", false, song);
  } catch (e) { reportError(e, song.uri); }
}

function markPlaying() {
  document.querySelectorAll(".songs li").forEach((li) => li.classList.toggle("playing", li.dataset.uri === playingUri));
}

// ---------- Favoriten (eigene Playlist im angemeldeten Account) ----------
let favId = null;
let favSongs = null; // null = noch nicht geladen
const favUris = new Set();
const favName = () => `${data.prefix}Favoriten`;

async function loadFavSongs() {
  if (!spotify.isLoggedIn()) return false;
  favId = await spotify.ownPlaylist("fav_playlist_id", favName(), "Lieblingssongs aus der App ❤️");
  favSongs = await spotify.playlistSongs(favId);
  favUris.clear();
  favSongs.forEach((s) => favUris.add(s.uri));
  return true;
}

async function toggleFavorite(song) {
  if (!ensureLogin()) return;
  try {
    if (favSongs === null) await loadFavSongs();
    if (favUris.has(song.uri)) {
      await spotify.removeSongs(favId, [song.uri]);
      favUris.delete(song.uri);
      favSongs = favSongs.filter((s) => s.uri !== song.uri);
      toast("Aus Favoriten entfernt");
    } else {
      await spotify.addSongs(favId, [song.uri]);
      favUris.add(song.uri);
      favSongs = [song, ...favSongs.filter((s) => s.uri !== song.uri)];
      toast("Zu Favoriten hinzugefügt", false, song);
    }
    document.querySelectorAll(`.songs li[data-uri="${CSS.escape(song.uri)}"] .h`)
      .forEach((h) => { h.innerHTML = favUris.has(song.uri) ? icon("heartOn", 16) : ""; });
    renderPlayer();
  } catch (e) {
    toast("Hat nicht geklappt: " + e.message, true);
  }
}

// ---------- Song-Zeile ----------
function songRow(song, following, from) {
  const li = document.createElement("li");
  li.dataset.uri = song.uri;
  li.innerHTML = `<div class="qbg">${icon("queue", 24)}</div>
    <div class="row"><button class="play"><span class="txt"><div class="t"></div><div class="a"></div></span></button>
    <span class="h"></span>
    <button class="iconbtn m" aria-label="Mehr">${icon("more", 20)}</button></div>`;
  const cv = songCover(song);
  cv.classList.add("cv");
  li.querySelector(".play").prepend(cv);
  if (song.uri === playingUri) li.classList.add("playing");
  li.querySelector(".t").textContent = cleanTitle(song.title);
  li.querySelector(".a").textContent = song.artist;
  if (favUris.has(song.uri)) li.querySelector(".h").innerHTML = icon("heartOn", 16);
  li.querySelector(".play").addEventListener("click", () => {
    if (li.dataset.swiped) return; // war ein Wischen, kein Tippen
    playSongs([song, ...following], from);
  });
  li.querySelector(".m").addEventListener("click", () => openSongSheet(song));
  addSwipeToQueue(li, song);
  return li;
}

// Nach rechts wischen = Warteschlange (wie in Spotify):
// Die Zeile folgt dem Finger, darunter erscheint ein grüner Streifen mit dem Warteschlangen-Icon.
// Ab 80 px "rastet" es ein (Icon springt, Handy vibriert, wo möglich). Loslassen: Zeile federt zurück.
const SWIPE_ARM = 80;
function addSwipeToQueue(li, song) {
  const row = li.querySelector(".row");
  let x0 = 0, y0 = 0, mode = null, armed = false, dx = 0;
  const setX = (x) => {
    row.style.transform = `translate3d(${x}px,0,0)`;
    li.style.setProperty("--p", Math.min(1, x / SWIPE_ARM).toFixed(3));
  };
  li.addEventListener("touchstart", (e) => {
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
    mode = null; armed = false; dx = 0;
    delete li.dataset.swiped;
    row.style.transition = "none";
  }, { passive: true });
  li.addEventListener("touchmove", (e) => {
    const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (!mode) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      mode = mx > 0 && Math.abs(mx) > Math.abs(my) * 1.2 ? "swipe" : "scroll";
      if (mode === "swipe") li.classList.add("swiping");
    }
    if (mode !== "swipe") return;
    if (e.cancelable) e.preventDefault(); // Seite nicht seitlich mitziehen
    // bis zur Schwelle 1:1, danach mit Widerstand (Gummiband)
    dx = mx <= SWIPE_ARM ? Math.max(0, mx) : SWIPE_ARM + (mx - SWIPE_ARM) * 0.35;
    setX(dx);
    const nowArmed = dx >= SWIPE_ARM;
    if (nowArmed !== armed) {
      armed = nowArmed;
      li.classList.toggle("armed", armed);
      if (armed && navigator.vibrate) navigator.vibrate(8);
    }
  }, { passive: false });
  const end = () => {
    if (mode !== "swipe") { mode = null; return; }
    li.dataset.swiped = "1";
    setTimeout(() => delete li.dataset.swiped, 400);
    row.style.transition = "transform .38s cubic-bezier(.2,.8,.2,1)";
    setX(0);
    li.classList.remove("swiping", "armed");
    if (armed) {
      li.classList.add("queued");
      setTimeout(() => li.classList.remove("queued"), 700);
      queueSong(song);
    }
    mode = null; armed = false;
  };
  li.addEventListener("touchend", end);
  li.addEventListener("touchcancel", end);
  return li;
}

function fillSongs(ol, songs, from = "") {
  ol.innerHTML = "";
  const frag = document.createDocumentFragment();
  songs.forEach((song, i) => frag.appendChild(songRow(song, songs.slice(i + 1, i + 100), from)));
  ol.appendChild(frag);
}

// ---------- Menü (Bottom-Sheet) ----------
function openSheet({ head, items }) {
  const h = $("sheetHead");
  h.hidden = !head;
  if (head) {
    $("sheetCover").replaceChildren(head.cover);
    $("sheetTitle").textContent = cleanTitle(head.title);
    $("sheetArtist").textContent = head.sub || "";
  }
  const box = $("sheetItems");
  box.innerHTML = "";
  for (const it of items) {
    if (it.label) {
      const p = document.createElement("div");
      p.className = "sheetlabel";
      p.textContent = it.label;
      box.appendChild(p);
      continue;
    }
    const b = document.createElement("button");
    b.className = "item" + (it.on ? " on" : "");
    b.innerHTML = it.tick
      ? `<span class="grow"></span><span class="tick">${it.on ? icon("check", 14) : ""}</span>`
      : `${icon(it.icon)}<span class="grow"></span>`;
    b.querySelector(".grow").textContent = it.text;
    b.disabled = !!it.disabled;
    b.addEventListener("click", () => it.run(b));
    box.appendChild(b);
  }
  $("sheet").hidden = false;
}

function closeSheet() {
  const sh = $("sheet");
  if (sh.hidden || sh.classList.contains("closing")) return;
  sh.classList.add("closing");
  setTimeout(() => { sh.hidden = true; sh.classList.remove("closing"); }, 220);
  if (location.hash.startsWith("#/liste/")) renderListSongs(); // z.B. entfernte Songs ausblenden
}

function openSongSheet(song) {
  const known = data.songs.find((s) => s.uri === song.uri);
  const tagsNow = known ? known.tags : [];
  const items = [
    { icon: "queue", text: "Zur Warteschlange hinzufügen", run: () => { closeSheet(); setTimeout(() => queueSong(song), 120); } },
    { icon: favUris.has(song.uri) ? "heartOn" : "heart", on: favUris.has(song.uri),
      text: favUris.has(song.uri) ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen",
      run: async () => { closeSheet(); await toggleFavorite(song); } },
    { icon: "external", text: "In Spotify öffnen", run: () => { location.href = `spotify:track:${song.uri.split(":").pop()}`; } },
    { label: "In Playlists" },
  ];
  for (const c of data.categories) {
    if (!c.playlist) continue;
    items.push({ tick: true, on: tagsNow.includes(c.name), text: c.name,
                 run: (b) => toggleInPlaylist(song, c, b) });
  }
  openSheet({ head: { cover: songCover(song), title: song.title, sub: song.artist }, items });
}

// ---------- Song in Playlists hinzufügen / entfernen ----------
// Die Playlists sind gemeinsam (collaborative): Änderungen gehen direkt zu Spotify.
// Bis zum nächsten "update" auf dem Mac merkt sich die App sie selbst, damit die Listen stimmen.
const loadEdits = () => JSON.parse(localStorage.getItem("playlist_edits") || "[]");

function applyEdit(e) {
  let song = data.songs.find((s) => s.uri === e.uri);
  if (!song) {
    if (e.op !== "add") return;
    song = { uri: e.uri, title: e.title, artist: e.artist, image: e.image, tags: [] };
    data.songs.push(song);
  }
  if (e.op === "add" && !song.tags.includes(e.cat)) song.tags.push(e.cat);
  if (e.op === "remove") song.tags = song.tags.filter((t) => t !== e.cat);
}

function recount() {
  for (const c of data.categories) c.count = data.songs.filter((s) => s.tags.includes(c.name)).length;
}

function applyPendingEdits() {
  // Nur Änderungen, die neuer sind als die Daten vom Mac (ältere sind dort schon drin)
  const since = Date.parse(data.generated) || 0;
  const edits = loadEdits().filter((e) => e.t > since);
  localStorage.setItem("playlist_edits", JSON.stringify(edits));
  edits.forEach(applyEdit);
  recount();
}

async function toggleInPlaylist(song, cat, button) {
  if (!ensureLogin()) return;
  const known = data.songs.find((s) => s.uri === song.uri);
  const on = !!(known && known.tags.includes(cat.name));
  button.disabled = true;
  try {
    if (on) await spotify.removeSongs(cat.playlist, [song.uri]);
    else await spotify.addSongs(cat.playlist, [song.uri]);
    const edit = { t: Date.now(), op: on ? "remove" : "add", cat: cat.name,
                   uri: song.uri, title: song.title, artist: song.artist, image: song.image };
    localStorage.setItem("playlist_edits", JSON.stringify([...loadEdits(), edit]));
    applyEdit(edit);
    recount();
    button.classList.toggle("on", !on);
    button.querySelector(".tick").innerHTML = !on ? icon("check", 14) : "";
    toast(on ? `Aus "${cat.name}" entfernt` : `Zu "${cat.name}" hinzugefügt`);
  } catch (e) {
    if (e.status === 403 || e.status === 404) {
      toast("Spotify lässt das hier nicht zu. Bist du in dieser Playlist als Mitwirkende eingetragen?", true);
    } else {
      toast("Hat nicht geklappt: " + e.message, true);
    }
  } finally {
    button.disabled = false;
  }
}

// ---------- Seiten ----------
const VIEWS = { home: "home", listView: "home", searchView: "search", mixView: "mix" };
let homeScroll = 0;

function showView(id) {
  if (!$("home").hidden && id !== "home") homeScroll = window.scrollY;
  for (const v of Object.keys(VIEWS)) $(v).hidden = v !== id;
  document.querySelectorAll(".tabs a").forEach((a) => {
    const on = a.dataset.tab === VIEWS[id];
    a.classList.toggle("on", on);
    const name = { home: "home", search: "search", mix: "mix" }[a.dataset.tab];
    a.querySelector("i").innerHTML = icon(on ? name + "On" : name);
  });
  $("topbar").classList.remove("show");
}

function greeting() {
  const h = new Date().getHours();
  const g = h < 5 ? "Gute Nacht" : h < 11 ? "Guten Morgen" : h < 17 ? "Guten Tag" : h < 22 ? "Guten Abend" : "Gute Nacht";
  return ownerName() ? `${g}, ${ownerName()}` : g;
}

const recent = () => JSON.parse(localStorage.getItem("recent_lists") || "[]");
function remember(key) {
  localStorage.setItem("recent_lists", JSON.stringify([key, ...recent().filter((k) => k !== key)].slice(0, 12)));
}

function renderHome() {
  $("greeting").textContent = greeting();
  $("avatar").textContent = (ownerName()[0] || "♪").toUpperCase();

  // Schnellzugriff: Alles, Favoriten, zuletzt geöffnete, aufgefüllt mit den grössten
  const cats = data.categories.filter((c) => c.count);
  const keys = ["alle", "favoriten"];
  for (const k of recent()) if (keys.length < 8 && !keys.includes(k) && cats.some((c) => c.name === k)) keys.push(k);
  for (const c of [...cats].sort((a, b) => b.count - a.count)) if (keys.length < 8 && !keys.includes(c.name)) keys.push(c.name);
  const quick = $("quick");
  quick.innerHTML = "";
  for (const k of keys) {
    const a = document.createElement("a");
    a.href = listLink(k);
    a.appendChild(listCover(k, 64));
    const s = document.createElement("span");
    s.textContent = k === "alle" ? "Alles" : k === "favoriten" ? "Favoriten" : k;
    a.appendChild(s);
    quick.appendChild(a);
  }

  const shelf = $("shelf");
  shelf.innerHTML = "";
  for (const c of cats) {
    const a = document.createElement("a");
    a.href = listLink(c.name);
    a.appendChild(listCover(c.name, 300));
    a.insertAdjacentHTML("beforeend", `<div class="name"></div><div class="meta2"></div>`);
    a.querySelector(".name").textContent = c.name;
    a.querySelector(".meta2").textContent = songsLabel(c.count);
    shelf.appendChild(a);
  }

  const mixes = loadMixes();
  $("mixShelfBox").hidden = !mixes.length;
  const ms = $("mixShelf");
  ms.innerHTML = "";
  for (const m of mixes) {
    const a = document.createElement("a");
    a.href = "#/liste/mix";
    a.appendChild(coverEl({ name: m.name }));
    a.insertAdjacentHTML("beforeend", `<div class="name"></div><div class="meta2">Mix</div>`);
    a.querySelector(".name").textContent = m.name;
    a.addEventListener("click", () => useMix(m));
    ms.appendChild(a);
  }

  $("foot").textContent = `${document.title} · ${songsLabel(data.songs.length)}`;
  $("logout").hidden = !spotify.isLoggedIn();
}

// ---------- Playlist-Seite ----------
let currentList = null;
let currentKey = null;

function renderListSongs() {
  if (!currentList) return;
  const list = currentKey === "favoriten" ? listFor("favoriten") : listFor(currentKey);
  if (!list) return;
  currentList = list;
  const q = $("listSearch").value.trim().toLowerCase();
  const shown = list.songs.filter((s) => !q || (s.title + " " + s.artist).toLowerCase().includes(q));
  fillSongs($("songs"), shown, list.title);
  if (!shown.length) {
    $("songs").innerHTML = `<li class="empty"></li>`;
    $("songs").firstChild.textContent = q ? "Nichts gefunden." :
      currentKey === "favoriten" ? "Noch keine Favoriten. Tippe bei einem Song auf ⋯ und dann auf „Zu Favoriten hinzufügen“." : "Noch keine Songs.";
  }
  const owner = ownerName() ? `Für ${ownerName()} · ` : "";
  $("listMeta").textContent = q ? `${shown.length} von ${list.songs.length} Songs` : owner + songsLabel(list.songs.length);
  $("listPlay").disabled = !list.songs.length;
}

async function showList(key) {
  currentKey = key;
  showView("listView");
  window.scrollTo(0, 0);
  if (key === "favoriten" && favSongs === null) {
    if (!spotify.isLoggedIn()) {
      currentList = listFor(key);
      paintListHead(key, currentList);
      $("songs").innerHTML = `<li class="empty">Melde dich bei Spotify an, um deine Favoriten zu sehen.</li>`;
      const b = document.createElement("button");
      b.className = "pillbtn";
      b.textContent = "Mit Spotify anmelden";
      b.addEventListener("click", ensureLogin);
      $("songs").firstChild.appendChild(b);
      return;
    }
    try { await loadFavSongs(); } catch (e) { toast("Favoriten laden: " + e.message, true); }
  }
  const list = listFor(key);
  if (!list) { location.hash = ""; return; }
  currentList = list;
  remember(key);
  paintListHead(key, list);
  $("listSearch").value = "";
  $("listSearchBox").hidden = true;
  renderListSongs();
}

function paintListHead(key, list) {
  const h = key === "favoriten" ? 255 : hue(list.title);
  $("lhead").style.background = `linear-gradient(180deg, hsl(${h} 45% 34%) 0%, hsl(${h} 30% 18%) 260px, #121212 420px)`;
  document.documentElement.style.setProperty("--topbar", `hsl(${h} 35% 22%)`);
  $("listCover").replaceChildren(listCover(key, 300));
  $("listTitle").textContent = list.title;
  $("topTitle").textContent = list.title;
  $("listPlay").onclick = () => playList(currentList, currentList.title);
  $("listMore").onclick = () => {
    const items = [];
    if (key === "mix") {
      items.push({ icon: "save", text: "Als Playlist in Spotify speichern", run: () => { closeSheet(); saveMixToSpotify(); } });
    }
    if (list.playlist) {
      items.push({ icon: "external", text: "In Spotify öffnen", run: () => { location.href = `spotify:playlist:${list.playlist}`; } });
    }
    items.push({ icon: "search", text: "In dieser Playlist suchen", run: () => { closeSheet(); openListSearch(); } });
    openSheet({ head: { cover: listCover(key, 64), title: list.title, sub: songsLabel(list.songs.length) }, items });
  };
}

function openListSearch() {
  $("listSearchBox").hidden = false;
  $("listSearch").focus();
}

function onScroll() {
  if ($("listView").hidden) return;
  const title = $("listTitle").getBoundingClientRect();
  $("topbar").classList.toggle("show", title.bottom < 60);
}

// ---------- Suche: zuerst in ihren Playlists, dann in ganz Spotify ----------
let searchTimer = null;
let searchState = { query: "", offset: 0, songs: [] };

function renderBrowse() {
  const grid = $("browseGrid");
  grid.innerHTML = "";
  const add = (key, title) => {
    const a = document.createElement("a");
    a.href = listLink(key);
    const h = key === "favoriten" ? 255 : hue(title);
    a.style.background = `hsl(${h} 55% 38%)`;
    a.textContent = title;
    a.appendChild(listCover(key, 64));
    grid.appendChild(a);
  };
  add("alle", "Alles");
  add("favoriten", "Favoriten");
  for (const c of data.categories) if (c.count) add(c.name, c.name);
}

function showSearch() {
  showView("searchView");
  renderBrowse();
  runSearch();
}

function runSearch() {
  const q = $("searchInput").value.trim();
  $("browse").hidden = !!q;
  $("results").hidden = !q;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const local = !words.length ? [] : data.songs.filter((s) => {
    const text = (s.title + " " + s.artist).toLowerCase();
    return words.every((w) => text.includes(w));
  }).slice(0, 30);
  $("localHead").hidden = !local.length;
  fillSongs($("localResults"), local, "Suche");

  clearTimeout(searchTimer);
  searchState = { query: q, offset: 0, songs: [] };
  fillSongs($("spotifyResults"), []);
  $("searchMore").hidden = true;
  $("spotifyHead").hidden = !q;
  $("spotifyHead").textContent = "In ganz Spotify";
  $("searchLogin").hidden = !q || spotify.isLoggedIn();
  if (q && spotify.isLoggedIn()) searchTimer = setTimeout(loadSpotifyResults, 350);
}

async function loadSpotifyResults() {
  const { query, offset } = searchState;
  try {
    const res = await spotify.search(query, offset);
    if (query !== searchState.query) return; // inzwischen weitergetippt
    searchState.songs.push(...res.songs);
    searchState.offset += res.songs.length;
    fillSongs($("spotifyResults"), searchState.songs, "Suche");
    $("searchMore").hidden = !res.more;
    $("spotifyHead").textContent = searchState.songs.length ? "In ganz Spotify" : "In ganz Spotify: nichts gefunden";
  } catch (e) {
    toast("Suche: " + e.message, true);
  }
}

// ---------- Mix ----------
function renderMix() {
  const chips = $("chips");
  chips.innerHTML = "";
  for (const c of data.categories) {
    const b = document.createElement("button");
    const mode = state.modes[c.name];
    b.className = "chip" + (mode ? " " + mode : "");
    b.innerHTML = mode === "in" ? icon("check", 16) : mode === "out" ? icon("close", 16) : "";
    b.appendChild(document.createTextNode(c.name));
    b.addEventListener("click", () => {
      // egal -> mit -> ohne -> egal
      state.modes[c.name] = mode === undefined ? "in" : mode === "in" ? "out" : undefined;
      if (state.modes[c.name] === undefined) delete state.modes[c.name];
      saveState();
      renderMix();
    });
    chips.appendChild(b);
  }

  // Für jede "ohne"-Kategorie: Ausnahmen wählen
  const ex = $("exceptions");
  ex.innerHTML = "";
  for (const c of data.categories) {
    if (state.modes[c.name] !== "out") continue;
    const div = document.createElement("div");
    div.className = "exception";
    div.innerHTML = `<p><b></b> raus, ausser der Song ist auch in:</p>`;
    div.querySelector("b").textContent = c.name;
    const row = document.createElement("div");
    row.className = "chips";
    const unless = state.unless[c.name] || [];
    for (const other of data.categories) {
      if (other.name === c.name) continue;
      const b = document.createElement("button");
      const on = unless.includes(other.name);
      b.className = "chip" + (on ? " unless" : "");
      b.textContent = other.name;
      b.addEventListener("click", () => {
        state.unless[c.name] = on ? unless.filter((n) => n !== other.name) : [...unless, other.name];
        saveState();
        renderMix();
      });
      row.appendChild(b);
    }
    div.appendChild(row);
    ex.appendChild(div);
  }

  const n = filterSongs(data.songs, currentRule()).length;
  $("count").textContent = songsLabel(n);
  $("play").disabled = n === 0;
  renderSavedMixes();
}

const loadMixes = () => JSON.parse(localStorage.getItem("favorites") || "[]");
const saveMixes = (m) => localStorage.setItem("favorites", JSON.stringify(m));

function useMix(m) {
  state = JSON.parse(JSON.stringify(m.state));
  if (m.shuffle !== undefined) localStorage.setItem("shuffle", m.shuffle ? "1" : "0");
  saveState();
  paintShuffle();
}

function renderSavedMixes() {
  const box = $("favorites");
  box.innerHTML = "";
  const mixes = loadMixes();
  if (!mixes.length) box.innerHTML = `<p class="sub" style="margin:0 0 4px">Noch keine. Stell oben etwas zusammen und gib ihm einen Namen.</p>`;
  mixes.forEach((m, i) => {
    const row = document.createElement("div");
    row.className = "mixrow";
    const open = document.createElement("button");
    open.className = "open";
    open.appendChild(coverEl({ name: m.name }));
    open.insertAdjacentHTML("beforeend", `<span class="txt"><div class="t"></div><div class="a">Gespeicherter Mix</div></span>`);
    open.querySelector(".t").textContent = m.name;
    open.addEventListener("click", () => { useMix(m); renderMix(); toast(`„${m.name}“ geladen`); });
    const del = document.createElement("button");
    del.className = "iconbtn";
    del.setAttribute("aria-label", "Löschen");
    del.innerHTML = icon("close", 20);
    del.addEventListener("click", () => { saveMixes(loadMixes().filter((_, j) => j !== i)); renderMix(); });
    row.append(open, del);
    box.appendChild(row);
  });
}

function addMix() {
  const name = $("favName").value.trim();
  if (!name) return toast("Gib dem Mix zuerst einen Namen.", true);
  const mixes = loadMixes().filter((f) => f.name !== name); // gleicher Name = überschreiben
  mixes.push({ name, state: JSON.parse(JSON.stringify(state)), shuffle: shuffleOn() });
  saveMixes(mixes);
  $("favName").value = "";
  renderMix();
  toast(`„${name}“ gemerkt`);
}

async function saveMixToSpotify() {
  if (!ensureLogin()) return;
  const songs = filterSongs(data.songs, currentRule());
  const uris = (shuffleOn() ? shuffled(songs) : songs).map((s) => s.uri);
  toast("Wird gespeichert ...");
  try {
    await spotify.fillMix(`${data.prefix}Mix`, uris);
    toast(`Gespeichert als „${data.prefix}Mix“ in Spotify`);
  } catch (e) {
    toast("Hat nicht geklappt: " + e.message, true);
  }
}

function showMix() {
  showView("mixView");
  renderMix();
}

// ---------- Zufall-Knöpfe ----------
function paintShuffle() {
  document.querySelectorAll("[data-shuffle]").forEach((b) => b.classList.toggle("on", shuffleOn()));
}

// ---------- Player (Mini-Player unten + grosser Player) ----------
let pstate = null;        // Form wie GET /me/player, plus "at" (Zeitpunkt) und "inApp"
let inAppState = null;

function setState(s) {
  pstate = s;
  if (s && s.item && s.item.uri !== playingUri) { playingUri = s.item.uri; markPlaying(); }
  renderPlayer();
  updateMediaSession();
}

function showPlayerSoon(guess) {
  if (!pstate || !pstate.item || pstate.item.uri !== guess.item.uri) setState(guess);
  setTimeout(refreshPlayer, 900);
}

async function refreshPlayer() {
  if (inAppState) return setState(inAppState);
  if (!spotify.isLoggedIn() || document.visibilityState !== "visible") return;
  try {
    const s = await spotify.playerState();
    setState(s && s.item ? { ...s, at: Date.now() } : null);
  } catch (e) { /* still */ }
}

const artistsOf = (item) => (item.artists || []).map((a) => a.name).join(", ");
function bestImage(item) {
  const imgs = (item.album || {}).images || [];
  return imgs.length ? imgs[0].url : null;
}

function position() {
  if (!pstate) return 0;
  const p = pstate.progress_ms + (pstate.is_playing ? Date.now() - pstate.at : 0);
  return Math.min(p, pstate.duration_ms || p);
}
const fmt = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

function renderPlayer() {
  const item = pstate && pstate.item;
  $("player").hidden = !item;
  document.body.classList.toggle("has-player", !!item);
  if (!item) { $("now").hidden = true; return; }
  const img = bestImage(item);
  const h = hue((item.album && item.album.name) || item.name || "");
  document.documentElement.style.setProperty("--pc", `hsl(${h} 32% 26%)`);
  $("playerCover").replaceChildren(img ? coverEl({ images: [img], px: 64 }) : songCover({}));
  $("playerTitle").textContent = cleanTitle(item.name);
  $("playerArtist").textContent = artistsOf(item);
  const fav = favUris.has(item.uri);
  $("playerFav").innerHTML = icon(fav ? "heartOn" : "heart");
  $("playerFav").classList.toggle("on", fav);
  $("nowFav").innerHTML = icon(fav ? "heartOn" : "heart", 26);
  $("nowFav").classList.toggle("on", fav);
  $("playerToggle").innerHTML = icon(pstate.is_playing ? "pause" : "play", 26);
  $("nowToggle").innerHTML = icon(pstate.is_playing ? "pause" : "play", 32);
  $("nowCover").replaceChildren(img ? coverEl({ images: [img], px: 640 }) : songCover({}));
  $("nowTitle").textContent = cleanTitle(item.name);
  $("nowArtist").textContent = artistsOf(item);
  $("nowFrom").textContent = (playingFrom || "Spielt gerade").toUpperCase();
  const inApp_ = !!pstate.inApp;
  const dev = $("nowDevice");
  dev.classList.toggle("ext", !inApp_);
  dev.innerHTML = icon("device", 16);
  dev.appendChild(document.createTextNode(inApp_ ? "Spielt in dieser App" :
    `Spielt über Spotify${pstate.device && pstate.device.name ? ": " + pstate.device.name : ""}`));
  tick();
}

function tick() {
  if (!pstate || !pstate.item) return;
  const pos = position(), dur = pstate.duration_ms || 0;
  const pct = dur ? (100 * pos / dur) + "%" : "0%";
  $("playerBar").style.width = pct;
  $("nowBar").style.width = pct;
  $("nowPos").textContent = fmt(pos);
  $("nowDur").textContent = fmt(dur);
}

async function control(kind) {
  if (!pstate) return;
  try {
    if (pstate.inApp && inApp.active()) {
      if (kind === "toggle") await inApp.toggle();
      if (kind === "next") await inApp.next();
      if (kind === "prev") await inApp.previous();
    } else {
      if (kind === "toggle") await (pstate.is_playing ? spotify.pause() : spotify.resume());
      if (kind === "next") await spotify.next();
      if (kind === "prev") await spotify.previous();
    }
    if (kind === "toggle") setState({ ...pstate, is_playing: !pstate.is_playing, progress_ms: position(), at: Date.now() });
  } catch (e) { reportError(e); }
  setTimeout(refreshPlayer, 600);
}

function currentSong() {
  const item = pstate && pstate.item;
  if (!item) return null;
  return data.songs.find((s) => s.uri === item.uri) ||
    { uri: item.uri, title: item.name, artist: artistsOf(item), image: bestImage(item) };
}

function chooseDevice() {
  const t = inApp.target();
  const why = inApp.failure();
  openSheet({ items: [
    { label: "Wo abspielen?" },
    { icon: "device", on: t === "app", text: "In dieser App" + (why ? " (geht hier nicht)" : ""),
      run: () => { inApp.setTarget("app"); closeSheet(); toast(why ? `Player: ${why}` : "Nächster Song spielt in der App"); } },
    { icon: "external", on: t === "spotify", text: "Über die Spotify-App",
      run: () => { inApp.setTarget("spotify"); closeSheet(); toast("Nächster Song spielt über die Spotify-App"); } },
  ] });
}

function updateMediaSession() {
  if (!("mediaSession" in navigator) || !pstate || !pstate.item || !pstate.inApp) return;
  const item = pstate.item;
  const img = bestImage(item);
  navigator.mediaSession.metadata = new MediaMetadata({
    title: item.name, artist: artistsOf(item), album: (item.album && item.album.name) || "",
    artwork: img ? [{ src: img, sizes: "640x640", type: "image/jpeg" }] : [],
  });
  navigator.mediaSession.playbackState = pstate.is_playing ? "playing" : "paused";
}

function startPlayer() {
  $("player").addEventListener("click", (e) => { if (!e.target.closest("button")) $("now").hidden = false; });
  $("playerToggle").addEventListener("click", () => control("toggle"));
  $("nowToggle").addEventListener("click", () => control("toggle"));
  $("nowNext").addEventListener("click", () => control("next"));
  $("nowPrev").addEventListener("click", () => control("prev"));
  $("nowClose").addEventListener("click", () => { $("now").hidden = true; });
  const fav = () => { const s = currentSong(); if (s) toggleFavorite(s); };
  $("playerFav").addEventListener("click", fav);
  $("nowFav").addEventListener("click", fav);
  $("nowDevice").addEventListener("click", chooseDevice);
  $("nowQueue").addEventListener("click", chooseDevice);
  inApp.onState((s) => { inAppState = s; if (s) setState(s); else refreshPlayer(); });
  if ("mediaSession" in navigator) {
    const h = (a, fn) => { try { navigator.mediaSession.setActionHandler(a, fn); } catch (e) { /* nicht unterstützt */ } };
    h("play", () => control("toggle"));
    h("pause", () => control("toggle"));
    h("nexttrack", () => control("next"));
    h("previoustrack", () => control("prev"));
  }
  refreshPlayer();
  setInterval(refreshPlayer, 5000);
  setInterval(tick, 500);
  document.addEventListener("visibilitychange", refreshPlayer);
}

// ---------- Navigation ----------
function route() {
  const m = location.hash.match(/^#\/liste\/(.+)$/);
  if (m) showList(decodeURIComponent(m[1]));
  else if (location.hash === "#/suche") showSearch();
  else if (location.hash === "#/mix") showMix();
  else {
    showView("home");
    renderHome();
    window.scrollTo(0, homeScroll);
  }
}

function goBack() {
  if (history.length > 1 && location.hash) history.back(); else location.hash = "";
}

async function main() {
  fillIcons();
  try {
    await spotify.handleRedirect();
  } catch (e) {
    toast(e.message, true);
  }

  const res = await fetch("songs.json", { cache: "no-cache" });
  data = await res.json();
  applyPendingEdits();
  // Kategorien, die es nicht mehr gibt, aus dem gespeicherten Filter entfernen
  const names = new Set(data.categories.map((c) => c.name));
  for (const k of Object.keys(state.modes)) if (!names.has(k)) delete state.modes[k];

  paintShuffle();
  document.querySelectorAll("[data-shuffle]").forEach((b) => b.addEventListener("click", () => {
    localStorage.setItem("shuffle", shuffleOn() ? "0" : "1");
    paintShuffle();
  }));
  document.querySelectorAll("[data-back]").forEach((b) => b.addEventListener("click", goBack));
  // Tab nochmals antippen = nach oben scrollen
  document.querySelectorAll(".tabs a").forEach((a) => a.addEventListener("click", () => {
    if (a.classList.contains("on") && a.getAttribute("href") === (location.hash || "#")) window.scrollTo({ top: 0, behavior: "smooth" });
  }));
  window.addEventListener("scroll", onScroll, { passive: true });

  $("listSearchBtn").addEventListener("click", () => {
    $("listSearchBox").hidden ? openListSearch() : ($("listSearchBox").hidden = true, $("listSearch").value = "", renderListSongs());
  });
  $("listSearch").addEventListener("input", renderListSongs);
  $("searchInput").addEventListener("input", runSearch);
  $("searchMore").addEventListener("click", loadSpotifyResults);
  $("searchLogin").addEventListener("click", ensureLogin);
  $("favSave").addEventListener("click", addMix);
  $("play").addEventListener("click", () => playList(listFor("mix"), "Eigener Mix"));
  $("mixList").addEventListener("click", () => { location.hash = "#/liste/mix"; });
  $("mixToSpotify").addEventListener("click", saveMixToSpotify);
  $("sheet").addEventListener("click", (e) => { if (e.target.id === "sheet") closeSheet(); });
  $("logout").addEventListener("click", () => { spotify.logout(); location.reload(); });

  startPlayer();
  if (spotify.isLoggedIn() && inApp.target() === "app") inApp.preload().catch(() => {});
  // Favoriten im Hintergrund laden, damit die Herzen stimmen
  loadFavSongs().then((ok) => ok && !$("home").hidden && renderHome()).catch(() => {});

  window.addEventListener("hashchange", route);
  const back = sessionStorage.getItem("return_hash");
  if (back) { sessionStorage.removeItem("return_hash"); location.hash = back; }
  route();

  // Updates: beim Öffnen und jedes Mal, wenn die App wieder in den Vordergrund kommt,
  // nach einer neuen Version fragen. Ist eine da, lädt die Seite einmal neu.
  if ("serviceWorker" in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register("sw.js").then((reg) => {
      reg.update();
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") reg.update();
      });
    });
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController && !reloaded) { reloaded = true; location.reload(); }
    });
  }
}

main();
