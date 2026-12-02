<?php
/**
 * Bilderrahmen – Überwachung der Rahmen in IP-Symcon
 *
 * Fragt jede Minute den Bilderrahmen-Server ab und legt pro Rahmen Variablen an:
 *   Online, Problem, Pi-Temperatur, Unterspannung, WLAN, Zuletzt gesehen, Letzter Start
 * Diese Variablen lassen sich in die Visualisierung oder bestehende Alarmierungen einbinden.
 *
 * Optional:
 *   - MELDUNG_SKRIPT: eigenes Skript, das bei einem Problem mit $_IPS['TEXT'] aufgerufen wird
 *   - STECKDOSEN:     schaltbare Steckdose pro Rahmen -> automatischer Strom-Neustart,
 *                     wenn der Pi länger nicht erreichbar ist (höchstens einmal pro Stunde)
 *
 * Einrichtung: Skript anlegen, einmal von Hand ausführen (legt Variablen + Timer an).
 */

const BR_URL   = 'http://192.168.178.185:3000';
const BR_TOKEN = '';

const OFFLINE_MELDEN_NACH = 5;    // Minuten, bis "offline" gemeldet wird
const MELDUNG_SKRIPT      = 0;    // Skript-ID für Benachrichtigung (0 = nur Meldungen-Log)

// Rahmen-ID => Variablen-ID einer schaltbaren Steckdose (leer lassen, wenn keine vorhanden)
// Beispiel: 1 => 12345,
const STECKDOSEN = [];
const STROM_NEUSTART_NACH = 15;   // Minuten ohne Pi, bis die Steckdose aus-/eingeschaltet wird

// ---------------------------------------------------------------------------
$self = $_IPS['SELF'];

if ($_IPS['SENDER'] === 'Execute') {
    $eid = @IPS_GetObjectIDByIdent('BR_Timer', $self);
    if ($eid === false) {
        $eid = IPS_CreateEvent(1);
        IPS_SetParent($eid, $self);
        IPS_SetIdent($eid, 'BR_Timer');
        IPS_SetName($eid, 'Bilderrahmen-Überwachung: jede Minute');
    }
    IPS_SetEventAction($eid, '{7938A5A2-0981-5FE0-BE6C-8AA610D654EB}', []);
    IPS_SetEventCyclic($eid, 0, 0, 0, 0, 2, 1);   // jede Minute
    IPS_SetEventActive($eid, true);
}

$ctx = stream_context_create(['http' => [
    'header'  => BR_TOKEN !== '' ? 'Authorization: Bearer ' . BR_TOKEN . "\r\n" : '',
    'timeout' => 5, 'ignore_errors' => true,
]]);
$res = @file_get_contents(BR_URL . '/api/ips/status', false, $ctx);
$data = $res ? json_decode($res, true) : null;

$serverVar = br_var($self, 'BR_Server', 'Bilderrahmen-Server erreichbar', 0, '~Alert.Reversed', 0);
if (!is_array($data) || !isset($data['frames'])) {
    if (GetValueBoolean($serverVar)) br_melden('Bilderrahmen-Server nicht erreichbar (' . BR_URL . ')');
    SetValueBoolean($serverVar, false);
    if ($_IPS['SENDER'] === 'Execute') echo "Server nicht erreichbar!\n";
    return;
}
SetValueBoolean($serverVar, true);

foreach ($data['frames'] as $f) {
    $id   = (int)$f['id'];
    $name = $f['name'];
    $h    = $f['health'] ?? null;
    $kat  = br_kategorie($self, 'BR_Frame_' . $id, 'Rahmen ' . $name);

    $vOnline  = br_var($kat, 'Online', 'Online', 0, '~Alert.Reversed', 1);
    $vProblem = br_var($kat, 'Problem', 'Problem', 3, '', 2);
    $vSeen    = br_var($kat, 'LastSeen', 'Zuletzt gesehen', 1, '~UnixTimestamp', 3);
    $vTemp    = br_var($kat, 'Temp', 'Pi-Temperatur', 2, '~Temperature', 4);
    $vUnder   = br_var($kat, 'Undervoltage', 'Unterspannung', 0, '~Alert', 5);
    $vWifi    = br_var($kat, 'Wifi', 'WLAN-Signal', 1, '~Intensity.100', 6);
    $vBoot    = br_var($kat, 'Boot', 'Letzter Start', 3, '', 7);
    $vAction  = br_var($kat, 'Action', 'Letzte Selbstheilung', 3, '', 8);
    $vOffSince = br_var($kat, 'OffSince', 'Offline seit', 1, '~UnixTimestamp', 20, true);
    $vPowerAt  = br_var($kat, 'PowerAt', 'Letzter Strom-Neustart', 1, '~UnixTimestamp', 21, true);

    $online  = !empty($f['online']);
    $problem = (string)($f['problem'] ?? '');
    if ($f['lastSeen']) SetValueInteger($vSeen, intdiv((int)$f['lastSeen'], 1000));
    if ($h) {
        if ($h['tempC'] !== null) SetValueFloat($vTemp, (float)$h['tempC']);
        SetValueBoolean($vUnder, !empty($h['undervoltageNow']) || !empty($h['undervoltageSinceBoot']));
        if ($h['wifiSignal'] !== null) SetValueInteger($vWifi, (int)$h['wifiSignal']);
        if ($h['bootReason']) br_set_string($vBoot, $h['bootReason']);
        if ($h['lastAction']) br_set_string($vAction, date('d.m. H:i', intdiv((int)$h['lastActionAt'], 1000)) . ': ' . $h['lastAction']);
    }

    // Offline-Dauer verfolgen, erst nach OFFLINE_MELDEN_NACH Minuten melden
    if ($online) {
        if (!GetValueBoolean($vOnline) && GetValueInteger($vOffSince) > 0) br_melden("Bilderrahmen $name ist wieder online");
        SetValueInteger($vOffSince, 0);
        SetValueBoolean($vOnline, true);
    } else {
        if (GetValueInteger($vOffSince) === 0) SetValueInteger($vOffSince, time());
        $minuten = (time() - GetValueInteger($vOffSince)) / 60;
        if ($minuten >= OFFLINE_MELDEN_NACH && GetValueBoolean($vOnline)) {
            SetValueBoolean($vOnline, false);
            br_melden("Bilderrahmen $name: $problem");
        }
        // optional: Strom-Neustart über Steckdose, nur wenn der Pi selbst nicht antwortet
        $plug = STECKDOSEN[$id] ?? 0;
        if ($plug && empty($f['piOnline']) && $minuten >= STROM_NEUSTART_NACH && time() - GetValueInteger($vPowerAt) > 3600) {
            SetValueInteger($vPowerAt, time());
            br_melden("Bilderrahmen $name: Strom-Neustart über Steckdose");
            RequestAction($plug, false);
            IPS_Sleep(10000);
            RequestAction($plug, true);
        }
    }
    br_set_string($vProblem, $problem);

    if ($_IPS['SENDER'] === 'Execute') {
        echo "$name: " . ($online ? 'online' : 'OFFLINE') . ($problem ? " – $problem" : '')
           . ($h ? sprintf(' | %s °C, WLAN %s %%, Start: %s', $h['tempC'] ?? '?', $h['wifiSignal'] ?? '?', $h['bootReason'] ?? '?') : ' | Watchdog auf dem Pi noch nicht aktiv')
           . "\n";
    }
}

// ---------------------------------------------------------------------------
function br_melden(string $text): void
{
    IPS_LogMessage('Bilderrahmen', $text);
    if (MELDUNG_SKRIPT > 0 && IPS_ScriptExists(MELDUNG_SKRIPT)) IPS_RunScriptEx(MELDUNG_SKRIPT, ['TEXT' => $text]);
}

function br_set_string(int $var, string $v): void
{
    if (GetValueString($var) !== $v) SetValueString($var, $v);
}

function br_kategorie(int $parent, string $ident, string $name): int
{
    $id = @IPS_GetObjectIDByIdent($ident, $parent);
    if ($id === false) {
        $id = IPS_CreateCategory();
        IPS_SetParent($id, $parent);
        IPS_SetIdent($id, $ident);
    }
    IPS_SetName($id, $name);
    return $id;
}

function br_var(int $parent, string $ident, string $name, int $typ, string $profil, int $pos, bool $hidden = false): int
{
    $id = @IPS_GetObjectIDByIdent($ident, $parent);
    if ($id === false) {
        $id = IPS_CreateVariable($typ);
        IPS_SetParent($id, $parent);
        IPS_SetIdent($id, $ident);
        IPS_SetName($id, $name);
        IPS_SetPosition($id, $pos);
        if ($profil !== '' && IPS_VariableProfileExists($profil)) IPS_SetVariableCustomProfile($id, $profil);
        IPS_SetHidden($id, $hidden);
        if ($typ === 0 && $ident === 'Online') SetValueBoolean($id, true);
    }
    return $id;
}
