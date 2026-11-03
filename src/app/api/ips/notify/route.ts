import { addNotification, checkToken, clearNotifications } from '@/lib/ips';
import { bad, json } from '@/lib/http';
import { readBody } from '../_body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST /api/ips/notify
// { text, title?, icon?, seconds?, frames?: [1,2],
//   Kamerabild (eins davon):
//     imageData: "<base64 JPEG>"            – von IP-Symcon selbst geholt
//     rtsp:      "rtsp://user:pass@cam/..." – Server greift ein Einzelbild ab (ffmpeg)
//     image:     "http://user:pass@cam/snapshot.jpg" – Server lädt das Bild (Basic-Auth) }
export async function POST(req: Request) {
  if (!checkToken(req)) return bad('Token falsch', 401);
  const body = await readBody(req);
  if (typeof body.frames === 'string') body.frames = body.frames.split(',');
  const n = await addNotification(body);
  return n ? json(n) : bad('text fehlt');
}

// DELETE /api/ips/notify -> alle Hinweise sofort ausblenden
export async function DELETE(req: Request) {
  if (!checkToken(req)) return bad('Token falsch', 401);
  clearNotifications();
  return json({ ok: true });
}
