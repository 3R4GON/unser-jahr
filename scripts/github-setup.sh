#!/usr/bin/env bash
# Trägt deinen GitHub-Namen in alle Stellen ein, an denen er gebraucht wird.
#   scripts/github-setup.sh <github-name> [repo-name]
# Beispiel: scripts/github-setup.sh chris-homelab        → github.com/chris-homelab/unser-jahr
set -euo pipefail
owner="${1:?GitHub-Benutzername fehlt: scripts/github-setup.sh <github-name> [repo-name]}"
repo="${2:-unser-jahr}"
[[ "$owner" =~ ^[A-Za-z0-9-]+$ ]] || { echo "Ungültiger GitHub-Name: $owner" >&2; exit 1; }
[[ "$repo" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "Ungültiger Repo-Name: $repo" >&2; exit 1; }
cd "$(dirname "$0")/.."
lower=$(echo "$owner" | tr '[:upper:]' '[:lower:]')   # ghcr.io erlaubt nur Kleinbuchstaben

# manifest.json: Links und Codeowner (Reihenfolge der Schlüssel bleibt erhalten)
node -e '
const fs = require("fs"), f = "custom_components/unser_jahr/manifest.json";
const m = JSON.parse(fs.readFileSync(f, "utf8"));
m.documentation = `https://github.com/${process.argv[1]}/${process.argv[2]}`;
m.issue_tracker = `${m.documentation}/issues`;
m.codeowners = [`@${process.argv[1]}`];
fs.writeFileSync(f, JSON.stringify(m, null, 2) + "\n");
' "$owner" "$repo"

# Image-Name in docker-compose.yml und den Anleitungen
for f in docker-compose.yml README.md homeassistant/README.md; do
  sed -i.bak -e "s#ghcr.io/dein-name/unser-jahr#ghcr.io/${lower}/${repo}#g" \
             -e "s#github.com/DEIN-NAME/unser-jahr#github.com/${owner}/${repo}#g" "$f" && rm -f "$f.bak"
done
echo "Eingetragen: github.com/${owner}/${repo} · Image ghcr.io/${lower}/${repo}"
grep -rn "DEIN-NAME\|dein-name" custom_components docker-compose.yml README.md homeassistant/README.md || echo "Keine Platzhalter mehr übrig."
