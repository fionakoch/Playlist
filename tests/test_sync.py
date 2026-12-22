"""Eine aus der Bibliothek gelöschte Unter-Playlist muss beim Sync vollständig zurückkommen."""
import argparse
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import sync
import tags


def song(n):
    return {"uri": f"spotify:track:{n}", "title": f"Song {n}", "artist": "X", "artist_ids": [], "image": None}


class FakeSpotify:
    """Merkt sich Playlists und Bibliothek. 'gone' ist gelöscht, der Inhalt evtl. leer."""
    def __init__(self, playlists, library):
        self.playlists, self.library = playlists, set(library)

    def current_user_playlists(self, limit):
        return {"items": [{"id": i} for i in self.library], "next": None}

    def current_user_follow_playlist(self, pid):
        self.library.add(pid)

    def playlist(self, pid, fields=None):
        return {"id": pid}

    def playlist_items(self, pid, limit, additional_types):
        return {"items": [{"item": {"type": "track", "uri": u, "name": u, "artists": []}}
                          for u in self.playlists[pid]], "next": None}

    def playlist_replace_items(self, pid, uris):
        self.playlists[pid] = list(uris)

    def playlist_add_items(self, pid, uris):
        self.playlists[pid] += uris

    def playlist_change_details(self, pid, **kwargs):
        pass


class GeloeschtePlaylist(unittest.TestCase):
    def test_kommt_mit_allen_songs_zurueck(self):
        uris = [song(1)["uri"], song(2)["uri"]]
        for inhalt in (uris, []):  # egal ob Spotify den Inhalt noch zeigt
            with self.subTest(inhalt=inhalt), tempfile.TemporaryDirectory() as tmp:
                old = os.getcwd()
                os.chdir(tmp)
                try:
                    songs = [{**song(1), "tags": {"classics", "indie"}}, {**song(2), "tags": {"classics"}}]
                    tags.write_tags("tags.csv", ["classics", "indie"], songs)
                    sync.save_state({"playlists": {"classics": "gone", "indie": "da"},
                                     "snapshots": {"classics": uris, "indie": uris[:1]}})
                    sp = FakeSpotify({"master": uris, "gone": list(inhalt), "da": []}, ["master", "da"])
                    settings = {"master": "master", "prefix": "P – ", "public": False, "shared": True}
                    with mock.patch.object(sync.spc, "connect", return_value=sp), \
                            mock.patch.object(sync, "write_web_files"), mock.patch("builtins.print"):
                        sync.cmd_sync(argparse.Namespace(probe=False), settings)
                    self.assertIn("gone", sp.library)
                    self.assertEqual(sp.playlists["gone"], uris)
                    # Echte Änderungen in vorhandenen Playlists zählen weiterhin
                    self.assertEqual(sp.playlists["da"], [])
                finally:
                    os.chdir(old)


if __name__ == "__main__":
    unittest.main()
