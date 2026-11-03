import { db } from '@/lib/db';
import { publicFrame, saveFrame } from '@/lib/frames';
import { bad, json } from '@/lib/http';
import { broadcast } from '@/lib/events';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

export async function PATCH(req: Request, { params }: Ctx) {
  const body = await req.json().catch(() => ({}));
  const f = saveFrame(Number(params.id), body);
  if (f) broadcast({ type: 'playlist' });
  return f ? json(publicFrame(f)) : bad('Rahmen nicht gefunden', 404);
}

export async function DELETE(_req: Request, { params }: Ctx) {
  db().prepare('DELETE FROM frames WHERE id = ?').run(Number(params.id));
  return json({ ok: true });
}
