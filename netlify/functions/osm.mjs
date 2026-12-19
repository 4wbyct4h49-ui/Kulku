// Building details from OpenStreetMap (type, floors, roof shape) for one map tile, fetched from Overpass
// and cached by Netlify's CDN for a month, so Overpass sees at most one request per tile.
// Data © OpenStreetMap contributors, ODbL.
const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const Z = 14;

// Compact codes the app understands.
const TYPE = {
  house: 1, detached: 1, semidetached_house: 1, bungalow: 1, cabin: 1, farm: 1, villa: 1, hut: 1, terrace: 2,
  apartments: 3, residential: 3, dormitory: 3, hotel: 3,
  commercial: 4, retail: 4, office: 4, supermarket: 4, industrial: 5, warehouse: 5, hangar: 5,
  church: 6, cathedral: 6, chapel: 6, garage: 7, garages: 7, shed: 7, carport: 7, barn: 7, sauna: 7,
  school: 8, university: 8, hospital: 8, public: 8, civic: 8, train_station: 8
};
const ROOF = { flat: 1, gabled: 2, 'half-hipped': 2, gambrel: 2, saltbox: 2, hipped: 3, pyramidal: 4, skillion: 5, mansard: 3, dome: 1, onion: 1, round: 2 };

function allowed(origin, self) {
  if (!origin) return true;
  const extra = (Netlify.env.get('ALLOWED_ORIGINS') || '').split(',').map(s => s.trim()).filter(Boolean);
  return origin === self || origin.endsWith('.github.io') || origin.endsWith('.netlify.app') || extra.includes(origin);
}
const tile2lon = x => x / 2 ** Z * 360 - 180;
const tile2lat = y => { const n = Math.PI - 2 * Math.PI * y / 2 ** Z; return 180 / Math.PI * Math.atan(Math.sinh(n)); };
const num = v => { const n = parseFloat(String(v || '').replace(',', '.')); return isFinite(n) ? n : 0; };

export default async (req) => {
  const url = new URL(req.url), origin = req.headers.get('origin');
  const cors = { 'access-control-allow-origin': origin || '*', 'vary': 'origin' };
  if (!allowed(origin, url.origin)) return new Response('forbidden', { status: 403, headers: cors });
  const x = +url.searchParams.get('x'), y = +url.searchParams.get('y');
  // Turku region only (tiles around 59.9–61.0 N, 20.5–23.5 E).
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 9120 || x > 9265 || y < 4685 || y > 4780)
    return new Response('bad tile', { status: 400, headers: cors });
  const w = tile2lon(x), e = tile2lon(x + 1), n = tile2lat(y), s = tile2lat(y + 1);
  const q = `[out:json][timeout:25];way["building"](${s.toFixed(6)},${w.toFixed(6)},${n.toFixed(6)},${e.toFixed(6)});out tags center qt;`;
  let data = null; const errs = [];
  for (const m of MIRRORS) {
    try {
      const r = await fetch(m, { method: 'POST', body: 'data=' + encodeURIComponent(q),
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Kulku bus map (kulku.netlify.app)' } });
      if (r.ok) { data = await r.json(); break; }
      errs.push(r.status + ' ' + (await r.text()).slice(0, 120));
    } catch (e) { errs.push(String(e).slice(0, 120)); /* try the next mirror */ }
  }
  if (!data) return new Response(JSON.stringify({ error: 'overpass', errs }), { status: 502, headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' } });
  const b = [];
  for (const el of data.elements || []) {
    const t = el.tags || {}, c = el.center; if (!c) continue;
    const type = TYPE[t.building] || 0, roof = ROOF[t['roof:shape']] || 0;
    const lv = Math.round(num(t['building:levels'])), h = Math.round(num(t.height));
    if (!type && !roof && !lv && !h) continue;      // nothing more than the map already knows
    b.push([Math.round(c.lon * 1e5), Math.round(c.lat * 1e5), type, roof, lv, h]);
  }
  return new Response(JSON.stringify({ v: 1, b }), { headers: { ...cors, 'content-type': 'application/json',
    'cache-control': 'public, max-age=604800', 'netlify-cdn-cache-control': 'public, s-maxage=2592000, stale-while-revalidate=604800' } });
};

export const config = { path: '/api/osm' };
