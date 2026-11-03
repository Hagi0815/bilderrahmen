<?php
/**
 * Bilderrahmen – Kamerabild bei Bewegung einblenden (z. B. Haustür)
 *
 * Einrichtung:
 *   1. Neues Skript in IP-Symcon anlegen, diesen Inhalt einfügen.
 *   2. Unten bei $KAMERAS die Bewegungs-Variable(n) und den go2rtc-Stream eintragen.
 *   3. Skript einmal von Hand ausführen -> legt die Ereignisse selbst an.
 *
 * Das Bild holt der Bilderrahmen-Server einmalig von go2rtc (Snapshot) und zeigt es
 * als Hinweis oben auf allen (oder ausgewählten) Rahmen an.
 */

// ---------------------------------------------------------------------------
// Einstellungen
// ---------------------------------------------------------------------------
const BR_URL     = 'http://192.168.178.185:3000';   // Bilderrahmen-Server direkt im LAN
const BR_TOKEN   = '';                               // nur nötig, wenn IPS_TOKEN gesetzt ist
const GO2RTC_URL = 'http://192.168.178.XX:1984';    // go2rtc-Adresse

// Bewegungs-Variable => Kamera
//   stream   : Name des Streams in go2rtc
//   titel    : Überschrift im Hinweis
//   text     : Text im Hinweis
//   sekunden : wie lange das Bild stehen bleibt
//   pause    : so lange nach einer Anzeige keine neue (Sekunden), gegen Dauerfeuer
//   rahmen   : optional nur bestimmte Rahmen, z. B. [1, 2]; weglassen = alle
$KAMERAS = [
    12345 => [
        'stream'   => 'haustuer',
        'titel'    => 'Haustür',
        'text'     => 'Bewegung erkannt',
        'sekunden' => 30,
        'pause'    => 60,
        // 'rahmen' => [1],
    ],
    // 23456 => ['stream' => 'einfahrt', 'titel' => 'Einfahrt', 'text' => 'Bewegung', 'sekunden' => 20, 'pause' => 120],
];

// Bilder bei mehreren Auslösungen hintereinander aktualisieren?
// 0 = nur ein Bild, sonst alle X Sekunden ein neues Bild, solange Bewegung anhält
const NACHLADEN_SEK = 0;

// ---------------------------------------------------------------------------
// Ab hier nichts ändern
// ---------------------------------------------------------------------------
$self = $_IPS['SELF'];

// Beim manuellen Ausführen: Ereignisse anlegen und einmal testen
if ($_IPS['SENDER'] === 'Execute') {
    foreach ($KAMERAS as $varId => $k) {
        if (!IPS_VariableExists($varId)) {
            echo "Variable $varId ({$k['titel']}) existiert nicht!\n";
            continue;
        }
        $ident = 'BR_' . $varId;
        if (@IPS_GetObjectIDByIdent($ident, $self) === false) {
            $eid = IPS_CreateEvent(0);
            IPS_SetParent($eid, $self);
            IPS_SetIdent($eid, $ident);
            IPS_SetName($eid, 'Bilderrahmen: ' . $k['titel']);
            IPS_SetEventTrigger($eid, 1, $varId);      // bei Änderung
            IPS_SetEventActive($eid, true);
        }
    }
    echo "Ereignisse eingerichtet. Sende Testbild der ersten Kamera …\n";
    $varId = array_key_first($KAMERAS);
    echo br_zeigen($KAMERAS[$varId], true) . "\n";
    return;
}

// Vom Ereignis ausgelöst
if ($_IPS['SENDER'] === 'Variable' && isset($KAMERAS[$_IPS['VARIABLE']])) {
    if (!$_IPS['VALUE']) return;                       // nur bei "Bewegung = ja"
    $varId = $_IPS['VARIABLE'];
    $k = $KAMERAS[$varId];

    // Pause zwischen zwei Anzeigen
    $last = br_letzte($self, $varId);
    if (time() - GetValueInteger($last) < ($k['pause'] ?? 60)) return;
    SetValueInteger($last, time());

    br_zeigen($k);

    // Optional: solange Bewegung anhält, Bild aktualisieren
    if (NACHLADEN_SEK > 0) {
        IPS_SetScriptTimer($self, NACHLADEN_SEK);
        SetValueInteger(br_aktiv($self), $varId);
    }
    return;
}

// Timer für das Nachladen
if ($_IPS['SENDER'] === 'TimerEvent') {
    $varId = GetValueInteger(br_aktiv($self));
    if ($varId && isset($KAMERAS[$varId]) && GetValue($varId)) {
        br_zeigen($KAMERAS[$varId]);
    } else {
        IPS_SetScriptTimer($self, 0);
    }
    return;
}

// ---------------------------------------------------------------------------
function br_zeigen(array $k, bool $test = false): string
{
    $data = [
        'title'   => $k['titel'],
        'text'    => $k['text'] . ($test ? ' (Test)' : ''),
        'icon'    => '📷',
        'seconds' => $k['sekunden'] ?? 30,
        // Zeitstempel verhindert, dass go2rtc/Proxy ein altes Bild liefert
        'image'   => GO2RTC_URL . '/api/frame.jpeg?src=' . rawurlencode($k['stream']) . '&t=' . time(),
    ];
    if (!empty($k['rahmen'])) $data['frames'] = $k['rahmen'];

    $ctx = stream_context_create(['http' => [
        'method'        => 'POST',
        'header'        => "Content-Type: application/json\r\n"
                         . (BR_TOKEN !== '' ? 'Authorization: Bearer ' . BR_TOKEN . "\r\n" : ''),
        'content'       => json_encode($data),
        'timeout'       => 8,
        'ignore_errors' => true,
    ]]);
    $res = @file_get_contents(BR_URL . '/api/ips/notify', false, $ctx);
    if ($res === false) {
        IPS_LogMessage('Bilderrahmen', 'Server nicht erreichbar: ' . BR_URL);
        return 'Fehler: Server nicht erreichbar';
    }
    $json = json_decode($res, true);
    if (is_array($json) && array_key_exists('image', $json) && $json['image'] === null) {
        IPS_LogMessage('Bilderrahmen', 'Kein Kamerabild von go2rtc (Stream "' . $k['stream'] . '")');
        return 'Hinweis gesendet, aber KEIN Kamerabild – go2rtc-Adresse/Streamname prüfen';
    }
    return 'Gesendet: ' . $res;
}

/** Hilfsvariable "letzte Anzeige" pro Kamera (wird automatisch angelegt). */
function br_letzte(int $self, int $varId): int
{
    $ident = 'BR_Last_' . $varId;
    $id = @IPS_GetObjectIDByIdent($ident, $self);
    if ($id === false) {
        $id = IPS_CreateVariable(1);
        IPS_SetParent($id, $self);
        IPS_SetIdent($id, $ident);
        IPS_SetName($id, 'Letzte Anzeige ' . $varId);
        IPS_SetHidden($id, true);
    }
    return $id;
}

function br_aktiv(int $self): int
{
    $id = @IPS_GetObjectIDByIdent('BR_Aktiv', $self);
    if ($id === false) {
        $id = IPS_CreateVariable(1);
        IPS_SetParent($id, $self);
        IPS_SetIdent($id, 'BR_Aktiv');
        IPS_SetName($id, 'Aktive Kamera');
        IPS_SetHidden($id, true);
    }
    return $id;
}
