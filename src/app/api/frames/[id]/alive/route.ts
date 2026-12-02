import { getFrame, seen } from '@/lib/frames';
import { bad, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Herzschlag der Rahmen-Seite (jede Minute). Bleibt er aus, hängt der Browser.
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const f = getFrame(Number(params.id));
  if (!f) return bad('Rahmen nicht gefunden', 404);
  seen(f.id);
  return json({ ok: true });
}
