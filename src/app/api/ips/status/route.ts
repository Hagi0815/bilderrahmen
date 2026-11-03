import { db, type FrameRow } from '@/lib/db';
import { checkToken, getInfo, isPresent } from '@/lib/ips';
import { bad, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Für IP-Symcon: welche Rahmen sind online?
export async function GET(req: Request) {
  if (!checkToken(req)) return bad('Token falsch', 401);
  const frames = db().prepare('SELECT * FROM frames ORDER BY id').all() as FrameRow[];
  const now = Date.now();
  return json({
    present: isPresent(),
    info: getInfo(),
    frames: frames.map((f) => ({
      id: f.id,
      name: f.name,
      lastSeen: f.last_seen,
      online: !!f.last_seen && now - f.last_seen < 3 * 60_000,
    })),
  });
}
