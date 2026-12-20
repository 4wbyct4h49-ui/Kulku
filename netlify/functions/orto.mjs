// Aerial photos (orthophotos) from the National Land Survey of Finland, 0.5 m resolution, open data CC BY 4.0.
// The API key stays on the server: set it in Netlify as MML_KEY. Tiles are cached by Netlify's CDN.
const BASE = 'https://avoin-karttakuva.maanmittauslaitos.fi/avoin/wmts/1.0.0/ortokuva/default/WGS84_Pseudo-Mercator';

function allowed(origin, self) {
  if (!origin) return true;
  const extra = (Netlify.env.get('ALLOWED_ORIGINS') || '').split(',').map(s => s.trim()).filter(Boolean);
  return origin === self || origin.endsWith('.github.io') || origin.endsWith('.netlify.app') || extra.includes(origin);
}

export default async (req, context) => {
  const url = new URL(req.url), origin = req.headers.get('origin');
  const cors = { 'access-control-allow-origin': origin || '*', 'vary': 'origin' };
  if (!allowed(origin, url.origin)) return new Response('forbidden', { status: 403, headers: cors });
  const key = Netlify.env.get('MML_KEY');
  if (!key) return new Response('MML_KEY missing', { status: 500, headers: cors });
  const { z, x, y } = context.params;
  const Z = +z, X = +x, Y = +y, n = 2 ** Z;
  // Finland and nearby only (about 59–70.5 N, 19–32 E).
  const lon = X / n * 360 - 180, lat = 180 / Math.PI * Math.atan(Math.sinh(Math.PI - 2 * Math.PI * Y / n));
  if (![Z, X, Y].every(Number.isInteger) || Z < 5 || Z > 19 || lon < 18 || lon > 33 || lat < 58.5 || lat > 71)
    return new Response('bad tile', { status: 400, headers: cors });
  const r = await fetch(`${BASE}/${Z}/${Y}/${X}.jpg?api-key=${encodeURIComponent(key)}`);
  if (!r.ok) return new Response('upstream ' + r.status, { status: r.status === 404 ? 404 : 502, headers: { ...cors, 'cache-control': 'no-store' } });
  return new Response(r.body, { headers: { ...cors, 'content-type': r.headers.get('content-type') || 'image/jpeg',
    'cache-control': 'public, max-age=604800', 'netlify-cdn-cache-control': 'public, s-maxage=7776000' } });
};

export const config = { path: '/api/orto/:z/:x/:y' };
