#!/usr/bin/env bash
# Neue Version von LUMIVA einspielen: erst Backup, dann neuen Stand von main holen und neu bauen.
# Die Datenbank wird beim Start der Web-App automatisch migriert.
#   sudo ./aktualisieren.sh
set -euo pipefail
cd "$(dirname "$0")"

./sicherung.sh
vorher=$(git -C ../.. rev-parse HEAD)
git -C ../.. pull --ff-only
docker compose up -d --build --wait
# Caddy liest die Caddyfile als einzelne eingebundene Datei; git pull ersetzt sie, der laufende
# Container sieht dann weiter die alte. Bei Änderungen daher Caddy neu erstellen.
if ! git -C ../.. diff --quiet "$vorher" HEAD -- deploy/ionos/Caddyfile; then
  docker compose up -d --force-recreate --no-deps --wait caddy
fi
docker image prune -f >/dev/null
echo "Aktualisiert auf $(git -C ../.. log -1 --format='%h %s')"
