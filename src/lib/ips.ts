import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DIRS, getSetting, setSetting } from './db';
import { broadcast, type InfoValue, type Notification } from './events';
import { registerLive, stopAll } from './live';

/**
 * Optionaler Schutz für die Steuer-API: IPS_TOKEN in .env setzen und
 * im Header "Authorization: Bearer <token>" oder als ?token=... mitschicken.
 */
export function checkToken(req: Request) {
  const token = process.env.IPS_TOKEN;
  if (!token) return true;
  const url = new URL(req.url);
  const got = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || url.searchParams.get('token') || '';
  const a = Buffer.from(got);
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- Anwesenheit ----------
export function isPresent() {
  return getSetting<boolean>('present', true);
}

export function setPresent(present: boolean) {
  if (present === isPresent()) return;
  setSetting('present', present);
  broadcast({ type: 'presence', present });
}

// ---------- Info-Leiste ----------
export function getInfo(): InfoValue[] {
  return getSetting<InfoValue[]>('info', []);
}

/** Werte werden per key zusammengeführt; value null/'' entfernt einen Eintrag. */
export function mergeInfo(values: unknown, replace = false) {
  const list = replace ? [] : getInfo();
  const arr = Array.isArray(values) ? values : [];
  for (const raw of arr) {
    if (!raw || typeof raw !== 'object') continue;
    const v = raw as Record<string, unknown>;
    const key = String(v.key ?? v.label ?? '').trim().slice(0, 40);
    if (!key) continue;
    const idx = list.findIndex((x) => x.key === key);
    if (v.value === null || v.value === undefined || v.value === '') {
      if (idx >= 0) list.splice(idx, 1);
      continue;
    }
    const item: InfoValue = {
      key,
      label: String(v.label ?? '').slice(0, 40),
      value: String(v.value).slice(0, 60),
      unit: v.unit ? String(v.unit).slice(0, 10) : null,
    };
    if (idx >= 0) list[idx] = item;
    else list.push(item);
  }
  const trimmed = list.slice(0, 8);
  setSetting('info', trimmed);
  broadcast({ type: 'info', info: trimmed });
  return trimmed;
}

// ---------- Hinweise ----------
export function activeNotifications(frameId?: number) {
  const now = Date.now();
  const list = getSetting<Notification[]>('notifications', []).filter((n) => n.until > now);
  return frameId ? list.filter((n) => !n.frames || n.frames.includes(frameId)) : list;
}

// Kamerabilder werden auf dem Server gespeichert und selbst ausgeliefert,
// weil die Rahmen-Seite per HTTPS läuft und http-Bilder der Kamera blockiert würden.
async function storeSnapshot(buf: Buffer, id: string) {
  const sharp = (await import('sharp')).default;
  await sharp(buf).rotate().resize(1280, 720, { fit: 'inside' }).webp({ quality: 75 }).toFile(path.join(DIRS.notify, `${id}.webp`));
  return `/api/notify-image/${id}.webp`;
}

/** Bild per HTTP holen (Basic-Auth als http://user:pass@host/... möglich). */
async function fetchSnapshot(url: string) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5000);
  try {
    const u = new URL(url);
    const headers: Record<string, string> = {};
    if (u.username) {
      headers.Authorization =
        'Basic ' + Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64');
      u.username = '';
      u.password = '';
    }
    const res = await fetch(u, { signal: ctrl.signal, headers });
    return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Ein Einzelbild aus einem RTSP-Stream abgreifen (braucht ffmpeg). */
function grabRtsp(url: string) {
  return new Promise<Buffer | null>((resolve) => {
    const p = spawn(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-rtsp_transport', 'tcp', '-i', url, '-frames:v', '1', '-q:v', '3', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const chunks: Buffer[] = [];
    const t = setTimeout(() => p.kill('SIGKILL'), 10_000);
    p.stdout.on('data', (d) => chunks.push(d));
    p.on('error', () => resolve(null));
    p.on('close', (code) => {
      clearTimeout(t);
      resolve(code === 0 && chunks.length ? Buffer.concat(chunks) : null);
    });
  });
}

async function snapshotFrom(body: Record<string, unknown>, id: string) {
  let buf: Buffer | null = null;
  if (typeof body.imageData === 'string' && body.imageData.length > 100) {
    // von IP-Symcon mitgeschickt (base64, optional als data:-URL)
    buf = Buffer.from(body.imageData.replace(/^data:[^,]*,/, ''), 'base64');
  } else if (typeof body.rtsp === 'string' && /^rtsps?:\/\//.test(body.rtsp)) {
    buf = await grabRtsp(body.rtsp);
  } else if (typeof body.image === 'string' && /^https?:\/\//.test(body.image)) {
    buf = await fetchSnapshot(body.image);
  }
  if (!buf) return null;
  try {
    return await storeSnapshot(buf, id);
  } catch {
    return null;
  }
}

export async function addNotification(body: Record<string, unknown>) {
  const text = String(body.text ?? '').trim().slice(0, 200);
  if (!text) return null;
  const id = crypto.randomBytes(8).toString('hex');
  const seconds = Math.min(600, Math.max(3, Number(body.seconds) || 15));
  const frames = Array.isArray(body.frames) ? body.frames.map(Number).filter((n) => Number.isInteger(n)) : null;

  const until = Date.now() + seconds * 1000;
  // Livebild: RTSP-Adresse unter "live" -> Server streamt für die Anzeigezeit
  const live =
    typeof body.live === 'string' && /^rtsps?:\/\//.test(body.live) ? registerLive(body.live, until) : null;
  const image = live ? null : await snapshotFrom(body, id);

  const n: Notification = {
    id,
    title: body.title ? String(body.title).slice(0, 60) : null,
    text,
    icon: body.icon ? String(body.icon).slice(0, 8) : null,
    image,
    live,
    until,
    frames: frames && frames.length ? frames : null,
  };
  const keep = activeNotifications().slice(-9);
  setSetting('notifications', [...keep, n]);
  broadcast({ type: 'notify', notification: n });
  cleanupSnapshots(keep.map((k) => k.id).concat(id)).catch(() => {});
  return n;
}

export function clearNotifications() {
  setSetting('notifications', []);
  stopAll();
  broadcast({ type: 'notify', notification: { id: 'clear', title: null, text: '', icon: null, image: null, until: 0, frames: null } });
}

async function cleanupSnapshots(keepIds: string[]) {
  const keep = new Set(keepIds.map((i) => `${i}.webp`));
  for (const f of await fs.readdir(DIRS.notify)) if (!keep.has(f)) await fs.unlink(path.join(DIRS.notify, f)).catch(() => {});
}
