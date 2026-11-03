import { checkToken, isPresent, setPresent } from '@/lib/ips';
import { bad, json } from '@/lib/http';
import { readBody, truthy } from '../_body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET  /api/ips/presence             -> aktueller Stand
// POST /api/ips/presence {present}   -> setzen (auch ?present=1 / 0)
export async function GET(req: Request) {
  if (!checkToken(req)) return bad('Token falsch', 401);
  const q = new URL(req.url).searchParams;
  if (q.has('present')) setPresent(truthy(q.get('present')));
  return json({ present: isPresent() });
}

export async function POST(req: Request) {
  if (!checkToken(req)) return bad('Token falsch', 401);
  const body = await readBody(req);
  if (!('present' in body)) return bad('present fehlt');
  setPresent(truthy(body.present));
  return json({ present: isPresent() });
}
