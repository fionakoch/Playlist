"""
Alles, was direkt mit Spotify spricht.

Zugangsdaten kommen aus der Datei .env (siehe config.example.env).
Beim ersten Start öffnet sich der Browser: Dort mit deinem Spotify-Account
einloggen und "Zustimmen" klicken. Danach merkt sich spotipy den Login in
der Datei .cache (auch die ist geheim und steht in .gitignore).

Hinweis zur Spotify-API (Stand Dezember 2026, "Development Mode"):
- Songs einer Playlist liest man über /playlists/{id}/items (früher /tracks).
- Im Ergebnis heisst ein Song "item" (früher "track").
- Nur bei EIGENEN Playlists liefert Spotify die Songliste mit.
spotipy ab Version 2.26 benutzt die neuen Adressen bereits.
"""

import os
import sys

import spotipy
from dotenv import load_dotenv
from spotipy.oauth2 import SpotifyOAuth

# Berechtigungen, die das Skript bei deinem Account anfragt.
SCOPES = " ".join([
    "playlist-read-private",
    "playlist-read-collaborative",
    "playlist-modify-private",
    "playlist-modify-public",
    "ugc-image-upload",  # für eigene Cover-Bilder
])

# Spotify erlaubt maximal 100 Songs pro Anfrage beim Hinzufügen.
CHUNK = 100


def load_settings():
    """Liest die .env-Datei und prüft, ob alles Nötige drinsteht."""
    load_dotenv()
    needed = ["SPOTIPY_CLIENT_ID", "SPOTIPY_CLIENT_SECRET", "MASTER_PLAYLIST"]
    missing = [n for n in needed
               if not os.getenv(n) or os.getenv(n).startswith("hier-")
               or os.getenv(n).endswith("/...")]
    if missing:
        sys.exit(
            "Fehlende Einstellungen in der Datei .env: " + ", ".join(missing) +
            "\nTipp: config.example.env kopieren, in .env umbenennen und ausfüllen."
        )
    return {
        "master": os.getenv("MASTER_PLAYLIST"),
        "prefix": os.getenv("PLAYLIST_PREFIX", ""),
        "public": os.getenv("PLAYLISTS_PUBLIC", "true").strip().lower() == "true",
        # Gemeinsame Playlists: beide können Songs hinzufügen/entfernen (immer privat)
        "shared": os.getenv("PLAYLISTS_SHARED", "true").strip().lower() == "true",
        "redirect_uri": os.getenv("SPOTIPY_REDIRECT_URI", "http://127.0.0.1:8888/callback"),
    }


def connect(settings):
    """Loggt dich bei Spotify ein und gibt ein spotipy-Objekt zurück."""
    auth = SpotifyOAuth(
        scope=SCOPES,
        redirect_uri=settings["redirect_uri"],
        cache_path=".cache",
        open_browser=True,
    )
    return spotipy.Spotify(auth_manager=auth, retries=3)


def _entry_item(entry):
    """Holt den Song aus einem Playlist-Eintrag (neues Feld 'item', altes 'track')."""
    return entry.get("item") or entry.get("track")


def _small_image(item):
    """Kleinstes Album-Cover (64x64) für die Songlisten in der App, sonst None."""
    images = (item.get("album") or {}).get("images") or []
    return min(images, key=lambda i: i.get("width") or 9999)["url"] if images else None


def read_playlist_songs(sp, playlist):
    """
    Liest alle Songs einer (eigenen) Playlist, in der richtigen Reihenfolge.
    Gibt eine Liste von {"uri", "title", "artist"} zurück.
    Lokale Dateien, Podcasts und doppelte Songs werden übersprungen.
    """
    songs, seen, skipped = [], set(), []
    page = sp.playlist_items(playlist, limit=50, additional_types=("track",))
    while page:
        for entry in page["items"]:
            item = _entry_item(entry)
            if not item or item.get("type") != "track":
                continue
            if entry.get("is_local") or item.get("is_local"):
                skipped.append(item.get("name", "?") + " (lokale Datei)")
                continue
            uri = item["uri"]
            if uri in seen:
                skipped.append(item["name"] + " (doppelt)")
                continue
            seen.add(uri)
            songs.append({
                "uri": uri,
                "title": item["name"],
                "artist": ", ".join(a["name"] for a in item.get("artists", [])),
                "artist_ids": [a["id"] for a in item.get("artists", []) if a.get("id")],
                "image": _small_image(item),
            })
        page = sp.next(page) if page.get("next") else None
    for s in skipped:
        print(f"  übersprungen: {s}")
    return songs


def artist_genres(sp, artist_ids):
    """
    Holt die Spotify-Genres pro Interpret. Gibt {artist_id: [genres]} zurück.
    Die Abfrage für mehrere Interpreten auf einmal hat Spotify 2026 entfernt,
    darum eine Anfrage pro Interpret (bei ~300 Interpreten dauert das etwa eine Minute).
    """
    result = {}
    for n, aid in enumerate(artist_ids, 1):
        try:
            result[aid] = sp.artist(aid).get("genres") or []
        except spotipy.SpotifyException as e:
            print(f"  Interpret {aid} übersprungen: {e.http_status}")
            result[aid] = []
        if n % 50 == 0:
            print(f"  {n} von {len(artist_ids)} Interpreten ...")
    return result


def find_my_playlist(sp, name):
    """Sucht unter deinen Playlists eine mit genau diesem Namen. Gibt die ID oder None zurück."""
    me = sp.current_user()["id"]
    page = sp.current_user_playlists(limit=50)
    while page:
        for pl in page["items"]:
            if pl and pl["name"] == name and pl["owner"]["id"] == me:
                return pl["id"]
        page = sp.next(page) if page.get("next") else None
    return None


def library_playlists(sp):
    """Alle Playlists in deiner Bibliothek."""
    found = []
    page = sp.current_user_playlists(limit=50)
    while page:
        found += [pl for pl in page["items"] if pl]
        page = sp.next(page) if page.get("next") else None
    return found


def library_playlist_ids(sp):
    """IDs aller Playlists in deiner Bibliothek."""
    return {pl["id"] for pl in library_playlists(sp)}


def restore_to_library(sp, playlist_id):
    """Holt eine gelöschte Playlist zurück ("Löschen" entfernt sie bei Spotify nur aus der Bibliothek)."""
    sp.current_user_follow_playlist(playlist_id)


def create_playlist(sp, name, public, description=""):
    """Erstellt eine neue Playlist auf deinem Account und gibt die ID zurück."""
    pl = sp.current_user_playlist_create(name, public=public, description=description)
    return pl["id"]


def playlist_exists(sp, playlist_id):
    try:
        sp.playlist(playlist_id, fields="id")
        return True
    except spotipy.SpotifyException:
        return False


def add_songs(sp, playlist, uris):
    """Hängt Songs hinten an eine Playlist an (in 100er-Paketen)."""
    for start in range(0, len(uris), CHUNK):
        sp.playlist_add_items(playlist, uris[start:start + CHUNK])


def remove_songs(sp, playlist, uris):
    """Entfernt einzelne Songs aus einer Playlist (in 100er-Paketen)."""
    for start in range(0, len(uris), CHUNK):
        sp.playlist_remove_all_occurrences_of_items(playlist, uris[start:start + CHUNK])


def set_playlist_songs(sp, playlist_id, uris):
    """
    Ersetzt den kompletten Inhalt einer Playlist durch die gegebenen Songs.
    Die ersten 100 ersetzen den alten Inhalt, der Rest wird in 100er-Paketen angehängt.
    """
    sp.playlist_replace_items(playlist_id, uris[:CHUNK])
    for start in range(CHUNK, len(uris), CHUNK):
        sp.playlist_add_items(playlist_id, uris[start:start + CHUNK])
