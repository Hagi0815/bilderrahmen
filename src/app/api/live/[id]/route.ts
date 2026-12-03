import { subscribe } from '@/lib/live';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BOUNDARY = 'livebild';

// MJPEG über multipart/x-mixed-replace: <img src="/api/live/<id>"> zeigt das Livebild direkt an
export async function GET(req: Request, { params }: { params: { id: string } }) {
  if (!/^[a-f0-9]{16}$/.test(params.id)) return new Response('Not found', { status: 404 });
  const enc = new TextEncoder();
  let unsubscribe: (() => void) | null = null;

  const stream = new ReadableStream({
    start(ctrl) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        unsubscribe?.();
        try { ctrl.close(); } catch {}
      };
      unsubscribe = subscribe(params.id, {
        write(jpeg) {
          if (closed) return;
          try {
            ctrl.enqueue(enc.encode(`--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`));
            ctrl.enqueue(new Uint8Array(jpeg));
            ctrl.enqueue(enc.encode('\r\n'));
          } catch {
            close();
          }
        },
        end: close,
      });
      if (!unsubscribe) close();
      req.signal.addEventListener('abort', close);
    },
    cancel() {
      unsubscribe?.();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': `multipart/x-mixed-replace; boundary=${BOUNDARY}`,
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
