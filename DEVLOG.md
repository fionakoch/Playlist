# Devlog

Laufendes Projekt-Tagebuch: Entscheidungen, Meilensteine, Probleme und Lösungen.

---

## 8. Dezember 2026: Kickoff und Grundgerüst

### Idee
Eine Master-Playlist als Geschenk, die man nach Stimmung abspielen kann. Spotify kann
eine Playlist nicht nach eigenen Kategorien filtern, also bauen wir das selbst.

### Entscheidungen
- **Tags statt fixe Playlists als Quelle.** Jeder Song bekommt in einer Tabelle
  (`tags.csv`) Kreuze für beliebig viele Kategorien. Alles andere wird daraus berechnet.
  Grund: So sind auch Kombinationen möglich, die es als Playlist nicht gibt.
- **Zweistufiger Ausschluss-Filter.** "Kein Hip-Hop, ausser der Song ist auch in Kanye."
  Regel-Format: `{include: [...], exclude: [{tag, unless: [...]}]}`.
- **Web-App gleich mitbauen** statt erst am Schluss. Als PWA: Icon auf dem Homescreen,
  keine App-Store-Hürde, kein Server nötig.
- **Login in der Web-App mit PKCE.** Kein eigener Server, kein Client Secret im Browser.
  Feste Kategorien gehen ohne Login, nur der eigene Mix braucht einmal den Login.
- **CSV mit Semikolon und UTF-8-BOM**, damit Excel und Numbers in der Schweiz
  die Datei mit Umlauten korrekt öffnen. Beim Einlesen werden Komma und Semikolon erkannt.
- **Playlist-IDs merken** (`playlists.json`), damit eine umbenannte Playlist nicht
  doppelt neu erstellt wird.

### Herausforderung: Spotify hat die API im Februar 2026 umgebaut
Recherche vor dem Coden ergab:
- Development Mode braucht jetzt Premium, nur **eine App pro Entwickler** und max. **5 Nutzer**.
- `/playlists/{id}/tracks` wurde entfernt, neu heisst es `/playlists/{id}/items`;
  im Ergebnis heisst ein Song `item` statt `track`.
- `POST /users/{id}/playlists` ist weg, neu `POST /me/playlists`.
- Songs einer Playlist bekommt man nur noch bei **eigenen** Playlists.

Lösung: spotipy ≥ 2.26 (nutzt schon die neuen Pfade), und beim Lesen werden beide
Feldnamen (`item` und `track`) akzeptiert.

### Herausforderung: Gleiche Filter-Logik in zwei Sprachen
Python (Skript) und JavaScript (Web-App) müssen exakt gleich filtern. Lösung: eine
gemeinsame Datei mit Testfällen (`tests/filter_cases.json`), die beide Testsuites prüfen.

### Stand (Abend)
- [x] Projektstruktur, `.gitignore`, `.env`-Vorlage
- [x] `sync.py` mit `check`, `export`, `sync`, `mix`, `web`
- [x] Filter-Logik + Tests (Python und JavaScript, alle grün)
- [x] Web-App-Grundgerüst mit Demo-Daten, Homescreen-Icon
- [x] Spotify-App im Dashboard angelegt, erster Login klappt, 298 Songs exportiert

### Lektion: Secrets
Beim Einrichten ist das Client Secret einmal versehentlich im Chat gelandet. Sofort im
Dashboard rotiert. Seitdem prüft `sync.py`, ob in `.env` noch Platzhalter stehen, und
`.env` ist von Anfang an in `.gitignore`.

---

## 9. Dezember 2026 (Nacht): Ausbau

### Tagging-Tool statt Excel
Rund 300 Songs in einer Tabelle anzukreuzen ist mühsam. Neu: `python tagger.py` startet
einen kleinen Webserver (nur Python-Standardbibliothek, nur auf 127.0.0.1) mit einer Seite,
auf der man pro Song Kategorien antippt, sucht, nach "ohne Kreuz" filtert und mit ⌘S
speichert. Die CSV bleibt die einzige Quelle; vor jedem Speichern gibt es eine `.bak`-Kopie.

### Web-Daten ohne Spotify
`sync.py web` brauchte bisher eine Spotify-Verbindung. Jetzt kommt alles aus `tags.csv`
(neues Modul `webdata.py`, getestet), und `sync` erzeugt die Web-Daten am Ende automatisch mit.

### Kleine Extras
- Unter-Playlists bekommen beim Sync eine Beschreibung ("Dinner · 42 Songs · aktualisiert am …").
- Web-App: Lieblings-Mixe als Favoriten speichern (z.B. "Ohne Rap ausser Ye").
- GitHub Actions: Tests bei jedem Push, Web-App automatisch auf GitHub Pages.

### Name und Logo
Die App heisst auf ihrem Homescreen **"Spotify uf crack"**. Logo: ein grünes Herz mit den
drei Spotify-Wellen auf lila Verlauf (aus fünf Entwürfen ausgewählt, als SVG gezeichnet
und für iPhone/Android als PNG gerendert).

### Offen / zu testen
- [ ] Kategorien festlegen und taggen
- [ ] `sync` mit echten Kategorien laufen lassen
- [ ] Repo öffentlich schalten, Pages aktivieren, auf ihrem Handy installieren
- [ ] Login in der Homescreen-App auf iPhone testen (iOS behandelt Weiterleitungen in
      Homescreen-Apps speziell)
- [ ] Optional: eigene Cover-Bilder pro Kategorie

---

## 17. Dezember 2026: Echte Master-Playlist, schnelles Tagging

### Ausgangslage
Die Master-Playlist ist fertig: rund 500 bis 600 Songs, schon grob vorsortiert.
Dazu 16 Kategorien, von "classics" über "🐐" (Kanye) bis "dütschi lieder".
Ein Song kann in mehreren Kategorien sein.

### Entscheid: Ein Song nach dem anderen statt Liste
Die Listenansicht vom 9. Dezember zeigt pro Song 16 Knöpfe, bei 600 Songs viel Scrollen
und Zielen mit der Maus. Neu ist die Hauptansicht ein einzelner Song mit Player,
jede Kategorie hat eine Taste (`1`–`0`, `q`–`z`), `Enter` geht zum nächsten Song.
So bleiben die Hände auf der Tastatur. Die Liste gibt es weiter unter `/liste`.

- **Sofort speichern** statt ⌘S: jede Änderung geht direkt in `tags.csv`, Fortschritt
  ("erledigt") in `tagger_progress.json`. Ein Song ohne Kategorie kann trotzdem
  "erledigt" sein, darum zählt nicht "hat ein Kreuz", sondern "wurde mit Enter bestätigt".
- **"Wie vorheriger Song" (`-`)**: Die Playlist ist vorsortiert, ähnliche Songs stehen
  hintereinander. Ein Tastendruck übernimmt die Kategorien des vorherigen Songs.
- **Kategorien in `kategorien.txt`**: eine Datei, die Reihenfolge bestimmt die Tasten.
- **Genre-Hinweis**: `python sync.py genres` holt die Spotify-Genres der Interpreten.
  Spotify hat die Sammelabfrage für mehrere Interpreten 2026 entfernt, darum eine
  Anfrage pro Interpret.
- **Player**: offizielle Spotify-Einbettung (iFrame API), steuerbar mit Leertaste.
  Stolperstein: Klickt man in den Player, bekommt er die Tastatur. Die Seite zeigt dann
  einen Hinweis, dass man kurz auf die Seite klicken soll.

### Tests
Neue Tests für das Tagging-Tool (`tests/test_tagger.py`), ausserdem mit 560 Testsongs
im Browser durchgespielt.

### Umbenennen mitten im Taggen
Nach 32 Songs: "chill" heisst neu "r&b", dazu kommt "hässig". Umbenannt direkt in
`tags.csv` (Spalte und Kreuze), während das Tool lief, vorher Kopie
`tags.vor-umbenennen.csv`. Das Tool liest die Datei bei jedem Speichern neu, also reichte
ein Neuladen der Seite. Für weitere Kategorien gibt es jetzt die Tasten `u i o p`. Kurz danach kam noch "feel-good" dazu (Taste `i`).

### Review und Update-Ablauf
Nach dem Taggen (549 Songs, 18 Kategorien) eine Durchsicht: Lo & Leduc zu "schwizer lieder",
Kanye-Features mit 🐐 ergänzt, "dinner party" geschärft (Faustregel: passt es bei halber
Lautstärke, während man redet?).

Damit Änderungen später einfach sind, gibt es jetzt **einen Befehl: `python sync.py update`**
(export mit Aufräumen, sync, Web-Daten). Zum Veröffentlichen reicht es, `web/songs.json` auf
der GitHub-Upload-Seite hineinzuziehen; GitHub Actions stellt die App dann neu bereit.
Kein git auf dem Mac nötig.

**Überraschung schützen:** Die Playlists bleiben bis zur Übergabe privat. `sync` setzt Name
und öffentlich/privat bei jedem Lauf neu, also reicht am Tag X `PLAYLISTS_PUBLIC=true` und
ein `update`.

---

## 21. Dezember 2026: Songlisten mit Abspielen und Warteschlange

### Wunsch
Nicht nur ganze Playlists öffnen, sondern in jede Playlist hineinschauen, einzelne Songs
abspielen und in die Warteschlange stellen.

### Umsetzung
- Ein Tipp auf eine Playlist öffnet jetzt eine **Songliste in der App** (mit Suche) statt
  direkt Spotify. "In Spotify öffnen" und "Zufällig abspielen" gibt es oben in der Liste.
  Auch der eigene Mix hat eine Liste ("Songs im Mix ansehen").
- **Abspielen**: `PUT /me/player/play` mit dem gewählten Song und den folgenden der Liste
  (max. 100). So läuft nach dem Song die Liste weiter, auch bei privaten Playlists.
- **Warteschlange**: `POST /me/player/queue`.
- Die Liste hat eine eigene Adresse (`#/liste/hip-hop`), damit "Zurück" und der Login
  wieder auf derselben Liste landen.

### Herausforderung: "kein aktives Gerät"
Die Spotify-API steuert nur ein Gerät, auf dem Spotify gerade läuft. Lösung: Bei Fehler 404
fragt die App die Geräteliste ab und nimmt das erste. Gibt es keines, öffnet sie die
Spotify-App beim Song, danach reicht nochmals tippen.

### Herausforderung: neue Rechte für alte Logins
Abspielen braucht zwei zusätzliche Berechtigungen (`user-modify-playback-state`,
`user-read-playback-state`). Die App merkt sich die gewährten Rechte und verlangt einen
neuen Login, wenn eines fehlt, statt mit einem unverständlichen Fehler abzubrechen.

### Favoriten, Suche, Playlists bearbeiten
- **Favoriten**: ♡ bei jedem Song. Gespeichert als private Playlist im Account der angemeldeten
  Person, darum auch auf einem neuen Handy wieder da (die App sucht sie per Name).
- **Suche**: zuerst lokal in den eigenen Songs, dann `GET /search`. Seit Februar 2026 gibt
  Spotify höchstens 10 Treffer pro Anfrage zurück, darum "Mehr laden".
- **Bearbeiten**: ⋯ bei jedem Song öffnet die Liste der Kategorien zum An- und Abwählen.

### Entscheid: gemeinsame Playlists statt Playlists in ihrem Account
Yannick wollte, dass beide bearbeiten können und der andere es sieht. Spotify erlaubt
Änderungen nur Besitzer und Mitwirkenden, und im Development Mode liefert die API die
Songs einer Playlist nur dem Besitzer. Lösung: Die Playlists bleiben in Yannicks Account,
werden aber "collaborative"; sie wird einmal per Link als Mitwirkende eingeladen.

### Herausforderung: Sync darf Änderungen nicht überschreiben
Bisher hat `sync` jede Playlist komplett aus `tags.csv` neu geschrieben. Jetzt merkt sich
`playlists.json` nach jedem Sync den Inhalt jeder Playlist (Snapshot). Beim nächsten Sync
werden zuerst die Unterschiede Snapshot → Spotify als Kreuze in die Tabelle übernommen
(Drei-Wege-Abgleich: Änderungen im Tagging-Tool und in Spotify bleiben beide erhalten).
Die App merkt sich eigene Änderungen bis zum nächsten Update selbst, damit die Listen
sofort stimmen.

### Näher an Spotify, und Updates, die nicht hängen bleiben
- **Problem:** Auf dem Handy war nach dem Update noch die alte App zu sehen. GitHub Pages
  erlaubt Browsern, Dateien 10 Minuten zwischenzuspeichern, und der Service Worker hat die
  Startseite selbst nicht frisch geholt. Lösung: alles (auch die Seite) mit `cache: "no-cache"`
  holen, beim Öffnen und bei jeder Rückkehr in die App nach einer neuen Version fragen und
  dann einmal neu laden.
- **Songliste wie in Spotify:** Album-Cover (aus `covers.json`, beim `export` mitgeholt),
  grüner Play-Knopf und Zufallswiedergabe oben, ♡ und ⋯ pro Song. ⋯ öffnet ein Menü:
  Warteschlange, Favorit, in Spotify öffnen, zu Playlists hinzufügen/entfernen.
  Nach rechts wischen stellt den Song in die Warteschlange.
- **Mini-Player** unten: zeigt, was gerade läuft (`GET /me/player`), mit Zurück/Pause/Weiter.

## 21./22. Dezember 2026: Abspielen in der App, neues Design

### Kann die App selbst Musik abspielen?
Abklärung (Spotify-Doku, Entwickler-Forum, WebKit-Bugs):
- Der einzige erlaubte Weg ist das **Web Playback SDK**: die Web-App wird selbst zu einem
  Spotify-Gerät. Laut Doku auch auf Android und iOS, nur mit Premium.
- Auf dem iPhone gibt es viele Berichte, dass es stumm bleibt oder hängt; der erste Song muss
  mit einem Tippen starten (Autoplay-Regel von Apple). Im Hintergrund / bei gesperrtem
  Bildschirm ist es nicht verlässlich. Auf Android klappt es meist.
- Spotify-Embeds spielen auf dem iPhone nur 30-Sekunden-Vorschauen, `preview_url` ist für
  neue Apps weg. Andere Wege (Streams abgreifen) verbieten die Nutzungsbedingungen.
- **Warum die App bisher zu Spotify sprang:** Sie hat nur die Spotify-App ferngesteuert.
  Ist dort nichts aktiv, meldet Spotify "kein Gerät", und die App hat dann Spotify geöffnet.

Lösung: `web/player.js` erstellt den Player im ersten Tippen (iPhone-Regel), wartet bis
6 Sekunden auf "bereit" und spielt dann mit `device_id` dort. Klappt das nicht, geht es wie
bisher über Spotify Connect. Im grossen Player kann man "In dieser App" oder "Über die
Spotify-App" wählen. Neue Login-Rechte `streaming user-read-email user-read-private`
(einmal neu anmelden).

### Neues Design
Rückmeldung Yannick: "sieht schrecklich aus". Überarbeitet nach dem Vorbild der Spotify-App:
- Navigation unten (Start / Suche / Mix) statt "Zurück"-Links, Mini-Player darüber,
  antippen öffnet den grossen Player (Cover, Fortschritt, Steuerung, Gerät).
- Start: Begrüssung, 2-spaltige Schnellzugriff-Kacheln, horizontale Reihe mit allen Playlists.
  Playlist-Cover = Mosaik aus 4 Album-Covern (Spotify-Bilder in 64/300/640 px).
- Playlist-Seite mit Farbverlauf, grossem Cover, Shuffle-Schalter und grünem Play-Knopf,
  Titelleiste erscheint beim Scrollen. Song-Zeilen 64 px, Titel ohne "- 2013 Remaster".
- Suche mit weissem Suchfeld und farbigen Playlist-Karten.
- Der Mix-Filter hat einen eigenen Tab und spielt jetzt in der App statt eine Playlist zu öffnen.
- SVG-Icons statt Emoji, einheitliche Schrift, Bottom-Sheet-Menü mit Häkchen pro Playlist.

### Warteschlange: Animation wie in Spotify
Rückmeldung Yannick: Die Animation beim Hinzufügen zur Warteschlange war "pretty bad"
(Zeile ruckte nur seitlich, Hinweis oben am Bildschirmrand).
- Wischen nach rechts: Die Zeile folgt dem Finger, darunter erscheint ein Streifen mit dem
  Warteschlangen-Icon, das mitwächst. Ab 80 px rastet es ein (Streifen wird grün, Icon springt,
  kurze Vibration auf Android), danach Gummiband-Widerstand. Loslassen: Zeile gleitet weich zurück,
  kurzes grünes Aufleuchten. Senkrechtes Scrollen wird erkannt und nicht als Wischen gezählt,
  und ein Wischen startet keinen Song mehr.
- ⋯-Menü: Das Menü gleitet nach unten weg, dann kommt die Bestätigung.
- Bestätigung jetzt unten über dem Mini-Player (weisser Balken mit Cover), gleitet hoch und blendet aus.

## 21. Dezember 2026 (später Abend): Zurück zum Kern

Entscheid Yannick nach dem Test: zu ambitioniert. Die App soll nur noch Mixe erstellen, das
dafür sauber. Entfernt: Player in der App, Songlisten, Warteschlange, Suche, Favoriten,
Playlists bearbeiten. Geblieben ist ein Bildschirm: Kategorien mit / ohne / ausser, Zufall, Knopf.

### Problem: Spotify zeigte manchmal erst beim 2. oder 3. Öffnen den neuen Mix
- **Vermutete Ursache:** Die App hat immer dieselbe Playlist neu gefüllt. Die Spotify-App speichert
  bekannte Playlists zwischen und zeigt beim Öffnen zuerst den gespeicherten Stand. Im
  Spotify-Forum ist das für iOS beschrieben: aktuell erst nach Öffnen und Schliessen.
- **Lösung:** Jeder Mix ist eine neue Playlist mit neuer ID, davon kann es keinen alten Stand
  geben. Die App prüft vor dem Öffnen, ob alle Songs drin sind, und entfernt dann den
  vorherigen Mix (`DELETE /me/library`). Umbenannte Mixe bleiben erhalten.
- Auf einem echten iPhone noch zu bestätigen.

### Diagnose: Mix beim ersten Mal leer, zweiter Versuch 10 bis 15 Sekunden
Die neue Playlist pro Mix hat nicht gereicht. Der erste Mix war in Spotify leer, obwohl die App
vorher über die API geprüft hatte, dass alle Songs drin sind. Der Fehler entsteht also zwischen
Spotifys Servern und der Spotify-App. Andere Entwickler beschreiben dasselbe (spotify/web-api #1404).
- **Belegt im Code:** Ein zweites Tippen legte jedes Mal eine ganz neue Playlist an und begann
  damit von vorne. Neu öffnet es denselben Mix nochmals.
- **Gemessen (simuliert):** 10 Anfragen nacheinander. Bei 0,9 s pro Anfrage sind das 9 s, mit
  Verzug bei Spotify 14 s. Keine Zeitgrenzen, keine Wiederholung bei 429 oder toter Verbindung.
  Neu: Zeitgrenzen, Wiederholungen, Anmeldung und Verbindung werden schon beim Öffnen aufgefrischt.
- **Vermutung, im Test:** Spotify erfährt von der Playlist, solange sie noch leer ist, weil sie
  beim Anlegen in die Bibliothek kommt. Neu wird sie gleich wieder herausgenommen. Das erfüllt
  auch den Wunsch, dass Mixe einmalig sind und die Bibliothek nicht füllen.
- **Test auf dem Handy:** "Diagnose" vergleicht drei Arten je zweimal und schreibt einen Bericht.

### Automatisches Update jede Woche (24.12.)
Neue Songs kamen nur in die App, wenn ich `update` laufen liess und `songs.json` von Hand hochlud.
Jetzt macht das GitHub Actions jeden Montag.
- **Kein tags.csv nötig:** Der letzte Stand steckt schon ganz in `web/songs.json`. Mac und GitHub
  überschreiben sich nicht, weil beide nur die Unterschiede aus den Playlists übernehmen.
- **Vorsichtig:** Zuerst alles lesen, dann nur einzelne Songs hinzufügen oder entfernen. Fehlt mehr
  als die Hälfte einer Playlist, bricht der Lauf ab.
- **Login:** Spotify-Logins laufen seit 2026 nach 6 Monaten ab, darum `python sync.py github`.
- **Nebenbei behoben:** `sync` konnte einen Song aus einer Unter-Playlist wieder verlieren, wenn
  Spotify ihn beim Lesen der Master-Playlist noch nicht zeigte.

### Gelöschte Unter-Playlist
"Löschen" nimmt eine Playlist bei Spotify nur aus der Bibliothek. `sync` hat sie zwar weiter
gefüllt, aber nicht zurückgeholt. Jetzt stellt es sie wieder her und wertet das Löschen nicht
als entfernte Songs (Test in `tests/test_sync.py`).

### v14: "Dieser Inhalt ist aktuell nicht verfügbar" (22.12.)
Ein Mix mit 137 Songs öffnete in Spotify nicht. Laut Protokoll lief bei uns alles durch (angelegt,
gefüllt, nachgezählt, 3,6 s bis zum Öffnen), und die App hat den Mix auch nicht entfernt. Nochmals
öffnen half auch nach 2,5 Minuten nicht, erst der dritte neue Mix ging. An den Songs liegt es also nicht.
- **Vermutung:** Die Spotify-App kennt eine wenige Sekunden alte Playlist manchmal noch nicht und
  merkt sich dieses "gibt es nicht". Längeres Warten nach dem Tippen löst das nicht verlässlich.
- **Neu:** Für den nächsten Mix liegt immer eine leere Playlist bereit ("Nächster Mix (von der App)").
  Beim Tippen wird sie umbenannt und gefüllt. Beim Öffnen ist sie Minuten bis Tage alt statt 3 s.
  Preis: eine zusätzliche Playlist in der Bibliothek. Herausnehmen geht nicht, sonst lehnt Spotify die Songs ab.
- Das Protokoll zeigt neu das Alter der Playlist beim Öffnen. Damit lässt sich die Vermutung prüfen.
- Aufräumen verschont eigene Mixe, auch wenn Spotify kurz "0 Songs" meldet.
- Beim Scrollen läuft der Text nicht mehr unter Uhrzeit und Akku durch.
- Wartezeit vor dem Öffnen 1,5 statt 3 s (Wunsch Yannick, 24.12.). Lag keine Playlist bereit, bleibt es
  bei mindestens 6 s seit dem Anlegen. Kommt ein Mix zuerst leer, `SETTLE_MS` in `web/spotify.js` erhöhen.

### v13: "An unexpected error occurred" beim Erstellen (22.12.)
Selbst eingebauter Fehler aus v12. Der Bericht vom iPhone zeigt: anlegen ok, aus der Bibliothek
nehmen ok, Songs hinzufügen abgelehnt. Diagnose-Test 1 (Playlist bleibt in der Bibliothek) lief
durch, Test 2 (vorher herausgenommen) nicht. Spotify nimmt in eine Playlist, die nicht in der
Bibliothek ist, offenbar keine Songs an. Die simulierten Tests kannten diese Regel nicht; jetzt schon.
- Reihenfolge neu: anlegen, füllen, nachzählen, 3 s Pause, öffnen. Entfernt wird nur der vorherige Mix.
  In der Bibliothek liegt also höchstens der aktuelle.
- Störungen bei Spotify (5xx) werden wiederholt. Beim Hinzufügen wird vorher nachgezählt, damit
  nichts doppelt landet. Aufräumen kann das Erstellen nicht mehr scheitern lassen.
- Die 3 s Pause soll gegen den leeren Mix helfen. Das ist eine Annahme, nur das Handy kann sie bestätigen.
- Der geführte Test ist weg, geblieben ist das Protokoll zum Kopieren.
