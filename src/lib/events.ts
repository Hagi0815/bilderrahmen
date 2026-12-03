import { EventEmitter } from 'node:events';

/**
 * Live-Ereignisse an die Rahmen (Server-Sent Events).
 * Ein einziger Node-Prozess -> ein In-Memory-Emitter reicht.
 *
 * type:
 *  - playlist  : Bilder/Einstellungen geändert -> Playlist neu laden
 *  - notify    : Hinweis einblenden
 *  - info      : Werte der Info-Leiste geändert
 *  - presence  : Anwesenheit geändert
 */
export type FrameEvent =
  | { type: 'playlist' }
  | { type: 'notify'; notification: Notification }
  | { type: 'info'; info: InfoValue[] }
  | { type: 'presence'; present: boolean };

export type Notification = {
  id: string;
  title: string | null;
  text: string;
  icon: string | null;
  image: string | null;
  live?: string | null; // MJPEG-Livebild /api/live/<id>
  until: number;
  frames: number[] | null; // null = alle
};

export type InfoValue = { key: string; label: string; value: string; unit?: string | null };

const g = globalThis as unknown as { __frameEvents?: EventEmitter };
if (!g.__frameEvents) {
  g.__frameEvents = new EventEmitter();
  g.__frameEvents.setMaxListeners(200);
}
export const bus = g.__frameEvents;

export function broadcast(e: FrameEvent) {
  bus.emit('event', e);
}
