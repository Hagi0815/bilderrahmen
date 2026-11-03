#!/usr/bin/env python3
"""Schaltet den Bildschirm des Bilderrahmens in der Nachtruhe und bei Abwesenheit aus.

Fragt alle 10 Sekunden den Zustand des Rahmens beim Server ab
(Nachtruhe ab/bis, Abwesenheit aus IP-Symcon) und schaltet nur bei einem Wechsel um.

Methoden (in dieser Reihenfolge, die erste funktionierende gewinnt):
  1. wlopm      – HDMI-Signal aus (Monitor geht in Standby), Ausgabe bleibt bestehen
  2. wlr-randr  – HDMI-Ausgang deaktivieren
  3. CEC        – Fernseher per HDMI-CEC in Standby / einschalten (zusätzlich, falls aktiviert)

Aufruf:
  bilderrahmen-power            Dienstbetrieb (Schleife)
  bilderrahmen-power off|on     sofort schalten (zum Testen)
"""
import json
import os
import subprocess
import sys
import time
import urllib.request
from datetime import datetime

CONF = "/etc/bilderrahmen.conf"


def load_conf():
    conf = {}
    with open(CONF) as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                conf[k.strip()] = v.strip().strip('"')
    return conf


def log(msg):
    print(msg, flush=True)


def run(cmd, timeout=15):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return r.returncode == 0, (r.stdout + r.stderr).strip()
    except (FileNotFoundError, subprocess.TimeoutExpired) as e:
        return False, str(e)


def output_name():
    ok, out = run(["wlr-randr"])
    if ok:
        for line in out.splitlines():
            if line and not line[0].isspace():
                return line.split()[0]
    return None


def set_screen(on, use_cec):
    state = "on" if on else "off"
    done = False

    ok, out = run(["wlopm", "--on" if on else "--off", "*"])
    if ok:
        done = True
        log(f"Bildschirm {state} (wlopm)")
    else:
        name = output_name()
        if name:
            ok, out = run(["wlr-randr", "--output", name, "--on" if on else "--off"])
            if ok:
                done = True
                log(f"Bildschirm {state} (wlr-randr {name})")
        if not done:
            log(f"wlopm/wlr-randr fehlgeschlagen: {out}")

    if use_cec:
        cmd = "on 0" if on else "standby 0"
        ok, out = run(["sh", "-c", f"echo '{cmd}' | cec-client -s -d 1"], timeout=30)
        log(f"CEC '{cmd}': {'ok' if ok else out}")
        done = done or ok
    return done


def to_min(s):
    return int(s[:2]) * 60 + int(s[3:5])


def is_night(frame, now=None):
    s, e = frame.get("nightStart"), frame.get("nightEnd")
    if not s or not e:
        return False
    now = now or datetime.now()
    n = now.hour * 60 + now.minute
    s, e = to_min(s), to_min(e)
    return s <= n < e if s < e else (n >= s or n < e)


def state_url(frame_url):
    base, _, fid = frame_url.rstrip("/").rpartition("/frame/")
    return f"{base}/api/frames/{fid}/state"


def screen_wanted(state):
    """Bildschirm an, außer in der Nachtruhe oder bei Abwesenheit (IP-Symcon)."""
    return not is_night(state) and not state.get("away", False)


def find_wayland():
    """cage legt seinen Socket in XDG_RUNTIME_DIR an (meist wayland-0)."""
    if os.environ.get("WAYLAND_DISPLAY"):
        return
    rt = os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}"
    os.environ["XDG_RUNTIME_DIR"] = rt
    try:
        socks = sorted(f for f in os.listdir(rt) if f.startswith("wayland-") and not f.endswith(".lock"))
    except OSError:
        socks = []
    os.environ["WAYLAND_DISPLAY"] = socks[0] if socks else "wayland-0"


def main():
    find_wayland()
    conf = load_conf()
    use_cec = conf.get("CEC", "auto").lower()
    use_cec = use_cec in ("1", "yes", "ja", "true", "auto") and run(["which", "cec-client"])[0]

    if len(sys.argv) > 1 and sys.argv[1] in ("on", "off"):
        sys.exit(0 if set_screen(sys.argv[1] == "on", use_cec) else 1)

    url = state_url(conf["URL"])
    current = None  # unbekannt -> beim ersten Durchlauf immer schalten
    state = None
    failures = 0
    log(f"Überwache {url}")

    while True:
        try:
            with urllib.request.urlopen(url, timeout=10) as r:
                state = json.load(r)
            failures = 0
        except Exception as e:  # Server weg: letzte bekannte Einstellungen weiter nutzen
            failures += 1
            if failures in (1, 30) or failures % 360 == 0:
                log(f"Server nicht erreichbar: {e}")

        if state is not None:
            want_on = screen_wanted(state)
            if want_on != current:
                set_screen(want_on, use_cec)
                current = want_on
        # Alle 10 s: wer heimkommt, soll nicht lange auf das Bild warten
        time.sleep(10)


if __name__ == "__main__":
    main()
