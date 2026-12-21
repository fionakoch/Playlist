// Hauptlogik der Web-App: Daten laden, Knöpfe anzeigen, Mix erstellen.
import { filterSongs } from "./filter.js";
import * as spotify from "./spotify.js";

const $ = (id) => document.getElementById(id);

// Zustand des Mix-Filters: pro Kategorie "in", "out" oder nichts,
// und pro "out"-Kategorie die Ausnahmen.
let data = null;
let state = JSON.parse(localStorage.getItem("filter_state") || '{"modes":{},"unless":{}}');

const openInSpotify = (playlistId) => {
  // spotify:-Links öffnen direkt die Spotify-App
  location.href = `spotify:playlist:${playlistId}`;
};

function currentRule() {
  const include = [], exclude = [];
  for (const c of data.categories) {
    const mode = state.modes[c.name];
    if (mode === "in") include.push(c.name);
    if (mode === "out") exclude.push({ tag: c.name, unless: state.unless[c.name] || [] });
  }
  return { include, exclude };
}

function saveState() {
  localStorage.setItem("filter_state", JSON.stringify(state));
}

function renderPlaylists() {
  const box = $("playlists");
  box.innerHTML = "";
  const add = (label, sub, key, cls = "") => {
    const a = document.createElement("a");
    a.href = `#/liste/${encodeURIComponent(key)}`; // öffnet die Songliste in der App
    a.className = cls;
    a.innerHTML = `<span></span><small>${sub}</small>`;
    a.querySelector("span").textContent = label;
    box.appendChild(a);
  };
  add("Alles", `${data.songs.length} Songs`, "alle", "all");
  add("❤️ Favoriten", favSongs ? `${favSongs.length} Songs` : "Deine Lieblingssongs", "favoriten", "favs");
  for (const c of data.categories) {
    if (c.count) add(c.name, `${c.count} Songs`, c.name);
  }
}

function renderFilter() {
  const chips = $("chips");
  chips.innerHTML = "";
  for (const c of data.categories) {
    const b = document.createElement("button");
    const mode = state.modes[c.name];
    b.className = "chip" + (mode ? " " + mode : "");
    b.textContent = c.name;
    b.addEventListener("click", () => {
      // egal -> mit -> ohne -> egal
      state.modes[c.name] = mode === undefined ? "in" : mode === "in" ? "out" : undefined;
      if (state.modes[c.name] === undefined) delete state.modes[c.name];
      saveState();
      renderFilter();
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
    div.innerHTML = `<p><span class="tag-out">${c.name}</span> raus, ausser der Song ist auch in:</p>`;
    const row = document.createElement("div");
    row.className = "chips";
    const unless = state.unless[c.name] || [];
    for (const other of data.categories) {
      if (other.name === c.name) continue;
      const b = document.createElement("button");
      const on = unless.includes(other.name);
      b.className = "chip small" + (on ? " unless" : "");
      b.textContent = other.name;
      b.addEventListener("click", () => {
        state.unless[c.name] = on ? unless.filter((n) => n !== other.name) : [...unless, other.name];
        saveState();
        renderFilter();
      });
      row.appendChild(b);
    }
    div.appendChild(row);
    ex.appendChild(div);
  }

  const n = filterSongs(data.songs, currentRule()).length;
  $("count").textContent = `${n} Songs im Mix`;
  $("play").disabled = n === 0;
}

// ---------- Songliste: ansehen, einzeln abspielen, Warteschlange ----------

function listFor(key) {
  if (key === "alle") return { title: "Alles", songs: data.songs, playlist: data.master };
  if (key === "mix") return { title: "Eigener Mix", songs: filterSongs(data.songs, currentRule()), playlist: null };
  const cat = data.categories.find((c) => c.name === key);
  if (!cat) return null;
  return { title: cat.name, songs: data.songs.filter((s) => s.tags.includes(cat.name)), playlist: cat.playlist };
}

let toastTimer = null;
function toast(text, error = false) {
  const el = $("toast");
  el.textContent = text;
  el.className = "toast" + (error ? " error" : "");
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, error ? 6000 : 2500);
}

// Vor dem ersten Abspielen einmal bei Spotify anmelden; danach geht es auf derselben Liste weiter.
async function ensureLogin() {
  if (spotify.isLoggedIn()) return true;
  sessionStorage.setItem("return_hash", location.hash);
  toast("Einmalig bei Spotify anmelden ...");
  await spotify.login();
  return false;
}

async function playback(action, uri) {
  if (!(await ensureLogin())) return false;
  try {
    await action();
    return true;
  } catch (e) {
    if (e instanceof spotify.NoDeviceError) {
      // Spotify-App öffnen, damit es ein Gerät gibt. Danach nochmals tippen.
      toast("Öffne Spotify kurz, dann nochmals tippen.", true);
      setTimeout(() => { location.href = `spotify:track:${uri.split(":").pop()}`; }, 800);
    } else if (e.status === 403) {
      toast("Spotify erlaubt das nur mit Premium (oder der Account ist nicht freigeschaltet).", true);
    } else {
      toast("Hat nicht geklappt: " + e.message, true);
    }
    return false;
  }
}

// Merkt sich, was gerade läuft und was schon in der Warteschlange ist (für die Anzeige)
let playingUri = null;
const queued = new Set();

// ---------- Favoriten (Lieblingssongs, eigene Playlist in ihrem Account) ----------
let favId = null;
let favSongs = null;          // null = noch nicht geladen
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

async function toggleFavorite(song, button) {
  if (!(await ensureLogin())) return;
  try {
    if (favSongs === null) await loadFavSongs();
    if (favUris.has(song.uri)) {
      await spotify.removeSongs(favId, [song.uri]);
      favUris.delete(song.uri);
      favSongs = favSongs.filter((s) => s.uri !== song.uri);
      toast(`Aus Favoriten entfernt: ${song.title}`);
    } else {
      await spotify.addSongs(favId, [song.uri]);
      favUris.add(song.uri);
      favSongs = [song, ...favSongs.filter((s) => s.uri !== song.uri)];
      toast(`❤️ ${song.title}`);
    }
    setHeart(button, favUris.has(song.uri));
    renderPlaylists();
  } catch (e) {
    toast("Hat nicht geklappt: " + e.message, true);
  }
}

function setHeart(button, on) {
  button.textContent = on ? "♥" : "♡";
  button.classList.toggle("fav-on", on);
}

// Eine Zeile in einer Songliste: Tippen = abspielen (danach geht es mit "following" weiter),
// ♡ = Favorit, ＋ = Warteschlange
function songRow(song, following) {
  const li = document.createElement("li");
  li.innerHTML = `<button class="play"><span class="t"></span><span class="a"></span></button>
    <button class="h" aria-label="Favorit"></button>
    <button class="m" aria-label="In Playlists">⋯</button>
    <button class="q" aria-label="Zur Warteschlange">＋</button>`;
  if (song.uri === playingUri) li.classList.add("playing");
  li.querySelector(".t").textContent = song.title;
  li.querySelector(".a").textContent = song.artist;
  li.querySelector(".play").addEventListener("click", async () => {
    const uris = [song.uri, ...following.map((s) => s.uri)];
    if (await playback(() => spotify.play(uris), song.uri)) {
      document.querySelectorAll("li.playing").forEach((x) => x.classList.remove("playing"));
      li.classList.add("playing");
      playingUri = song.uri;
      toast(`▶ ${song.title}`);
    }
  });
  const hb = li.querySelector(".h");
  setHeart(hb, favUris.has(song.uri));
  hb.addEventListener("click", () => toggleFavorite(song, hb));
  li.querySelector(".m").addEventListener("click", () => openSheet(song));
  const qb = li.querySelector(".q");
  if (queued.has(song.uri)) { qb.classList.add("done"); qb.textContent = "✓"; }
  qb.addEventListener("click", async () => {
    if (await playback(() => spotify.addToQueue(song.uri), song.uri)) {
      queued.add(song.uri);
      qb.classList.add("done");
      qb.textContent = "✓";
      toast(`In der Warteschlange: ${song.title}`);
    }
  });
  return li;
}

// ---------- Song in Playlists hinzufügen / entfernen ----------
// Die Playlists sind gemeinsam (collaborative): Änderungen gehen direkt zu Spotify.
// Bis zum nächsten "update" auf dem Mac merkt sich die App sie selbst, damit die Listen stimmen.

const loadEdits = () => JSON.parse(localStorage.getItem("playlist_edits") || "[]");

function applyEdit(e) {
  let song = data.songs.find((s) => s.uri === e.uri);
  if (!song) {
    if (e.op !== "add") return;
    song = { uri: e.uri, title: e.title, artist: e.artist, tags: [] };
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

let sheetSong = null;
function openSheet(song) {
  sheetSong = song;
  const known = data.songs.find((s) => s.uri === song.uri);
  const tagsNow = known ? known.tags : [];
  $("sheetTitle").textContent = song.title;
  const box = $("sheetChips");
  box.innerHTML = "";
  for (const c of data.categories) {
    const b = document.createElement("button");
    const on = tagsNow.includes(c.name);
    b.className = "chip" + (on ? " in" : "");
    b.textContent = c.name;
    b.disabled = !c.playlist;
    b.addEventListener("click", () => toggleInPlaylist(song, c, b));
    box.appendChild(b);
  }
  $("sheet").hidden = false;
}

async function toggleInPlaylist(song, cat, button) {
  if (!(await ensureLogin())) return;
  const known = data.songs.find((s) => s.uri === song.uri);
  const on = known && known.tags.includes(cat.name);
  button.disabled = true;
  try {
    if (on) await spotify.removeSongs(cat.playlist, [song.uri]);
    else await spotify.addSongs(cat.playlist, [song.uri]);
    const edit = { t: Date.now(), op: on ? "remove" : "add", cat: cat.name,
                   uri: song.uri, title: song.title, artist: song.artist };
    localStorage.setItem("playlist_edits", JSON.stringify([...loadEdits(), edit]));
    applyEdit(edit);
    recount();
    button.classList.toggle("in", !on);
    toast(on ? `Aus "${cat.name}" entfernt` : `Zu "${cat.name}" hinzugefügt`);
    renderPlaylists();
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

function closeSheet() {
  $("sheet").hidden = true;
  sheetSong = null;
  // offene Liste neu zeichnen, damit z.B. entfernte Songs verschwinden
  if (location.hash.startsWith("#/liste/")) route();
}

function fillSongs(ol, songs) {
  ol.innerHTML = "";
  const frag = document.createDocumentFragment();
  songs.forEach((song, i) => frag.appendChild(songRow(song, songs.slice(i + 1, i + 100))));
  ol.appendChild(frag);
}

function renderList(list) {
  const q = $("listSearch").value.trim().toLowerCase();
  const shown = list.songs.filter((s) => !q || (s.title + " " + s.artist).toLowerCase().includes(q));
  fillSongs($("songs"), shown);
  $("listCount").textContent = q ? `${shown.length} von ${list.songs.length} Songs` : `${list.songs.length} Songs`;
}

function showView(id) {
  for (const v of ["home", "listView", "searchView"]) $(v).hidden = v !== id;
  document.querySelector("header").hidden = id !== "home";
}

async function showList(key) {
  if (key === "favoriten") {
    showView("listView");
    $("listTitle").textContent = "❤️ Favoriten";
    $("songs").innerHTML = "";
    if (!spotify.isLoggedIn()) {
      $("listCount").textContent = "Mit Spotify anmelden, um Favoriten zu sehen.";
      await ensureLogin();
      return;
    }
    $("listCount").textContent = "Lade ...";
    try { await loadFavSongs(); } catch (e) { toast("Favoriten laden: " + e.message, true); return; }
  }
  const list = key === "favoriten"
    ? { title: "❤️ Favoriten", songs: favSongs, playlist: favId }
    : listFor(key);
  if (!list) { location.hash = ""; return; }
  showView("listView");
  $("listTitle").textContent = list.title;
  $("listSearch").value = "";
  $("listSearch").oninput = () => renderList(list);
  $("listOpen").hidden = !list.playlist && key !== "mix";
  $("listOpen").onclick = () => (key === "mix" ? playMix() : openInSpotify(list.playlist));
  $("listShuffle").onclick = () => {
    const uris = list.songs.map((s) => s.uri);
    for (let i = uris.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [uris[i], uris[j]] = [uris[j], uris[i]];
    }
    if (uris.length) playback(() => spotify.play(uris), uris[0]).then((ok) => ok && toast("🔀 Läuft"));
  };
  renderList(list);
  window.scrollTo(0, 0);
}

function showHome() {
  showView("home");
  renderFilter(); // Zahlen aktuell halten
}

// ---------- Suche: zuerst in ihrer Playlist, dann in ganz Spotify ----------
let searchTimer = null;
let searchState = { query: "", offset: 0, songs: [] };

function showSearch() {
  showView("searchView");
  $("searchInput").focus();
  runSearch();
}

function runSearch() {
  const q = $("searchInput").value.trim();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const local = !words.length ? [] : data.songs.filter((s) => {
    const text = (s.title + " " + s.artist).toLowerCase();
    return words.every((w) => text.includes(w));
  }).slice(0, 30);
  $("localHead").hidden = !local.length;
  fillSongs($("localResults"), local);

  clearTimeout(searchTimer);
  searchState = { query: q, offset: 0, songs: [] };
  fillSongs($("spotifyResults"), []);
  $("searchMore").hidden = true;
  $("spotifyHead").hidden = !q;
  $("searchLogin").hidden = !q || spotify.isLoggedIn();
  if (q && spotify.isLoggedIn()) searchTimer = setTimeout(() => loadSpotifyResults(), 350);
}

async function loadSpotifyResults() {
  const { query, offset } = searchState;
  try {
    const res = await spotify.search(query, offset);
    if (query !== searchState.query) return; // inzwischen weitergetippt
    searchState.songs.push(...res.songs);
    searchState.offset += res.songs.length;
    fillSongs($("spotifyResults"), searchState.songs);
    $("searchMore").hidden = !res.more;
    if (!searchState.songs.length) $("spotifyHead").textContent = "In ganz Spotify: nichts gefunden";
    else $("spotifyHead").textContent = "In ganz Spotify";
  } catch (e) {
    toast("Suche: " + e.message, true);
  }
}

function route() {
  const m = location.hash.match(/^#\/liste\/(.+)$/);
  if (m) showList(decodeURIComponent(m[1]));
  else if (location.hash === "#/suche") showSearch();
  else showHome();
}

// ---------- Favoriten: gespeicherte Mix-Einstellungen ----------

const loadFavorites = () => JSON.parse(localStorage.getItem("favorites") || "[]");
const saveFavorites = (favs) => localStorage.setItem("favorites", JSON.stringify(favs));

function renderFavorites() {
  const favs = loadFavorites();
  const box = $("favorites");
  box.innerHTML = "";
  $("favHint").hidden = favs.length === 0;
  favs.forEach((fav, i) => {
    const b = document.createElement("button");
    b.className = "chip fav";
    b.textContent = fav.name;
    const x = document.createElement("span");
    x.className = "x";
    x.textContent = "✕";
    x.title = "Favorit löschen";
    x.addEventListener("click", (e) => {
      e.stopPropagation();
      saveFavorites(loadFavorites().filter((_, j) => j !== i));
      renderFavorites();
    });
    b.appendChild(x);
    b.addEventListener("click", () => {
      state = JSON.parse(JSON.stringify(fav.state));
      $("shuffle").checked = !!fav.shuffle;
      saveState();
      renderFilter();
      setStatus(`Favorit "${fav.name}" geladen.`);
    });
    box.appendChild(b);
  });
}

function addFavorite() {
  const name = $("favName").value.trim();
  if (!name) return setStatus("Gib dem Mix zuerst einen Namen.", true);
  const favs = loadFavorites().filter((f) => f.name !== name); // gleicher Name = überschreiben
  favs.push({ name, state: JSON.parse(JSON.stringify(state)), shuffle: $("shuffle").checked });
  saveFavorites(favs);
  $("favName").value = "";
  renderFavorites();
  setStatus(`"${name}" gemerkt.`);
}

function setStatus(text, error = false) {
  $("status").textContent = text;
  $("status").className = "status" + (error ? " error" : "");
}

async function playMix() {
  if (!spotify.isLoggedIn()) {
    setStatus("Einmalig bei Spotify anmelden ...");
    await spotify.login(); // verlässt die Seite und kommt zurück
    return;
  }
  const songs = filterSongs(data.songs, currentRule());
  let uris = songs.map((s) => s.uri);
  if ($("shuffle").checked) {
    for (let i = uris.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [uris[i], uris[j]] = [uris[j], uris[i]];
    }
  }
  $("play").disabled = true;
  setStatus("Mix wird erstellt ...");
  try {
    const id = await spotify.fillMix(`${data.prefix}Mix`, uris);
    setStatus("Fertig! Spotify öffnet sich.");
    openInSpotify(id);
  } catch (e) {
    setStatus("Hat nicht geklappt: " + e.message, true);
  } finally {
    $("play").disabled = false;
  }
}

async function main() {
  try {
    await spotify.handleRedirect();
    if (spotify.isLoggedIn() && sessionStorage.getItem("play_after_login")) {
      sessionStorage.removeItem("play_after_login");
      setStatus("Angemeldet. Tippe nochmals auf den Knopf.");
    }
  } catch (e) {
    setStatus(e.message, true);
  }

  const res = await fetch("songs.json", { cache: "no-cache" });
  data = await res.json();
  applyPendingEdits();
  // Kategorien, die es nicht mehr gibt, aus dem gespeicherten Filter entfernen
  const names = new Set(data.categories.map((c) => c.name));
  for (const k of Object.keys(state.modes)) if (!names.has(k)) delete state.modes[k];

  let subtitle = `${data.songs.length} Songs`;
  if (data.prefix) {
    const name = data.prefix.replace(/^Für\s+/i, "").replace(/[\s–-]+$/, "");
    if (name) subtitle = `Für ${name} · ${subtitle}`;
  }
  $("subtitle").textContent = subtitle;
  renderPlaylists();
  renderFilter();
  renderFavorites();
  $("favSave").addEventListener("click", addFavorite);

  $("shuffle").checked = localStorage.getItem("shuffle") === "1";
  $("shuffle").addEventListener("change", () =>
    localStorage.setItem("shuffle", $("shuffle").checked ? "1" : "0"));
  $("play").addEventListener("click", () => {
    if (!spotify.isLoggedIn()) sessionStorage.setItem("play_after_login", "1");
    playMix();
  });
  $("mixList").addEventListener("click", () => { location.hash = "#/liste/mix"; });
  $("sheetClose").addEventListener("click", closeSheet);
  $("sheet").addEventListener("click", (e) => { if (e.target.id === "sheet") closeSheet(); });
  $("openSearch").addEventListener("click", () => { location.hash = "#/suche"; });
  $("searchBack").addEventListener("click", () => {
    if (history.length > 1) history.back(); else location.hash = "";
  });
  $("searchInput").addEventListener("input", runSearch);
  $("searchMore").addEventListener("click", loadSpotifyResults);
  $("searchLogin").addEventListener("click", ensureLogin);
  // Favoriten im Hintergrund laden, damit die Herzen stimmen
  loadFavSongs().then((ok) => ok && renderPlaylists()).catch(() => {});
  $("back").addEventListener("click", () => {
    if (history.length > 1 && location.hash) history.back(); else location.hash = "";
  });
  window.addEventListener("hashchange", route);
  const back = sessionStorage.getItem("return_hash");
  if (back) { sessionStorage.removeItem("return_hash"); location.hash = back; }
  route();

  $("logout").hidden = !spotify.isLoggedIn();
  $("logout").addEventListener("click", () => { spotify.logout(); location.reload(); });

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
}

main();
