import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DIRS } from '@/lib/db';

export const runtime = 'nodejs';

// Liefert /api/files/display/<id>_<rev>.webp|.mp4 bzw. /thumbs/...
// Dateinamen enthalten die Revision -> darf unbegrenzt gecacht werden.
// Videos unterstützen Range-Anfragen (nötig zum Abspielen/Spulen im Browser).
export async function GET(req: Request, { params }: { params: { kind: string; name: string } }) {
  const dir = params.kind === 'display' ? DIRS.display : params.kind === 'thumbs' ? DIRS.thumbs : null;
  const m = /^[a-f0-9]{16}_\d+\.(webp|mp4)$/.exec(params.name);
  if (!dir || !m || (params.kind === 'thumbs' && m[1] !== 'webp')) {
    return new Response('Not found', { status: 404 });
  }
  const file = path.join(dir, params.name);
  const type = m[1] === 'mp4' ? 'video/mp4' : 'image/webp';

  let size: number;
  try {
    size = (await fs.promises.stat(file)).size;
  } catch {
    return new Response('Not found', { status: 404 });
  }

  const headers: Record<string, string> = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable',
  };

  const range = req.headers.get('range');
  const r = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  if (r) {
    let start = r[1] ? Number(r[1]) : size - Number(r[2]);
    let end = r[1] && r[2] ? Number(r[2]) : size - 1;
    if (!r[1] && !r[2]) start = 0;
    start = Math.max(0, start);
    end = Math.min(size - 1, end);
    if (start > end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
    const stream = Readable.toWeb(fs.createReadStream(file, { start, end })) as ReadableStream;
    return new Response(stream, {
      status: 206,
      headers: { ...headers, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` },
    });
  }

  const stream = Readable.toWeb(fs.createReadStream(file)) as ReadableStream;
  return new Response(stream, { headers: { ...headers, 'Content-Length': String(size) } });
}
