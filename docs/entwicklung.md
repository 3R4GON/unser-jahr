# Entwicklung, Sicherheit & Tests

## Entwicklung

```bash
npm install
npm run dev          # http://localhost:5173, Daten unter ./data
npm run check        # Typprüfung
npm run db:generate  # nach Änderungen an src/lib/server/db/schema.ts
```

Stack: SvelteKit 3 (adapter-node 6, Vite 8), Svelte 5, TypeScript 6, SQLite (better-sqlite3 + Drizzle ORM), sharp, heic-convert, exifr, openid-client.

## Sicherheit

- Sichtbarkeit wird serverseitig geprüft: Bilder, Titel und Notizen der anderen werden erst nach dem eigenen Upload ausgeliefert. Vorher gibt es nur eine 32-px-Unschärfe-Vorschau.
- CSRF-Schutz über Origin-Prüfung (SvelteKit), Content-Security-Policy mit Nonces, `X-Frame-Options: DENY`, `nosniff`
- Passwörter mit scrypt; Sessions als zufälliges Token, in der DB nur als SHA-256 gespeichert
- Login-Rate-Limit (8 Fehlversuche pro IP + E-Mail bzw. 40 pro IP in 15 Minuten), gleiche Antwortzeit für unbekannte Accounts
- Uploads: Formaterkennung über die Datei-Signatur statt über den Dateinamen, Größen- und Pixel-Limit (100 MP) gegen Dekompressionsbomben, keine Dateireste bei Fehlern
- Einladungen und Setup sind gegen gleichzeitige Requests abgesichert (Transaktionen)
- Kein Open Redirect über `?next=`; Pfade mit `//` werden zusätzlich abgewiesen (SvelteKit-Advisory GHSA-pfhg-q3qv-9q6r ist in SvelteKit 3 behoben). Externe Weiterleitungen sind nur zum OIDC-Anbieter freigegeben
- Reaktionen, Kommentare, Story und PDF prüfen dieselbe Sichtbarkeitsregel wie die Bilder; PDF-Erzeugung ist auf 6 pro Minute und Person begrenzt
- Benachrichtigungen: nur `http(s)`-Ziele ohne Zugangsdaten in der URL, 10 s Timeout, keine Weiterleitungen, Tokens und Secrets werden nie wieder angezeigt, Push-API mit eigener Origin-Prüfung
- Varianten (thumb/large/blur) enthalten keine EXIF-Daten. Originale bleiben bewusst unverändert (inkl. Aufnahmeort) und sind nur für Gruppenmitglieder abrufbar
- Passwort-Links: zufälliges Token, in der DB nur als SHA-256, einmalig, zeitlich begrenzt; Rate-Limit pro IP und Adresse. Admin-Links darf nur der Instanz-Admin erzeugen (sonst könnte ein Gruppen-Admin fremde Accounts übernehmen)
- Verwaltungsaktionen (Rollen, Entfernen, Wiederherstellen, Passwort-Links) werden im Admin-Log protokolliert
- Karte: Kachel-Proxy nur für Angemeldete, Koordinaten streng geprüft (keine Pfade, keine beliebigen Ziele), Upstream ohne Weiterleitungen, max. 1 MB und nur echte PNG/JPEG/WebP, Antwort mit `nosniff`. Popup-Texte werden als Text gesetzt, nie als HTML
- Wandkalender: nur POST mit CSRF-Prüfung, Optionen nur aus festen Listen (eigene Eigenschaften, keine Prototyp-Namen), Dateiname nur aus `[A-Za-z0-9_-]`, eingebettete Bilder ohne Metadaten

## Tests

```bash
npm test          # Build + tests/e2e.mjs (Sicherheit & Funktion) + tests/notify.mjs (Kanäle & Erinnerungen) + tests/review.mjs (Story, PDF, PWA) + tests/manage.mjs (Verwaltung) + tests/couples.mjs (Pärchen-Funktionen, Home Assistant) + tests/pentest-map.mjs (Karte, Kacheln, Kalender) + tests/pentest-ha.mjs (Bild-API für Home Assistant)
npm run test:ui   # Build + tests/ui.mjs (Barrierefreiheit & Bedienung im Browser, braucht Chrome/Chromium; Pfad über CHROME_PATH)
```

Alle Suites starten einen eigenen Server mit temporären Daten:

- **e2e.mjs** (71 Tests): Zugriffsrechte zwischen Gruppen, Aufdecken-Regel inkl. Reaktionen/Kommentare, CSRF (Formular, multipart, text/plain, ohne Origin), Open Redirects, Host-Header, Rate-Limits, Timing, Session-Handling, Secure-Cookie hinter HTTPS, Upload-Validierung und Pixel-Bomben, parallele Uploads/Einladungen/Setups, Admin-Rechte, EXIF-Entfernung, XSS
- **notify.mjs** (19 Tests): Kanal-Validierung, Versand an Mock-Server für ntfy/Gotify/Webhook (HMAC)/SMTP/Web Push (verschlüsselt, HTTPS), IDOR auf fremde Kanäle, Push-API-Absicherung, Erinnerungs-Zeitfenster, keine Doppelversände
- **review.mjs** (16 Tests): Story und PDF zeigen nur aufgedeckte Monate (PDF-Text per `pdftotext` geprüft), Zugriffsschutz, fehlende Bildvarianten, sichere Dateinamen, Rate-Limit, volles Jahr in < 15 s, Manifest/Icons/Offline-Seite, Service Worker cacht keine Fotos
- **manage.mjs** (26 Tests): Rollen und Letzter-Admin-Schutz, Entfernen/Verlassen inkl. sofortigem Zugriffsverlust, Papierkorb (keine Inhalte sichtbar, Wiederherstellen mit Dateien, Reaktionen und Kommentaren, Konflikte, automatisches Aufräumen), Passwort-Reset per Mail (keine Enumeration, gehashtes Token, einmalig, Ablauf, Rate-Limit, Sitzungen beendet), Admin-Link nur für Instanz-Admin, Notfall-Skript, Account löschen (Dateien weg, Admin-Übergabe), „Vor einem Jahr“ nur wenn aufgedeckt, Gruppe löschen
- **couples.mjs** (20 Tests): Monatsfrage (gleich für alle, gespeichert, abschaltbar, in der Erinnerung), „… hat hochgeladen“ an Webhook-Senke (ohne Inhalt, gebündelt, nicht nach Entfernen, abbestellbar), „Vor einem Jahr“ und Jahresrückblick-Nachricht mit fester Testzeit (Zeitfenster, keine Doppelten, Opt-out), Home-Assistant-API (401 ohne Token, kein Cookie-Zugriff, Token nur gehasht, keine Inhalte, nur eigene Gruppen, Widerruf, Limits)
- **pentest-map.mjs** (23 Tests): Ort aus EXIF und Nachtrag, kein Ort in Vorschaubildern und PDF-Bildern, Aufdecken-Regel auf Karte, `__data.json`, Jahres-PDF und Kalender (verdecktes Bild per Farbe im PDF gesucht), Zugriff Fremder/Abgemeldeter, XSS über Titel im Karten-Popup, keine externen Requests im Browser; Kachel-Proxy: Auth, Pfad-/Zahlen-Manipulation, nur feste Upstream-URL, bösartiger Kachel-Server (HTML als PNG, 3 MB, Weiterleitung auf Metadaten-IP), Cache, Limits, abgeschaltete Karte; Kalender: nur POST, CSRF, Eingabeprüfung inkl. `__proto__`/`constructor`, Header-Injection im Dateinamen, Rate-Limit
- **pentest-ha.mjs** (11 Tests): Bild-API ohne/mit falschem Token und per Cookie, Aufdecken-Regel in Liste und Bild, keine Ortsdaten/Pfade in der Liste, gleiche 404-Antwort für verdeckt/fremd/unbekannt, manipulierte IDs (Pfade, Prototyp-Namen, SQL) und Parameter, Baseline-JPEG ohne EXIF/GPS, parallele Abrufe, entferntes Mitglied, widerrufenes Token, Rate-Limit
- **pentest-crop.mjs** (11 Tests): Bildausschnitt per Pixel-Farbe geprüft (wird angewendet, nur passendes Format, nur „Zuschneiden“, `crop=auto`), pro Person getrennt, Vorschau und Zurücksetzen, Randbegrenzung, Zugriff auf verdeckte/fremde Bilder und Gruppen, ungültige Rechtecke und Formate (`__proto__`, `constructor`, NaN, Unendlich), CSRF, Rate-Limit, Löschen mit Eintrag und Konto
- **fuzz.mjs** (5 Tests, reproduzierbar, `node tests/fuzz.mjs <Runden>`): ~1000 Anfragen pro Runde an alle Seiten, APIs und Formular-Aktionen mit bösartigen Werten (Pfad-Traversal, kaputte Prozent-Kodierung, Prototyp-Namen, SQL, XSS, 5000 Zeichen, Steuerzeichen, kaputte/riesige Bilddateien) – kein 5xx, keine Stacktraces, Datenbank danach konsistent
- **Home-Assistant-Integration** (`npm run test:ha`, Python): 86 Tests mit dem offiziellen HA-Testframework gegen einen echten Server (HA 2026.2 und 2026.10), 98 % Abdeckung – siehe [home-assistant.md](home-assistant.md)
- **ui.mjs** (75 Tests): axe-core auf allen Seiten (Desktop + Handy, Overlay, Lightbox, Story), kein horizontales Scrollen von 320 bis 1440 px, Touch-Ziele, reine Tastaturbedienung, Fokus-Rückgabe nach dem Overlay, Größenprüfung vor dem Upload, „Bewegung reduzieren“, Story-Steuerung (Tastatur, Tippen, Autoplay), Installierbarkeit laut Chrome, Offline-Seite über den Service Worker, Gruppen-Einstellungen mit Papierkorb und Gefahrenzone, Passwort-Seiten, Karte und Wandkalender, Bilderrahmen (Dialog, Tastatur, Ziehen mit der Maus, Formatwechsel), Konsolenfehler

## Roadmap

- **M2:** ✅ Detail-Overlay am Desktop, Tastatur-Navigation, Lightbox
- **M3:** ✅ Reaktionen und Kommentare, Erinnerungen 7 Tage vor Monatsende (ntfy, Gotify, E-Mail, Webhook, Web Push)
- **M4:** ✅ Jahresend-Story, PDF-Export, PWA
- **M5:** ✅ Gruppen verwalten, Papierkorb, Passwort vergessen, Account löschen, „Vor einem Jahr“
- **M8:** ✅ Home-Assistant-Integration (Kameras für Tessera/Guition, Sensoren, Config-/Reauth-/Reconfigure-Flow), Bild-API, Pentests
- **M7:** ✅ Karte des Jahres, Wandkalender, Pentests dazu
- **M6:** ✅ Pärchen-Funktionen (Frage des Monats, „… hat hochgeladen“, Vor-einem-Jahr- und Jahresrückblick-Nachricht), Home-Assistant-API
