import { addImages } from '@/lib/images';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Ziel des Android-Teilen-Menüs (siehe public/manifest.webmanifest).
// Bilder landen in "Ohne Album" und können danach in der Verwaltung einsortiert werden.
export async function POST(req: Request) {
  const form = await req.formData();
  const files = form.getAll('photos').filter((f): f is File => typeof f !== 'string');
  const r = await addImages(files, null);
  const q = new URLSearchParams({
    shared: String(r.added),
    dupes: String(r.duplicates),
    failed: String(r.failed.length),
  });
  return new Response(null, { status: 303, headers: { Location: `/?${q}` } });
}

// Falls jemand die URL direkt öffnet
export function GET() {
  return new Response(null, { status: 303, headers: { Location: '/' } });
}
