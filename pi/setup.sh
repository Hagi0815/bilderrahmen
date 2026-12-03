#!/usr/bin/env bash
# Richtet einen Raspberry Pi (3 oder neuer) als Bilderrahmen ein.
# Basis: Raspberry Pi OS Lite (Bookworm oder Trixie), KEIN Desktop nötig.
#
# Aufruf:
#   sudo ./setup.sh <frame-url> [drehung]
# Beispiele:
#   sudo ./setup.sh https://bilderrahmen.christian-hagedorn.de/frame/1
#   sudo ./setup.sh https://bilderrahmen.christian-hagedorn.de/frame/2 90   # Hochformat
#
# Drehung: normal | 90 | 180 | 270
set -euo pipefail

URL="${1:?Bitte die Frame-URL angeben, z. B. https://bilderrahmen.example.de/frame/1}"
ROTATE="${2:-normal}"
KIOSK_USER="${KIOSK_USER:-${SUDO_USER:-pi}}"
# bestehende Einstellungen (CEC, SYSTEM_UPGRADE) bei erneutem Aufruf übernehmen
if [[ -f /etc/bilderrahmen.conf ]]; then
  CEC="${CEC:-$(sed -n 's/^CEC="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' /etc/bilderrahmen.conf)}"
  SYSTEM_UPGRADE="${SYSTEM_UPGRADE:-$(sed -n 's/^SYSTEM_UPGRADE="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' /etc/bilderrahmen.conf)}"
fi

if [[ $EUID -ne 0 ]]; then
  echo "Bitte mit sudo ausführen." >&2
  exit 1
fi
case "$ROTATE" in normal|90|180|270) ;; *) echo "Drehung muss normal, 90, 180 oder 270 sein" >&2; exit 1 ;; esac

echo "==> Pakete installieren (cage, Chromium, wlr-randr, cec-utils)"
apt-get update
if apt-cache show chromium-browser >/dev/null 2>&1 && ! apt-cache show chromium-browser 2>/dev/null | grep -q "transitional"; then
  CHROMIUM_PKG=chromium-browser
else
  CHROMIUM_PKG=chromium
fi
apt-get install -y --no-install-recommends cage "$CHROMIUM_PKG" wlr-randr cec-utils fonts-dejavu-core python3
# wlopm (Bildschirm in Standby) gibt es nicht in jeder Version -> optional
apt-get install -y --no-install-recommends wlopm 2>/dev/null || echo "   (wlopm nicht verfügbar, nutze wlr-randr)"
CHROMIUM_BIN="$(command -v chromium-browser || command -v chromium)"

echo "==> Konfiguration /etc/bilderrahmen.conf"
cat >/etc/bilderrahmen.conf <<EOF
# Wird von setup.sh geschrieben und vom nächtlichen Update wiederverwendet.
# Adresse dieses Rahmens
URL="$URL"
# Drehung: normal | 90 | 180 | 270
ROTATE="$ROTATE"
# Benutzer, unter dem der Kiosk läuft
KIOSK_USER="$KIOSK_USER"
# Fernseher per HDMI-CEC aus-/einschalten: auto | nein
CEC="${CEC:-auto}"
# Nachts auch Systempakete aktualisieren (und bei Bedarf neu starten): ja | nein
SYSTEM_UPGRADE="${SYSTEM_UPGRADE:-ja}"
EOF

echo "==> Startskript schreiben"
cat >/usr/local/bin/bilderrahmen-kiosk <<EOF
#!/usr/bin/env bash
# Läuft innerhalb von cage (Wayland-Kiosk-Compositor)
URL="$URL"
ROTATE="$ROTATE"

# Bildschirm drehen (erster angeschlossener Ausgang)
if [[ "\$ROTATE" != "normal" ]]; then
  OUT="\$(wlr-randr | awk '/^[A-Z]/{print \$1; exit}')"
  [[ -n "\$OUT" ]] && wlr-randr --output "\$OUT" --transform "\$ROTATE" || true
fi

# Nach Stromausfall keine "Wiederherstellen?"-Leiste anzeigen
PREF="\$HOME/.config/chromium/Default/Preferences"
if [[ -f "\$PREF" ]]; then
  sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"[^"]*"/"exit_type":"Normal"/' "\$PREF"
fi

exec $CHROMIUM_BIN \\
  --kiosk "\$URL" \\
  --ozone-platform=wayland \\
  --noerrdialogs --disable-infobars --no-first-run \\
  --disable-features=Translate,MediaRouter,HardwareMediaKeyHandling \\
  --lang=de --accept-lang=de-DE,de \\
  --disable-pinch --overscroll-history-navigation=0 \\
  --check-for-update-interval=31536000 \\
  --password-store=basic \\
  --renderer-process-limit=2 \\
  --disk-cache-size=268435456
EOF
chmod +x /usr/local/bin/bilderrahmen-kiosk

echo "==> Chromium-Richtlinien: keine Übersetzen-Leiste, keine Popups"
# Richtlinien greifen zuverlässiger als --disable-features, das von den
# Standard-Flags des Pakets (/etc/chromium.d) überschrieben werden kann.
for d in /etc/chromium/policies/managed /etc/chromium-browser/policies/managed; do
  mkdir -p "$d"
  cat >"$d/bilderrahmen.json" <<'EOF'
{
  "TranslateEnabled": false,
  "SpellcheckEnabled": false,
  "PasswordManagerEnabled": false,
  "AutofillAddressEnabled": false,
  "BrowserSignin": 0,
  "DefaultNotificationsSetting": 2,
  "DefaultGeolocationSetting": 2,
  "PromotionalTabsEnabled": false,
  "ApplicationLocaleValue": "de"
}
EOF
done

echo "==> Mauszeiger ausblenden (unsichtbares Cursor-Theme)"
KIOSK_HOME="$(getent passwd "$KIOSK_USER" | cut -d: -f6)"
CURSOR_DIR="$KIOSK_HOME/.icons/default/cursors"
mkdir -p "$CURSOR_DIR"
# 1x1 Pixel, komplett transparent, im Xcursor-Format
python3 - "$CURSOR_DIR/left_ptr" <<'PY'
import struct, sys
data = (struct.pack('<4sIII', b'Xcur', 16, 0x10000, 1)
        + struct.pack('<III', 0xfffd0002, 24, 28)
        + struct.pack('<9I', 36, 0xfffd0002, 24, 1, 1, 1, 0, 0, 0)
        + struct.pack('<I', 0))
open(sys.argv[1], 'wb').write(data)
PY
for n in default arrow top_left_arrow pointer hand1 hand2 text xterm wait watch progress \
         left_ptr_watch crosshair move grab grabbing all-scroll not-allowed help; do
  ln -sf left_ptr "$CURSOR_DIR/$n"
done
printf '[Icon Theme]\nName=default\n' >"$KIOSK_HOME/.icons/default/index.theme"
chown -R "$KIOSK_USER": "$KIOSK_HOME/.icons"

echo "==> systemd-Dienst anlegen (startet auf tty1, ohne Desktop)"
cat >/etc/systemd/system/bilderrahmen-kiosk.service <<EOF
[Unit]
Description=Bilderrahmen Kiosk (cage + Chromium)
After=systemd-user-sessions.service network-online.target
Wants=network-online.target
Conflicts=getty@tty1.service

[Service]
User=$KIOSK_USER
PAMName=login
TTYPath=/dev/tty1
TTYReset=yes
TTYVHangup=yes
TTYVTDisallocate=yes
StandardInput=tty-fail
StandardOutput=journal
StandardError=journal
UtmpIdentifier=tty1
UtmpMode=user
Environment=XDG_SESSION_TYPE=wayland
Environment=XCURSOR_THEME=default
Environment=XCURSOR_SIZE=24
ExecStart=/usr/bin/cage -d -- /usr/local/bin/bilderrahmen-kiosk
Restart=always
RestartSec=5

[Install]
WantedBy=graphical.target
EOF

# Benutzer braucht Zugriff auf GPU und Eingabegeräte
usermod -aG video,render,input "$KIOSK_USER" || true

echo "==> Nachtruhe-Dienst (Bildschirm wirklich ausschalten)"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_RAW="https://raw.githubusercontent.com/Hagi0815/bilderrahmen/main/pi"
# Hilfsdateien neben setup.sh nehmen, sonst aus GitHub holen
fetch_tool() {  # <datei im repo> <ziel>
  if [[ -f "$SCRIPT_DIR/$1" ]]; then
    install -m 755 "$SCRIPT_DIR/$1" "$2"
  else
    curl -fsSL "$REPO_RAW/$1" -o "$2"
    chmod 755 "$2"
  fi
}
fetch_tool bilderrahmen-power.py /usr/local/bin/bilderrahmen-power
fetch_tool bilderrahmen-update.sh /usr/local/bin/bilderrahmen-update
fetch_tool bilderrahmen-watchdog.py /usr/local/bin/bilderrahmen-watchdog
KIOSK_UID="$(id -u "$KIOSK_USER")"
cat >/etc/systemd/system/bilderrahmen-power.service <<EOF
[Unit]
Description=Bilderrahmen Nachtruhe (Bildschirm aus/an)
After=bilderrahmen-kiosk.service
BindsTo=bilderrahmen-kiosk.service

[Service]
User=$KIOSK_USER
Environment=XDG_RUNTIME_DIR=/run/user/$KIOSK_UID
ExecStartPre=/bin/sleep 15
ExecStart=/usr/local/bin/bilderrahmen-power
Restart=always
RestartSec=10

[Install]
WantedBy=bilderrahmen-kiosk.service
EOF

echo "==> Watchdog: Selbstheilung + Zustandsmeldung an den Server"
cat >/etc/systemd/system/bilderrahmen-watchdog.service <<'EOF'
[Unit]
Description=Bilderrahmen Watchdog (WLAN, hängende Anzeige, Zustand)
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/local/bin/bilderrahmen-watchdog
Restart=always
RestartSec=10
TimeoutStopSec=10

[Install]
WantedBy=multi-user.target
EOF

echo "==> Hardware-Watchdog: Neustart, wenn der Pi komplett einfriert"
if [[ -f /boot/firmware/config.txt ]]; then BOOTCFG=/boot/firmware/config.txt; else BOOTCFG=/boot/config.txt; fi
grep -q "^dtparam=watchdog=on" "$BOOTCFG" || echo "dtparam=watchdog=on" >>"$BOOTCFG"
mkdir -p /etc/systemd/system.conf.d
cat >/etc/systemd/system.conf.d/bilderrahmen-watchdog.conf <<'EOF'
[Manager]
# Reagiert das System 15 s nicht, startet der Hardware-Watchdog des Pi neu
RuntimeWatchdogSec=15
RebootWatchdogSec=2min
EOF

echo "==> Systemprotokoll dauerhaft speichern (Ursachensuche nach einem Hänger)"
mkdir -p /var/log/journal /etc/systemd/journald.conf.d
cat >/etc/systemd/journald.conf.d/bilderrahmen.conf <<'EOF'
[Journal]
Storage=persistent
# SD-Karte schonen
SystemMaxUse=50M
EOF
systemctl restart systemd-journald || true

echo "==> WLAN-Stromsparmodus aus (häufige Ursache für Verbindungsabbrüche)"
mkdir -p /etc/NetworkManager/conf.d
cat >/etc/NetworkManager/conf.d/bilderrahmen-wifi.conf <<'EOF'
[connection]
wifi.powersave = 2
EOF

echo "==> WLAN-Treiber stabilisieren (bekannte Abbrüche des Pi-WLAN mit Mesh/WPA3)"
# roamoff=1            : Roaming im Treiber aus (Fritz!-Mesh-Wechsel lassen den Chip sonst hängen)
# feature_disable=0x82000 : SAE (WPA3) und Offload-Funktionen aus, die zu Abbrüchen führen
cat >/etc/modprobe.d/bilderrahmen-brcmfmac.conf <<'EOF'
options brcmfmac roamoff=1 feature_disable=0x82000
EOF

echo "==> Nächtliches Update (03:00–04:00 Uhr)"
cat >/etc/systemd/system/bilderrahmen-update.service <<'EOF'
[Unit]
Description=Bilderrahmen aktualisieren
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/bilderrahmen-update
EOF
cat >/etc/systemd/system/bilderrahmen-update.timer <<'EOF'
[Unit]
Description=Bilderrahmen jede Nacht aktualisieren

[Timer]
OnCalendar=*-*-* 03:00
RandomizedDelaySec=1h
Persistent=true

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl disable getty@tty1.service >/dev/null 2>&1 || true
systemctl enable bilderrahmen-kiosk.service bilderrahmen-power.service
systemctl enable bilderrahmen-watchdog.service
systemctl restart bilderrahmen-watchdog.service || true
systemctl enable --now bilderrahmen-update.timer
systemctl set-default graphical.target

echo "==> Kein Bildschirmschoner auf der Konsole"
if [[ -f /boot/firmware/cmdline.txt ]]; then CMDLINE=/boot/firmware/cmdline.txt; else CMDLINE=/boot/cmdline.txt; fi
grep -q "consoleblank=0" "$CMDLINE" || sed -i '1 s/$/ consoleblank=0/' "$CMDLINE"

echo
echo "Fertig. Neustart mit: sudo reboot"
echo "Logs ansehen:       journalctl -u bilderrahmen-kiosk -f"
echo "Nachtruhe-Log:      journalctl -u bilderrahmen-power -f"
echo "Zustand/Watchdog:   sudo bilderrahmen-watchdog status   (Log: journalctl -u bilderrahmen-watchdog)"
echo "Letzter Absturz:    journalctl -b -1 -n 80"
echo "Update von Hand:    sudo bilderrahmen-update      (Log: journalctl -u bilderrahmen-update)"
echo "Bildschirm testen:  sudo -u $KIOSK_USER XDG_RUNTIME_DIR=/run/user/$KIOSK_UID bilderrahmen-power off   (bzw. on)"
