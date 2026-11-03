import { db, type ImageRow } from '@/lib/db';
import { addImages, publicImage } from '@/lib/images';
import { albumIdFrom, json } from '@/lib/http';
import { resumePending } from '@/lib/video';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET /api/images?album=3 | album=none | (alle)
export async function GET(req: Request) {
  resumePending();
  const album = new URL(req.url).searchParams.get('album');
  let rows: ImageRow[];
  if (album === 'none') {
    rows = db().prepare('SELECT * FROM images WHERE album_id IS NULL ORDER BY created_at DESC').all() as ImageRow[];
  } else if (albumIdFrom(album)) {
    rows = db()
      .prepare('SELECT * FROM images WHERE album_id = ? ORDER BY created_at DESC')
      .all(albumIdFrom(album)) as ImageRow[];
  } else {
    rows = db().prepare('SELECT * FROM images ORDER BY created_at DESC').all() as ImageRow[];
  }
  return json(rows.map(publicImage));
}

// POST multipart: files[]=..., albumId=...
export async function POST(req: Request) {
  const form = await req.formData();
  const files = form.getAll('files').filter((f): f is File => typeof f !== 'string');
  const result = await addImages(files, albumIdFrom(form.get('albumId')));
  return json(result, result.added || result.duplicates ? 200 : 422);
}
