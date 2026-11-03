import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DIRS, getSetting, setSetting } from './db';
import { broadcast, type InfoValue, type Notification } from './events';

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

async function fetchSnapshot(url: string, id: string) {
  // Kamerabild einmal vom Server holen (z. B. go2rtc im LAN) und selbst ausliefern,
  // weil die Rahmen-Seite per HTTPS läuft und http-Bilder blockiert würden.
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const sharp = (await import('sharp')).default;
    await sharp(buf).rotate().resize(1280, 720, { fit: 'inside' }).webp({ quality: 75 }).toFile(path.join(DIRS.notify, `${id}.webp`));
    return `/api/notify-image/${id}.webp`;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function addNotification(body: Record<string, unknown>) {
  const text = String(body.text ?? '').trim().slice(0, 200);
  if (!text) return null;
  const id = crypto.randomBytes(8).toString('hex');
  const seconds = Math.min(600, Math.max(3, Number(body.seconds) || 15));
  const frames = Array.isArray(body.frames) ? body.frames.map(Number).filter((n) => Number.isInteger(n)) : null;

  let image: string | null = null;
  if (typeof body.image === 'string' && /^https?:\/\//.test(body.image)) {
    image = await fetchSnapshot(body.image, id);
  }

  const n: Notification = {
    id,
    title: body.title ? String(body.title).slice(0, 60) : null,
    text,
    icon: body.icon ? String(body.icon).slice(0, 8) : null,
    image,
    until: Date.now() + seconds * 1000,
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
  broadcast({ type: 'notify', notification: { id: 'clear', title: null, text: '', icon: null, image: null, until: 0, frames: null } });
}

async function cleanupSnapshots(keepIds: string[]) {
  const keep = new Set(keepIds.map((i) => `${i}.webp`));
  for (const f of await fs.readdir(DIRS.notify)) if (!keep.has(f)) await fs.unlink(path.join(DIRS.notify, f)).catch(() => {});
}
