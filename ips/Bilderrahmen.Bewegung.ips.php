<?php
/**
 * Bilderrahmen – Kamerabild bei Bewegung einblenden (z. B. Haustür)
 *
 * Einrichtung:
 *   1. Neues Skript in IP-Symcon anlegen, diesen Inhalt einfügen.
 *   2. Unten bei $KAMERAS die Bewegungs-Variable(n) und die Kamera eintragen.
 *   3. Skript einmal von Hand ausführen -> legt die Ereignisse an und schickt ein Testbild.
 *
 * Zwei Wege zum Bild (pro Kamera wählbar):
 *   'snapshot' : IP-Symcon holt das Standbild selbst von der Kamera (Basic- und Digest-Login,
 *                z. B. Hikvision) und schickt es an den Bilderrahmen.   <- empfohlen, schnell
 *   'live'     : Livebild aus dem RTSP-Stream für die Anzeigezeit (Server streamt, ca. 8 Bilder/s).
 *   'rtsp'     : Der Bilderrahmen-Server greift ein Einzelbild aus dem RTSP-Stream ab (ffmpeg).
 *                Für Kameras ohne Standbild-Adresse. Dauert 1–3 Sekunden.
 */

// ---------------------------------------------------------------------------
// Einstellungen
// ---------------------------------------------------------------------------
const BR_URL   = 'http://192.168.178.185:3000';   // Bilderrahmen-Server direkt im LAN
const BR_TOKEN = '';                               // nur nötig, wenn IPS_TOKEN gesetzt ist

// Bewegungs-Variable => Kamera
//   art      : 'live' (Livebild), 'snapshot' oder 'rtsp' (je ein Standbild)
//   url      : snapshot: Standbild-Adresse, rtsp: Stream-Adresse (siehe Beispiele)
//   benutzer / passwort : Login der Kamera (bei rtsp stattdessen in die URL schreiben)
//   titel, text : Inhalt des Hinweises
//   sekunden : wie lange das Bild stehen bleibt
//   pause    : so lange nach einer Anzeige keine neue (Sekunden), gegen Dauerfeuer
//   rahmen   : optional nur bestimmte Rahmen, z. B. [1, 2]; weglassen = alle
$KAMERAS = [
    12345 => [
        'art'      => 'snapshot',
        // Hikvision: http://<ip>/ISAPI/Streaming/channels/101/picture
        // Dahua:     http://<ip>/cgi-bin/snapshot.cgi
        // Reolink:   http://<ip>/cgi-bin/api.cgi?cmd=Snap&channel=0&user=<u>&password=<p>
        'url'      => 'http://192.168.178.XX/ISAPI/Streaming/channels/101/picture',
        'benutzer' => 'admin',
        'passwort' => 'geheim',
        'titel'    => 'Haustür',
        'text'     => 'Bewegung erkannt',
        'sekunden' => 30,
        'pause'    => 60,
        // 'rahmen' => [1],
    ],
    // Livebild für die Anzeigezeit (empfohlen: Substream):
    // 34567 => [
    //     'art'      => 'live',
    //     'url'      => 'rtsp://admin:geheim@192.168.178.YY:554/Streaming/Channels/102',
    //     'titel'    => 'Haustür', 'text' => 'Bewegung erkannt', 'sekunden' => 30, 'pause' => 60,
    // ],
    // 23456 => [
    //     'art'   => 'rtsp',
    //     // Hikvision Substream: rtsp://<u>:<p>@<ip>:554/Streaming/Channels/102
    //     'url'   => 'rtsp://admin:geheim@192.168.178.YY:554/Streaming/Channels/102',
    //     'titel' => 'Einfahrt', 'text' => 'Bewegung', 'sekunden' => 20, 'pause' => 120,
    // ],
];

// Nur für Standbilder: solange die Bewegung anhält, alle X Sekunden ein neues Bild (0 = aus)
// Beim Livebild nicht nötig.
const NACHLADEN_SEK = 0;

// ---------------------------------------------------------------------------
// Ab hier nichts ändern
// ---------------------------------------------------------------------------
$self = $_IPS['SELF'];

// Beim manuellen Ausführen: Ereignisse anlegen und einmal testen
if ($_IPS['SENDER'] === 'Execute') {
    br_aufraeumen($self);
    foreach ($KAMERAS as $varId => $k) {
        if (!IPS_VariableExists($varId)) {
            echo "Variable $varId ({$k['titel']}) existiert nicht!\n";
            continue;
        }
        br_ereignis($self, 'BR_' . $varId, 'Bilderrahmen: ' . $k['titel'], $varId);
    }
    echo "Ereignisse eingerichtet. Testbild für jede Kamera:\n";
    foreach ($KAMERAS as $varId => $k) {
        echo ' - ' . $k['titel'] . ': ' . br_zeigen($k, true) . "\n";
    }
    return;
}

// Vom Ereignis ausgelöst
if ($_IPS['SENDER'] === 'Variable' && isset($KAMERAS[$_IPS['VARIABLE']])) {
    if (!$_IPS['VALUE']) return;                       // nur bei "Bewegung = ja"
    $varId = $_IPS['VARIABLE'];
    $k = $KAMERAS[$varId];

    $last = br_hilfsvariable($self, 'BR_Last_' . $varId, 'Letzte Anzeige ' . $varId);
    if (time() - GetValueInteger($last) < ($k['pause'] ?? 60)) return;
    SetValueInteger($last, time());

    br_zeigen($k);

    if (NACHLADEN_SEK > 0) {
        SetValueInteger(br_hilfsvariable($self, 'BR_Aktiv', 'Aktive Kamera'), $varId);
        br_timer($self, NACHLADEN_SEK);
    }
    return;
}

// Timer für das Nachladen
if ($_IPS['SENDER'] === 'TimerEvent') {
    $varId = GetValueInteger(br_hilfsvariable($self, 'BR_Aktiv', 'Aktive Kamera'));
    if ($varId && isset($KAMERAS[$varId]) && GetValue($varId)) {
        br_zeigen($KAMERAS[$varId]);
    } else {
        br_timer($self, 0);
    }
    return;
}

// ---------------------------------------------------------------------------
/** Standbild direkt von der Kamera holen (Basic oder Digest). */
function br_snapshot(array $k): ?string
{
    $ch = curl_init($k['url']);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPAUTH       => CURLAUTH_ANY,       // Basic + Digest (Hikvision nutzt Digest)
        CURLOPT_USERPWD        => ($k['benutzer'] ?? '') . ':' . ($k['passwort'] ?? ''),
        CURLOPT_CONNECTTIMEOUT => 3,
        CURLOPT_TIMEOUT        => 6,
    ]);
    $img  = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $type = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
    curl_close($ch);
    if ($img === false || $code !== 200 || stripos($type, 'image') === false) {
        IPS_LogMessage('Bilderrahmen', "Kein Standbild von {$k['url']} (HTTP $code, $type)");
        return null;
    }
    return $img;
}

function br_zeigen(array $k, bool $test = false): string
{
    $data = [
        'title'   => $k['titel'],
        'text'    => $k['text'] . ($test ? ' (Test)' : ''),
        'icon'    => '📷',
        'seconds' => $k['sekunden'] ?? 30,
    ];
    if (!empty($k['rahmen'])) $data['frames'] = $k['rahmen'];

    if (($k['art'] ?? 'snapshot') === 'live') {
        $data['live'] = $k['url'];          // Server streamt das Livebild für 'sekunden'
    } elseif (($k['art'] ?? 'snapshot') === 'rtsp') {
        $data['rtsp'] = $k['url'];
    } else {
        $img = br_snapshot($k);
        if ($img !== null) $data['imageData'] = base64_encode($img);
    }

    $ctx = stream_context_create(['http' => [
        'method'        => 'POST',
        'header'        => "Content-Type: application/json\r\n"
                         . (BR_TOKEN !== '' ? 'Authorization: Bearer ' . BR_TOKEN . "\r\n" : ''),
        'content'       => json_encode($data),
        'timeout'       => 15,
        'ignore_errors' => true,
    ]]);
    $res = @file_get_contents(BR_URL . '/api/ips/notify', false, $ctx);
    if ($res === false) {
        IPS_LogMessage('Bilderrahmen', 'Server nicht erreichbar: ' . BR_URL);
        return 'Fehler: Bilderrahmen-Server nicht erreichbar';
    }
    $json = json_decode($res, true);
    if (!is_array($json) || !array_key_exists('image', $json)) return 'Fehler: ' . $res;
    if (!empty($json['live'])) return 'ok, Livebild läuft';
    if ($json['image'] === null) {
        return 'Hinweis gesendet, aber OHNE Bild – Kamera-Adresse/Login prüfen (Meldungen-Log)';
    }
    return 'ok, mit Bild';
}

/** Versteckte Hilfsvariable unter diesem Skript (wird automatisch angelegt). */
function br_hilfsvariable(int $self, string $ident, string $name): int
{
    $id = @IPS_GetObjectIDByIdent($ident, $self);
    if ($id === false) {
        $id = IPS_CreateVariable(1);
        IPS_SetParent($id, $self);
        IPS_SetIdent($id, $ident);
        IPS_SetName($id, $name);
        IPS_SetHidden($id, true);
    }
    return $id;
}

/** Seit IPS 6.0 nötig: Ereignis startet ausdrücklich das übergeordnete Skript ("Skript ausführen"). */
function br_aktion(int $eid): void
{
    IPS_SetEventAction($eid, '{7938A5A2-0981-5FE0-BE6C-8AA610D654EB}', []);
}

/** Ausgelöstes Ereignis "bei Änderung" unter diesem Skript (legt an oder repariert). */
function br_ereignis(int $self, string $ident, string $name, int $varId): int
{
    $eid = @IPS_GetObjectIDByIdent($ident, $self);
    if ($eid === false) {
        $eid = IPS_CreateEvent(0);
        IPS_SetParent($eid, $self);
        IPS_SetIdent($eid, $ident);
        IPS_SetEventTrigger($eid, 1, $varId);   // 1 = bei Änderung
    }
    IPS_SetName($eid, $name);
    br_aktion($eid);
    IPS_SetEventActive($eid, true);
    return $eid;
}

/** Zyklisches Ereignis unter diesem Skript, ersetzt IPS_SetScriptTimer (0 Sekunden = aus). */
function br_timer(int $self, int $sekunden): void
{
    $eid = @IPS_GetObjectIDByIdent('BR_Timer', $self);
    if ($eid === false) {
        $eid = IPS_CreateEvent(1);
        IPS_SetParent($eid, $self);
        IPS_SetIdent($eid, 'BR_Timer');
        IPS_SetName($eid, 'Bilderrahmen: Timer');
    }
    br_aktion($eid);
    if ($sekunden > 0) IPS_SetEventCyclic($eid, 0, 0, 0, 0, 1, $sekunden);   // alle X Sekunden
    IPS_SetEventActive($eid, $sekunden > 0);
}

/** Alte Ereignisse ohne Aktion reparieren und den alten Skript-Timer abschalten. */
function br_aufraeumen(int $self): void
{
    IPS_SetScriptTimer($self, 0);
    foreach (IPS_GetChildrenIDs($self) as $c) {
        if (IPS_EventExists($c)) br_aktion($c);
    }
}
