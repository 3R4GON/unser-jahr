# Funktionen

Was Unser Jahr kann und wie es sich bedienen lässt. Installation: [README](../README.md) · Home Assistant: [home-assistant.md](home-assistant.md)


## Regeln

- Pro Person, Gruppe und Monat genau ein Eintrag: Hauptbild, bis zu 3 Extras, Titel und Notiz.
- Hochladen ist jederzeit möglich, auch nachträglich. Zukünftige Monate sind gesperrt.
- Nach dem Hochladen kann man den Eintrag selbst nicht mehr ändern oder löschen.
- Admins (Gruppen-Ersteller:in und Instanz-Admin) können Einträge entfernen. Danach ist der Monat für die Person wieder offen, und die Bilder der anderen sind für sie wieder verdeckt. Entfernte Einträge landen im Papierkorb (siehe unten).
- Originale bleiben unverändert, inklusive Aufnahmeort (GPS). Die Vorschaubilder enthalten keine Metadaten.
- Formate: JPEG, PNG, WebP, HEIC/HEIF. HEIC wird per `heic-convert` (WASM) dekodiert, das Original bleibt erhalten.

## Bedienung

- **Desktop:** Ein Klick auf einen aufgedeckten Monat öffnet ihn als Overlay über der Jahresansicht. `←` und `→` wechseln den Monat, `Esc` oder Browser-Zurück schließen es. Monate, für die du noch nichts hochgeladen hast, öffnen sich als normale Seite mit Upload.
- **Bilder:** Ein Klick öffnet die Lightbox mit allen Bildern des Monats. Blättern geht mit `←` und `→` oder per Wischen, das Original lässt sich dort herunterladen.
- **Handy:** Monate öffnen sich als eigene Seite.
- **Vor einem Jahr:** In der Jahres- und Monatsansicht erscheint eine Karte mit dem gleichen Monat des Vorjahres, wenn du ihn damals aufgedeckt hast.

## Jahresrückblick: Story & PDF

In der Jahresübersicht gibt es zwei Knöpfe, sobald du mindestens einen Monat aufgedeckt hast:

- **Rückblick abspielen:** Vollbild-Story wie bei Instagram. Intro, ein Bild pro Monat mit allen Polaroids, Notizen und Reaktionen, dann ein Abschluss. Sie läuft automatisch weiter (7 s pro Monat). Bedienung: Tippen rechts/links oder `→`/`←`, Gedrückthalten oder `Leertaste` pausiert, `Esc` schließt. Bei „Bewegung reduzieren“ startet sie pausiert.
- **PDF:** A4-Album mit Deckblatt (Collage) und einer Seite pro Monat mit Polaroids, Notizen, Extras, Reaktionen und Kommentaren. Die Schriften sind eingebettet; Emojis entfallen im PDF, weil die Schriften sie nicht enthalten.

Beides folgt der Aufdecken-Regel: Monate, für die dein eigenes Bild fehlt, sind nicht enthalten, nur ihre Anzahl wird genannt. Jede Person bekommt also ihren eigenen Rückblick.

## Als App installieren (PWA)

Über HTTPS lässt sich Unser Jahr wie eine App installieren:

- **Android/Chrome/Edge:** „App installieren“ unter **Konto → Als App nutzen** oder im Browsermenü
- **iPhone/iPad:** In Safari **Teilen → Zum Home-Bildschirm**. Erst danach funktionieren dort auch Push-Benachrichtigungen.

Ohne Verbindung (z. B. unterwegs ohne VPN) zeigt die App eine Offline-Seite statt eines Browserfehlers. Gecacht werden nur Programmdateien, Schriften und Icons, keine Fotos oder anderen privaten Inhalte.

## Karte des Jahres

Unter **Jahr → Karte** zeigt eine Karte, wo eure Bilder entstanden sind – je Person in ihrer Akzentfarbe, mit gestrichelter Route durch das Jahr, Popup mit Vorschaubild und einer Liste nach Monaten.

- Der Ort kommt aus den EXIF-Daten der Originale (JPEG und HEIC). Ältere Fotos werden beim ersten Start automatisch nachgetragen.
- Aufdecken-Regel gilt: Orte anderer erscheinen erst, wenn du für den Monat selbst hochgeladen hast.
- Kacheln holt der **Container** (nicht der Browser) über `/api/tiles/…` und speichert sie in `data/tiles`. Der Kachel-Server sieht also nur deinen Server, nicht eure Handys, und die CSP bleibt bei `'self'`. Neue Kacheln sind pro Person begrenzt (400 je 10 Minuten).
- Der Container braucht dafür Internetzugang zum Kachel-Server. Ohne ihn – oder mit `MAP_TILE_URL=off` – zeigt die Karte die Punkte ohne Hintergrund.
- Das Jahres-PDF enthält eine Seite „Unsere Orte“.

## Wandkalender

Unter **Jahr → Wandkalender** entsteht aus den Monatsbildern ein Kalender-PDF – standardmäßig für das Folgejahr („Januar 2027 zeigt euren Januar 2026“).

- Formate: A4 oder A3, hoch oder quer
- Bilder: beide nebeneinander, abwechselnd oder nur die eigenen; Druck aus den Originalen (HEIC: aus der 2000-px-Variante), ohne Metadaten
- Feiertage bundesweit oder für ein Bundesland, Kalenderwochen, Wochenenden hervorgehoben
- Besondere Tage als Freitext („14.02. Unser Jahrestag“), höchstens 30
- Optional Rückseite mit der Karte und 3 mm Beschnitt mit Schnittmarken für Druckereien
- Letzter Schritt vor dem PDF: **Bildausschnitte prüfen** – alle Bilder (Deckblatt und Monate) erscheinen als Vorschau im exakten Seitenformat; pro Bild lässt sich der Ausschnitt verschieben/zoomen oder auf „Automatisch“ zurücksetzen. Gespeichert wird pro Person, Bild und Seitenverhältnis – Bilderrahmen-Ausschnitte bleiben unberührt
- Höchstens 3 Kalender pro Minute und Person, 2 gleichzeitig auf dem Server

## Datenexport (ZIP)

Unter **Konto → Deine Daten exportieren** (oder auf der Jahresseite **ZIP**) gibt es pro Gruppe und Jahr ein ZIP: alle Bilder, die du sehen darfst, als unveränderte Originale (mit Ort und Aufnahmedatum), sortiert in Ordner `01 Januar` … `12 Dezember`, benannt nach Person und Titel. Dazu `daten.json` mit Titeln, Notizen, Fragen des Monats, Kommentaren, Reaktionen, Orten und Lieblingsbildern – lesbar ohne Unser Jahr. Verdeckte Monate fehlen, wie in der App.

## Lieblingsbild des Jahres

Ab dem **30. Dezember** erscheint auf der Jahresseite die Karte **Lieblingsbild {Jahr}** (danach bleibt sie, auch für vergangene Jahre).

- Jede Person wählt ein Bild aus allem, was sie in dem Jahr sehen darf – eigene Bilder und aufgedeckte Monate der anderen, auch Extras. Die Wahl lässt sich jederzeit ändern.
- Was die anderen gewählt haben, siehst du erst nach deiner eigenen Wahl. Vorher steht nur, *wer* schon gewählt hat.
- Die Aufdecken-Regel gilt weiter: Wählt jemand ein Bild aus einem Monat, für den du selbst nichts hochgeladen hast, siehst du nur den Monat („lade dein August-Bild hoch, um es zu sehen“).
- Die Lieblingsbilder erscheinen als eigene Folie in der **Rückblick-Story** (vor dem Ende) und als Seite „Unsere Lieblingsbilder“ im **Jahres-PDF** – jeweils nur, wenn du selbst gewählt hast.

## Bilder aus Immich

Mit `IMMICH_URL` (siehe [Betrieb](betrieb.md#konfiguration)) lassen sich Bilder direkt aus der eigenen Immich-Bibliothek übernehmen.

- **Verbinden:** In Immich unter *Kontoeinstellungen → API-Schlüssel* einen Schlüssel anlegen (Rechte `asset.read`, `asset.view`, `asset.download`, optional `album.read` für die Albenauswahl) und in Unser Jahr unter **Konto → Immich** eintragen. Jede Person nimmt ihren eigenen; man sieht nur die eigene Bibliothek (plus Partner-Freigaben in Immich).
- **Auswählen:** Auf der Monatsseite **Hauptbild aus Immich** bzw. **Extras aus Immich**. Vorausgewählt sind die Fotos mit Aufnahmedatum im Monat. Unter **Alle Bilder** gibt es die ganze Bibliothek (neueste zuerst, „Mehr laden“) – für Bilder, die durch Kopieren ein falsches Datum bekommen haben. Filter: nur Favoriten, ein Album. Das Bild landet immer im Monat der Seite, egal welches Datum es in Immich hat.
- **Mischen:** Hauptbild aus Immich und Extras vom Handy (oder umgekehrt) geht, insgesamt höchstens 3 Extras. Die Auswahl übersteht wie gewohnt einen Neustart der App.
- **Orte nachtragen:** Auf der **Karte** gibt es „Orte aus Immich nachtragen“: Für eigene Bilder ohne Ort (Android entfernt ihn beim Hochladen über den Browser) sucht Unser Jahr dasselbe Foto in Immich – gleiche Aufnahmezeit auf die Sekunde, sonst gleicher Dateiname – und übernimmt nur den Ort. Bei mehreren gleich guten Treffern wird nichts geraten.
- **Gemeinsames Album „Unsere gemeinsamen Jahre“:** Unter **Konto → Immich** pro Gruppe einschalten. Die erste Person legt das Album in ihrem Immich an, wer danach „Meine Bilder hinzufügen“ wählt, bekommt es freigegeben. Jede Person fügt ihre eigenen Haupt- und Extrabilder mit ihrem eigenen Schlüssel hinzu – über alle Jahre, neue Bilder automatisch nach dem Hochladen. Aus Immich übernommene Bilder werden direkt verwendet, Handy-Bilder zuerst in der eigenen Bibliothek gesucht (Aufnahmezeit, Dateiname, Größe) und nur hochgeladen, wenn sie dort fehlen. Bilder im Papierkorb verschwinden aus dem Album (das Foto in Immich bleibt), wiederhergestellte kommen zurück; ein in Immich gelöschtes Album wird neu angelegt. Zusätzliche Rechte: `album.create`, `album.read`, `albumAsset.create`, `albumAsset.delete`, `albumUser.create`, `asset.upload`, `user.read`.
- **Technik & Sicherheit:** Unser Jahr holt das Original selbst von Immich – das Handy lädt nichts hoch. Es wird kopiert, Löschen in Immich ändert nichts. Der Schlüssel liegt AES-verschlüsselt in der Datenbank (Schlüsseldatei `data/db/secret.key`) und wird nie wieder angezeigt; Immich-Adresse, IDs und Antworten (Typ, Größe, Format) werden geprüft, Weiterleitungen nicht verfolgt. Videos werden nicht übernommen.

## Reaktionen & Kommentare

Unter jedem aufgedeckten Bild der anderen gibt es fünf Reaktionen (❤️ 🥹 😂 😮 👍, eine pro Person) und ein Feld für einen kurzen Kommentar (max. 280 Zeichen, einer pro Person und Bild, änderbar). Auf das eigene Bild kann man antworten, aber nicht reagieren. Eigene Kommentare lassen sich löschen, Admins können jeden Kommentar in ihrer Gruppe entfernen (wird protokolliert). Auch hier gilt die Aufdecken-Regel: Wer für den Monat noch nichts hochgeladen hat, sieht weder Reaktionen noch Kommentare.

## Für Pärchen

- **Frage des Monats:** Beim Hochladen und in der Erinnerung steht eine kleine Anregung, z. B. „Was hat euch diesen Monat zum Lachen gebracht?“. Alle in der Gruppe sehen dieselbe Frage. Sie wird mit dem Eintrag gespeichert und erscheint später auch in der Story. Abschaltbar unter **Gruppe → Einstellungen**.
- **„Sam hat hochgeladen“:** Nachricht, sobald der oder die andere hochlädt – nur Name und Monat, kein Titel und kein Bild. Wer mehrere Monate nachträgt, löst nur eine gebündelte Nachricht aus (`UPLOAD_NOTIFY_DELAY_SECONDS`, Standard 120).
- **Vor einem Jahr:** In den ersten Tagen eines Monats (ab `REMINDER_HOUR` am 1.) ein Blick auf denselben Monat im Vorjahr, mit dem eigenen Titel von damals. Standardmäßig aus.
- **Euer Jahr ist fertig:** Im Januar, sobald alle ihr Dezember-Bild haben, spätestens am 15. – mit Link zur Story.

Jede Person wählt unter **Konto → Benachrichtigungen**, welche Nachrichten sie bekommt.

## Erinnerungen

Unter **Konto → Erinnerungen** richtet jede Person ihre Kanäle ein:

| Kanal | Einrichtung |
|---|---|
| **ntfy** | Server (Standard `https://ntfy.sh`), Topic, optional Access-Token. Klick auf die Nachricht öffnet den Monat |
| **Gotify** | Server-URL und App-Token |
| **E-Mail** | nur wenn `SMTP_HOST` gesetzt ist |
| **Webhook** | POST mit JSON `{ app, event, title, message, url, sentAt }`. Mit Secret zusätzlich `X-UnserJahr-Signature: sha256=<HMAC>`. Für Home Assistant: Automation mit Webhook-Trigger |
| **Push im Browser** | Button „Push auf diesem Gerät einschalten“ (nur über HTTPS; auf dem iPhone erst nach „Zum Home-Bildschirm“) |

Jeder Kanal hat einen **Test**-Button. Erinnert wird `REMINDER_DAYS_BEFORE` Tage vor Monatsende ab `REMINDER_HOUR` Uhr, einmal pro Gruppe und Monat, nur wenn das eigene Bild fehlt. Schlägt jeder Kanal fehl, wird es beim nächsten Lauf (alle 10 Minuten) erneut versucht. Abgemeldete Push-Geräte werden automatisch entfernt.

## Gruppen verwalten

Unter **Gruppe → Einstellungen**:

- **Rollen:** Admins können andere zu Admins machen oder herabstufen. Es bleibt immer mindestens ein Admin.
- **Mitglied entfernen:** Der Zugriff endet sofort. Die Bilder bleiben standardmäßig in der Gruppe und werden als „Name (ehemalig)“ angezeigt. Optional wandern sie in den Papierkorb.
- **Gruppe verlassen:** Die eigenen Bilder bleiben, oder werden auf Wunsch sofort endgültig gelöscht. Ein alleiniger Admin muss vorher die Rolle übergeben. Das letzte Mitglied löscht stattdessen die Gruppe.
- **Gruppe löschen:** Nur nach Eingabe des Gruppennamens. Löscht alle Einträge und Dateien endgültig.
- **Papierkorb (nur Admins):** Entfernte Einträge samt Reaktionen und Kommentaren bleiben `TRASH_RETENTION_DAYS` Tage wiederherstellbar. Inhalte werden dort nicht angezeigt, damit die Aufdecken-Regel auch für Admins gilt. Wiederherstellen klappt nicht, wenn die Person inzwischen neu hochgeladen hat oder nicht mehr in der Gruppe ist.

## Passwort vergessen & Account löschen

- **Passkeys:** Unter **Konto → Passkeys** einen Passkey hinzufügen (Fingerabdruck, Gesicht, Geräte-PIN oder Passwort-Manager); danach auf der Anmeldeseite **Mit Passkey anmelden** – ohne E-Mail und Passwort. Gespeichert wird nur ein öffentlicher Schlüssel. Voraussetzung: `ORIGIN` mit Domainnamen und https (z. B. `https://unserjahr.home.lan`, keine IP-Adresse); mit `ALLOW_LOCAL_LOGIN=false` sind Passkeys aus.
- **Darstellung:** Unter **Konto → Profil** „Wie das Gerät“, „Hell“ oder „Dunkel“. Der dunkle Modus gilt für alle Seiten, Karte und Login; Kontraste sind mit jeder Akzentfarbe geprüft.
- **Version:** steht unter **Konto → Über Unser Jahr** (mit Build und Link „Was ist neu?“). In Home Assistant zeigt das Gerät „Unser Jahr …“ die App-Version; laufen App und Integration auseinander, erscheint ein Hinweis unter **Einstellungen → System → Reparaturen**.
- **Passwort ändern / andere Geräte:** Nach einem Passwortwechsel sind alle anderen Geräte abgemeldet. Unter **Konto → Andere Geräte** geht das auch ohne Passwortwechsel (z. B. bei verlorenem Handy). Home-Assistant-Tokens bleiben davon unberührt.
- **Mit `SMTP_HOST`:** „Passwort vergessen?“ auf der Login-Seite schickt einen Link, der 1 Stunde und nur einmal gilt. Die Antwort ist für bekannte und unbekannte Adressen gleich.
- **Ohne SMTP:** Der Instanz-Admin erzeugt unter **Gruppe → Einstellungen** bei einem Mitglied einen Link (24 Stunden gültig) und gibt ihn weiter.
- **Notfall (z. B. für den Admin selbst):**
  ```bash
  docker exec unser-jahr node scripts/reset-password.mjs chris@example.com
  ```
- Nach dem Zurücksetzen werden alle Sitzungen beendet.
- **Account löschen** unter **Konto**: Bestätigung per Passwort (bei reinen SSO-Accounts durch Eintippen von „LÖSCHEN“). Eigene Bilder werden endgültig gelöscht. Gruppen ohne weitere Mitglieder verschwinden mit. Warst du einziger Admin, wird das am längsten dabei gebliebene Mitglied Admin. Der Instanz-Admin kann sich erst löschen, wenn er allein ist.

## Bilderrahmen: Ausschnitt selbst festlegen

Damit auf dem Display nicht die falschen Enden abgeschnitten werden: **Jahr → Bilderrahmen**. Dort Display-Format wählen (4″ Guition 480 × 480, 800 × 480, 1024 × 600, 1280 × 800), ein Bild antippen und den Rahmen verschieben bzw. an den Ecken größer/kleiner ziehen (Tastatur: Pfeile, `+`/`−`, mit Umschalt in großen Schritten). Die Vorschau zeigt genau das, was später auf dem Display erscheint.

- Gilt **pro Person und Format**: Home Assistant nutzt den Ausschnitt der Person, der das Token gehört, sobald Größe (±1,5 %) und Anpassung **Zuschneiden** passen. Bei **Einpassen** wird nie zugeschnitten.
- Ohne eigenen Ausschnitt wählt Unser Jahr automatisch den interessantesten Bereich. „Automatisch verwenden“ setzt zurück.
- Nur aufgedeckte Bilder; Ausschnitte verschwinden mit dem Bild bzw. dem Konto.
