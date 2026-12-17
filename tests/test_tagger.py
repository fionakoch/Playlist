"""Tests für das Tagging-Tool (ohne Browser und ohne Spotify)."""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import tagger  # noqa: E402
import tags  # noqa: E402


class TestTagger(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        d = self.dir.name
        tagger.TAGS_FILE = os.path.join(d, "tags.csv")
        tagger.PROGRESS_FILE = os.path.join(d, "progress.json")
        tags.write_tags(tagger.TAGS_FILE, ["hip-hop"], [
            {"uri": "u1", "title": "A", "artist": "X", "tags": {"hip-hop"}},
            {"uri": "u2", "title": "B", "artist": "Y", "tags": set()},
        ])

    def tearDown(self):
        self.dir.cleanup()

    def test_kategorien_datei_hat_16_ohne_verbotene_zeichen(self):
        cats = tagger.read_category_file()
        self.assertEqual(len(cats), 18)
        self.assertIn("🐐", cats)
        self.assertEqual(len(set(cats)), 18)
        tagger.ensure_categories([], cats)  # wirft keinen Fehler

    def test_fehlende_kategorien_werden_angehaengt(self):
        self.assertEqual(tagger.ensure_categories(["b", "x"], ["a", "b"]), ["b", "x", "a"])

    def test_einzelnen_song_speichern(self):
        tags.write_tags(tagger.TAGS_FILE, ["hip-hop", "🐐"], tags.read_tags(tagger.TAGS_FILE)[1])
        tagger.save_song({"uri": "u2", "tags": ["hip-hop", "🐐"], "seen": True})
        tagger.save_song({"uri": "u1", "tags": [], "seen": False})
        cats, songs = tags.read_tags(tagger.TAGS_FILE)
        self.assertEqual([s["tags"] for s in songs], [set(), {"hip-hop", "🐐"}])
        progress = tagger.load_progress()
        self.assertEqual(progress, {"seen": ["u2"], "last": "u1"})

    def test_unbekannte_kategorie_wird_abgelehnt(self):
        with self.assertRaises(ValueError):
            tagger.save_song({"uri": "u1", "tags": ["gibts nicht"], "seen": True})


if __name__ == "__main__":
    unittest.main()
