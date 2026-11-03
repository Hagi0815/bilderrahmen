import { bus, type FrameEvent } from '@/lib/events';
import { getFrame, seen } from '@/lib/frames';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Server-Sent Events: Hinweise, Info-Werte und Änderungen kommen sofort am Rahmen an
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const id = Number(params.id);
  if (!getFrame(id)) return new Response('Not found', { status: 404 });

  const enc = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream({
    start(ctrl) {
      const send = (data: unknown) => {
        try {
          ctrl.enqueue(enc.encode(`data: ${JSON.stringify(data)}\n\n`));
        } catch {
          cleanup();
        }
      };
      const onEvent = (e: FrameEvent) => {
        if (e.type === 'notify' && e.notification.frames && !e.notification.frames.includes(id)) return;
        send(e);
      };
      bus.on('event', onEvent);
      // Kommentarzeile hält die Verbindung über Proxys hinweg offen
      const ping = setInterval(() => {
        seen(id);
        try {
          ctrl.enqueue(enc.encode(': ping\n\n'));
        } catch {
          cleanup();
        }
      }, 25_000);
      cleanup = () => {
        clearInterval(ping);
        bus.off('event', onEvent);
      };
      req.signal.addEventListener('abort', () => {
        cleanup();
        try {
          ctrl.close();
        } catch {}
      });
      send({ type: 'hello' });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
