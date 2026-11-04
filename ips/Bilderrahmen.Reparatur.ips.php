<?php
/**
 * Einmalig ausführen: gibt Ereignissen ohne Aktion die Aktion "Skript ausführen".
 * Behebt die Meldung "Ereignis #… hat keine Aktion definiert, wird jedoch aus
 * Kompatibilitätsgründen das Skript starten!" (seit IP-Symcon 6.0).
 *
 * Repariert die unten genannten IDs und alle Ereignisse der Bilderrahmen-Skripte (Ident BR_…).
 * Ereignisse, die schon eine andere Aktion haben, bleiben unverändert.
 * Danach kann dieses Skript wieder gelöscht werden.
 */
const RUN_SCRIPT = '{7938A5A2-0981-5FE0-BE6C-8AA610D654EB}';
$ids = [55519, 55056, 16930, 29703];

foreach (IPS_GetEventList() as $e) {
    if (strpos(IPS_GetObject($e)['ObjectIdent'], 'BR_') === 0) $ids[] = $e;
}

foreach (array_unique($ids) as $e) {
    if (!IPS_EventExists($e)) { echo "#$e: existiert nicht (mehr)\n"; continue; }
    $parent = IPS_GetParent($e);
    $name = IPS_ObjectExists($parent) ? IPS_GetName($parent) : '?';
    if (!IPS_ScriptExists($parent)) { echo "#$e: liegt nicht unter einem Skript ($name) – übersprungen\n"; continue; }

    $action = IPS_GetEvent($e)['EventActionID'] ?? '';
    if ($action !== '' && $action !== RUN_SCRIPT) { echo "#$e: hat schon eine andere Aktion – übersprungen\n"; continue; }

    IPS_SetEventAction($e, RUN_SCRIPT, []);
    echo "#$e: repariert (startet Skript #$parent „$name“)\n";
}
