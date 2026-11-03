import sharp from 'sharp';
import exifr from 'exifr';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { db, DIRS, touchFrames, type ImageRow } from './db';
import { probeVideo, queueVideo } from './video';

const MAX_EDGE = Number(process.env.DISPLAY_MAX_EDGE || 1920);
const THUMB_EDGE = 480;
const MAX_VIDEO_BYTES = Number(process.env.MAX_VIDEO_MB || 300) * 1024 * 1024;

sharp.cache(false); // im kleinen LXC lieber RAM sparen

export type UploadResult = { added: number; duplicates: number; failed: string[] };

export function displayName(img: Pick<ImageRow, 'id' | 'rev'>) {
  return `${img.id}_${img.rev}.webp`;
}

export function mediaUrl(img: ImageRow) {
  return img.kind === 'video'
    ? `/api/files/display/${img.id}_${img.rev}.mp4`
    : `/api/files/display/${displayName(img)}`;
}

export function publicImage(img: ImageRow) {
  return {
    id: img.id,
    kind: img.kind,
    status: img.status,
    albumId: img.album_id,
    caption: img.caption,
    active: !!img.active,
    takenAt: img.taken_at,
    createdAt: img.created_at,
    width: img.width,
    height: img.height,
    duration: img.duration,
    thumb: `/api/files/thumbs/${displayName(img)}`,
    display: img.kind === 'video' ? mediaUrl(img) : `/api/files/display/${displayName(img)}`,
  };
}

/** Erzeugt Anzeige- und Vorschauversion aus dem Original. */
async function renderDerivatives(original: string, id: string, rev: number, rotation: number) {
  // 1) EXIF-Ausrichtung anwenden und verkleinern (raw, verlustfrei für Schritt 2)
  const { data, info } = await sharp(original, { failOn: 'none' })
    .rotate()
    .resize(MAX_EDGE, MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // 2) Manuelle Drehung aus der Verwaltung
  const base = () =>
    sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).rotate(rotation);

  const display = await base().webp({ quality: 82 }).toFile(path.join(DIRS.display, `${id}_${rev}.webp`));
  await base()
    .resize(THUMB_EDGE, THUMB_EDGE, { fit: 'inside' })
    .webp({ quality: 70 })
    .toFile(path.join(DIRS.thumbs, `${id}_${rev}.webp`));

  return { width: display.width, height: display.height };
}

export async function makeThumb(source: string | Buffer, id: string, rev: number) {
  await sharp(source, { failOn: 'none' })
    .rotate()
    .resize(THUMB_EDGE, THUMB_EDGE, { fit: 'inside' })
    .webp({ quality: 70 })
    .toFile(path.join(DIRS.thumbs, `${id}_${rev}.webp`));
}

async function removeDerivatives(id: string, rev: number) {
  await Promise.allSettled([
    fs.unlink(path.join(DIRS.display, `${id}_${rev}.webp`)),
    fs.unlink(path.join(DIRS.display, `${id}_${rev}.mp4`)),
    fs.unlink(path.join(DIRS.thumbs, `${id}_${rev}.webp`)),
  ]);
}

async function readTakenAt(buf: Buffer): Promise<number | null> {
  try {
    const exif = await exifr.parse(buf, ['DateTimeOriginal', 'CreateDate']);
    const d: unknown = exif?.DateTimeOriginal ?? exif?.CreateDate;
    return d instanceof Date && !isNaN(d.getTime()) ? d.getTime() : null;
  } catch {
    return null;
  }
}

const VIDEO_EXT = /\.(mp4|m4v|mov|3gp|webm|mkv|avi)$/i;

function isVideo(file: File) {
  return file.type.startsWith('video/') || VIDEO_EXT.test(file.name || '');
}

async function addVideo(file: File, buf: Buffer, hash: string, albumId: number | null) {
  if (buf.length > MAX_VIDEO_BYTES) throw new Error(`Video zu groß (max. ${MAX_VIDEO_BYTES / 1024 / 1024} MB)`);
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const ext = (path.extname(file.name || '').slice(1) || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '');
  const original = path.join(DIRS.originals, `${id}.${ext}`);
  await fs.writeFile(original, buf);

  const probe = await probeVideo(original).catch(() => null);
  if (!probe) {
    await fs.unlink(original).catch(() => {});
    throw new Error('Video nicht lesbar');
  }
  db()
    .prepare(
      `INSERT INTO images (id, album_id, ext, width, height, taken_at, created_at, hash, kind, status, duration)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'video', 'processing', ?)`
    )
    .run(id, albumId, ext, probe.width, probe.height, probe.createdAt, Date.now(), hash, probe.duration);
  queueVideo(id);
}

export async function addImages(files: File[], albumId: number | null): Promise<UploadResult> {
  const result: UploadResult = { added: 0, duplicates: 0, failed: [] };
  const insert = db().prepare(
    `INSERT INTO images (id, album_id, ext, width, height, taken_at, created_at, hash)
     VALUES (@id, @album_id, @ext, @width, @height, @taken_at, @created_at, @hash)`
  );
  const byHash = db().prepare('SELECT id FROM images WHERE hash = ?');

  for (const file of files) {
    if (!file || typeof file === 'string' || file.size === 0) continue;
    try {
      const buf = Buffer.from(await file.arrayBuffer());
      const hash = crypto.createHash('sha1').update(buf).digest('hex');
      if (byHash.get(hash)) {
        result.duplicates++;
        continue;
      }

      if (isVideo(file)) {
        await addVideo(file, buf, hash, albumId);
        result.added++;
        continue;
      }

      const meta = await sharp(buf, { failOn: 'none' }).metadata();
      if (!meta.format) throw new Error('kein lesbares Bildformat');

      const id = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
      const ext = (meta.format === 'jpeg' ? 'jpg' : meta.format).replace(/[^a-z0-9]/gi, '');
      const original = path.join(DIRS.originals, `${id}.${ext}`);
      await fs.writeFile(original, buf);

      const { width, height } = await renderDerivatives(original, id, 1, 0);
      insert.run({
        id,
        album_id: albumId,
        ext,
        width,
        height,
        taken_at: await readTakenAt(buf),
        created_at: Date.now(),
        hash,
      });
      result.added++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const heic = /heif|heic/i.test(msg) || /heic|heif/i.test(file.name || '');
      result.failed.push(`${file.name || 'Datei'}: ${heic ? 'HEIC wird nicht unterstützt – bitte als JPG teilen' : msg}`);
    }
  }
  if (result.added) touchFrames();
  return result;
}

export function getImage(id: string) {
  return db().prepare('SELECT * FROM images WHERE id = ?').get(id) as ImageRow | undefined;
}

export async function rotateImage(id: string, delta: 90 | -90) {
  const img = getImage(id);
  if (!img || img.kind !== 'image') return img ?? null;
  const rotation = (((img.rotation + delta) % 360) + 360) % 360;
  const rev = img.rev + 1;
  const { width, height } = await renderDerivatives(
    path.join(DIRS.originals, `${img.id}.${img.ext}`),
    img.id,
    rev,
    rotation
  );
  db()
    .prepare('UPDATE images SET rotation = ?, rev = ?, width = ?, height = ? WHERE id = ?')
    .run(rotation, rev, width, height, id);
  await removeDerivatives(img.id, img.rev);
  touchFrames();
  return getImage(id)!;
}

export async function deleteImage(id: string) {
  const img = getImage(id);
  if (!img) return false;
  db().prepare('DELETE FROM images WHERE id = ?').run(id);
  await removeDerivatives(img.id, img.rev);
  await fs.unlink(path.join(DIRS.originals, `${img.id}.${img.ext}`)).catch(() => {});
  touchFrames();
  return true;
}
