#!/usr/bin/env bash
# Aktualisiert die Bilderrahmen-Einrichtung auf diesem Pi aus GitHub.
# Läuft nachts per Timer (bilderrahmen-update.timer), manuell: sudo bilderrahmen-update [--force]
#
# - holt setup.sh & Co. aus dem Repo und führt setup.sh nur aus, wenn sich etwas geändert hat
# - optional: Systempakete aktualisieren (SYSTEM_UPGRADE in /etc/bilderrahmen.conf)
# - startet danach Kiosk/Nachtruhe-Dienst neu, bei Bedarf den ganzen Pi
#
# Die Webseite selbst muss hier nicht aktualisiert werden: Der Rahmen lädt sich
# nach einem Server-Update automatisch neu.
set -euo pipefail

REPO_RAW="${REPO_RAW:-https://raw.githubusercontent.com/Hagi0815/bilderrahmen/main/pi}"
STATE_DIR=/var/lib/bilderrahmen
FILES=(setup.sh bilderrahmen-power.py bilderrahmen-update.sh bilderrahmen-watchdog.py)

[[ $EUID -eq 0 ]] || { echo "Bitte mit sudo ausführen." >&2; exit 1; }
# shellcheck disable=SC1091
source /etc/bilderrahmen.conf
: "${URL:?URL fehlt in /etc/bilderrahmen.conf}"

mkdir -p "$STATE_DIR"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

for f in "${FILES[@]}"; do
  curl -fsSL --retry 3 "$REPO_RAW/$f?$(date +%s)" -o "$TMP/$f"
done
bash -n "$TMP/setup.sh"   # kaputten Download nie ausführen

NEW="$(cat "${FILES[@]/#/$TMP/}" | sha256sum | cut -d' ' -f1)"
OLD="$(cat "$STATE_DIR/version" 2>/dev/null || true)"

REBOOT=no
if [[ "${SYSTEM_UPGRADE:-ja}" =~ ^(ja|yes|1|true)$ ]]; then
  echo "==> Systempakete aktualisieren"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get -y -qq -o Dpkg::Options::=--force-confold upgrade
  [[ -f /var/run/reboot-required ]] && REBOOT=yes
fi

if [[ "$NEW" != "$OLD" || "${1:-}" == "--force" ]]; then
  echo "==> Neue Version gefunden – richte neu ein"
  cp "$TMP"/* "$STATE_DIR/"
  KIOSK_USER="${KIOSK_USER:-pi}" CEC="${CEC:-auto}" SYSTEM_UPGRADE="${SYSTEM_UPGRADE:-ja}" \
    bash "$STATE_DIR/setup.sh" "$URL" "${ROTATE:-normal}"
  echo "$NEW" >"$STATE_DIR/version"
  [[ "$REBOOT" == yes ]] || systemctl restart bilderrahmen-kiosk.service bilderrahmen-power.service
else
  echo "==> Einrichtung ist aktuell"
fi

if [[ "$REBOOT" == yes ]]; then
  echo "==> Neustart nach Systemupdate"
  systemctl reboot
fi
