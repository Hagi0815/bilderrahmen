import { db, touchFrames } from '@/lib/db';
import { deleteImage, getImage, publicImage, rotateImage } from '@/lib/images';
import { albumIdFrom, bad, json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

// PATCH { caption?, active?, albumId?, rotate?: 90 | -90 }
export async function PATCH(req: Request, { params }: Ctx) {
  const img = getImage(params.id);
  if (!img) return bad('Bild nicht gefunden', 404);
  const body = await req.json().catch(() => ({}));

  if ('caption' in body) {
    const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 200) : '';
    db().prepare('UPDATE images SET caption = ? WHERE id = ?').run(caption || null, img.id);
  }
  if ('active' in body) {
    db().prepare('UPDATE images SET active = ? WHERE id = ?').run(body.active ? 1 : 0, img.id);
  }
  if ('albumId' in body) {
    db().prepare('UPDATE images SET album_id = ? WHERE id = ?').run(albumIdFrom(body.albumId), img.id);
  }
  touchFrames();

  if (body.rotate === 90 || body.rotate === -90) {
    const rotated = await rotateImage(img.id, body.rotate);
    return json(publicImage(rotated!));
  }
  return json(publicImage(getImage(img.id)!));
}

export async function DELETE(_req: Request, { params }: Ctx) {
  return (await deleteImage(params.id)) ? json({ ok: true }) : bad('Bild nicht gefunden', 404);
}
