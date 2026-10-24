import { db, type AlbumRow } from '@/lib/db';
import { bad, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const albums = db()
    .prepare(
      `SELECT a.*, (SELECT COUNT(*) FROM images i WHERE i.album_id = a.id) AS count
       FROM albums a ORDER BY a.name COLLATE NOCASE`
    )
    .all() as AlbumRow[];
  const unsorted = db().prepare('SELECT COUNT(*) AS n FROM images WHERE album_id IS NULL').get() as { n: number };
  return json({ albums, unsorted: unsorted.n });
}

export async function POST(req: Request) {
  const { name } = await req.json().catch(() => ({}));
  const n = typeof name === 'string' ? name.trim().slice(0, 60) : '';
  if (!n) return bad('Name fehlt');
  const info = db().prepare('INSERT INTO albums (name, created_at) VALUES (?, ?)').run(n, Date.now());
  return json({ id: Number(info.lastInsertRowid), name: n });
}
