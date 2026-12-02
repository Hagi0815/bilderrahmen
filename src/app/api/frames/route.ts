import { getFrame, listFrames, publicFrame, saveFrame } from '@/lib/frames';
import { frameStatus } from '@/lib/health';
import { json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  // mit Zustand für die Anzeige in den Einstellungen
  return json(
    listFrames().map((f) => {
      const row = getFrame(f.id)!;
      const s = frameStatus(row);
      return { ...f, status: { piOnline: s.piOnline, displayOnline: s.displayOnline, problem: s.problem, lastSeen: s.lastSeen, health: s.health } };
    })
  );
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  return json(publicFrame(saveFrame(null, body)!));
}
