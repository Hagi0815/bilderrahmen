import { db, touchFrames } from '@/lib/db';
import { bad, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

export async function PATCH(req: Request, { params }: Ctx) {
  const { name } = await req.json().catch(() => ({}));
  const n = typeof name === 'string' ? name.trim().slice(0, 60) : '';
  if (!n) return bad('Name fehlt');
  db().prepare('UPDATE albums SET name = ? WHERE id = ?').run(n, Number(params.id));
  return json({ ok: true });
}

// Bilder bleiben erhalten und landen in "Ohne Album"
export async function DELETE(_req: Request, { params }: Ctx) {
  db().prepare('DELETE FROM albums WHERE id = ?').run(Number(params.id));
  touchFrames();
  return json({ ok: true });
}
