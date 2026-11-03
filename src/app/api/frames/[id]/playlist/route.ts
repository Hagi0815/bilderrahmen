import { fullPayload, getFrame, seen } from '@/lib/frames';
import { bad, json } from '@/lib/http';
import { resumePending } from '@/lib/video';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Wird vom Rahmen beim Start und nach Änderungen abgefragt
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const f = getFrame(Number(params.id));
  if (!f) return bad('Rahmen nicht gefunden', 404);
  seen(f.id);
  resumePending();
  return json(fullPayload(f));
}
