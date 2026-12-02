import { getSetting, setSetting, type FrameRow } from './db';

/** Was der Watchdog-Dienst auf dem Pi jede Minute meldet. */
export type PiHealth = {
  receivedAt: number;
  uptimeSec: number | null;
  tempC: number | null;
  throttled: string | null; // vcgencmd get_throttled, z. B. "0x50005"
  undervoltageNow: boolean;
  undervoltageSinceBoot: boolean;
  hotThrottleNow: boolean; // Temperatur-Drosselung aktiv (Bit 3) oder gedrosselt (Bit 2)
  hotThrottleSinceBoot: boolean;
  memAvailMb: number | null;
  wifiSignal: number | null; // Prozent
  bootReason: string | null; // z. B. "watchdog", "normal"
  lastAction: string | null; // letzte Selbstheilung des Watchdogs
  lastActionAt: number | null;
};

const ONLINE_MS = 3 * 60_000;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = 60) => (typeof v === 'string' && v ? v.slice(0, max) : null);

export function saveHealth(frameId: number, body: Record<string, unknown>) {
  const throttled = str(body.throttled, 16);
  const bits = throttled ? parseInt(throttled, 16) : 0;
  const h: PiHealth = {
    receivedAt: Date.now(),
    uptimeSec: num(body.uptimeSec),
    tempC: num(body.tempC),
    throttled,
    undervoltageNow: !!(bits & 0x1),
    undervoltageSinceBoot: !!(bits & 0x10000),
    hotThrottleNow: !!(bits & 0x8) || (!!(bits & 0x4) && !(bits & 0x1)),
    hotThrottleSinceBoot: !!(bits & 0x80000),
    memAvailMb: num(body.memAvailMb),
    wifiSignal: num(body.wifiSignal),
    bootReason: str(body.bootReason),
    lastAction: str(body.lastAction, 120),
    lastActionAt: num(body.lastActionAt),
  };
  setSetting(`health:${frameId}`, h);
  return h;
}

export function getHealth(frameId: number) {
  return getSetting<PiHealth | null>(`health:${frameId}`, null);
}

/**
 * Zusammengefasster Zustand eines Rahmens:
 *  - piOnline:      der Pi meldet sich (Watchdog-Dienst)
 *  - displayOnline: die Rahmen-Seite im Browser meldet sich
 */
export function frameStatus(f: FrameRow) {
  const now = Date.now();
  const health = getHealth(f.id);
  const piOnline = !!health && now - health.receivedAt < ONLINE_MS;
  const displayOnline = !!f.last_seen && now - f.last_seen < ONLINE_MS;
  let problem: string | null = null;
  if (!piOnline && !displayOnline) problem = 'Pi nicht erreichbar';
  else if (piOnline && !displayOnline) problem = 'Anzeige hängt (Pi läuft)';
  else if (health?.undervoltageNow) problem = 'Unterspannung';
  else if (health?.undervoltageSinceBoot) problem = 'Unterspannung seit Start';
  else if (health?.hotThrottleNow || (health?.tempC && health.tempC >= 80)) problem = 'Überhitzung (gedrosselt)';
  else if (health?.hotThrottleSinceBoot) problem = 'War überhitzt seit Start';
  return {
    online: displayOnline,
    piOnline,
    displayOnline,
    problem,
    lastSeen: f.last_seen,
    health,
  };
}
