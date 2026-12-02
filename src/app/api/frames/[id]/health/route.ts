import { getFrame } from '@/lib/frames';
import { saveHealth } from '@/lib/health';
import { bad, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Der Watchdog-Dienst auf dem Pi meldet hier jede Minute seinen Zustand
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const f = getFrame(Number(params.id));
  if (!f) return bad('Rahmen nicht gefunden', 404);
  const body = await req.json().catch(() => ({}));
  saveHealth(f.id, body && typeof body === 'object' ? body : {});
  // Antwort enthält, wann die Anzeige zuletzt gesehen wurde -> Watchdog erkennt hängenden Browser
  return json({ ok: true, lastSeen: f.last_seen, now: Date.now() });
}
