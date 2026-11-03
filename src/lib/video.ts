import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { db, DIRS, touchFrames, type ImageRow } from './db';

/**
 * Videos werden im Hintergrund nacheinander auf ein für den Pi 3 gut
 * abspielbares Format gebracht: H.264, max. 1280 px lange Kante (720p),
 * max. 30 fps, ohne Ton, "faststart" für sofortiges Abspielen.
 */
const MAX_SEC = Number(process.env.MAX_VIDEO_SEC || 60);

function run(cmd: string, args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim().split('\n').pop() || `${cmd} ${code}`))));
  });
}

export async function probeVideo(file: string) {
  const out = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]);
  const data = JSON.parse(out);
  const v = (data.streams || []).find((s: { codec_type: string }) => s.codec_type === 'video');
  if (!v) return null;
  // Handyvideos sind oft quer gespeichert und nur per Rotations-Metadaten hochkant
  const rot = Math.abs(
    Number(v.tags?.rotate ?? v.side_data_list?.find((s: { rotation?: number }) => 'rotation' in s)?.rotation ?? 0)
  );
  const swap = rot === 90 || rot === 270;
  const created = Date.parse(data.format?.tags?.creation_time ?? v.tags?.creation_time ?? '');
  return {
    width: swap ? v.height : v.width,
    height: swap ? v.width : v.height,
    duration: Number(data.format?.duration) || null,
    createdAt: Number.isFinite(created) && created > 0 ? created : null,
  };
}

const g = globalThis as unknown as { __videoQueue?: { list: string[]; busy: boolean; resumed: boolean } };
const q = (g.__videoQueue ??= { list: [], busy: false, resumed: false });

export function queueVideo(id: string) {
  if (!q.list.includes(id)) q.list.push(id);
  pump();
}

async function pump() {
  if (q.busy) return;
  const id = q.list.shift();
  if (!id) return;
  q.busy = true;
  try {
    await transcode(id);
  } catch (e) {
    console.error('Video', id, e);
    db().prepare("UPDATE images SET status = 'failed' WHERE id = ?").run(id);
  } finally {
    q.busy = false;
    pump();
  }
}

async function transcode(id: string) {
  const img = db().prepare('SELECT * FROM images WHERE id = ?').get(id) as ImageRow | undefined;
  if (!img) return;
  const src = path.join(DIRS.originals, `${img.id}.${img.ext}`);
  const out = path.join(DIRS.display, `${img.id}_${img.rev}.mp4`);
  const tmp = out + '.tmp.mp4';
  const poster = path.join(DIRS.display, `${img.id}_${img.rev}.poster.jpg`);

  await run('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', src,
    '-t', String(MAX_SEC),
    '-vf', "scale=w='if(gte(iw,ih),min(1280,iw),-2)':h='if(gte(iw,ih),-2,min(1280,ih))',format=yuv420p",
    '-fpsmax', '30',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26',
    '-profile:v', 'high', '-level', '4.0',
    '-an', '-movflags', '+faststart',
    tmp,
  ]);
  await fs.rename(tmp, out);

  await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-ss', '0.5', '-i', out, '-frames:v', '1', '-q:v', '4', poster]);
  const { makeThumb } = await import('./images');
  await makeThumb(poster, img.id, img.rev);
  await fs.unlink(poster).catch(() => {});

  const p = await probeVideo(out);
  db()
    .prepare("UPDATE images SET status = 'ready', width = ?, height = ?, duration = ? WHERE id = ?")
    .run(p?.width ?? img.width, p?.height ?? img.height, p?.duration ?? img.duration, img.id);
  touchFrames();
}

/** Nach einem Neustart unterbrochene Videos weiterverarbeiten. */
export function resumePending() {
  if (q.resumed || process.env.NEXT_PHASE === 'phase-production-build') return;
  q.resumed = true;
  const rows = db().prepare("SELECT id FROM images WHERE status = 'processing'").all() as { id: string }[];
  rows.forEach((r) => queueVideo(r.id));
}
