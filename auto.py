"""
Automatisches Update für GitHub Actions (.github/workflows/update-songs.yml).

Macht dasselbe wie 'python sync.py update', aber ohne Mac: liest die Playlists bei
Spotify, gleicht sie mit web/songs.json ab und schreibt web/songs.json neu.

- Der letzte Stand steckt vollständig in web/songs.json (Songs, Kategorien, Playlist-IDs).
  tags.csv und playlists.json auf dem Mac braucht es hier nicht. Der Mac holt sich
  Änderungen beim nächsten 'python sync.py update' selbst aus den Playlists.
- In Spotify wird nur geändert, was nötig ist: einzelne Songs hinzufügen oder entfernen.
  Es wird nie eine Playlist geleert und neu gefüllt. Bricht ein Lauf mittendrin ab,
  holt der nächste den Rest nach.
"""

import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone

import spotipy
from spotipy.cache_handler import MemoryCacheHandler
from spotipy.oauth2 import SpotifyOAuth, SpotifyOauthError

import spotify_client as spc
import tags
import webdata

DATA_FILE = os.path.join("web", "songs.json")
CONFIG_FILE = os.path.join("web", "config.js")
SECRET_NAME = "SPOTIFY_LOGIN"

# GitHub schaltet Zeitpläne in öffentlichen Repos nach 60 Tagen ohne Aktivität ab.
# Darum wird songs.json auch ohne neue Songs spätestens nach so vielen Tagen erneuert.
KEEPALIVE_DAYS = 30

# So beschreibt die App ihre Mixe (web/spotify.js). Sie sind keine Kategorien.
MIX_DESCRIPTION = "Mit der App erstellt"


class Suspicious(Exception):
    """So viele Songs sind auf einmal weg, dass es eher ein Fehler als Absicht ist."""


# ---------- Login ----------

def make_secret(client_secret, refresh_token):
    """Ein einziger Wert für GitHub, damit man nur einmal etwas einfügen muss."""
    return f"{client_secret}:{refresh_token}"


def connect():
    client_secret, _, refresh_token = os.getenv(SECRET_NAME, "").strip().partition(":")
    if not client_secret or not refresh_token:
        sys.exit(f"Das GitHub-Secret {SECRET_NAME} fehlt. Neuen Login holen: 'python setup_copy.py login' in einem Codespace.")
    # GitHub kennt nur den ganzen Wert als geheim. So werden auch die Teile im Protokoll verdeckt.
    print(f"::add-mask::{client_secret}")
    print(f"::add-mask::{refresh_token}")
    with open(CONFIG_FILE, encoding="utf-8") as f:
        text = f.read()
    client_id = json.loads(text[text.index("{"):text.rindex("}") + 1])["clientId"]

    auth = SpotifyOAuth(client_id=client_id, client_secret=client_secret, scope=spc.SCOPES,
                        redirect_uri="http://127.0.0.1:8888/callback",
                        cache_handler=MemoryCacheHandler(), open_browser=False)
    try:
        auth.refresh_access_token(refresh_token)
    except SpotifyOauthError as e:
        if e.error == "invalid_grant":
            sys.exit("Der Spotify-Login ist abgelaufen (Spotify verlangt alle 6 Monate einen neuen). "
                     "Neuen Login holen: 'python setup_copy.py login' in einem Codespace.")
        raise
    return spotipy.Spotify(auth_manager=auth, retries=3)


# ---------- Abgleich ----------

def check_removed(what, before, now, force):
    gone = len(set(before) - set(now))
    if gone > 5 and gone * 2 > len(before) and not force:
        raise Suspicious(
            f"{what}: {gone} von {len(before)} Songs sind weg. Zur Sicherheit wurde nichts geändert. "
            "Falls das Absicht war: auf GitHub 'Run workflow' mit Häkchen bei 'force' starten.")


def find_new_categories(sp, data):
    """
    Eigene Playlists, deren Name mit dem Präfix beginnt (z.B. "Fiona – roadtrip") und die noch
    keine Kategorie sind. Gross/klein und die Art des Strichs sind egal.
    Leere Playlists und Mixe aus der App zählen nicht.
    Gibt ({Kategorie: Playlist-ID}, Liste von Hinweisen) zurück.
    """
    word = re.sub(r"[\s–—-]+$", "", data["prefix"])
    if not word:
        return {}, []
    pattern = re.compile(re.escape(word) + r"\s*[–—-]+\s*(.+)", re.IGNORECASE)
    known = {data["master"], *(c["playlist"] for c in data["categories"])}
    taken = {c["name"].casefold() for c in data["categories"]}
    me = sp.current_user()["id"]
    found, notes = {}, []
    for pl in spc.library_playlists(sp):
        m = pattern.fullmatch((pl.get("name") or "").strip())
        if not m or pl["id"] in known or pl["owner"]["id"] != me:
            continue
        name = m.group(1).strip()
        if name.casefold() in ("mix", "master") or (pl.get("description") or "").startswith(MIX_DESCRIPTION):
            continue
        if name.casefold() in taken:
            notes.append(f"Playlist übersprungen, die Kategorie gibt es schon: {name}")
            continue
        if not spc.read_playlist_songs(sp, pl["id"]):
            notes.append(f"Playlist übersprungen, noch leer: {name}")
            continue
        taken.add(name.casefold())
        found[name] = pl["id"]
    return found, notes


def run(sp, data, force=False):
    """
    Gleicht Spotify mit dem letzten Stand (Inhalt von songs.json) ab.
    Gibt (neuer Stand, Liste der Änderungen als Text) zurück.
    """
    added, notes = find_new_categories(sp, data)
    categories = [c["name"] for c in data["categories"]] + list(added)
    playlists = {c["name"]: c["playlist"] for c in data["categories"] if c["playlist"]} | added
    songs = [{**s, "tags": set(s["tags"])} for s in data["songs"]]
    old_tags = {s["uri"]: set(s["tags"]) for s in songs}
    covers = {s["uri"]: s["image"] for s in songs if s.get("image")}

    # 1. Alles lesen und prüfen, bevor irgendetwas geändert wird
    master = spc.read_playlist_songs(sp, data["master"])
    check_removed("Master-Playlist", old_tags, [s["uri"] for s in master], force)
    in_library = spc.library_playlist_ids(sp)
    current = {}
    for cat, pid in playlists.items():
        current[cat] = spc.read_playlist_songs(sp, pid)
        before = [u for u, t in old_tags.items() if cat in t]
        # Aus der Bibliothek gelöscht heisst nicht, dass die Songs die Kategorie verlieren
        if pid in in_library:
            check_removed(cat, before, [s["uri"] for s in current[cat]], force)
            tags.apply_playlist_edits(songs, cat, before, current[cat])
    for s in master + [s for found in current.values() for s in found]:
        if s.get("image"):
            covers[s["uri"]] = s["image"]

    # 2. Neue Songs aus den Unter-Playlists kommen auch in die Master-Playlist.
    #    Songs, die aus der Master-Playlist entfernt wurden, fallen überall weg.
    in_master = {s["uri"] for s in master}
    new = [s for s in songs if s["uri"] not in in_master and s["uri"] not in old_tags]
    if new:
        spc.add_songs(sp, data["master"], [s["uri"] for s in new])
    merged, _, orphans = tags.merge_with_master(categories, songs, master + new)
    merged = merged[:len(merged) - len(orphans)]

    # 3. Unter-Playlists angleichen
    for cat, pid in playlists.items():
        want = [s["uri"] for s in merged if cat in s["tags"]]
        have = [s["uri"] for s in current[cat]]
        if pid not in in_library:
            spc.restore_to_library(sp, pid)
            missing = [u for u in want if u not in set(have)]
            spc.add_songs(sp, pid, missing)
            continue  # zusätzliche Songs darin zählen beim nächsten Lauf als neu
        spc.remove_songs(sp, pid, [u for u in have if u not in set(want)])

    changes = [f"Neue Kategorie: {c}" for c in added] + describe(old_tags, data["songs"], merged)
    changes += [f"Playlist wiederhergestellt: {c}" for c, p in playlists.items() if p not in in_library]
    return webdata.build(categories, merged, playlists, data["prefix"], data["master"], covers), changes + notes


def describe(old_tags, old_songs, merged):
    lines = []
    for s in merged:
        name, before = f"{s['title']} – {s['artist']}", old_tags.get(s["uri"])
        if before is None:
            lines.append(f"Neu: {name} ({', '.join(sorted(s['tags'])) or 'noch ohne Kategorie'})")
        elif before != s["tags"]:
            parts = [f"+{t}" for t in sorted(s["tags"] - before)] + [f"-{t}" for t in sorted(before - s["tags"])]
            lines.append(f"Kategorie: {name} ({', '.join(parts)})")
    left = {s["uri"] for s in merged}
    return lines + [f"Entfernt: {s['title']} – {s['artist']}" for s in old_songs if s["uri"] not in left]


def needs_write(old, new, now=None):
    """Neu schreiben, wenn sich etwas ausser dem Datum geändert hat oder der Stand alt ist."""
    if {**old, "generated": None} != {**new, "generated": None}:
        return True
    now = now or datetime.now(timezone.utc)
    return now - datetime.fromisoformat(old["generated"]) > timedelta(days=KEEPALIVE_DAYS)


def report(lines):
    """Zeigt das Ergebnis im Protokoll und auf der Übersichtsseite des Laufs."""
    text = "\n".join(lines)
    print(text)
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write("\n".join(f"- {line}" for line in lines) + "\n")


def main():
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    with open(DATA_FILE, encoding="utf-8") as f:
        old = json.load(f)
    try:
        new, changes = run(connect(), old, force=os.getenv("FORCE") == "true")
    except Suspicious as e:
        report([str(e)])
        sys.exit(1)
    if needs_write(old, new):
        with open(DATA_FILE, "w", encoding="utf-8") as f:
            json.dump(new, f, ensure_ascii=False, indent=1)
    untagged = [f"{s['title']} – {s['artist']}" for s in new["songs"] if not s["tags"]]
    report([f"{len(new['songs'])} Songs geprüft, {len(changes)} Änderungen", *changes]
           + ([f"Ohne Kategorie ({len(untagged)}): {'; '.join(untagged)}"] if untagged else []))


if __name__ == "__main__":
    main()
