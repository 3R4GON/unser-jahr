#!/usr/bin/env bash
# Neue Version veröffentlichen – läuft in Git Bash (Windows), Linux und macOS, braucht kein Node.
#
#   scripts/release.sh          → fragt nach der Version
#   scripts/release.sh 1.3.4    → ohne Nachfrage
#
# Ablauf: Prüfungen → Version in package.json, package-lock.json und manifest.json setzen →
# Commit + Tag → push → GitHub-Release (mit gh automatisch, sonst öffnet sich die Seite dafür).
set -euo pipefail
cd "$(dirname "$0")/.."

rot() { printf '\033[31m%s\033[0m\n' "$*" >&2; }
gruen() { printf '\033[32m%s\033[0m\n' "$*"; }
abbruch() { rot "✗ $*"; exit 1; }

FILES=(package.json package-lock.json custom_components/unser_jahr/manifest.json)
current=$(sed -n 's/^[[:space:]]*"version": "\([^"]*\)".*/\1/p' package.json | head -1)
last_tag=$(git describe --tags --abbrev=0 2>/dev/null || echo "–")

echo "Unser Jahr – neue Version"
echo "  aktuell in package.json: $current"
echo "  letzter Tag:             $last_tag"
echo

# --- Version erfragen ---
v="${1:-}"
if [ -z "$v" ]; then
	IFS=. read -r ma mi pa <<<"$current"
	vorschlag="$ma.$mi.$((pa + 1))"
	read -r -p "Neue Version [$vorschlag]: " v
	v="${v:-$vorschlag}"
fi
v="${v#v}" # „v1.3.4“ geht auch
[[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || abbruch "Version bitte im Format 1.2.3 angeben (war: $v)."

# --- Prüfungen ---
branch=$(git rev-parse --abbrev-ref HEAD)
[ "$branch" = "main" ] || abbruch "Du bist auf Branch „$branch“ – Releases nur von main."
[ -z "$(git status --porcelain)" ] || { git status --short; abbruch "Erst offene Änderungen committen (oder verwerfen)."; }
git rev-parse -q --verify "refs/tags/v$v" >/dev/null && abbruch "Tag v$v gibt es schon."
echo "Hole Stand von GitHub …"
git fetch --quiet --tags origin || abbruch "GitHub nicht erreichbar (git fetch)."
git rev-parse -q --verify "refs/tags/v$v" >/dev/null && abbruch "Tag v$v gibt es auf GitHub schon."
[ "$(git rev-list --count HEAD..origin/main)" = "0" ] || abbruch "GitHub hat neuere Commits – erst „git pull“."
if [ "$current" = "$v" ] || [ "$(printf '%s\n%s\n' "$current" "$v" | sort -V | tail -1)" != "$v" ]; then
	read -r -p "⚠ $v ist nicht größer als $current. Trotzdem? [j/N] " ok
	[[ "$ok" =~ ^[jJyY]$ ]] || abbruch "Abgebrochen."
fi

echo
echo "Veröffentliche v$v:"
echo "  • Version in ${FILES[*]}"
echo "  • Commit „Version $v“ + Tag v$v, push nach GitHub"
echo "  • GitHub-Release → baut Docker-Image und HA-Integration"
read -r -p "Los? [J/n] " ok
[[ -z "$ok" || "$ok" =~ ^[jJyY]$ ]] || abbruch "Abgebrochen."

# --- Version setzen (nur die eigene Versionszeile, nicht die von Abhängigkeiten) ---
sed -i "0,/\"version\": \"[^\"]*\"/s//\"version\": \"$v\"/" package.json
sed -i "s/\"version\": \"[^\"]*\"/\"version\": \"$v\"/" custom_components/unser_jahr/manifest.json
# package-lock.json: Kopf und Eintrag "" (die ersten beiden "version"-Zeilen)
sed -i "1,12s/\"version\": \"[^\"]*\"/\"version\": \"$v\"/" package-lock.json

for f in "${FILES[@]}"; do
	grep -q "\"version\": \"$v\"" "$f" || { git checkout -- "${FILES[@]}"; abbruch "Version in $f nicht gesetzt – nichts geändert."; }
done
changed=$(git diff --numstat | awk '{s+=$1} END {print s+0}')
[ "$changed" -le 4 ] || { git diff --stat; git checkout -- "${FILES[@]}"; abbruch "Unerwartet viele Änderungen ($changed Zeilen) – nichts geändert."; }

git add "${FILES[@]}"
git commit --quiet -m "Version $v"
git tag -a "v$v" -m "Unser Jahr $v"
git push --quiet origin main
git push --quiet origin "v$v"
gruen "✓ Version $v committet, getaggt und gepusht."

# --- GitHub-Release ---
remote=$(git remote get-url origin)
repo=$(sed -E 's#^(git@github\.com:|https://github\.com/)##; s#\.git$##' <<<"$remote")
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
	gh release create "v$v" --title "Unser Jahr $v" --generate-notes --verify-tag
	gruen "✓ Release v$v veröffentlicht."
else
	url="https://github.com/$repo/releases/new?tag=v$v&title=Unser%20Jahr%20$v"
	echo
	echo "Jetzt noch das Release veröffentlichen (öffnet sich gleich im Browser):"
	echo "  $url"
	echo "  → „Generate release notes“ → „Publish release“"
	{ command -v start >/dev/null && start "" "$url"; } 2>/dev/null ||
		{ command -v xdg-open >/dev/null && xdg-open "$url"; } 2>/dev/null ||
		{ command -v open >/dev/null && open "$url"; } 2>/dev/null || true
	read -r -p "Enter, sobald das Release veröffentlicht ist … "
fi

echo
echo "Das Image wird jetzt gebaut (5–10 Minuten): https://github.com/$repo/actions"
echo "Danach auf dem Docker-Host:  docker compose pull && docker compose up -d"
echo "Home Assistant: Einstellungen → Updates → Unser Jahr installieren"
