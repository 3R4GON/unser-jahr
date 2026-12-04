#!/usr/bin/env bash
# Setzt die Version überall gleich (App, Integration), committet und legt den Tag an.
#   scripts/release.sh 1.3.1
# Danach: git push && git push --tags, dann auf GitHub aus dem Tag ein Release veröffentlichen.
set -euo pipefail
v="${1:?Version fehlt, z. B. scripts/release.sh 1.3.1}"
[[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Version im Format 1.2.3 angeben" >&2; exit 1; }
cd "$(dirname "$0")/.."
[ -z "$(git status --porcelain)" ] || { echo "Erst offene Änderungen committen." >&2; exit 1; }
node -e '
const fs = require("fs"), v = process.argv[1];
for (const f of ["package.json", "custom_components/unser_jahr/manifest.json"]) {
  const j = JSON.parse(fs.readFileSync(f, "utf8")); j.version = v;
  fs.writeFileSync(f, JSON.stringify(j, null, f === "package.json" ? "\t" : 2) + "\n");
}' "$v"
npm install --package-lock-only --silent
git add package.json package-lock.json custom_components/unser_jahr/manifest.json
git commit -m "Version $v"
git tag -a "v$v" -m "Unser Jahr $v"
echo "Fertig. Jetzt: git push && git push --tags – dann auf GitHub Release v$v veröffentlichen."
