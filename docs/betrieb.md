# Betrieb & Konfiguration

Kurzfassung der Installation: [README](../README.md). Hier stehen alle Einstellungen und Betriebsthemen.


## Hinter Nginx Proxy Manager

- Proxy-Host auf `http://<docker-host>:3000`, SSL mit lokalem Zertifikat
- In NPM unter *Advanced* für große Uploads: `client_max_body_size 250m;`
- `ORIGIN` muss exakt der Adresse entsprechen, die im Browser steht (z. B. `https://jahr.home.lan`). Sonst schlagen Formulare mit „Cross-site POST form submissions are forbidden“ fehl.

## Login mit Authentik (OIDC)

1. In Authentik einen **OAuth2/OpenID Provider** anlegen (Client-Typ *Confidential*).
2. Redirect-URI: `<ORIGIN>/auth/oidc/callback`
3. Scopes: `openid`, `profile`, `email`
4. In `docker-compose.yml` `OIDC_ISSUER` (die *OpenID Configuration Issuer*-URL, endet auf `/application/o/<slug>/`), `OIDC_CLIENT_ID` und `OIDC_CLIENT_SECRET` setzen.

Neue SSO-User brauchen einen Einladungslink, außer `OIDC_AUTO_REGISTER=true`. Bestehende lokale Accounts werden beim ersten SSO-Login über die E-Mail verknüpft, aber nur, wenn der Provider die Adresse als verifiziert meldet (`email_verified` ist nicht `false`). Bei Authentik ist das je nach Version und Scope-Mapping nicht immer der Fall. Dann einfach über einen Einladungslink per SSO beitreten. Stimmt die E-Mail in Unser Jahr nicht mit der beim Provider überein, lässt sie sich vorher unter **Konto → E-Mail-Adresse** anpassen (mit Passwort-Bestätigung; ist SMTP eingerichtet, bekommt die alte Adresse einen Hinweis).

## Konfiguration

| Variable | Standard | Bedeutung |
|---|---|---|
| `ORIGIN` | – | Öffentliche URL (Pflicht hinter Proxy) |
| `TZ` | `Europe/Berlin` | Zeitzone für „aktueller Monat“ |
| `DATA_DIR` | `/data` | Basisordner für DB und Fotos |
| `BODY_SIZE_LIMIT` | `250M` | Max. Größe eines Upload-Requests (alle Bilder zusammen) |
| `MAX_UPLOAD_MB` | `60` | Max. Größe pro Bild |
| `INVITE_VALID_DAYS` | `7` | Gültigkeit von Einladungslinks |
| `UPLOAD_NOTIFY_DELAY_SECONDS` | `120` | Wartezeit vor „… hat hochgeladen“ (bündelt nachgetragene Monate) |
| `TRASH_RETENTION_DAYS` | `30` | Wie lange von Admins entfernte Einträge im Papierkorb bleiben (wiederherstellbar) |
| `ALLOW_LOCAL_LOGIN` | `true` | `false` = nur SSO |
| `OIDC_ISSUER` / `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | – | OIDC aktivieren |
| `OIDC_BUTTON_LABEL` | `Mit SSO anmelden` | Text des Login-Buttons |
| `OIDC_AUTO_REGISTER` | `false` | SSO-User ohne Einladung zulassen |
| `OIDC_ALLOW_HTTP` | `false` | IdP ohne HTTPS erlauben |
| `REMINDER_DAYS_BEFORE` | `7` | Erinnern ab so vielen Tagen vor Monatsende |
| `REMINDER_HOUR` | `18` | Uhrzeit, ab der am ersten Tag erinnert wird |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | – | E-Mail-Versand (ohne `SMTP_HOST` kein E-Mail-Kanal) |
| `VAPID_SUBJECT` | `ORIGIN` | Absenderkennung für Web Push. Schlüssel werden automatisch erzeugt (`data/db/vapid.json`) oder über `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` gesetzt |
| `NOTIFY_ALLOWED_HOSTS` | – | Optional: nur diese Hosts als Ziel für ntfy/Gotify/Webhook erlauben |
| `IMMICH_URL` | – | Optional: Adresse eures Immich-Servers, wie der Container sie erreicht (z. B. `http://192.168.1.20:2283`). Schaltet „Bilder aus Immich“ frei; jede Person hinterlegt unter **Konto → Immich** ihren eigenen API-Schlüssel |
| `MAP_TILE_URL` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Kachel-Server für die Karte (wird vom Container abgerufen und zwischengespeichert). `off` = Karte ohne Hintergrund |
| `MAP_ATTRIBUTION` | `© OpenStreetMap-Mitwirkende` | Quellenangabe unter der Karte |
| `MAP_TILE_CACHE_MB` | `300` | Größe des Kachel-Caches in `data/tiles` |
| `ADDRESS_HEADER` / `XFF_DEPTH` | – | Echte Client-IP hinter dem Proxy (`X-Forwarded-For` / `1`), wichtig für das Login-Rate-Limit |

## Daten & Backup

```
data/
├── db/app.sqlite              # Datenbank (WAL-Modus: app.sqlite-wal/-shm mitsichern)
├── db/secret.key              # entschlüsselt die Immich-Schlüssel – mitsichern, sonst neu verbinden
└── photos/
    ├── originals/<gruppe>/<jahr>/<monat>/   # unveränderte Originale (auch HEIC)
    ├── derived/                             # WebP-Varianten, regenerierbar
    └── trash/                               # von Admins entfernte Bilder (30 Tage)
```

Für ein konsistentes DB-Backup: `sqlite3 data/db/app.sqlite ".backup app-backup.sqlite"` oder den Container kurz stoppen.

## Auf GitHub bereitstellen

Ein **öffentliches** Repo enthält beides: die App (Image wird beim Release nach `ghcr.io` gebaut) und die Home-Assistant-Integration in `custom_components/` (holt sich der Marketplace/HACS direkt aus dem Release).

```bash
scripts/github-setup.sh <dein-github-name>     # Links, Codeowner, Image-Name eintragen
git remote add origin git@github.com:<dein-github-name>/unser-jahr.git && git push -u origin main
git tag -a v1.3.0 -m "Unser Jahr 1.3.0"           # erste Version – manifest und package.json stehen schon auf 1.3.0
git push --tags                                 # dann auf GitHub aus dem Tag ein Release veröffentlichen
```

- `.github/workflows/ci.yml`: Tests (Node, pytest, ruff, mypy), HACS- und hassfest-Prüfung bei jedem Push
- `.github/workflows/release.yml`: prüft Versionen, baut das Image (`:1.3.0`, `:1.3`, `:latest`), hängt `unser_jahr.zip` ans Release
- Nächste Version: `scripts/release.sh 1.3.1`, pushen, Release veröffentlichen

Beim ersten Aufruf landest du auf `/setup`. Dort legst du den Admin-Account und die erste Gruppe an. Danach unter **Gruppe → Einladen** einen Link erstellen und weitergeben.

## Updates

- **App:** `docker compose pull && docker compose up -d` – Datenbank-Migrationen laufen beim Start.
- **Integration:** erscheint nach einem neuen GitHub-Release unter Einstellungen → Updates.
- **Neue Version veröffentlichen:** `scripts/release.sh 1.3.1`, `git push && git push --tags`, dann auf GitHub das Release veröffentlichen.
