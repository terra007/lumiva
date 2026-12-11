#!/usr/bin/env bash
# Zwei-Faktor-Anmeldung eines LUMIVA-Benutzers zurücksetzen, wenn Handy und
# Wiederherstellungscodes verloren sind. Entfernt zugleich seine Passkeys (Face ID) und beendet
# alle seine Anmeldungen.
# Vorher sicher klären, dass die Anfrage wirklich von ihm kommt (Rückruf unter bekannter Nummer).
# Im Ordner deploy/ionos:
#   sudo ./zwei-faktor-zuruecksetzen.sh name@example.at
set -euo pipefail
cd "$(dirname "$0")"

email=${1:-}
[ -n "$email" ] || { echo "Aufruf: $0 <e-mail>"; exit 1; }
read -rp "Zwei-Faktor-Anmeldung für $email wirklich zurücksetzen? (ja/nein) " antwort
[ "$antwort" = "ja" ] || { echo "Abgebrochen."; exit 1; }

# Das Skript kommt aus diesem Repo (kein Neubau nötig), läuft aber im web-Container mit dessen
# Paketen und DATABASE_URL.
docker compose exec -T web node --input-type=module \
  -e "$(cat ../../scripts/zwei-faktor-zuruecksetzen.mjs)" "$email" </dev/null
