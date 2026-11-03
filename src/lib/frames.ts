import fs from 'node:fs';
import path from 'node:path';
import { db, type FrameRow, type ImageRow } from './db';
import { mediaUrl } from './images';
import { hhmm } from './http';
import { activeNotifications, getInfo, isPresent } from './ips';

// Ändert sich bei jedem "npm run build" -> Rahmen laden sich nach einem Update selbst neu
let buildId: string | null = null;
export function appVersion() {
  if (buildId === null) {
    try {
      buildId = fs.readFileSync(path.join(process.cwd(), '.next', 'BUILD_ID'), 'utf8').trim();
    } catch {
      buildId = 'dev';
    }
  }
  return buildId;
}

export function getFrame(id: number) {
  return db().prepare('SELECT * FROM frames WHERE id = ?').get(id) as FrameRow | undefined;
}

export function seen(id: number) {
  db().prepare('UPDATE frames SET last_seen = ? WHERE id = ?').run(Date.now(), id);
}

export function frameAlbumIds(id: number) {
  return (db().prepare('SELECT album_id FROM frame_albums WHERE frame_id = ?').all(id) as { album_id: number }[]).map(
    (r) => r.album_id
  );
}

export function publicFrame(f: FrameRow) {
  return {
    id: f.id,
    name: f.name,
    intervalSec: f.interval_sec,
    orderMode: f.order_mode,
    fit: f.fit,
    showCaption: !!f.show_caption,
    nightStart: f.night_start,
    nightEnd: f.night_end,
    allAlbums: !!f.all_albums,
    albumIds: frameAlbumIds(f.id),
    followPresence: !!f.follow_presence,
    showInfo: !!f.show_info,
    memories: !!f.memories,
    pairPortraits: !!f.pair_portraits,
    showVideos: !!f.show_videos,
    infoSize: f.info_size,
    clockSize: f.clock_size,
    version: String(f.updated_at),
  };
}

/** Was der Pi-Dienst zum Ein-/Ausschalten braucht (wird alle paar Sekunden abgefragt). */
export function frameState(f: FrameRow) {
  return {
    nightStart: f.night_start,
    nightEnd: f.night_end,
    away: !!f.follow_presence && !isPresent(),
  };
}

export function listFrames() {
  return (db().prepare('SELECT * FROM frames ORDER BY id').all() as FrameRow[]).map(publicFrame);
}

export function playlist(f: FrameRow) {
  const videoFilter = f.show_videos ? '' : "AND i.kind = 'image'";
  const rows = f.all_albums
    ? (db().prepare(`SELECT * FROM images i WHERE i.active = 1 AND i.status = 'ready' ${videoFilter}`).all() as ImageRow[])
    : (db()
        .prepare(
          `SELECT i.* FROM images i JOIN frame_albums fa ON fa.album_id = i.album_id
           WHERE fa.frame_id = ? AND i.active = 1 AND i.status = 'ready' ${videoFilter}`
        )
        .all(f.id) as ImageRow[]);

  const when = (r: ImageRow) => r.taken_at ?? r.created_at;
  rows.sort((a, b) => when(a) - when(b));

  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    url: mediaUrl(r),
    caption: r.caption,
    takenAt: when(r),
    hasDate: r.taken_at !== null,
    width: r.width,
    height: r.height,
    duration: r.duration,
  }));
}

export function fullPayload(f: FrameRow) {
  return {
    appVersion: appVersion(),
    frame: publicFrame(f),
    state: frameState(f),
    info: getInfo(),
    notifications: activeNotifications(f.id),
    images: playlist(f),
  };
}

type FrameInput = Partial<{
  name: string;
  intervalSec: number;
  orderMode: string;
  fit: string;
  showCaption: boolean;
  nightStart: string | null;
  nightEnd: string | null;
  allAlbums: boolean;
  albumIds: number[];
  followPresence: boolean;
  showInfo: boolean;
  memories: boolean;
  pairPortraits: boolean;
  showVideos: boolean;
  infoSize: number;
  clockSize: number;
}>;

const flag = (v: boolean | undefined, cur: number | undefined, def: number) =>
  v === undefined ? cur ?? def : v ? 1 : 0;

export function saveFrame(id: number | null, input: FrameInput) {
  const cur = id ? getFrame(id) : undefined;
  if (id && !cur) return null;

  const v = {
    name: (typeof input.name === 'string' && input.name.trim().slice(0, 40)) || cur?.name || 'Neuer Rahmen',
    interval_sec: Math.min(3600, Math.max(5, Math.round(Number(input.intervalSec ?? cur?.interval_sec ?? 30)))),
    order_mode: ['shuffle', 'newest', 'oldest'].includes(input.orderMode as string)
      ? input.orderMode
      : cur?.order_mode ?? 'shuffle',
    fit: ['contain', 'cover'].includes(input.fit as string) ? input.fit : cur?.fit ?? 'contain',
    show_caption: flag(input.showCaption, cur?.show_caption, 1),
    night_start: 'nightStart' in input ? hhmm(input.nightStart) : cur?.night_start ?? null,
    night_end: 'nightEnd' in input ? hhmm(input.nightEnd) : cur?.night_end ?? null,
    all_albums: flag(input.allAlbums, cur?.all_albums, 1),
    follow_presence: flag(input.followPresence, cur?.follow_presence, 0),
    show_info: flag(input.showInfo, cur?.show_info, 0),
    memories: flag(input.memories, cur?.memories, 1),
    pair_portraits: flag(input.pairPortraits, cur?.pair_portraits, 1),
    show_videos: flag(input.showVideos, cur?.show_videos, 1),
    info_size: Math.min(250, Math.max(60, Math.round(Number(input.infoSize ?? cur?.info_size ?? 100)))),
    clock_size: Math.min(250, Math.max(60, Math.round(Number(input.clockSize ?? cur?.clock_size ?? 100)))),
    updated_at: Date.now(),
  };

  const cols = Object.keys(v);
  const tx = db().transaction(() => {
    let frameId = id;
    if (frameId) {
      db()
        .prepare(`UPDATE frames SET ${cols.map((c) => `${c}=@${c}`).join(', ')} WHERE id=@id`)
        .run({ ...v, id: frameId });
    } else {
      frameId = Number(
        db()
          .prepare(`INSERT INTO frames (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`)
          .run(v).lastInsertRowid
      );
    }
    if (Array.isArray(input.albumIds)) {
      db().prepare('DELETE FROM frame_albums WHERE frame_id = ?').run(frameId);
      const ins = db().prepare('INSERT OR IGNORE INTO frame_albums (frame_id, album_id) SELECT ?, id FROM albums WHERE id = ?');
      for (const a of input.albumIds) ins.run(frameId, Number(a));
    }
    return frameId!;
  });

  return getFrame(tx())!;
}
