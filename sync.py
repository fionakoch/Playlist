"""
Hauptprogramm. Aufruf im Terminal (im Projektordner, mit aktivierter Umgebung):

    python sync.py check        Login testen und Master-Playlist anzeigen
    python sync.py export       Songs aus der Master-Playlist in tags.csv übernehmen
    python sync.py sync         Pro Kategorie eine Unter-Playlist erstellen/aktualisieren
    python sync.py web          Daten für die Web-App erzeugen (web/songs.json)
    python sync.py update       Alles in einem: export --aufraeumen, sync, Web-Daten,
                                danach web/songs.json auf GitHub hochladen
    python sync.py github       Einmalig (und alle 6 Monate): Login für das automatische
                                Update auf GitHub hinterlegen, siehe auto.py
    python sync.py genres       Spotify-Genres als Hinweis fürs Tagging-Tool holen (genres.json)
    python sync.py mix ...      Einen gefilterten Mix als Playlist erstellen (zum Testen)

Beispiele für mix:
    python sync.py mix --ohne "Hip-Hop ausser Kanye" --ohne Reggae
    python sync.py mix --nur Dinner,Chill --ohne Party

Mit --probe (bei sync und mix) wird nur angezeigt, was passieren würde,
ohne etwas bei Spotify zu ändern.
"""

import argparse
import json
import os
import subprocess
import sys
import webbrowser
from datetime import date

import auto
import filters
import spotify_client as spc
import tags
import webdata

TAGS_FILE = "tags.csv"
STATE_FILE = "playlists.json"      # merkt sich, welche Kategorie welche Playlist-ID hat
COVERS_FILE = "covers.json"        # Album-Cover pro Song für die App (von 'export')
GENRES_FILE = "genres.json"        # optionaler Genre-Hinweis fürs Tagging-Tool
WEB_DATA_FILE = os.path.join("web", "songs.json")
WEB_CONFIG_FILE = os.path.join("web", "config.js")
MIX_NAME = "Mix"


# ---------- kleine Hilfsfunktionen ----------

def load_state():
    if os.path.exists(STATE_FILE):
        with open(STATE_FILE, encoding="utf-8") as f:
            return json.load(f)
    return {"playlists": {}}


def save_state(state):
    with open(STATE_FILE, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False, indent=2)


def get_or_create_playlist(sp, state, key, name, settings, probe):
    """
    Findet die Playlist für eine Kategorie oder legt sie neu an.
    Zuerst über die gespeicherte ID (so bleibt die Playlist dieselbe, auch wenn
    du sie umbenennst), dann über den Namen, sonst wird sie neu erstellt.
    """
    saved = state["playlists"].get(key)
    if saved and spc.playlist_exists(sp, saved):
        return saved
    found = spc.find_my_playlist(sp, name)
    if found:
        state["playlists"][key] = found
        return found
    if probe:
        print(f"  (würde neue Playlist '{name}' erstellen)")
        return None
    print(f"  Neue Playlist erstellt: {name}")
    new_id = spc.create_playlist(sp, name, settings["public"] and not settings["shared"])
    state["playlists"][key] = new_id
    return new_id


def load_tagged_songs_in_master_order(sp, settings, just_added=()):
    """
    Liest die Master-Playlist und die Tabelle und kombiniert beides:
    Reihenfolge und Songs aus der Master-Playlist, Kategorien aus der Tabelle.
    just_added: Songs, die gerade erst in die Master-Playlist kamen. Spotify zeigt sie
    beim Lesen manchmal noch nicht, darum werden sie hier ergänzt.
    """
    categories, tagged = tags.read_tags(TAGS_FILE)
    if not categories:
        sys.exit("tags.csv hat noch keine Kategorie-Spalten. Zuerst 'python sync.py export' "
                 "ausführen und Kategorien als Spalten hinzufügen.")
    master = spc.read_playlist_songs(sp, settings["master"])
    seen = {s["uri"] for s in master}
    master += [s for s in just_added if s["uri"] not in seen]
    by_uri = {s["uri"]: s for s in tagged}

    songs, untagged = [], 0
    for m in master:
        t = by_uri.get(m["uri"])
        if t is None:
            untagged += 1
        songs.append({**m, "tags": set(t["tags"]) if t else set()})
    if untagged:
        print(f"Hinweis: {untagged} Songs aus der Master-Playlist fehlen noch in tags.csv. "
              "Führe 'python sync.py export' aus und setze die Kreuze.")
    return categories, songs


# ---------- die einzelnen Befehle ----------

def cmd_check(args, settings):
    sp = spc.connect(settings)
    me = sp.current_user()
    print(f"Eingeloggt als: {me.get('display_name') or me['id']}")
    pl = sp.playlist(settings["master"], fields="name,owner.id")
    print(f"Master-Playlist: {pl['name']}")
    if pl["owner"]["id"] != me["id"]:
        print("Achtung: Die Master-Playlist gehört nicht dir. Spotify liefert die Songs "
              "nur bei eigenen Playlists.")
    songs = spc.read_playlist_songs(sp, settings["master"])
    print(f"Songs darin: {len(songs)}")
    print("Alles bereit!")


def cmd_export(args, settings):
    sp = spc.connect(settings)
    categories, tagged = tags.read_tags(TAGS_FILE)

    # Neue Kategorien über --kategorien hinzufügen
    for name in (args.kategorien or "").split(","):
        name = name.strip()
        if name and name not in categories:
            categories.append(name)
            print(f"Neue Kategorie-Spalte: {name}")

    print("Lese Master-Playlist ...")
    master = spc.read_playlist_songs(sp, settings["master"])
    save_covers(master)
    merged, new_count, orphans = tags.merge_with_master(categories, tagged, master)
    if args.aufraeumen and orphans:
        merged = merged[:len(merged) - len(orphans)]
        print(f"{len(orphans)} Songs entfernt, die nicht mehr in der Master-Playlist sind:")
        for s in orphans:
            print(f"  - {s['title']} – {s['artist']}")
        orphans = []
    tags.write_tags(TAGS_FILE, categories, merged)

    print(f"{TAGS_FILE} gespeichert: {len(master)} Songs, davon {new_count} neu.")
    if orphans:
        print(f"{len(orphans)} Songs stehen noch in der Tabelle, sind aber nicht mehr in der "
              "Master-Playlist (am Ende der Tabelle). Entfernen mit "
              "'python sync.py export --aufraeumen':")
        for s in orphans:
            print(f"  - {s['title']} – {s['artist']}")
    untagged = sum(1 for s in merged if not s["tags"])
    if untagged:
        print(f"{untagged} Songs haben noch kein Kreuz.")


def pull_playlist_edits(sp, settings, state, in_library):
    """
    Holt Änderungen aus den Unter-Playlists zurück in tags.csv, bevor sie neu
    geschrieben werden. So gehen Songs, die du oder sie in Spotify oder in der App
    hinzugefügt oder entfernt haben, nicht verloren.
    Aus der Bibliothek gelöschte Playlists werden übersprungen: Löschen heisst nicht,
    dass die Songs die Kategorie verlieren sollen. cmd_sync stellt sie wieder her.
    """
    snapshots = state.get("snapshots", {})
    categories, tagged = tags.read_tags(TAGS_FILE)
    new_songs, changed = [], False
    for cat in categories:
        pid = state["playlists"].get(cat)
        if pid not in in_library or cat not in snapshots or not spc.playlist_exists(sp, pid):
            continue
        current = spc.read_playlist_songs(sp, pid)
        added, removed, new = tags.apply_playlist_edits(tagged, cat, snapshots[cat], current)
        new_songs += [s for s in new if s not in new_songs]
        save_covers(current)
        if added or removed:
            changed = True
            print(f"  {cat}: {added} hinzugefügt, {removed} entfernt (in Spotify geändert)")
    if new_songs:
        print(f"  {len(new_songs)} neue Songs kommen auch in die Master-Playlist:")
        for s in new_songs:
            print(f"    + {s['title']} – {s['artist']}")
        spc.add_songs(sp, settings["master"], [s["uri"] for s in new_songs])
    if changed:
        tags.write_tags(TAGS_FILE, categories, tagged)
    return new_songs


def load_covers():
    if os.path.exists(COVERS_FILE):
        with open(COVERS_FILE, encoding="utf-8") as f:
            return json.load(f)
    return {}


def save_covers(songs):
    covers = load_covers()
    covers.update({s["uri"]: s["image"] for s in songs if s.get("image")})
    with open(COVERS_FILE, "w", encoding="utf-8") as f:
        json.dump(covers, f)


def cmd_sync(args, settings):
    sp = spc.connect(settings)
    state = load_state()
    just_added = []
    if not args.probe:
        in_library = spc.library_playlist_ids(sp)
        just_added = pull_playlist_edits(sp, settings, state, in_library)
    categories, songs = load_tagged_songs_in_master_order(sp, settings, just_added)

    for cat in categories:
        uris = [s["uri"] for s in songs if cat in s["tags"]]
        name = settings["prefix"] + cat
        print(f"{name}: {len(uris)} Songs")
        if args.probe:
            continue
        old_pid = state["playlists"].get(cat)
        pid = get_or_create_playlist(sp, state, cat, name, settings, args.probe)
        if pid == old_pid and pid not in in_library:
            spc.restore_to_library(sp, pid)
            print("  war aus der Bibliothek gelöscht, ist jetzt wieder da")
        spc.set_playlist_songs(sp, pid, uris)
        state.setdefault("snapshots", {})[cat] = uris  # Stand merken für pull_playlist_edits
        # Name und Freigabe jedes Mal setzen: so wirken Änderungen an PLAYLIST_PREFIX,
        # PLAYLISTS_SHARED oder PLAYLISTS_PUBLIC in .env auch auf bestehende Playlists.
        # Gemeinsame ("collaborative") Playlists sind bei Spotify immer privat.
        sp.playlist_change_details(pid, name=name,
                                   public=False if settings["shared"] else settings["public"],
                                   collaborative=settings["shared"],
                                   description=f"{cat} · {len(uris)} Songs · "
                                   f"aktualisiert am {date.today():%d.%m.%Y}")
        save_state(state)  # nach jeder Playlist speichern, falls etwas schiefgeht

    if args.probe:
        print("(Probelauf: nichts wurde geändert)")
    else:
        print("Fertig! Alle Unter-Playlists sind aktuell.")
        write_web_files(settings)  # Web-App-Daten gleich mit aktualisieren


def cmd_mix(args, settings):
    rule = filters.parse_rule(args.nur, args.ohne)
    sp = spc.connect(settings)
    categories, songs = load_tagged_songs_in_master_order(sp, settings)

    unknown = [c for c in filters.rule_categories(rule) if c not in categories]
    if unknown:
        sys.exit(f"Unbekannte Kategorie(n): {unknown}. Vorhanden: {categories}")

    result = filters.filter_songs(songs, rule)
    print(f"Regel: {json.dumps(rule, ensure_ascii=False)}")
    print(f"{len(result)} von {len(songs)} Songs passen.")
    if args.probe:
        for s in result[:20]:
            print(f"  {s['title']} – {s['artist']}")
        if len(result) > 20:
            print(f"  ... und {len(result) - 20} weitere")
        return

    state = load_state()
    name = settings["prefix"] + MIX_NAME
    pid = get_or_create_playlist(sp, state, "__mix__", name, settings, False)
    spc.set_playlist_songs(sp, pid, [s["uri"] for s in result])
    save_state(state)
    print(f"Playlist '{name}' aktualisiert: https://open.spotify.com/playlist/{pid}")


GITHUB_UPLOAD = "https://github.com/{repo}/upload/main/web"


def cmd_update(args, settings):
    """
    Der normale Weg nach jeder Änderung (Songs in Spotify oder Kategorien im Tagging-Tool):
    1. Master-Playlist neu einlesen, gelöschte Songs entfernen
    2. Unter-Playlists aktualisieren und web/songs.json schreiben
    3. GitHub-Upload-Seite und den Ordner mit songs.json öffnen
    """
    print("== 1/3 Master-Playlist einlesen")
    cmd_export(argparse.Namespace(kategorien=None, aufraeumen=True), settings)
    print("\n== 2/3 Unter-Playlists und Web-Daten")
    cmd_sync(argparse.Namespace(probe=False), settings)
    print("\n== 3/3 Web-App aktualisieren")
    url = GITHUB_UPLOAD.format(repo=os.getenv("GITHUB_REPO", "yakoch16/Spotify-playlist"))
    print(f"Ziehe die Datei web/songs.json auf diese Seite und klicke 'Commit changes':\n  {url}")
    print("Nach etwa einer Minute ist die App auf dem Handy aktuell.")
    webbrowser.open(url)
    if sys.platform == "darwin":
        subprocess.run(["open", "-R", WEB_DATA_FILE])  # zeigt songs.json im Finder


def cmd_github(args, settings):
    """
    Macht einen frischen Spotify-Login und kopiert ihn in die Zwischenablage, damit du ihn
    auf GitHub als Secret einfügen kannst. Der Wert ist geheim und wird nicht angezeigt.
    """
    if os.path.exists(".cache"):
        os.remove(".cache")  # neuer Login = neue 6 Monate Laufzeit
    sp = spc.connect(settings)
    print(f"Eingeloggt als: {sp.current_user().get('display_name')}")
    token = sp.auth_manager.cache_handler.get_cached_token()["refresh_token"]
    value = auto.make_secret(os.environ["SPOTIPY_CLIENT_SECRET"], token)
    subprocess.run(["pbcopy"], input=value, text=True, check=True)
    repo = os.getenv("GITHUB_REPO", "yakoch16/Spotify-playlist")
    print(f"""
Der Login ist in der Zwischenablage. Im Browser öffnet sich jetzt GitHub:
  1. Name:   {auto.SECRET_NAME}
  2. Secret: mit Cmd+V einfügen
  3. "Add secret" klicken
Gibt es {auto.SECRET_NAME} schon, stattdessen dort den Stift anklicken und den Wert ersetzen:
  https://github.com/{repo}/settings/secrets/actions
""")
    webbrowser.open(f"https://github.com/{repo}/settings/secrets/actions/new")


def cmd_genres(args, settings):
    """
    Schreibt genres.json: pro Song die Spotify-Genres seiner Interpreten.
    Das Tagging-Tool zeigt sie als kleinen Hinweis an. Rein optional.
    """
    sp = spc.connect(settings)
    print("Lese Master-Playlist ...")
    master = spc.read_playlist_songs(sp, settings["master"])
    artist_ids = list(dict.fromkeys(a for s in master for a in s["artist_ids"]))
    print(f"Hole Genres für {len(artist_ids)} Interpreten ...")
    by_artist = spc.artist_genres(sp, artist_ids)
    genres = {}
    for s in master:
        merged = [g for a in s["artist_ids"] for g in by_artist.get(a, [])]
        genres[s["uri"]] = list(dict.fromkeys(merged))[:6]
    with open(GENRES_FILE, "w", encoding="utf-8") as f:
        json.dump(genres, f, ensure_ascii=False, indent=1)
    with_genre = sum(1 for g in genres.values() if g)
    print(f"{GENRES_FILE} gespeichert: {with_genre} von {len(genres)} Songs haben ein Genre.")


def cmd_web(args, settings):
    """
    Schreibt web/songs.json: alle Songs mit ihren Kategorien und die Links
    zu den Unter-Playlists. Die Web-App liest nur diese Datei, sie braucht
    dafür keinen Zugriff auf deinen Account.
    Braucht selbst keine Verbindung zu Spotify: alles kommt aus tags.csv
    (die Reihenfolge dort ist dank 'export' schon die der Master-Playlist).
    """
    write_web_files(settings)


def write_web_files(settings):
    categories, songs = tags.read_tags(TAGS_FILE)
    if not songs:
        sys.exit("tags.csv ist leer. Zuerst 'python sync.py export' ausführen.")
    data = webdata.build(
        categories, songs, load_state()["playlists"],
        prefix=settings["prefix"], master_id=webdata.playlist_id(settings["master"]),
        covers=load_covers(),
    )
    with open(WEB_DATA_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)

    # Die Client-ID ist für die Web-App nötig und nicht geheim (das Secret schon!).
    with open(WEB_CONFIG_FILE, "w", encoding="utf-8") as f:
        f.write("// Automatisch erzeugt von 'python sync.py web'. Enthält KEIN Secret.\n")
        f.write(f"window.APP_CONFIG = {json.dumps({'clientId': os.getenv('SPOTIPY_CLIENT_ID')})};\n")

    missing = [c["name"] for c in data["categories"] if not c["playlist"]]
    print(f"{WEB_DATA_FILE} gespeichert ({len(songs)} Songs, {len(categories)} Kategorien).")
    if missing:
        print(f"Hinweis: Für {missing} gibt es noch keine Playlist. Zuerst 'python sync.py sync'.")


# ---------- Programmstart ----------

def main():
    parser = argparse.ArgumentParser(description="Spotify-Playlist-Sortierer")
    sub = parser.add_subparsers(dest="befehl", required=True)

    sub.add_parser("check", help="Login testen")

    p = sub.add_parser("export", help="Master-Playlist in tags.csv übernehmen")
    p.add_argument("--kategorien", help='Neue Kategorie-Spalten, z.B. "Dinner,Reggae"')
    p.add_argument("--aufraeumen", action="store_true",
                   help="Songs, die nicht mehr in der Master-Playlist sind, aus tags.csv entfernen")

    p = sub.add_parser("sync", help="Unter-Playlists erstellen/aktualisieren")
    p.add_argument("--probe", action="store_true", help="nur anzeigen, nichts ändern")

    p = sub.add_parser("mix", help="Gefilterten Mix erstellen")
    p.add_argument("--nur", action="append", help='nur diese Kategorien, z.B. "Dinner,Chill"')
    p.add_argument("--ohne", action="append", help='z.B. "Hip-Hop ausser Kanye" (mehrfach möglich)')
    p.add_argument("--probe", action="store_true", help="nur anzeigen, nichts ändern")

    sub.add_parser("web", help="Daten für die Web-App erzeugen")
    sub.add_parser("github", help="Login für das automatische Update auf GitHub hinterlegen")
    sub.add_parser("genres", help="Spotify-Genres fürs Tagging-Tool holen")
    sub.add_parser("update", help="export + sync + Web-Daten, danach songs.json hochladen")

    args = parser.parse_args()
    # Immer im Projektordner arbeiten, egal von wo aus das Skript gestartet wird
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    settings = spc.load_settings()
    commands = {"check": cmd_check, "export": cmd_export, "sync": cmd_sync,
                "mix": cmd_mix, "web": cmd_web, "genres": cmd_genres, "github": cmd_github, "update": cmd_update}
    commands[args.befehl](args, settings)


if __name__ == "__main__":
    main()
