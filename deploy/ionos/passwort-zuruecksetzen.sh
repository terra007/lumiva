#!/usr/bin/env bash
# Passwort eines LUMIVA-Benutzers neu setzen, z. B. wenn ein Therapeut seines vergessen hat.
# Beendet zugleich alle seine Anmeldungen in Web und App. Im Ordner deploy/ionos:
#   sudo ./passwort-zuruecksetzen.sh name@example.at
# Leer lassen erzeugt ein zufälliges Passwort und zeigt es einmal an. Das Passwort nur persönlich
# oder am Telefon weitergeben, nicht per Mail; danach in LUMIVA ändern lassen.
set -euo pipefail
cd "$(dirname "$0")"

email=${1:-}
[ -n "$email" ] || { echo "Aufruf: $0 <e-mail>"; exit 1; }

read -rsp "Neues Passwort (mind. 10 Zeichen, leer = zufällig): " passwort; echo
if [ -z "$passwort" ]; then
  passwort=$(openssl rand -base64 15 | tr '+/' '-_')
  zufaellig=1
else
  read -rsp "Noch einmal: " wiederholung; echo
  [ "$passwort" = "$wiederholung" ] || { echo "Die Eingaben stimmen nicht überein."; exit 1; }
fi

# Das Skript kommt aus diesem Repo (kein Neubau nötig), läuft aber im web-Container mit dessen
# Paketen und DATABASE_URL. Das Passwort geht über stdin, nicht über die Befehlszeile.
printf '%s' "$passwort" |
  docker compose exec -T web node --input-type=module \
    -e "$(cat ../../scripts/passwort-zuruecksetzen.mjs)" "$email"

if [ "${zufaellig:-0}" = 1 ]; then
  echo "Neues Passwort: $passwort"
fi
