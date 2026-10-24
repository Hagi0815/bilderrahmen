import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DIRS } from '@/lib/db';

export const runtime = 'nodejs';

// Liefert /api/files/display/<id>_<rev>.webp bzw. /thumbs/...
// Dateinamen enthalten die Revision -> darf unbegrenzt gecacht werden.
export async function GET(_req: Request, { params }: { params: { kind: string; name: string } }) {
  const dir = params.kind === 'display' ? DIRS.display : params.kind === 'thumbs' ? DIRS.thumbs : null;
  if (!dir || !/^[a-f0-9]{16}_\d+\.webp$/.test(params.name)) {
    return new Response('Not found', { status: 404 });
  }
  const file = path.join(dir, params.name);
  try {
    const stat = await fs.promises.stat(file);
    const stream = Readable.toWeb(fs.createReadStream(file)) as ReadableStream;
    return new Response(stream, {
      headers: {
        'Content-Type': 'image/webp',
        'Content-Length': String(stat.size),
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
