"""
Lesen und Schreiben der Tabelle tags.csv.

Aufbau der Tabelle (eine Zeile pro Song):

    uri;Titel;Interpret;Dinner;Reggae;Hip-Hop;Kanye
    spotify:track:abc...;Song A;Künstler A;x;;;
    spotify:track:def...;Song B;Künstler B;;x;x;

- Die ersten drei Spalten füllt das Skript aus. Nicht verändern!
- Ab der vierten Spalte kommt eine Spalte pro Kategorie. Neue Kategorie =
  einfach eine neue Spalte mit Überschrift hinzufügen.
- Ein Kreuz (irgendein Zeichen, z.B. "x") heisst: Song gehört in diese Kategorie.

Wir benutzen Semikolon als Trennzeichen und UTF-8 mit "BOM", damit Excel und
Numbers die Datei mit Umlauten korrekt öffnen. Beim Einlesen wird
automatisch erkannt, ob Komma oder Semikolon verwendet wurde.
"""

import csv
import os

FIXED_COLUMNS = ["uri", "Titel", "Interpret"]

# Werte, die NICHT als Kreuz zählen (alles andere, z.B. "x", "X", "1", zählt).
NOT_MARKED = {"", "0", "-", "nein", "no"}


def is_marked(value):
    return (value or "").strip().lower() not in NOT_MARKED


def read_tags(path):
    """
    Liest die Tabelle ein.
    Gibt zurück: (kategorien, songs)
      kategorien = Liste der Kategorie-Namen (Reihenfolge wie in der Tabelle)
      songs      = Liste von Dictionaries: {"uri", "title", "artist", "tags"}
    Wenn die Datei noch nicht existiert: ([], []).
    """
    if not os.path.exists(path):
        return [], []

    with open(path, encoding="utf-8-sig", newline="") as f:
        sample = f.read(4096)
        f.seek(0)
        delimiter = ";" if sample.count(";") >= sample.count(",") else ","
        reader = csv.DictReader(f, delimiter=delimiter)
        header = [h.strip() for h in (reader.fieldnames or [])]
        reader.fieldnames = header

        missing = [c for c in FIXED_COLUMNS if c not in header]
        if missing:
            raise ValueError(
                f"In {path} fehlen die Spalten {missing}. "
                "Die ersten drei Spalten müssen uri;Titel;Interpret heissen."
            )

        categories = [h for h in header if h and h not in FIXED_COLUMNS]
        songs = []
        for row in reader:
            uri = (row.get("uri") or "").strip()
            if not uri:
                continue  # leere Zeilen überspringen
            songs.append({
                "uri": uri,
                "title": row.get("Titel") or "",
                "artist": row.get("Interpret") or "",
                "tags": {c for c in categories if is_marked(row.get(c))},
            })
    return categories, songs


def write_tags(path, categories, songs):
    """Schreibt die Tabelle (überschreibt die Datei)."""
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f, delimiter=";")
        writer.writerow(FIXED_COLUMNS + categories)
        for s in songs:
            marks = ["x" if c in s["tags"] else "" for c in categories]
            writer.writerow([s["uri"], s["title"], s["artist"]] + marks)


def merge_with_master(categories, tagged_songs, master_songs):
    """
    Bringt die Tabelle auf den Stand der Master-Playlist, ohne Kreuze zu verlieren.

    - Reihenfolge = Reihenfolge der Master-Playlist
    - Bestehende Kreuze bleiben erhalten
    - Neue Songs kommen ohne Kreuze dazu
    - Songs, die nicht mehr in der Master-Playlist sind, bleiben am Ende
      der Tabelle stehen (damit keine Kreuze verloren gehen) und werden gemeldet.

    Gibt zurück: (neue_songliste, anzahl_neu, liste_der_entfernten)
    """
    by_uri = {s["uri"]: s for s in tagged_songs}
    master_uris = {s["uri"] for s in master_songs}

    merged, new_count = [], 0
    for m in master_songs:
        old = by_uri.get(m["uri"])
        if old is None:
            new_count += 1
        merged.append({
            "uri": m["uri"],
            "title": m["title"],      # Titel immer frisch von Spotify
            "artist": m["artist"],
            "tags": set(old["tags"]) if old else set(),
        })

    orphans = [s for s in tagged_songs if s["uri"] not in master_uris]
    return merged + orphans, new_count, orphans


def apply_playlist_edits(songs, category, snapshot, current):
    """
    Übernimmt Änderungen, die jemand direkt in einer Unter-Playlist gemacht hat
    (in Spotify oder in der App), in die Tabelle.

    snapshot = Song-URIs der Playlist nach dem letzten Sync
    current  = Songs, die jetzt in der Playlist sind ({"uri", "title", "artist"})

    - Neu in der Playlist  -> Song bekommt die Kategorie
    - Aus der Playlist weg -> Song verliert die Kategorie
    Kreuze, die seit dem letzten Sync in der Tabelle geändert wurden, bleiben erhalten,
    weil nur die Unterschiede zwischen snapshot und current angewendet werden.

    Gibt zurück: (hinzugefügt, entfernt, neue_songs). neue_songs sind Songs, die noch
    gar nicht in der Tabelle stehen; sie werden mit dieser Kategorie angehängt.
    """
    before = set(snapshot)
    now = {s["uri"] for s in current}
    by_uri = {s["uri"]: s for s in songs}
    added = removed = 0
    new_songs = []
    for s in current:
        if s["uri"] in before:
            continue
        if s["uri"] in by_uri:
            if category not in by_uri[s["uri"]]["tags"]:
                by_uri[s["uri"]]["tags"].add(category)
                added += 1
        else:
            song = {"uri": s["uri"], "title": s["title"], "artist": s["artist"], "tags": {category}}
            songs.append(song)
            by_uri[s["uri"]] = song
            new_songs.append(song)
            added += 1
    for uri in before - now:
        if uri in by_uri and category in by_uri[uri]["tags"]:
            by_uri[uri]["tags"].discard(category)
            removed += 1
    return added, removed, new_songs
