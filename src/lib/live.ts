import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';

/**
 * Livebild einer Kamera als MJPEG-Strom für die Hinweis-Karte.
 *
 * - ffmpeg liest den RTSP-Stream (am besten den Substream) und liefert JPEG-Einzelbilder.
 * - Ein Stream pro Kamera, beliebig viele Rahmen schauen gleichzeitig zu.
 * - ffmpeg läuft nur, solange jemand zuschaut und die Anzeigezeit nicht abgelaufen ist.
 * - Die RTSP-Adresse (mit Passwort) bleibt auf dem Server; der Rahmen sieht nur eine ID.
 */

// Bewusst sparsam: das WLAN des Pi 3 steigt unter Dauerlast gerne aus
const WIDTH = Number(process.env.LIVE_WIDTH || 480);
const FPS = Number(process.env.LIVE_FPS || 6);
const QUALITY = String(process.env.LIVE_QUALITY || 10); // MJPEG -q:v, höher = kleiner
const IDLE_STOP_MS = 10_000; // ohne Zuschauer noch so lange weiterlaufen lassen

type Client = { write: (jpeg: Buffer) => void; end: () => void };

type Stream = {
  id: string;
  url: string;
  until: number;
  proc: ChildProcess | null;
  clients: Set<Client>;
  last: Buffer | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  endTimer: ReturnType<typeof setTimeout> | null;
};

const g = globalThis as unknown as { __live?: Map<string, Stream> };
const streams = (g.__live ??= new Map());

export function streamId(url: string) {
  return crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
}

/** Stream anmelden bzw. Anzeigezeit verlängern. Gibt die öffentliche Adresse zurück. */
export function registerLive(url: string, until: number) {
  const id = streamId(url);
  let s = streams.get(id);
  if (!s) {
    s = { id, url, until, proc: null, clients: new Set(), last: null, idleTimer: null, endTimer: null };
    streams.set(id, s);
  }
  s.url = url;
  s.until = Math.max(s.until, until);
  scheduleEnd(s);
  // schon vorwärmen, damit das erste Bild sofort da ist, wenn der Rahmen sich verbindet
  start(s);
  return `/api/live/${id}`;
}

function scheduleEnd(s: Stream) {
  if (s.endTimer) clearTimeout(s.endTimer);
  s.endTimer = setTimeout(() => stop(s, true), Math.max(0, s.until - Date.now()) + 2000);
}

function start(s: Stream) {
  if (s.proc) return;
  const proc = spawn(
    'ffmpeg',
    [
      '-hide_banner', '-loglevel', 'error',
      '-rtsp_transport', 'tcp',
      '-fflags', 'nobuffer', '-flags', 'low_delay',
      '-i', s.url,
      '-an',
      '-vf', `fps=${FPS},scale=${WIDTH}:-2`,
      '-q:v', QUALITY,
      '-f', 'image2pipe', '-c:v', 'mjpeg',
      'pipe:1',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  s.proc = proc;

  // JPEGs anhand der Marker FFD8 (Start) / FFD9 (Ende) aus dem Datenstrom schneiden
  let buf = Buffer.alloc(0);
  proc.stdout!.on('data', (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      const startIdx = buf.indexOf(Buffer.from([0xff, 0xd8]));
      if (startIdx < 0) { buf = Buffer.alloc(0); break; }
      const endIdx = buf.indexOf(Buffer.from([0xff, 0xd9]), startIdx + 2);
      if (endIdx < 0) { if (startIdx > 0) buf = buf.subarray(startIdx); break; }
      const jpeg = Buffer.from(buf.subarray(startIdx, endIdx + 2));
      buf = buf.subarray(endIdx + 2);
      s.last = jpeg;
      for (const c of s.clients) c.write(jpeg);
    }
    if (buf.length > 5_000_000) buf = Buffer.alloc(0); // Schutz
  });
  let err = '';
  proc.stderr!.on('data', (d) => (err = (err + d).slice(-500)));
  proc.on('close', (code) => {
    if (s.proc === proc) s.proc = null;
    if (code && code !== 255) console.error(`Livebild ${s.id}: ffmpeg beendet (${code}) ${err.trim()}`);
    // unerwartet beendet, aber noch Zuschauer und Zeit übrig -> neu versuchen
    if (s.clients.size && Date.now() < s.until) setTimeout(() => start(s), 2000);
  });
}

function stop(s: Stream, finished = false) {
  if (s.proc) {
    s.proc.kill('SIGTERM');
    s.proc = null;
  }
  if (finished) {
    for (const c of s.clients) c.end();
    s.clients.clear();
    if (s.endTimer) clearTimeout(s.endTimer);
    streams.delete(s.id);
  }
}

/** Zuschauer anmelden. Liefert null, wenn der Stream unbekannt oder abgelaufen ist. */
export function subscribe(id: string, client: Client) {
  const s = streams.get(id);
  if (!s || Date.now() > s.until) return null;
  if (s.idleTimer) { clearTimeout(s.idleTimer); s.idleTimer = null; }
  s.clients.add(client);
  start(s);
  if (s.last) client.write(s.last);
  return () => {
    s.clients.delete(client);
    if (!s.clients.size) {
      s.idleTimer = setTimeout(() => stop(s), IDLE_STOP_MS);
    }
  };
}

export function stopAll() {
  for (const s of streams.values()) stop(s, true);
}
