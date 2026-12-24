"""
Einmalige Einrichtung: kopiert die Songs und Kategorien aus web/songs.json in DEINEN Spotify-Account.

    python setup_copy.py "Fiona – "    Playlists anlegen, danach den Login für GitHub anzeigen
    python setup_copy.py login         nur einen neuen Login anzeigen (alle 6 Monate nötig)

Der Text in Anführungszeichen steht vor jedem Playlist-Namen. Nichts Geheimes wird gespeichert.
"""
import getpass
import json
import sys

import spotipy
from spotipy.cache_handler import MemoryCacheHandler
from spotipy.oauth2 import SpotifyOAuth

import auto
import spotify_client as spc
import webdata

ORIGINAL_MASTER = "7hhoUBJtYLdIpOVBKTjwuz"  # die Playlist, von der diese Kopie stammt


def login():
    client_id = input("Client ID: ").strip()
    secret = getpass.getpass("Client Secret (bleibt beim Einfügen unsichtbar): ").strip()
    auth = SpotifyOAuth(client_id=client_id, client_secret=secret, scope=spc.SCOPES,
                        redirect_uri="http://127.0.0.1:8888/callback",
                        cache_handler=MemoryCacheHandler(), open_browser=False)
    sp = spotipy.Spotify(auth_manager=auth, retries=3)
    print(f"Angemeldet als: {sp.current_user().get('display_name')}")
    token = auth.cache_handler.get_cached_token()["refresh_token"]
    return sp, client_id, auto.make_secret(secret, token)


def fill(sp, name, uris):
    """Playlist anlegen (oder die von einem abgebrochenen Lauf wiederverwenden) und füllen."""
    pid = spc.find_my_playlist(sp, name) or spc.create_playlist(sp, name, public=False)
    spc.set_playlist_songs(sp, pid, uris)
    print(f"  {name}: {len(uris)} Songs")
    return pid


def copy_playlists(sp, client_id, prefix):
    with open(auto.DATA_FILE, encoding="utf-8") as f:
        data = json.load(f)
    if data["master"] != ORIGINAL_MASTER:
        sys.exit("Die Einrichtung ist schon gelaufen. Nochmals würde sie deine Änderungen überschreiben. "
                 "Für einen neuen Login: python setup_copy.py login")
    songs = data["songs"]
    names = [c["name"] for c in data["categories"]]
    master = fill(sp, prefix + "Master", [s["uri"] for s in songs])
    playlists = {n: fill(sp, prefix + n, [s["uri"] for s in songs if n in s["tags"]]) for n in names}
    covers = {s["uri"]: s["image"] for s in songs if s.get("image")}
    new = webdata.build(names, songs, playlists, prefix, master, covers)
    with open(auto.DATA_FILE, "w", encoding="utf-8") as f:
        json.dump(new, f, ensure_ascii=False, indent=1)
    with open(auto.CONFIG_FILE, "w", encoding="utf-8") as f:
        f.write("// Client-ID der Spotify-App. Sie ist nicht geheim (das Client Secret schon!).\n")
        f.write(f"window.APP_CONFIG = {json.dumps({'clientId': client_id})};\n")


def main():
    if len(sys.argv) != 2 or not sys.argv[1].strip():
        sys.exit(__doc__)
    sp, client_id, value = login()
    if sys.argv[1] != "login":
        copy_playlists(sp, client_id, sys.argv[1])
    input("\nJetzt kommt der Login für GitHub. Er ist geheim: nie in einen Chat einfügen.\n"
          "Drücke Enter, um ihn anzuzeigen.")
    print(f"\n{value}\n\nAuf GitHub als Secret {auto.SECRET_NAME} speichern, danach hier eintippen: clear")


if __name__ == "__main__":
    main()
