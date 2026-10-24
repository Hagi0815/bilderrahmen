# Bilderrahmen

Digitaler Bilderrahmen fürs Heim-LAN. Bilder werden per Handy hinzugefügt und verwaltet,
Raspberry Pis zeigen sie auf beliebig vielen Bildschirmen als Diashow an.

- **Server:** Next.js 14 + SQLite (better-sqlite3) + sharp, läuft in einem Proxmox-LXC
- **Verwaltung (`/`):** mobile-first, als App installierbar, Teilen direkt aus der Android-Galerie
- **Anzeige (`/frame/<id>`):** pro Bildschirm eigene Alben, Intervall, Reihenfolge, Nachtruhe
- **Pi:** Raspberry Pi OS Lite + cage + Chromium im Kiosk-Modus (kein Desktop, spart RAM auf dem Pi 3)

## Wie es funktioniert

```
Handy ──Upload/Teilen──▶ Server (LXC) ──▶ Original + Anzeigeversion (WebP, max. 1920 px) + Vorschau
                              │
                              └──Playlist (alle 60 s)──▶ Pi: lädt Bild, dekodiert vor, blendet über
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
   scp pi/setup.sh pi@<pi>:~
   ssh pi@<pi>
   sudo ./setup.sh https://bilderrahmen.christian-hagedorn.de/frame/1        # Querformat
   sudo ./setup.sh https://bilderrahmen.christian-hagedorn.de/frame/2 90     # Hochformat
   sudo reboot
   ```

Der Rahmen holt sich jede Minute die Playlist. Neu hinzugefügte Bilder kommen als Nächstes dran,
gelöschte oder ausgeblendete verschwinden sofort. Fällt der Server aus, läuft die Diashow mit den
gecachten Bildern weiter. Alle 12 Stunden lädt sich die Seite selbst neu (gegen Speicherlecks im Dauerbetrieb).

### Bildschirm per IP-Symcon schalten (optional)

Die Nachtruhe in den Einstellungen zeigt nur Schwarz. Um den Fernseher/Monitor wirklich auszuschalten,
kann IP-Symcon per SSH HDMI-CEC-Befehle schicken (nicht jeder Monitor kann CEC):

```bash
ssh pi@<pi> "echo 'standby 0' | cec-client -s -d 1"   # aus
ssh pi@<pi> "echo 'on 0' | cec-client -s -d 1"        # an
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
| GET | `/api/frames/<id>/playlist` | was der Pi anzeigt |
| POST | `/share-target` | Ziel des Android-Teilen-Menüs |
