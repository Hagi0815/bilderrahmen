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

// Beim manuellen Ausführen: Ereignisse und Timer anlegen bzw. aktualisieren
if ($_IPS['SENDER'] === 'Execute') {
    foreach ($WERTE as $w) {
        if (!IPS_VariableExists($w['id'])) {
            echo "Variable {$w['id']} ({$w['label']}) existiert nicht!\n";
            continue;
        }
        $ident = 'BR_' . $w['id'];
        $eid = @IPS_GetObjectIDByIdent($ident, $self);
        if ($eid === false) {
            $eid = IPS_CreateEvent(0);                 // ausgelöstes Ereignis
            IPS_SetParent($eid, $self);
            IPS_SetIdent($eid, $ident);
            IPS_SetName($eid, 'Bilderrahmen: ' . $w['label']);
            IPS_SetEventTrigger($eid, 1, $w['id']);   // 1 = bei Änderung
            IPS_SetEventActive($eid, true);
        }
    }
    IPS_SetScriptTimer($self, 300);                     // Sicherheitsnetz: alle 5 Minuten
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
