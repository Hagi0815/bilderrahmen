<?php
/**
 * Bilderrahmen – Info-Leiste aus IP-Symcon füllen
 *
 * Einrichtung:
 *   1. Neues Skript in IP-Symcon anlegen, diesen Inhalt einfügen.
 *   2. Unten bei $WERTE die eigenen Variablen-IDs eintragen.
 *   3. Skript einmal von Hand ausführen.
 *      -> Es legt selbst "bei Änderung"-Ereignisse auf alle Variablen an
 *         und einen Sicherheits-Timer (alle 5 Minuten).
 *
 * Danach aktualisiert sich die Info-Leiste automatisch, sobald sich ein Wert ändert.
 */

// ---------------------------------------------------------------------------
// Einstellungen
// ---------------------------------------------------------------------------
const BR_URL   = 'http://192.168.178.185:3000';  // Bilderrahmen-Server direkt im LAN
const BR_TOKEN = '';                              // nur nötig, wenn IPS_TOKEN in .env gesetzt ist

// Reihenfolge = Reihenfolge auf dem Bildschirm (max. 8, empfohlen 3–4)
//   id     : Variablen-ID
//   label  : Text vor dem Wert
//   format : optional, eigene Formatierung (sonst Variablenprofil inkl. Einheit)
//   nur    : optional, Eintrag nur zeigen, wenn diese Bedingung zutrifft
$WERTE = [
    ['id' => 12345, 'label' => 'Außen'],                                          // z. B. Außentemperatur
    ['id' => 23456, 'label' => 'Innen'],                                          // z. B. Wohnzimmer
    // ['id' => 34567, 'label' => 'Strom heute', 'format' => fn($v) => number_format($v, 1, ',', '.') . ' kWh'],
    // ['id' => 45678, 'label' => 'Fenster offen', 'format' => fn($v) => 'Bad', 'nur' => fn($v) => $v === true],
    // ['id' => 56789, 'label' => 'Morgen'],                                      // z. B. String-Variable "Gelbe Tonne"
];

// ---------------------------------------------------------------------------
// Ab hier nichts ändern
// ---------------------------------------------------------------------------
$self = $_IPS['SELF'];

// Beim manuellen Ausführen: Ereignisse und Timer anlegen bzw. reparieren
if ($_IPS['SENDER'] === 'Execute') {
    br_aufraeumen($self);
    foreach ($WERTE as $w) {
        if (!IPS_VariableExists($w['id'])) {
            echo "Variable {$w['id']} ({$w['label']}) existiert nicht!\n";
            continue;
        }
        br_ereignis($self, 'BR_' . $w['id'], 'Bilderrahmen: ' . $w['label'], $w['id']);
    }
    br_timer($self, 300);                               // Sicherheitsnetz: alle 5 Minuten
    echo "Ereignisse und Timer eingerichtet.\n";
}

// Werte zusammenstellen
$values = [];
foreach ($WERTE as $w) {
    $key = 'ips' . $w['id'];
    if (!IPS_VariableExists($w['id'])) continue;
    $v = GetValue($w['id']);

    $zeigen = isset($w['nur']) ? (bool)$w['nur']($v) : true;
    $text = $zeigen
        ? (isset($w['format']) ? $w['format']($v) : GetValueFormatted($w['id']))
        : '';                                          // leer = Eintrag ausblenden

    $values[] = ['key' => $key, 'label' => $w['label'], 'value' => $text];
}

// An den Bilderrahmen senden (replace: Einträge, die oben gelöscht wurden, verschwinden auch)
$ctx = stream_context_create(['http' => [
    'method'        => 'POST',
    'header'        => "Content-Type: application/json\r\n"
                     . (BR_TOKEN !== '' ? 'Authorization: Bearer ' . BR_TOKEN . "\r\n" : ''),
    'content'       => json_encode(['values' => $values, 'replace' => true]),
    'timeout'       => 5,
    'ignore_errors' => true,
]]);
$res = @file_get_contents(BR_URL . '/api/ips/info', false, $ctx);

if ($res === false) {
    IPS_LogMessage('Bilderrahmen', 'Server nicht erreichbar: ' . BR_URL);
} elseif ($_IPS['SENDER'] === 'Execute') {
    echo "Gesendet: $res\n";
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
