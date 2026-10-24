#!/usr/bin/env bash
# Aktualisiert den Bilderrahmen-Server aus GitHub (im LXC als root ausführen)
set -euo pipefail
cd /opt/bilderrahmen

sudo -u bilderrahmen git pull --ff-only
sudo -u bilderrahmen npm ci --no-audit --no-fund
sudo -u bilderrahmen npm run build
systemctl restart bilderrahmen
systemctl --no-pager --lines=5 status bilderrahmen
