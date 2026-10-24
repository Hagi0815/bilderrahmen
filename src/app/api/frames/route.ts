import { listFrames, publicFrame, saveFrame } from '@/lib/frames';
import { json } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return json(listFrames());
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  return json(publicFrame(saveFrame(null, body)!));
}
