import { checkToken, getInfo, mergeInfo } from '@/lib/ips';
import { bad, json } from '@/lib/http';
import { readBody, truthy } from '../_body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!checkToken(req)) return bad('Token falsch', 401);
  return json(getInfo());
}

// POST /api/ips/info
//   { values: [{ key: "aussen", label: "Außen", value: "7,4", unit: "°C" }], replace?: false }
// oder kurz für einen Wert: { key, label, value, unit }
// value leer/null entfernt den Eintrag.
export async function POST(req: Request) {
  if (!checkToken(req)) return bad('Token falsch', 401);
  const body = await readBody(req);
  const values = Array.isArray(body.values) ? body.values : 'key' in body || 'label' in body ? [body] : [];
  if (!values.length && !truthy(body.replace)) return bad('values fehlt');
  return json(mergeInfo(values, truthy(body.replace)));
}
