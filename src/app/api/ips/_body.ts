/** Liest JSON, Formular oder Query-Parameter – was IP-Symcon gerade schickt. */
export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = Object.fromEntries(new URL(req.url).searchParams);
  if (req.method === 'GET' || req.method === 'HEAD') return out;
  const type = req.headers.get('content-type') || '';
  try {
    if (type.includes('application/json')) Object.assign(out, await req.json());
    else if (type.includes('form')) Object.assign(out, Object.fromEntries(await req.formData()));
    else {
      const text = await req.text();
      if (text.trim().startsWith('{')) Object.assign(out, JSON.parse(text));
    }
  } catch {
    /* leerer oder kaputter Body -> nur Query */
  }
  return out;
}

export function truthy(v: unknown) {
  return v === true || v === 1 || (typeof v === 'string' && /^(1|true|ja|yes|on|anwesend)$/i.test(v.trim()));
}
