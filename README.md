# Bilderrahmen

Digitaler Bilderrahmen fürs Heim-LAN. Bilder werden per Handy hinzugefügt und verwaltet,
Raspberry Pis zeigen sie auf beliebig vielen Bildschirmen als Diashow an.

- **Server:** Next.js 14 + SQLite (better-sqlite3) + sharp, läuft in einem Proxmox-LXC
- **Verwaltung (`/`):** mobile-first, als App installierbar, Teilen direkt aus der Android-Galerie
- **Anzeige (`/frame/<id>`):** pro Bildschirm eigene Alben, Intervall, Reihenfolge, Nachtruhe
- **Pi:** Raspberry Pi OS Lite + cage + Chromium im Kiosk-Modus (kein Desktop, spart RAM auf dem Pi 3)

## Wie es funktioniert

```
Handy ──Upload/Teilen──▶ Server (LXC) ──▶ Original + Anzeigeversion (WebP 1920 px / MP4 720p) + Vorschau
IP-Symcon ──Anwesenheit/Hinweise/Werte──▶ Server
                              │
                              └──Playlist + Live-Ereignisse──▶ Pi: lädt vor, blendet über
```

Der Server rechnet jedes Bild beim Upload auf Bildschirmgröße herunter, dreht es nach EXIF
und liest das Aufnahmedatum aus. Der Pi muss nie ein 12-MP-Handyfoto dekodieren.
Duplikate werden per Hash erkannt und übersprungen.

## Server einrichten (LXC)

1. Repo auf GitHub anlegen und diesen Ordner pushen.
2. Im frischen Debian-LXC (1 Kern, 1 GB RAM reichen):
   ```bash
   bash scripts/install-server.sh https://github.com/Hagi0815/bilderrahmen.git
   ```
   Daten liegen danach in `/opt/bilderrahmen-data` (in `.env` änderbar). Dieses Verzeichnis ins Backup aufnehmen.
3. Caddy-Eintrag nach `deploy/Caddyfile.example` anlegen. Der Name muss im LAN auf Caddy auflösen
   (lokaler DNS / Router), **nicht** über den Cloudflare Tunnel laufen.
4. Updates später: `bash scripts/update.sh`

> **HTTPS ist wichtig.** Ohne gültiges Zertifikat funktionieren Service Worker, „Zum Startbildschirm hinzufügen“
> und damit das Teilen-Menü nicht. Über eine nackte IP (`http://192.168…`) läuft nur die Grundfunktion.

## Handy einrichten

1. `https://bilderrahmen.christian-hagedorn.de` in Chrome öffnen.
2. Menü → **App installieren** / „Zum Startbildschirm hinzufügen“.
3. Danach taucht „Bilderrahmen“ im **Teilen**-Menü der Galerie auf. Geteilte Bilder landen in „Ohne Album“
   und sind sofort im Rahmen aktiv.

Hinweise:
- Das Teilen-Menü (Web Share Target) gibt es nur unter Android/Chrome. Auf dem iPhone geht der normale
  „Hinzufügen“-Knopf in der App.
- HEIC wird von sharp ohne Zusatzbibliothek nicht gelesen. Android speichert standardmäßig JPG; falls die
  Kamera auf HEIF steht, in den Kamera-Einstellungen umstellen.

## Raspberry Pi einrichten

1. **Raspberry Pi OS Lite** (64 bit geht auf dem Pi 3) mit dem Raspberry Pi Imager flashen,
   dabei WLAN, Benutzer und SSH vorkonfigurieren.
2. In den Einstellungen der Verwaltung einen Bildschirm anlegen und die Adresse kopieren.
3. Auf dem Pi:
   ```bash
   curl -fsSL https://raw.githubusercontent.com/Hagi0815/bilderrahmen/main/pi/setup.sh -o /tmp/setup.sh
   sudo bash /tmp/setup.sh https://bilderrahmen.christian-hagedorn.de/frame/1        # Querformat
   sudo bash /tmp/setup.sh https://bilderrahmen.christian-hagedorn.de/frame/2 90     # Hochformat
   sudo reboot
   ```

Neue Bilder, Einstellungen und Hinweise kommen sofort am Rahmen an (Server-Sent Events).
Fällt der Server aus, läuft die Diashow mit den gecachten Bildern weiter.

Auf dem Pi laufen drei Dienste:

| Dienst | Aufgabe | Log |
|---|---|---|
| `bilderrahmen-kiosk` | cage + Chromium mit der Rahmen-Seite | `journalctl -u bilderrahmen-kiosk -f` |
| `bilderrahmen-power` | Bildschirm aus in Nachtruhe / bei Abwesenheit (alle 10 s geprüft) | `journalctl -u bilderrahmen-power -f` |
| `bilderrahmen-update.timer` | jede Nacht 03–04 Uhr: Einrichtung aus GitHub + Systempakete | `journalctl -u bilderrahmen-update` |

Einstellungen des Pi stehen in `/etc/bilderrahmen.conf` (URL, Drehung, `CEC=auto|nein`,
`SYSTEM_UPGRADE=ja|nein`). Update von Hand: `sudo bilderrahmen-update` (`--force` erzwingt Neueinrichtung).

### Updates

- **Server:** `bash /opt/bilderrahmen/scripts/update.sh` im LXC. Alle Rahmen bemerken die neue Version
  und laden sich innerhalb weniger Sekunden selbst neu – auf den Pis ist dafür nichts zu tun.
- **Pi-Einrichtung** (Kiosk, Nachtruhe-Dienst): aktualisiert sich nachts selbst.

## Überwachung & Selbstheilung

Auf jedem Pi läuft `bilderrahmen-watchdog` (als root) und meldet jede Minute Temperatur,
Unterspannung, WLAN-Signal, Laufzeit und den Grund des letzten Starts an den Server.

| Problem | Reaktion |
|---|---|
| Pi friert komplett ein | Hardware-Watchdog startet nach ~15 s neu (`RuntimeWatchdogSec`) |
| WLAN weg (Router nicht erreichbar) | nach 2 Min. WLAN neu verbinden, nach 10 Min. Neustart |
| Server weg, Router erreichbar | abwarten – liegt nicht am Pi |
| Rahmen-Seite hängt (kein Herzschlag > 4 Min.) | Browser neu starten; 3× in einer Stunde → Neustart (max. 1× in 6 Std.) |

Außerdem: WLAN-Stromsparmodus aus, Systemprotokoll dauerhaft (`journalctl -b -1` zeigt das Ende des
letzten Starts – nach einem Hänger die erste Anlaufstelle).

Zustand ansehen: in der App unter ⚙︎ beim Bildschirm, auf dem Pi mit `sudo bilderrahmen-watchdog status`,
in IP-Symcon mit `ips/Bilderrahmen.Ueberwachung.ips.php` (Variablen Online, Problem, Temperatur,
Unterspannung, WLAN … und optional Strom-Neustart über eine schaltbare Steckdose).

**Häufigste Ursache für Hänger beim Pi 3 ist ein zu schwaches Netzteil** (Unterspannung).
Wird „Unterspannung“ gemeldet: original Raspberry-Pi-Netzteil (5,1 V / 2,5 A) und kurzes, dickes Kabel verwenden.

## Inhalte

- **Hochformat-Paare:** Auf Querformat-Bildschirmen werden zwei Hochformat-Fotos nebeneinander gezeigt.
- **„Heute vor X Jahren“:** Gibt es Fotos vom heutigen Kalendertag aus früheren Jahren, ist jedes 3. Bild
  eine solche Erinnerung (braucht das Aufnahmedatum aus EXIF).
- **Videos:** werden beim Upload im Hintergrund auf 720p H.264 ohne Ton umgerechnet (max. 60 s, `MAX_VIDEO_SEC`)
  und am Rahmen einmal komplett abgespielt. Braucht `ffmpeg` im Server-LXC (installieren die Skripte).
- **Info-Leiste:** Uhr, Datum und beliebige Werte aus IP-Symcon unten rechts.

Alles ist pro Bildschirm in den Einstellungen schaltbar.

## IP-Symcon

IP-Symcon spricht den Server am besten **direkt im LAN** an (`http://192.168.178.185:3000`), nicht über Caddy.
Optional schützt `IPS_TOKEN=...` in `/opt/bilderrahmen/.env` die Steuer-API; dann
`Authorization: Bearer <token>` oder `?token=<token>` mitschicken.

| Methode | Pfad | Daten |
|---|---|---|
| POST | `/api/ips/presence` | `{"present": true/false}` – Rahmen mit „Bei Abwesenheit ausschalten“ gehen aus/an |
| POST | `/api/ips/notify` | `{"text", "title"?, "icon"?, "seconds"? (15), "frames"? ([1,2])}` + optional Kamerabild: `imageData` (base64), `rtsp` (Server greift Einzelbild ab), `image` (HTTP-URL, Basic-Auth) oder `live` (RTSP-Adresse → Livebild für die Anzeigezeit) |
| DELETE | `/api/ips/notify` | alle Hinweise sofort ausblenden |
| POST | `/api/ips/info` | `{"values": [{"key","label","value","unit"?}]}` – leerer `value` entfernt einen Wert |
| GET | `/api/ips/status` | Anwesenheit, Info-Werte, welche Rahmen online sind |

Fertige Skripte liegen in `ips/`: `Bilderrahmen.Info.ips.php` (Info-Leiste) und
`Bilderrahmen.Bewegung.ips.php` (Kamerabild bei Bewegung). Kurzes Beispiel:

```php
<?php
const BR = 'http://192.168.178.185:3000';
const BR_TOKEN = '';   // leer lassen, wenn IPS_TOKEN nicht gesetzt ist

function br_post(string $path, array $data, string $method = 'POST') {
    $ctx = stream_context_create(['http' => [
        'method'  => $method,
        'header'  => "Content-Type: application/json\r\n" . (BR_TOKEN ? 'Authorization: Bearer ' . BR_TOKEN . "\r\n" : ''),
        'content' => json_encode($data),
        'timeout' => 5,
    ]]);
    return @file_get_contents(BR . $path, false, $ctx);
}

// Anwesenheit (z. B. als Ereignis auf die Anwesenheitsvariable)
br_post('/api/ips/presence', ['present' => GetValueBoolean(12345)]);

// Klingel mit Kamerabild direkt aus dem RTSP-Stream der Kamera
br_post('/api/ips/notify', [
    'title' => 'Haustür', 'text' => 'Es hat geklingelt', 'icon' => '🔔', 'seconds' => 60,
    'rtsp'  => 'rtsp://admin:passwort@192.168.178.XX:554/Streaming/Channels/102',
]);

// Werte für die Info-Leiste (z. B. zyklisch alle 5 Minuten)
br_post('/api/ips/info', ['values' => [
    ['key' => 'aussen', 'label' => 'Außen', 'value' => number_format(GetValueFloat(23456), 1, ',', ''), 'unit' => '°C'],
]]);
```

## Lokal entwickeln

```bash
npm install
npm run icons    # einmalig, erzeugt public/icon-*.png
npm run dev
```

## API (kurz)

| Methode | Pfad | Zweck |
|---|---|---|
| GET/POST | `/api/images` | Liste (`?album=<id>\|none`) / Upload (multipart `files`, `albumId`) |
| PATCH/DELETE | `/api/images/<id>` | `caption`, `active`, `albumId`, `rotate: 90\|-90` / löschen |
| GET/POST | `/api/albums` | Alben |
| PATCH/DELETE | `/api/albums/<id>` | umbenennen / löschen (Bilder bleiben) |
| GET/POST | `/api/frames` | Bildschirme |
| PATCH/DELETE | `/api/frames/<id>` | Einstellungen |
| GET | `/api/frames/<id>/playlist` | was der Rahmen anzeigt (inkl. Info, Hinweise, Version) |
| GET | `/api/frames/<id>/events` | Live-Ereignisse (SSE) |
| GET | `/api/frames/<id>/state` | Nachtruhe + Abwesenheit für den Pi-Dienst |
| POST | `/share-target` | Ziel des Android-Teilen-Menüs |
