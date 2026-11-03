#!/usr/bin/env bash
# Erstinstallation im frischen Debian/Ubuntu-LXC (als root).
# Aufruf: ./install-server.sh https://github.com/Hagi0815/bilderrahmen.git
set -euo pipefail
REPO="${1:?Bitte Git-Repo-URL angeben}"

apt-get update
apt-get install -y curl git ca-certificates sudo ffmpeg
if ! command -v node >/dev/null || [[ "$(node -v | cut -c2- | cut -d. -f1)" -lt 20 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

id bilderrahmen >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin bilderrahmen
mkdir -p /opt/bilderrahmen /opt/bilderrahmen-data
chown bilderrahmen:bilderrahmen /opt/bilderrahmen /opt/bilderrahmen-data

[[ -d /opt/bilderrahmen/.git ]] || sudo -u bilderrahmen git clone "$REPO" /opt/bilderrahmen
cd /opt/bilderrahmen
[[ -f .env ]] || sudo -u bilderrahmen cp .env.example .env

sudo -u bilderrahmen npm ci --no-audit --no-fund
sudo -u bilderrahmen npm run build

cp deploy/bilderrahmen.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now bilderrahmen
echo "Läuft auf Port 3000. Jetzt Caddy-Eintrag anlegen (deploy/Caddyfile.example)."
