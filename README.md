# Spotify Playlist-Sortierer 🎧

Eine grosse Master-Playlist, sortiert in Stimmungen und Anlässe, plus eine kleine
Web-App fürs Handy, mit der man eigene Mixe filtern kann. Zum Beispiel:
**"Alles ausser Hip-Hop und Reggae, aber Kanye darf bleiben."** Das kann Spotify selbst nicht.

Entstanden als Geschenk für meine Freundin.

## So funktioniert es

```
Master-Playlist (Spotify)
        │  python sync.py export
        ▼
   tags.csv  ──── ich setze Kreuze pro Kategorie (Excel / Numbers)
        │  python sync.py sync          python sync.py web
        ▼                                    ▼
Unter-Playlists auf Spotify          web/songs.json → Web-App (PWA)
"Für … – Dinner", "– Reggae" …       Knöpfe + eigener Filter-Mix
```

- **Python-Skript** (`sync.py`): liest die Master-Playlist, pflegt die Tabelle und
  erstellt pro Kategorie eine Spotify-Playlist.
- **Filter-Logik** (`filters.py` und `web/filter.js`): gleiche Regeln in Python und
  JavaScript, geprüft mit gemeinsamen Testfällen.
- **Web-App** (`web/`): statische Seite, als App auf dem Homescreen. Feste
  Playlists öffnen direkt in Spotify; ein eigener Mix wird per einmaligem
  Spotify-Login (PKCE, ohne Server und ohne Secret) in eine "Mix"-Playlist geschrieben.
  Lieblings-Mixe lassen sich als Favoriten speichern.
- **Songlisten in der App**: Jede Playlist (auch "Alles" und der eigene Mix) lässt sich in der
  App als Liste öffnen und durchsuchen. Tippen spielt den Song (danach geht es in der Liste
  weiter), nach rechts wischen hängt ihn an die Warteschlange. Braucht Spotify Premium.
- **Abspielen direkt in der App**: Die App startet beim ersten Tippen einen eigenen
  Spotify-Player (Web Playback SDK) und spielt dort. Geht das im Browser nicht, spielt sie
  über die Spotify-App (Spotify Connect). Im grossen Player lässt sich das umstellen.
  Auf dem iPhone ist das Spielen im Hintergrund / bei gesperrtem Bildschirm nicht verlässlich.
- **Favoriten**: ♡ bei jedem Song, gespeichert als private Playlist "… Favoriten" im Account
  der Person, die in der App angemeldet ist.
- **Suche**: zuerst in der eigenen Sammlung, dann in ganz Spotify (10 Treffer pro Seite,
  so viel erlaubt Spotify seit 2026).
- **Tagging-Tool** (`tagger.py`): lokale Browser-Oberfläche zum Kreuze-Setzen.

## Setup

### 1. Spotify-App anlegen
1. [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) mit einem
   Premium-Account öffnen, **Create app**.
2. Redirect URI: `http://127.0.0.1:8888/callback` (genau so, `localhost` ist nicht erlaubt).
3. API: **Web API** anhaken, speichern.
4. Unter **Settings** stehen Client ID und Client Secret.
5. Unter **User Management** weitere Nutzer eintragen (im Development Mode max. 5).

### 2. Installation (Mac)
```bash
conda create -n playlist python=3.12 -y
conda activate playlist
pip install -r requirements.txt
cp config.example.env .env      # danach .env mit deinen Werten ausfüllen
```

### 3. Benutzen
```bash
python sync.py check                       # Login testen
python sync.py export                      # neue Songs in tags.csv übernehmen (--aufraeumen: gelöschte entfernen)
python sync.py genres                      # optional: Spotify-Genres als Hinweis fürs Taggen
python tagger.py                           # Kategorien setzen im Browser (oder tags.csv in Excel)
python sync.py sync --probe                # zeigt nur an, was passieren würde
python sync.py sync                        # Unter-Playlists erstellen
python sync.py mix --ohne "Hip-Hop ausser Kanye" --ohne Reggae --probe
python sync.py web                         # Daten für die Web-App (macht sync auch automatisch)
```

### Änderungen später (Songs oder Kategorien)
1. Songs in Spotify zur Master-Playlist hinzufügen oder entfernen, Reihenfolge ändern: alles erlaubt.
   Kategorien hängen an der Spotify-ID des Songs, nicht an der Position.
2. Optional `python tagger.py`: neue Songs taggen (es geht beim ersten offenen Song weiter)
   oder alte korrigieren (`/liste`). Neue Kategorie = neue Zeile in `kategorien.txt`.
3. `python sync.py update`: liest die Master-Playlist, entfernt gelöschte Songs,
   aktualisiert alle Unter-Playlists und schreibt `web/songs.json`. Danach öffnet sich
   die GitHub-Upload-Seite: `web/songs.json` hineinziehen, "Commit changes". Nach etwa
   einer Minute ist die App aktuell.

`PLAYLIST_PREFIX` und `PLAYLISTS_PUBLIC` in `.env` wirken beim nächsten `update` auch auf
bestehende Playlists (Name und öffentlich/privat werden jedes Mal gesetzt).

### Gemeinsame Playlists
Die Unter-Playlists sind **gemeinsame Playlists** (Spotify: "collaborative", immer privat).
Beide können Songs hinzufügen und entfernen, in Spotify oder in der App (⋯ bei jedem Song).
`python sync.py update` holt diese Änderungen zuerst in `tags.csv` zurück und schreibt die
Playlists erst danach neu. Ein Song, der dort neu dazukommt, landet auch in der Master-Playlist.
Abschalten mit `PLAYLISTS_SHARED=false` in `.env`.

### Übergabe-Checkliste
- [ ] Ihre Spotify-E-Mail im Developer Dashboard unter User Management eintragen
      (für Abspielen, Favoriten, Suche und Bearbeiten in der App).
- [ ] In der Spotify-App bei jeder Unter-Playlist: ⋯ → "Mitwirkende einladen" → Link an sie.
      Sie tippt jeden Link einmal an. (Spotify bietet dafür keine Schnittstelle.)
- [ ] Master-Playlist ebenfalls gemeinsam machen oder öffentlich, damit "Alles" für sie aufgeht.
- [ ] Auf ihrem Handy https://yakoch16.github.io/Spotify-playlist/ öffnen,
      "Zum Home-Bildschirm" hinzufügen.

### Tagging-Tool
`python tagger.py` zeigt einen Song nach dem anderen, in der Reihenfolge der Master-Playlist,
mit eingebettetem Spotify-Player. Jede Kategorie hat eine Taste:

| Taste | Aktion |
|---|---|
| `1`–`9`, `0`, `q` … `p` | Kategorie an/aus (beliebig viele pro Song) |
| `Enter` / `→` | fertig, nächster Song |
| `←` | zurück |
| `-` | Kategorien vom vorherigen Song übernehmen |
| `Leertaste` / `↑` | Play/Pause / 30 s vorspulen |

Jeder Tastendruck wird sofort in `tags.csv` gespeichert, der Fortschritt in
`tagger_progress.json`. Beim nächsten Start geht es beim ersten offenen Song weiter.
Die Kategorien (und damit die Tasten) stehen in `kategorien.txt`; fehlende Spalten
ergänzt das Tool beim Start. Unter `/liste` gibt es alle Songs als Liste zum Suchen
und Korrigieren. Beim Start wird `tags.csv.bak` angelegt.

### Tabelle `tags.csv`
| uri | Titel | Interpret | Dinner | Reggae | Hip-Hop | Kanye |
|-----|-------|-----------|--------|--------|---------|-------|
| spotify:track:… | Song A | Künstler A | x | | | |
| spotify:track:… | Song B | Künstler B | | | x | x |

Neue Kategorie = neue Spalte. Ein Song kann in beliebig vielen Kategorien sein.

### Web-App lokal testen
```bash
cd web && python -m http.server 8000
```
Dann `http://127.0.0.1:8000/` öffnen. Für den Login muss genau diese Adresse
zusätzlich als Redirect URI im Dashboard stehen.

### Tests
```bash
python -m unittest discover tests
node tests/test_filter.mjs
```

## Sicherheit
Client Secret und Login-Token liegen nur lokal in `.env` und `.cache`; beide sind per
`.gitignore` ausgeschlossen. Die Web-App braucht nur die (öffentliche) Client ID.

## Spotify API (Stand Dezember 2026)
Seit Februar 2026 gelten im Development Mode strengere Regeln: Premium für den
Entwickler, eine App pro Entwickler, max. 5 Nutzer. Playlist-Songs laufen über
`/playlists/{id}/items` statt `/tracks`. Details im [DEVLOG](DEVLOG.md).
