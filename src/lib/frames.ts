import { db, type FrameRow, type ImageRow } from './db';
import { displayName } from './images';
import { hhmm } from './http';

export function getFrame(id: number) {
  return db().prepare('SELECT * FROM frames WHERE id = ?').get(id) as FrameRow | undefined;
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
    version: String(f.updated_at),
  };
}

export function listFrames() {
  return (db().prepare('SELECT * FROM frames ORDER BY id').all() as FrameRow[]).map(publicFrame);
}

export function playlist(f: FrameRow) {
  const rows = f.all_albums
    ? (db().prepare('SELECT * FROM images WHERE active = 1').all() as ImageRow[])
    : (db()
        .prepare(
          `SELECT i.* FROM images i JOIN frame_albums fa ON fa.album_id = i.album_id
           WHERE fa.frame_id = ? AND i.active = 1`
        )
        .all(f.id) as ImageRow[]);

  const when = (r: ImageRow) => r.taken_at ?? r.created_at;
  rows.sort((a, b) => when(a) - when(b));

  return rows.map((r) => ({
    id: r.id,
    url: `/api/files/display/${displayName(r)}`,
    caption: r.caption,
    takenAt: when(r),
  }));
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
}>;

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
    show_caption: input.showCaption === undefined ? cur?.show_caption ?? 1 : input.showCaption ? 1 : 0,
    night_start: 'nightStart' in input ? hhmm(input.nightStart) : cur?.night_start ?? null,
    night_end: 'nightEnd' in input ? hhmm(input.nightEnd) : cur?.night_end ?? null,
    all_albums: input.allAlbums === undefined ? cur?.all_albums ?? 1 : input.allAlbums ? 1 : 0,
    updated_at: Date.now(),
  };

  const tx = db().transaction(() => {
    let frameId = id;
    if (frameId) {
      db()
        .prepare(
          `UPDATE frames SET name=@name, interval_sec=@interval_sec, order_mode=@order_mode, fit=@fit,
           show_caption=@show_caption, night_start=@night_start, night_end=@night_end,
           all_albums=@all_albums, updated_at=@updated_at WHERE id=@id`
        )
        .run({ ...v, id: frameId });
    } else {
      frameId = Number(
        db()
          .prepare(
            `INSERT INTO frames (name, interval_sec, order_mode, fit, show_caption, night_start, night_end, all_albums, updated_at)
             VALUES (@name, @interval_sec, @order_mode, @fit, @show_caption, @night_start, @night_end, @all_albums, @updated_at)`
          )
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
