"""
Tagging-Tool: Kategorien setzen im Browser statt in Excel.

Start (im Projektordner, Umgebung aktiviert):

    python tagger.py

Es öffnet sich http://127.0.0.1:8001 im Browser:

- Hauptansicht: ein Song nach dem anderen, in der Reihenfolge der Master-Playlist.
  Jede Kategorie hat eine Taste (1-9, 0, q w e r t z), beliebig viele pro Song.
  Enter = fertig, nächster Song. Jede Änderung wird sofort in tags.csv gespeichert,
  und beim nächsten Start geht es dort weiter, wo du aufgehört hast.
- http://127.0.0.1:8001/liste: alle Songs als Liste, zum Suchen und Korrigieren.

Die Kategorien kommen aus kategorien.txt. Fehlen sie in tags.csv, werden sie
beim Start als leere Spalten ergänzt.

Beim Start wird einmal eine Sicherheitskopie tags.csv.bak angelegt.
Beenden im Terminal mit Ctrl + C.

Technik: Ein kleiner Webserver aus der Python-Standardbibliothek (http.server).
Er läuft nur auf deinem Mac (127.0.0.1) und ist von aussen nicht erreichbar.
"""

import json
import os
import shutil
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import tags

PORT = 8001
HERE = os.path.dirname(os.path.abspath(__file__))
TAGS_FILE = os.path.join(HERE, "tags.csv")
CATEGORIES_FILE = os.path.join(HERE, "kategorien.txt")
PROGRESS_FILE = os.path.join(HERE, "tagger_progress.json")
GENRES_FILE = os.path.join(HERE, "genres.json")   # optional, von 'python sync.py genres'
PAGES = {
    "/": os.path.join(HERE, "tagger", "index.html"),
    "/index.html": os.path.join(HERE, "tagger", "index.html"),
    "/liste": os.path.join(HERE, "tagger", "liste.html"),
}

lock = threading.Lock()   # damit nie zwei Anfragen gleichzeitig tags.csv schreiben


def read_category_file(path=CATEGORIES_FILE):
    """Liest kategorien.txt: eine Kategorie pro Zeile, # = Kommentar."""
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        lines = [line.strip() for line in f]
    return [line for line in lines if line and not line.startswith("#")]


def ensure_categories(categories, wanted):
    """Hängt fehlende Kategorien hinten an. Vorhandene bleiben in ihrer Reihenfolge."""
    for bad in wanted:
        if any(ch in bad for ch in ';,"'):
            raise SystemExit(f"Kategorie '{bad}' in kategorien.txt: bitte ohne ; , oder \".")
    return categories + [c for c in wanted if c not in categories]


def load_progress():
    if os.path.exists(PROGRESS_FILE):
        with open(PROGRESS_FILE, encoding="utf-8") as f:
            return json.load(f)
    return {"seen": [], "last": None}


def save_progress(progress):
    with open(PROGRESS_FILE, "w", encoding="utf-8") as f:
        json.dump(progress, f, ensure_ascii=False)


def load_genres():
    if os.path.exists(GENRES_FILE):
        with open(GENRES_FILE, encoding="utf-8") as f:
            return json.load(f)
    return {}


def load_data():
    categories, songs = tags.read_tags(TAGS_FILE)
    progress = load_progress()
    return {
        "categories": categories,
        "songs": [{**s, "tags": [c for c in categories if c in s["tags"]]} for s in songs],
        "seen": progress["seen"],
        "last": progress["last"],
        "genres": load_genres(),
    }


def save_data(data):
    """Speichert die ganze Liste (Listen-Ansicht)."""
    categories = [c.strip() for c in data["categories"] if c.strip()]
    if len(set(categories)) != len(categories):
        raise ValueError("Eine Kategorie kommt doppelt vor.")
    known = {s["uri"] for s in tags.read_tags(TAGS_FILE)[1]}
    songs = []
    for s in data["songs"]:
        if s["uri"] not in known:
            raise ValueError(f"Unbekannter Song: {s['uri']}")
        songs.append({"uri": s["uri"], "title": s["title"], "artist": s["artist"],
                      "tags": set(s["tags"]) & set(categories)})
    tags.write_tags(TAGS_FILE, categories, songs)


def save_song(data):
    """Speichert einen einzelnen Song (Einzel-Ansicht) und den Fortschritt."""
    categories, songs = tags.read_tags(TAGS_FILE)
    song = next((s for s in songs if s["uri"] == data["uri"]), None)
    if song is None:
        raise ValueError(f"Unbekannter Song: {data['uri']}")
    unknown = set(data["tags"]) - set(categories)
    if unknown:
        raise ValueError(f"Unbekannte Kategorie: {sorted(unknown)}")
    song["tags"] = set(data["tags"])
    tags.write_tags(TAGS_FILE, categories, songs)

    progress = load_progress()
    if data.get("seen") and song["uri"] not in progress["seen"]:
        progress["seen"].append(song["uri"])
    progress["last"] = song["uri"]
    save_progress(progress)


class Handler(BaseHTTPRequestHandler):
    def _send(self, status, body, content_type="application/json; charset=utf-8"):
        data = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in PAGES:
            with open(PAGES[path], "rb") as f:
                self._send(200, f.read(), "text/html; charset=utf-8")
        elif path == "/api/data":
            with lock:
                self._send(200, json.dumps(load_data(), ensure_ascii=False))
        else:
            self._send(404, '{"error": "nicht gefunden"}')

    def do_POST(self):
        actions = {"/api/save": save_data, "/api/song": save_song}
        if self.path not in actions:
            return self._send(404, '{"error": "nicht gefunden"}')
        try:
            length = int(self.headers.get("Content-Length", 0))
            payload = json.loads(self.rfile.read(length))
            with lock:
                actions[self.path](payload)
            self._send(200, '{"ok": true}')
        except (ValueError, KeyError) as e:
            self._send(400, json.dumps({"error": str(e)}, ensure_ascii=False))

    def log_message(self, *args):
        pass  # keine Zeile pro Anfrage im Terminal


def prepare():
    """Sicherheitskopie anlegen und fehlende Kategorie-Spalten ergänzen."""
    if not os.path.exists(TAGS_FILE):
        raise SystemExit("tags.csv fehlt. Zuerst 'python sync.py export' ausführen.")
    shutil.copyfile(TAGS_FILE, TAGS_FILE + ".bak")
    categories, songs = tags.read_tags(TAGS_FILE)
    wanted = read_category_file()
    updated = ensure_categories(categories, wanted)
    if updated != categories:
        tags.write_tags(TAGS_FILE, updated, songs)
        print("Neue Kategorie-Spalten in tags.csv: " + ", ".join(updated[len(categories):]))
    seen = set(load_progress()["seen"])
    done = sum(1 for s in songs if s["uri"] in seen)
    print(f"{len(songs)} Songs, {done} davon schon erledigt.")


def main():
    prepare()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = f"http://127.0.0.1:{PORT}"
    print(f"Tagging-Tool läuft auf {url}  (beenden mit Ctrl + C)")
    webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nBeendet.")


if __name__ == "__main__":
    main()
