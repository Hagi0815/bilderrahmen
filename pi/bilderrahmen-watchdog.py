#!/usr/bin/env python3
"""Bilderrahmen-Watchdog: hält den Pi ohne Netzstecker-Ziehen am Laufen.

Läuft als root (systemd: bilderrahmen-watchdog.service), prüft alle 30 Sekunden:

  1. Meldet den Zustand an den Server (Temperatur, Unterspannung, WLAN, Laufzeit, …).
     -> sichtbar in den Einstellungen der App und für IP-Symcon (/api/ips/status)
  2. Server nicht erreichbar?
       - Router auch nicht erreichbar  -> nach 2 Min. WLAN neu verbinden
       - weiterhin kein Netz           -> nach 10 Min. Neustart
       - nur der Server ist weg        -> abwarten (dann liegt es nicht am Pi)
  3. Server erreichbar, aber die Rahmen-Seite sendet keinen Herzschlag mehr
     -> Browser hängt -> Kiosk neu starten (3x in einer Stunde -> Neustart)

Friert der ganze Pi ein (Kernel), greift der Hardware-Watchdog (systemd RuntimeWatchdogSec).

Aufruf von Hand:  sudo bilderrahmen-watchdog status
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

CONF = os.environ.get("BR_CONF", "/etc/bilderrahmen.conf")
STATE = os.environ.get("BR_STATE", "/var/lib/bilderrahmen/watchdog.json")

INTERVAL = 30
WIFI_RESTART_AFTER = 90          # s ohne Server + ohne Router -> WLAN aus/an
DRIVER_RELOAD_AFTER = 210        # s -> WLAN-Treiber (brcmfmac) neu laden
REBOOT_NO_NET_AFTER = 360        # s ohne Netz -> Neustart
DISPLAY_STALE_AFTER = 240        # s ohne Herzschlag der Rahmen-Seite
KIOSK_GRACE = 180                # s nach (Neu)start des Kiosk nicht eingreifen
MAX_KIOSK_RESTARTS_PER_HOUR = 3


def log(msg):
    print(msg, flush=True)


def load_conf():
    conf = {}
    with open(CONF) as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                conf[k.strip()] = v.strip().strip('"')
    return conf


def load_state():
    try:
        with open(STATE) as f:
            return json.load(f)
    except Exception:
        return {}


def save_state(st):
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    tmp = STATE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(st, f)
    os.replace(tmp, STATE)


def run(cmd, timeout=15):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return r.returncode == 0, (r.stdout + r.stderr).strip()
    except Exception as e:
        return False, str(e)


def read(path):
    try:
        with open(path) as f:
            return f.read()
    except OSError:
        return ""


# ---------- Messwerte ----------
def health(st):
    h = {}
    up = read("/proc/uptime").split()
    h["uptimeSec"] = int(float(up[0])) if up else None
    t = read("/sys/class/thermal/thermal_zone0/temp").strip()
    h["tempC"] = round(int(t) / 1000, 1) if t.isdigit() else None
    ok, out = run(["vcgencmd", "get_throttled"], 5)
    m = re.search(r"0x[0-9a-fA-F]+", out) if ok else None
    h["throttled"] = m.group(0) if m else None
    m = re.search(r"MemAvailable:\s+(\d+)", read("/proc/meminfo"))
    h["memAvailMb"] = int(m.group(1)) // 1024 if m else None
    h["wifiSignal"] = None
    for line in read("/proc/net/wireless").splitlines()[2:]:
        parts = line.split()
        if len(parts) > 2:
            try:
                h["wifiSignal"] = min(100, round(float(parts[2].rstrip(".")) / 70 * 100))
            except ValueError:
                pass
    h["bootReason"] = st.get("bootReason")
    h["lastAction"] = st.get("lastAction")
    h["lastActionAt"] = st.get("lastActionAt")
    return h


def gateway_ok():
    ok, out = run(["ip", "route", "show", "default"], 5)
    m = re.search(r"via (\S+)", out) if ok else None
    if not m:
        return False
    return run(["ping", "-c", "2", "-W", "2", m.group(1)], 10)[0]


def kiosk_active_since():
    ok, out = run(["systemctl", "show", "bilderrahmen-kiosk", "-p", "ActiveState", "-p", "ActiveEnterTimestampMonotonic"], 5)
    if not ok or "ActiveState=active" not in out:
        return None
    m = re.search(r"ActiveEnterTimestampMonotonic=(\d+)", out)
    if not m:
        return None
    return time.monotonic() - int(m.group(1)) / 1e6


# ---------- Aktionen ----------
def act(st, text, ms_now):
    log(f"AKTION: {text}")
    st["lastAction"] = text
    st["lastActionAt"] = ms_now
    save_state(st)


def reboot(st, reason):
    st["plannedReboot"] = reason
    act(st, f"Neustart: {reason}", int(time.time() * 1000))
    run(["sync"], 30)
    run(["systemctl", "reboot"], 30)
    time.sleep(120)


def main():
    conf = load_conf()
    base, _, fid = conf["URL"].rstrip("/").rpartition("/frame/")
    health_url = f"{base}/api/frames/{fid}/health"

    st = load_state()

    if len(sys.argv) > 1 and sys.argv[1] == "status":
        print(json.dumps({**health(st), "state": st}, indent=2, ensure_ascii=False))
        return

    # Warum lief der letzte Start? geplanter Neustart / sauberes Herunterfahren / Absturz
    if st.get("plannedReboot"):
        st["bootReason"] = f"Watchdog: {st.pop('plannedReboot')}"
    elif st.get("cleanShutdown") is False:
        st["bootReason"] = "Absturz oder Stromausfall (Hardware-Watchdog/Stecker)"
    else:
        st["bootReason"] = "normal"
    st["cleanShutdown"] = False
    st["kioskRestarts"] = [t for t in st.get("kioskRestarts", []) if time.time() - t < 3600]
    save_state(st)
    log(f"Gestartet, letzter Start: {st['bootReason']}")

    def on_term(*_):
        st["cleanShutdown"] = True
        save_state(st)
        sys.exit(0)

    import signal
    signal.signal(signal.SIGTERM, on_term)

    offline_since = None
    wifi_restarted_at = 0.0
    driver_reloaded = False

    while True:
        now = time.time()
        ms_now = int(now * 1000)
        try:
            req = urllib.request.Request(
                health_url,
                data=json.dumps(health(st)).encode(),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10) as r:
                resp = json.load(r)
            server_ok = True
        except Exception as e:
            server_ok = False
            resp = {}
            if offline_since is None:
                log(f"Server nicht erreichbar: {e}")

        if not server_ok:
            offline_since = offline_since or now
            down = now - offline_since
            if down >= WIFI_RESTART_AFTER and not gateway_ok():
                if down >= REBOOT_NO_NET_AFTER:
                    reboot(st, f"seit {int(down // 60)} Min. kein Netzwerk")
                elif down >= DRIVER_RELOAD_AFTER and not driver_reloaded:
                    # typischer Pi-3-Fehler: WLAN-Chip/Firmware hängt -> Treiber neu laden
                    act(st, "WLAN-Treiber neu geladen (kein Netzwerk)", ms_now)
                    run(["modprobe", "-r", "brcmfmac"], 20)
                    time.sleep(2)
                    run(["modprobe", "brcmfmac"], 20)
                    driver_reloaded = True
                elif now - wifi_restarted_at > 300:
                    act(st, "WLAN neu verbunden (kein Netzwerk)", ms_now)
                    run(["nmcli", "radio", "wifi", "off"], 10)
                    time.sleep(3)
                    run(["nmcli", "radio", "wifi", "on"], 10)
                    wifi_restarted_at = now
        else:
            if offline_since is not None:
                log(f"Server wieder erreichbar nach {int(now - offline_since)} s")
                st["netLosses"] = (st.get("netLosses") or 0) + 1
                save_state(st)
            offline_since = None
            driver_reloaded = False

            # Hängt die Anzeige? (Server-Zeit verwenden, Uhren können abweichen)
            last_seen = resp.get("lastSeen")
            server_now = resp.get("now") or ms_now
            stale = (server_now - last_seen) / 1000 if last_seen else None
            since = kiosk_active_since()
            if stale is not None and stale > DISPLAY_STALE_AFTER and since is not None and since > KIOSK_GRACE:
                st["kioskRestarts"] = [t for t in st.get("kioskRestarts", []) if now - t < 3600]
                recent_reboot = now - st.get("displayRebootAt", 0) < 6 * 3600
                if len(st["kioskRestarts"]) >= MAX_KIOSK_RESTARTS_PER_HOUR and not recent_reboot:
                    # höchstens ein Neustart pro 6 Std. wegen der Anzeige -> keine Neustart-Schleife
                    st["displayRebootAt"] = now
                    st["kioskRestarts"] = []
                    reboot(st, f"Anzeige hing {MAX_KIOSK_RESTARTS_PER_HOUR}x in einer Stunde")
                else:
                    st["kioskRestarts"].append(now)
                    act(st, f"Anzeige neu gestartet (seit {int(stale // 60)} Min. kein Lebenszeichen)", ms_now)
                    run(["systemctl", "restart", "bilderrahmen-kiosk"], 60)

        time.sleep(INTERVAL)


if __name__ == "__main__":
    main()
