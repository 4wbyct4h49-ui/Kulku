// Kulku route-search proxy: keeps the Digitransit key on the server, so anyone with the app link can plan trips.
// Set the key in Netlify: Site configuration → Environment variables → DT_KEY.
const DT = 'https://api.digitransit.fi';
const ROUTING = `${DT}/routing/v2/waltti/gtfs/v1`;
const GEO = `${DT}/geocoding/v1/autocomplete`;
// Service alerts (detours, cancellations) for Föli: a fixed query, so the shared key can't be used for anything else.
const ALERTS_Q = `{ alerts(feeds: ["FOLI"]) { id alertHeaderText alertDescriptionText alertSeverityLevel effectiveStartDate effectiveEndDate
  entities { __typename ... on Route { shortName } ... on Stop { code name } } } }`;
// Next scheduled departure of every line at one stop, up to three days ahead (for nights and rare lines).
const NEXT_Q = `query($id: String!) { stop(id: $id) { stoptimesForPatterns(numberOfDepartures: 1, timeRange: 259200, omitNonPickups: true) {
  pattern { headsign route { shortName } } stoptimes { serviceDay scheduledDeparture headsign } } } }`;
// The same for several stops at once: both sides of a street, or every platform of a square.
const NEXTS_Q = `query($ids: [String]) { stops(ids: $ids) { code stoptimesForPatterns(numberOfDepartures: 1, timeRange: 259200, omitNonPickups: true) {
  pattern { headsign route { shortName } } stoptimes { serviceDay scheduledDeparture headsign } } } }`;
// One line's directions with their stops and route shape, so a line can be shown even when none of its buses is moving.
const LINE_Q = `query($name: String, $day: String!) { routes(name: $name, feeds: ["FOLI"]) { shortName longName patterns {
  headsign directionId stops { code } patternGeometry { points } tripsForDate(serviceDate: $day) { gtfsId } } } }`;
const GEO_PARAMS = ['text', 'lang', 'layers', 'size', 'focus.point.lat', 'focus.point.lon',
  'boundary.rect.min_lat', 'boundary.rect.max_lat', 'boundary.rect.min_lon', 'boundary.rect.max_lon'];

function allowed(origin, self) {
  if (!origin) return true;                       // same-origin requests and simple clients
  const extra = (Netlify.env.get('ALLOWED_ORIGINS') || '').split(',').map(s => s.trim()).filter(Boolean);
  return origin === self || origin.endsWith('.github.io') || origin.endsWith('.netlify.app') || extra.includes(origin);
}

export default async (req) => {
  const url = new URL(req.url), origin = req.headers.get('origin');
  const cors = { 'access-control-allow-origin': origin || '*', 'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type', 'vary': 'origin' };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (!allowed(origin, url.origin)) return new Response('forbidden', { status: 403, headers: cors });
  const key = Netlify.env.get('DT_KEY');
  if (!key) return new Response(JSON.stringify({ error: 'DT_KEY missing' }), { status: 500, headers: { ...cors, 'content-type': 'application/json' } });

  let upstream;
  if (req.method === 'GET') {
    // Place search: only the parameters the app uses are passed on.
    const q = new URLSearchParams();
    for (const k of GEO_PARAMS) { const v = url.searchParams.get(k); if (v != null) q.set(k, v.slice(0, 120)); }
    if (!q.get('text')) return new Response('text missing', { status: 400, headers: cors });
    upstream = await fetch(`${GEO}?${q}`, { headers: { 'digitransit-subscription-key': key } });
  } else if (req.method === 'POST') {
    // Trip plans only: one planConnection query, small body.
    const body = await req.text();
    if (body.length > 6000) return new Response('too large', { status: 413, headers: cors });
    let j; try { j = JSON.parse(body); } catch { return new Response('bad json', { status: 400, headers: cors }); }
    if (j.op === 'alerts') {
      const r = await fetch(ROUTING, { method: 'POST', headers: { 'content-type': 'application/json', 'digitransit-subscription-key': key },
        body: JSON.stringify({ query: ALERTS_Q }) });
      return new Response(r.body, { status: r.status, headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    const fixed = async (query, variables) => {
      const r = await fetch(ROUTING, { method: 'POST', headers: { 'content-type': 'application/json', 'digitransit-subscription-key': key },
        body: JSON.stringify({ query, variables }) });
      return new Response(r.body, { status: r.status, headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' } });
    };
    if (j.op === 'nexts') {
      const ids = Array.isArray(j.stops) ? j.stops.map(String) : [];
      if (!ids.length || ids.length > 32 || !ids.every(c => /^\w{1,12}$/.test(c))) return new Response('bad stops', { status: 400, headers: cors });
      return fixed(NEXTS_Q, { ids: ids.map(c => 'FOLI:' + c) });
    }
    if (j.op === 'line') {
      if (!/^[\wÅÄÖåäö]{1,8}$/.test(j.line || '') || !/^\d{8}$/.test(j.day || '')) return new Response('bad line', { status: 400, headers: cors });
      return fixed(LINE_Q, { name: j.line, day: j.day });
    }
    if (j.op === 'next') {
      if (!/^\w{1,12}$/.test(j.stop || '')) return new Response('bad stop', { status: 400, headers: cors });
      const r = await fetch(ROUTING, { method: 'POST', headers: { 'content-type': 'application/json', 'digitransit-subscription-key': key },
        body: JSON.stringify({ query: NEXT_Q, variables: { id: 'FOLI:' + j.stop } }) });
      return new Response(r.body, { status: r.status, headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (typeof j.query !== 'string' || !/^\s*query[\s\S]*planConnection/.test(j.query) || /mutation/i.test(j.query))
      return new Response('only trip plans', { status: 400, headers: cors });
    upstream = await fetch(ROUTING, { method: 'POST', headers: { 'content-type': 'application/json', 'digitransit-subscription-key': key },
      body: JSON.stringify({ query: j.query, variables: j.variables || {} }) });
  } else return new Response('method', { status: 405, headers: cors });

  return new Response(upstream.body, { status: upstream.status, headers: { ...cors, 'content-type': 'application/json',
    'cache-control': req.method === 'GET' && upstream.ok ? 'public, max-age=86400' : 'no-store' } });
};

export const config = { path: '/api/dt' };
