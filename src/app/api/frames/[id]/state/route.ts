import { frameState, getFrame } from '@/lib/frames';
import { bad, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Kleiner Endpunkt für den Ein-/Ausschalt-Dienst auf dem Pi (alle 10 s)
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const f = getFrame(Number(params.id));
  if (!f) return bad('Rahmen nicht gefunden', 404);
  return json(frameState(f));
}
