"""Automatisches Update: Änderungen in Spotify müssen in songs.json landen, ohne etwas zu verlieren."""
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import auto  # noqa: E402
import webdata  # noqa: E402


class FakeSpotify:
    """Playlists als Listen von URIs. Wie bei Spotify: Schreiben geht nur, wenn sie in der Bibliothek sind."""
    def __init__(self, playlists, library=None, names=None):
        self.names = names or {}  # {ID: (Name, Beschreibung, Besitzer)}
        self.playlists = {k: list(v) for k, v in playlists.items()}
        self.library = set(playlists if library is None else library)
        self.writes = []

    def current_user_playlists(self, limit):
        info = {i: self.names.get(i, (i, "", "ich")) for i in sorted(self.library)}
        return {"items": [{"id": i, "name": n, "description": d, "owner": {"id": o}}
                          for i, (n, d, o) in info.items()], "next": None}

    def current_user(self):
        return {"id": "ich"}

    def current_user_follow_playlist(self, pid):
        self.library.add(pid)

    def playlist_items(self, pid, limit, additional_types):
        return {"items": [{"item": {"type": "track", "uri": u, "name": u, "artists": []}}
                          for u in self.playlists[pid]], "next": None}

    def playlist_add_items(self, pid, uris):
        assert pid in self.library
        self.writes.append(("add", pid, uris))
        self.playlists[pid] += uris

    def playlist_remove_all_occurrences_of_items(self, pid, uris):
        assert pid in self.library
        self.writes.append(("remove", pid, uris))
        self.playlists[pid] = [u for u in self.playlists[pid] if u not in uris]


def state(tagged):
    songs = [{"uri": u, "title": u, "artist": "", "tags": t} for u, t in tagged.items()]
    return webdata.build(["indie", "house"], songs, {"indie": "I", "house": "H"}, "P – ", "M")


def tags_of(data):
    return {s["uri"]: s["tags"] for s in data["songs"]}


OLD = {"a": ["indie"], "b": ["indie", "house"], "c": []}


class AutoUpdate(unittest.TestCase):
    def run_with(self, playlists, old=OLD, library=None, names=None, **kw):
        self.sp = FakeSpotify(playlists, library, names)
        self.old = state(old)
        with mock.patch("builtins.print"):
            new, self.changes = auto.run(self.sp, self.old, **kw)
        return new

    def test_nichts_geaendert(self):
        new = self.run_with({"M": "abc", "I": "ab", "H": "b"})
        self.assertEqual((self.sp.writes, self.changes), ([], []))
        self.assertFalse(auto.needs_write(self.old, new))
        later = datetime.now(timezone.utc) + timedelta(days=31)
        self.assertTrue(auto.needs_write(self.old, new, later))

    def test_song_in_unterplaylist(self):
        new = self.run_with({"M": "abc", "I": "abx", "H": "bc"})
        self.assertEqual(tags_of(new), {"a": ["indie"], "b": ["indie", "house"], "c": ["house"], "x": ["indie"]})
        self.assertEqual(self.sp.writes, [("add", "M", ["x"])])
        self.assertTrue(auto.needs_write(self.old, new))

    def test_song_nur_im_master(self):
        new = self.run_with({"M": "xabc", "I": "ab", "H": "b"})
        self.assertEqual([s["uri"] for s in new["songs"]], list("xabc"))
        self.assertEqual(tags_of(new)["x"], [])
        self.assertEqual(self.sp.writes, [])

    def test_aus_unterplaylist_entfernt(self):
        new = self.run_with({"M": "abc", "I": "a", "H": "b"})
        self.assertEqual(tags_of(new)["b"], ["house"])
        self.assertEqual(self.sp.writes, [])

    def test_aus_master_entfernt(self):
        new = self.run_with({"M": "ac", "I": "ab", "H": "b"})
        self.assertEqual(tags_of(new), {"a": ["indie"], "c": []})
        self.assertEqual(self.sp.playlists, {"M": list("ac"), "I": ["a"], "H": []})

    def test_geloeschte_playlist_kommt_zurueck(self):
        new = self.run_with({"M": "abc", "I": "", "H": "b"}, library="MH")
        self.assertEqual(tags_of(new), OLD)
        self.assertEqual(self.sp.playlists["I"], ["a", "b"])

    def test_abbruch_dann_zweiter_lauf(self):
        """songs.json wurde nicht gespeichert, Spotify aber schon geändert: Ergebnis bleibt gleich."""
        new = self.run_with({"M": "ac", "I": "abx", "H": "b"})
        again = self.run_with(self.sp.playlists)
        self.assertEqual(tags_of(again), tags_of(new))
        self.assertEqual(self.sp.writes, [])

    def test_neue_playlist_wird_kategorie(self):
        names = {"N": ("p - Road Trip", "", "ich"), "X": ("P – Mix", "", "ich"),
                 "Y": ("P – Party", "Mit der App erstellt.", "ich"), "Z": ("P – fremd", "", "du"),
                 "L": ("P – leer", "", "ich"), "D": ("P – Indie", "", "ich"), "E": ("Ferien", "", "ich")}
        lists = {"M": "abc", "I": "ab", "H": "b", "N": "bx", "X": "a", "Y": "a", "Z": "a", "L": "", "D": "c", "E": "q"}
        new = self.run_with(lists, names=names)
        self.assertEqual([(c["name"], c["playlist"], c["count"]) for c in new["categories"]],
                         [("indie", "I", 2), ("house", "H", 1), ("Road Trip", "N", 2)])
        self.assertEqual(tags_of(new), {"a": ["indie"], "b": ["indie", "house", "Road Trip"], "c": [], "x": ["Road Trip"]})
        self.assertEqual(self.sp.writes, [("add", "M", ["x"])])
        self.assertIn("Neue Kategorie: Road Trip", self.changes)
        with mock.patch("builtins.print"):
            again, _ = auto.run(self.sp, new)
        self.assertEqual({**again, "generated": 0}, {**new, "generated": 0})

    def test_verdaechtig_viele_weg(self):
        many = {str(n): ["indie"] for n in range(20)}
        lists = {"M": list(many), "I": list(many)[:8], "H": []}
        with self.assertRaises(auto.Suspicious):
            self.run_with(lists, old=many)
        self.assertEqual(self.sp.writes, [])
        self.assertEqual(sum(bool(t) for t in tags_of(self.run_with(lists, old=many, force=True)).values()), 8)


if __name__ == "__main__":
    unittest.main()
