import fs from 'node:fs/promises';
import path from 'node:path';
import { DIRS } from '@/lib/db';

export const runtime = 'nodejs';

export async function GET(_req: Request, { params }: { params: { name: string } }) {
  if (!/^[a-f0-9]{16}\.webp$/.test(params.name)) return new Response('Not found', { status: 404 });
  try {
    const buf = await fs.readFile(path.join(DIRS.notify, params.name));
    return new Response(buf, { headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=600' } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
