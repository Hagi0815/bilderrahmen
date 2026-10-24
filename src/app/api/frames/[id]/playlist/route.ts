import { getFrame, playlist, publicFrame } from '@/lib/frames';
import { bad, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Wird vom Pi regelmäßig abgefragt
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const f = getFrame(Number(params.id));
  if (!f) return bad('Rahmen nicht gefunden', 404);
  return json({ frame: publicFrame(f), images: playlist(f) });
}
