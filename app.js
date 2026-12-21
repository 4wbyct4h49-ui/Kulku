// Kulku: Turun bussit livenä 3D-kartalla. Data: Föli open data (data.foli.fi).
import { mountBus3D } from './bus3d.js?v=16';
import { createBusLayer } from './bus3dmap.js?v=16';
import { applySun, fetchWeather, weatherLabel, startPrecipitation, sunDay } from './sky.js?v=16';
import { addBuildings } from './buildings.js?v=16';

const API = 'https://data.foli.fi';
const TURKU = [22.2666, 60.4518];
const STALE = 300; // a bus that has not reported for five minutes is no longer where the data says
const WALK = 1.35, BRISK = 1.9, RUN = 3.1; // m/s

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const fmtClock = t => new Date(t * 1000).toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Helsinki' });
const fmtDur = s => { s = Math.max(0, s); if (s < 60) return '<1 min'; const m = Math.floor(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const mins = s => Math.max(0, Math.floor(s / 60));
const fmtDist = m => m < 1000 ? `${Math.round(m / 10) * 10}\u00a0m` : `${(m / 1000).toFixed(1).replace('.', ',')}\u00a0km`;
const fmtDelay = d => Math.abs(d) < 60 ? 'Ajoissa' : d > 0 ? `${Math.floor(d / 60)} min myöhässä` : `${Math.floor(-d / 60)} min etuajassa`;
const fmtDelayShort = d => Math.abs(d) < 60 ? '±0' : d > 0 ? `+${Math.floor(d / 60)} min` : `−${Math.floor(-d / 60)} min`;
const delayColor = d => d >= 300 ? 'var(--bad)' : d >= 120 ? 'var(--hot)' : d <= -60 ? 'var(--warn)' : 'var(--good)';
// Turku time, whatever time zone the phone is in.
const helParts = t => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Helsinki', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  .formatToParts(new Date(t * 1000)).map(p => [p.type, p.value]));
const helHour = (t = now()) => +helParts(t).hour;
const helInput = t => { const p = helParts(t); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
function helParse(str) { // "2026-12-22T15:50" in Turku -> unix seconds
  const u = Date.parse(str + 'Z') / 1000; if (!isFinite(u)) return NaN;
  const off = t => Date.parse(helInput(t) + 'Z') / 1000 - t;
  return u - off(u - off(u));
}
const rad = d => d * Math.PI / 180;
function dist(a, b) { // [lon,lat]
  const R = 6371000, p1 = rad(a[1]), p2 = rad(b[1]), dp = p2 - p1, dl = rad(b[0] - a[0]);
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
function bearing(a, b) {
  const p1 = rad(a[1]), p2 = rad(b[1]), dl = rad(b[0] - a[0]);
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function lum(hex) { const n = parseInt(hex, 16); return (0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255; }
function vivid(hex) { // lift dark route colours so they glow on the dark map
  if (!/^[0-9a-f]{6}$/i.test(hex || '')) return '#5cdcff';
  let r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4), 16);
  const mx = Math.max(r, g, b), k = mx < 225 ? 225 / Math.max(mx, 1) : 1;
  [r, g, b] = [r, g, b].map(v => Math.min(255, Math.round(v * k)));
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}
const ICON = {
  bus: '<svg viewBox="0 0 24 24"><path d="M6 2h12a3 3 0 0 1 3 3v12a2 2 0 0 1-1 1.7V21a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-2H7v2a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-2.3A2 2 0 0 1 3 17V5a3 3 0 0 1 3-3zm-.5 4v5h13V6zm1.5 8.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm10 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"/></svg>',
  walk: '<svg viewBox="0 0 24 24"><path d="M13.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9.8 8.9 7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3A7.3 7.3 0 0 0 19 13v-2c-1.9 0-3.5-1-4.3-2.4l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1L6 8.3V13h2V9.6z"/></svg>',
  run: '<svg viewBox="0 0 24 24"><path d="M13.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9.9 19.4 9 23l-2.1-.5 1.2-5.1 2.2 2zM17 13v-2c-1.9 0-3.4-1-4.2-2.3l-1-1.6C11.4 6.4 10.7 6 10 6c-.3 0-.5 0-.8.1L4 8.3V13h2V9.6l1.8-.7-1.6 8.1L11 18l1.3-5.6L14.5 14v6h2v-7.5l-2.1-2 .6-3A7.3 7.3 0 0 0 17 13z"/></svg>',
  stand: '<svg viewBox="0 0 24 24"><path d="M12 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM10 7h4a2 2 0 0 1 2 2v6h-2v8h-4v-8H8V9a2 2 0 0 1 2-2z"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.2 12.8-1.4 1.4L12 13.4l-2.8 2.8-1.4-1.4 2.8-2.8-2.8-2.8 1.4-1.4 2.8 2.8 2.8-2.8 1.4 1.4-2.8 2.8z"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="m12 2.8 2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  live: '<svg viewBox="0 0 24 24" width="12" height="12" style="fill:var(--good)"><circle cx="12" cy="12" r="5"/></svg>'
};
const PACE = {
  atStop: { t: 'Olet pysäkillä', c: 'var(--good)', i: ICON.stand },
  relaxed: { t: 'Ehdit kävellen', c: 'var(--good)', i: ICON.walk },
  leaveNow: { t: 'Lähde nyt', c: 'var(--accent)', i: ICON.walk },
  brisk: { t: 'Kävele reippaasti', c: 'var(--warn)', i: ICON.walk },
  run: { t: 'Juokse!', c: 'var(--hot)', i: ICON.run },
  missed: { t: 'Et ehdi', c: 'var(--bad)', i: ICON.x }
};

// ---------- state ----------
const S = {
  vehicles: new Map(), markers: new Map(), anim: new Map(),
  heading: new Map(), anchor: new Map(), speed: new Map(), sample: new Map(),
  stops: new Map(), stopList: [], routes: new Map(),
  offset: 0, lastUpdate: 0, online: true, gtfs: null,
  me: null, meMarker: null, favs: store.get('kulku.favs', []),
  dep: new Map(), shapes: new Map(),
  focus: null, follow: true, lineFilter: null, query: '',
  view: 'home', addStop: null, addLine: null,
  beacons: new Map(), bus3d: null,
  walk: new Map(), walkBusy: new Set(), weather: null,
  meHist: [], meSpeed: 0, meHeading: null,
  onboard: null, onboardDest: null, obManual: false, obScore: new Map(), obFar: 0, obWarned: null,
  forceHero: null, addWhen: 'auto',
  set: Object.assign({ bus3d: true, fx: true }, store.get('kulku.set', {}))
};
const saveSet = () => store.set('kulku.set', S.set);
const WF = () => S.weather?.walkFactor || 1;
const now = () => Date.now() / 1000 + S.offset;
const lineKey = l => String(l || '').toUpperCase();
function lineColor(l) { const r = S.routes.get(lineKey(l)); return vivid(r?.color); }
function lineFg(l) { return lum(lineColor(l).slice(1)) > .68 ? '#06121a' : '#fff'; }
const badge = (l, cls = '') => `<b class="lb ${cls}" style="--c:${lineColor(l)};--fg:${lineFg(l)}"><span>${esc(l)}</span></b>`;
const saveFavs = () => store.set('kulku.favs', S.favs);
const favKey = (line, stop, head) => `${lineKey(line)}|${stop}|${head || ''}`;
const findFav = (line, stop, head) => S.favs.find(f => favKey(f.line, f.stop, f.head) === favKey(line, stop, head));

// ---------- data ----------
// Every request gives up in time, so a bad connection can never freeze the app.
async function fetchT(url, opt = {}, ms = 12000) {
  const ac = new AbortController(), h = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(url, { ...opt, signal: ac.signal }); const text = await r.text(); return { ok: r.ok, status: r.status, json: () => JSON.parse(text) }; }
  finally { clearTimeout(h); }
}
async function getJSON(path, ms) {
  const r = await fetchT(API + path, { cache: 'no-store' }, ms);
  if (!r.ok) throw new Error(r.status);
  return r.json();
}

async function loadStatic() {
  const cached = store.get('kulku.static', null);
  if (cached) { applyStatic(cached); pollDepartures(); }
  for (let i = 0; i < 5; i++) {
    try {
      S.gtfs = (await getJSON('/gtfs/')).latest;
      if (cached?.v === S.gtfs) return; // timetable version unchanged: the saved stop list is current
      const [stops, routes] = await Promise.all([getJSON(`/gtfs/v0/${S.gtfs}/stops`, 45000), getJSON(`/gtfs/v0/${S.gtfs}/routes`, 45000)]);
      const slim = { v: S.gtfs,
        stops: Object.entries(stops).map(([k, s]) => [s.stop_code || k, s.stop_name, +s.stop_lon, +s.stop_lat]),
        routes: routes.map(r => [r.route_short_name, r.route_long_name || '', r.route_color || ''])
      };
      applyStatic(slim);
      store.set('kulku.static', slim);
      return;
    } catch { await new Promise(r => setTimeout(r, 3000 + i * 4000)); }
  }
}
function applyStatic(d) {
  S.stops = new Map(d.stops.map(([code, name, lon, lat]) => [code, { code, name, pos: [lon, lat] }]));
  S.stopList = [...S.stops.values()];
  S.routes = new Map(d.routes.map(([line, name, color]) => [lineKey(line), { line, name, color }]));
  for (const [id, m] of S.markers) styleMarker(id, m.el);
  renderBeacons();
  // Fresh stop data must not wipe out what someone is typing or the place they have scrolled to.
  if (S.view === 'home' && !S.query && document.activeElement?.id !== 'q') renderDynamic(true);
  else if (S.view === 'stop' || S.view === 'line') render();
}

function parseVehicle(id, v) {
  const lon = +v.longitude, lat = +v.latitude;
  return {
    id, line: v.publishedlinename || v.lineref || '?', dest: v.destinationname || '', origin: v.originname || '',
    monitored: !!v.monitored, pos: lon && lat ? [lon, lat] : null, delay: +v.delaysecs || 0,
    nextCode: v.next_stoppointref, nextName: v.next_stoppointname,
    nextT: v.next_expecteddeparturetime || v.next_expectedarrivaltime || null,
    atStop: !!v.vehicleatstop, congestion: !!v.incongestion, trip: v.__tripref || null, rec: +v.recordedattime || 0,
    onward: (v.onwardcalls || []).map(c => ({
      code: c.stoppointref, name: c.stoppointname || c.stoppointref,
      aimed: c.aimeddeparturetime || c.aimedarrivaltime, exp: c.expecteddeparturetime || c.expectedarrivaltime || c.aimeddeparturetime
    }))
  };
}

let vmBusy = false;
async function refreshVehicles() {
  if (vmBusy) return;
  vmBusy = true;
  try {
    const d = await getJSON('/siri/vm');
    if (d.servertime) { const o = d.servertime - Date.now() / 1000; S.offset = Math.abs(o) > 3 ? o : 0; }
    const raw = d.result && !Array.isArray(d.result.vehicles) ? d.result.vehicles : {};
    const fresh = new Map();
    for (const [id, v] of Object.entries(raw)) {
      try { const p = parseVehicle(id, v); if (p.pos && !(p.rec && now() - p.rec > STALE)) fresh.set(id, p); } catch {}
    }
    for (const [id, v] of fresh) track(v);
    S.vehicles = fresh;
    S.lastUpdate = Date.now(); S.online = true;
    syncMarkers();
    followFocus();
    detectOnboard();
    renderDynamic();
  } catch { S.online = false; } finally { vmBusy = false; }
}

function track(v) {
  const a = S.anchor.get(v.id);
  if (!a) S.anchor.set(v.id, v.pos);
  else if (dist(a, v.pos) > 8) { S.heading.set(v.id, bearing(a, v.pos)); S.anchor.set(v.id, v.pos); }
  const s = S.sample.get(v.id);
  if (s && v.rec > s.t) { const k = dist(s.p, v.pos) / (v.rec - s.t) * 3.6; if (k < 110) S.speed.set(v.id, k); S.sample.set(v.id, { p: v.pos, t: v.rec }); }
  else if (!s) S.sample.set(v.id, { p: v.pos, t: v.rec });
}
function headingOf(v) {
  if (S.heading.has(v.id)) return S.heading.get(v.id);
  const st = S.stops.get(v.nextCode);
  if (st && dist(v.pos, st.pos) > 15) return bearing(v.pos, st.pos);
  return null;
}

async function departures(code, maxAge = 12) {
  const c = S.dep.get(code);
  if (c && Date.now() - c.t < maxAge * 1000) return c.list;
  try {
    const d = await getJSON('/siri/sm/' + encodeURIComponent(code));
    const list = (d.result || []).map(r => ({
      id: r.__tripref || `${r.lineref}-${r.aimeddeparturetime}`, line: r.lineref, dest: r.destinationdisplay || '',
      veh: r.vehicleref || null, monitored: !!r.monitored,
      aimed: r.aimeddeparturetime || r.aimedarrivaltime, exp: r.expecteddeparturetime || r.expectedarrivaltime || r.aimeddeparturetime,
      delay: typeof r.delay === 'number' ? r.delay : (r.expecteddeparturetime || 0) - (r.aimeddeparturetime || 0)
    })).filter(x => x.exp).sort((a, b) => a.exp - b.exp);
    S.dep.set(code, { t: Date.now(), list });
    if (list.length < 4 || S.favs.some(f => f.stop === code && !list.some(v => favHit(f, v)))) loadNext(code);
    return list;
  } catch { return c?.list || []; }
}

const sameDest = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const favHit = (f, v) => lineKey(v.line) === lineKey(f.line) && (!f.head || sameDest(v.dest, f.head));
// The live feed only covers the next hour or so. For nights and rare lines, ask the timetable when each line leaves next.
S.next = new Map();
async function loadNext(code) {
  const c = S.next.get(code);
  if (c && Date.now() - c.t < (c.list.some(x => x.t < now()) ? 60000 : 10 * 60000)) return c.list;
  if (c?.busy || !hasRouting()) return c?.list || [];
  S.next.set(code, { t: Date.now(), list: c?.list || [], busy: true });
  let list = c?.list || [], failed = false;
  try {
    const d = S.dtKey ? await dtFetch(`${DT}/routing/v2/waltti/gtfs/v1`, { query: NEXT_Q, variables: { id: 'FOLI:' + code } }) : await dtFetch(PROXY, { op: 'next', stop: code });
    const best = new Map();
    for (const p of d.data?.stop?.stoptimesForPatterns || []) {
      const x = p.stoptimes?.[0], line = p.pattern?.route?.shortName; if (!x || !line) continue;
      const it = { line, dest: x.headsign || p.pattern.headsign || '', t: x.serviceDay + x.scheduledDeparture }, k = lineKey(line) + '|' + it.dest.toLowerCase();
      if (!best.has(k) || best.get(k).t > it.t) best.set(k, it);
    }
    list = [...best.values()].sort((a, b) => a.t - b.t);
  } catch { failed = true; }
  S.next.set(code, { t: Date.now() - (failed ? 9.5 * 60000 : 0), list }); // after a failure, try again in half a minute
  renderDynamic();
  return list;
}
const nextList = code => (S.next.get(code)?.list || []).filter(x => x.t > now() - 30);
const nextWait = code => S.next.get(code)?.busy ? 'Haetaan seuraavaa lähtöä…' : 'Ei lähtöjä lähiaikoina.';

async function shapeFor(trip) {
  if (!trip) return [];
  if (S.shapes.has(trip)) return S.shapes.get(trip);
  try {
    if (!S.gtfs) S.gtfs = (await getJSON('/gtfs/')).latest;
    const t = await getJSON(`/gtfs/v0/${S.gtfs}/trips/trip/${encodeURIComponent(trip)}`);
    const sid = t?.[0]?.shape_id; if (!sid) return [];
    const pts = await getJSON(`/gtfs/v0/${S.gtfs}/shapes/${encodeURIComponent(sid)}`);
    const line = [];
    for (const p of pts) { const c = [+p.lon, +p.lat]; if (!line.length || dist(line[line.length - 1], c) > 4) line.push(c); }
    S.shapes.set(trip, line);
    return line;
  } catch { return []; }
}

// ---------- walking + when to leave ----------
// Walking time along real streets (OSRM foot routing on OpenStreetMap), cached per stop.
function walkTo(stop) {
  if (!S.me || !stop) return null;
  const c = S.walk.get(stop.code);
  const fresh = c && dist(c.from, S.me) < 30 && Date.now() - c.t < 300000;
  if (!fresh) fetchWalk(stop);
  if (c && (fresh || (c.routed && dist(c.from, S.me) < 150))) return { ...c, seconds: c.sec * WF() };
  const meters = dist(S.me, stop.pos) * 1.3;
  return { meters, sec: meters / WALK, seconds: meters / WALK * WF(), routed: false, line: null };
}
async function fetchWalk(stop) {
  if (S.walkBusy.has(stop.code) || S.walkBusy.size > 3) return;
  const from = S.me;
  if (dist(from, stop.pos) > 6000) return;
  S.walkBusy.add(stop.code);
  try {
    const u = `https://routing.openstreetmap.de/routed-foot/route/v1/driving/${from[0].toFixed(6)},${from[1].toFixed(6)};${stop.pos[0]},${stop.pos[1]}?overview=full&geometries=geojson`;
    const r = await fetchT(u), d = r.json(), rt = d.routes?.[0];
    if (!rt) throw new Error('no route');
    S.walk.set(stop.code, { from, t: Date.now(), meters: rt.distance, sec: Math.max(rt.duration, rt.distance / WALK), routed: true, line: rt.geometry.coordinates });
  } catch {
    const meters = dist(from, stop.pos) * 1.3;
    S.walk.set(stop.code, { from, t: Date.now(), meters, sec: meters / WALK, routed: false, line: null });
  } finally {
    S.walkBusy.delete(stop.code);
    renderDynamic(); updateWalkLine();
  }
}
function walkTarget() {
  if (S.focus?.type === 'stop') return S.stops.get(S.focus.id);
  if (S.view === 'home' && !S.onboard) { const h = heroFav(); return h ? S.stops.get(h.stop) : null; }
  return null;
}
function updateWalkLine() {
  const src = map?.getSource('walk'); if (!src) return;
  const st = walkTarget(), w = st && S.me ? S.walk.get(st.code) : null;
  let coords = [];
  if (st && S.me && dist(S.me, st.pos) < 4000) coords = w?.line ? [S.me, ...w.line, st.pos] : [S.me, st.pos];
  src.setData({ type: 'FeatureCollection', features: coords.length > 1 ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: coords } }] : [] });
}
function plan(visit, walk, buffer = 1) {
  const t = now(), until = visit.exp - t;
  if (!walk) return { visit, walk: null, pace: null, until, untilLeave: until, leaveAt: visit.exp };
  const leaveAt = visit.exp - walk.seconds - buffer * 60, untilLeave = leaveAt - t;
  let pace;
  if (walk.meters < 45) pace = until > -20 ? 'atStop' : 'missed';
  else if (untilLeave > 60) pace = 'relaxed';
  else if (until >= walk.seconds) pace = 'leaveNow';
  else if (until >= walk.meters / BRISK * WF()) pace = 'brisk';
  else if (until >= walk.meters / RUN * WF()) pace = 'run';
  else pace = 'missed';
  return { visit, walk, pace, until, untilLeave, leaveAt };
}
function nearestStops(n) {
  if (!S.me) return [];
  const k = Math.cos(rad(S.me[1]));
  return S.stopList.map(s => [s, ((s.pos[0] - S.me[0]) * k) ** 2 + (s.pos[1] - S.me[1]) ** 2])
    .sort((a, b) => a[1] - b[1]).slice(0, n).map(x => x[0]);
}

// ---------- map ----------
let map;
async function pickStyle() {
  for (const s of ['dark', 'fiord', 'liberty']) {
    const url = `https://tiles.openfreemap.org/styles/${s}`;
    try { const r = await fetchT(url, {}, 8000); if (r.ok) return url; } catch {}
  }
  return 'https://tiles.openfreemap.org/styles/liberty';
}

async function initMap() {
  const saved = store.get('kulku.cam', null);
  map = new maplibregl.Map({
    container: 'map', style: await pickStyle(),
    center: saved?.c || TURKU, zoom: saved?.z || 13.4, pitch: 60, bearing: saved?.b ?? -15,
    maxPitch: 78, attributionControl: { compact: true }, fadeDuration: 0
  });
  map.on('style.load', decorateStyle);
  map.on('rotate', () => document.documentElement.style.setProperty('--mb', map.getBearing()));
  map.on('rotate', () => { $('#compass').style.transform = `rotate(${-map.getBearing()}deg)`; });
  for (const ev of ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart']) {
    map.on(ev, e => { if (e.originalEvent && S.follow && S.focus?.type === 'vehicle') { S.follow = false; renderDynamic(); } });
  }
  map.on('moveend', () => store.set('kulku.cam', { c: map.getCenter().toArray(), z: map.getZoom(), b: map.getBearing() }));
}

function decorateStyle() {
  const style = map.getStyle();
  const vec = Object.entries(style.sources).find(([, s]) => s.type === 'vector')?.[0];
  // Labels that sit above every road and area layer; buildings and our lines go right under them,
  // so streets never paint across roofs.
  const lastGround = style.layers.reduce((n, l, i) => l.type !== 'symbol' ? i : n, -1);
  const firstSymbol = style.layers.slice(lastGround + 1).find(l => l.type === 'symbol')?.id;
  // Calm the base map: dark ground, muted labels.
  for (const l of style.layers) {
    if (l.type === 'background') map.setPaintProperty(l.id, 'background-color', '#070a12');
    if (/water/.test(l.id) && l.type === 'fill') map.setPaintProperty(l.id, 'fill-color', '#0a1424');
    if (l.type === 'fill-extrusion') map.setLayoutProperty(l.id, 'visibility', 'none');
    if (l.type === 'fill' && /building/.test(l.id)) map.setLayoutProperty(l.id, 'visibility', 'none');
    if (l.type === 'symbol' && /poi/.test(l.id)) map.setLayoutProperty(l.id, 'visibility', 'none');
  }
  if (vec) addBuildings(map, vec, firstSymbol, sunDay());
  if (!map.getSource('route')) {
    map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, lineMetrics: true });
    map.addLayer({ id: 'route-glow', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#5cdcff', 'line-width': 16, 'line-blur': 10, 'line-opacity': .45 } }, firstSymbol);
    map.addLayer({ id: 'route-core', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#5cdcff', 'line-width': 4.5 } }, firstSymbol);
  }
  if (!map.getSource('walk')) {
    map.addSource('walk', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'walk-glow', type: 'line', source: 'walk', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#7fe3ff', 'line-width': 12, 'line-blur': 8, 'line-opacity': .35 } }, firstSymbol);
    map.addLayer({ id: 'walk-dots', type: 'line', source: 'walk', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 5, 'line-dasharray': [0.1, 1.8] } }, firstSymbol);
  }
  if (!map.getSource('trip')) {
    map.addSource('trip', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'trip-glow', type: 'line', source: 'trip', filter: ['!', ['get', 'walk']], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'c'], 'line-width': 16, 'line-blur': 10, 'line-opacity': .45 } }, firstSymbol);
    map.addLayer({ id: 'trip-ride', type: 'line', source: 'trip', filter: ['!', ['get', 'walk']], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'c'], 'line-width': 5 } }, firstSymbol);
    map.addLayer({ id: 'trip-walk', type: 'line', source: 'trip', filter: ['get', 'walk'], layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 5, 'line-dasharray': [0.1, 1.8] } }, firstSymbol);
  }
  setBus3D(S.set.bus3d);
  applySat();
  applySun(map, S.weather);
  updateWalkLine();
  if (S.route) setRoute(S.route.coords, S.route.color);
  drawTrip();
}

function applySat() {
  if (!map?.getLayer('k-buildings')) return;
  const on = !!S.sat;
  if (on && !map.getSource('orto')) map.addSource('orto', { type: 'raster', tiles: [ORTO], tileSize: 256, minzoom: 5, maxzoom: 16,
    bounds: [18, 58.5, 33, 71], attribution: 'Ilmakuva © <a href="https://www.maanmittauslaitos.fi/">Maanmittauslaitos</a>' });
  // The photo sits under our route lines and labels; the drawn 3D blocks would hide the real roofs, so they rest.
  if (on && !map.getLayer('k-sat')) map.addLayer({ id: 'k-sat', type: 'raster', source: 'orto',
    paint: { 'raster-brightness-max': .86, 'raster-saturation': -.12, 'raster-contrast': .05, 'raster-fade-duration': 150 } }, 'k-buildings');
  if (map.getLayer('k-sat')) map.setLayoutProperty('k-sat', 'visibility', on ? 'visible' : 'none');
  for (const id of ['k-buildings', 'k-walls', 'k-roofs', 'k-roofs3d']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'none' : 'visible');
  $('#btnSat')?.classList.toggle('on', on);
}

// ---------- 3D buses ----------
function setBus3D(on) {
  if (!map) return;
  const has = !!map.getLayer('k-bus3d');
  if (on && !has) {
    try { map.addLayer(createBusLayer(maplibregl, TURKU, busesFor3D)); } catch (e) { console.error(e); on = false; }
  } else if (!on && has) map.removeLayer('k-bus3d');
  document.body.classList.toggle('b3d', !!on);
}
function markerLook(v) {
  const sel = S.focus?.type === 'vehicle' && S.focus.id === v.id;
  const fl = S.lineFilter, focusLine = S.focus?.type === 'vehicle' ? S.vehicles.get(S.focus.id)?.line : null;
  const dim = !sel && ((fl && lineKey(v.line) !== lineKey(fl)) || (focusLine && lineKey(v.line) !== lineKey(focusLine)));
  return { sel, dim: !!dim };
}
function busesFor3D() {
  const out = [];
  for (const [id, m] of S.markers) {
    const v = S.vehicles.get(id); if (!v) continue;
    const { sel, dim } = markerLook(v);
    out.push({ id, pos: m.cur, heading: headingOf(v), color: lineColor(v.line), selected: sel, dim });
  }
  return out;
}

function setRoute(coords, color) {
  S.route = { coords, color }; // kept, so a route chosen before the map is ready still gets drawn
  const src = map?.getSource('route'); if (!src) return;
  src.setData({ type: 'FeatureCollection', features: coords.length > 1 ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: coords } }] : [] });
  if (color) { map.setPaintProperty('route-glow', 'line-color', color); map.setPaintProperty('route-core', 'line-color', color); }
}

function makeMarkerEl(id) {
  const el = document.createElement('div');
  el.className = 'bus';
  el.innerHTML = '<div class="sh"></div><div class="cone"></div><div class="orb"><span></span></div><div class="late"></div>';
  el.addEventListener('click', e => { e.stopPropagation(); selectVehicle(id); });
  return el;
}
function styleMarker(id, el) {
  const v = S.vehicles.get(id); if (!v) return;
  const c = lineColor(v.line);
  el.style.setProperty('--c', c);
  el.style.setProperty('--fg', lineFg(v.line));
  const span = el.querySelector('.orb span');
  if (span.textContent !== v.line) { span.textContent = v.line; span.className = v.line.length > 2 ? 'w' : ''; }
  const h = headingOf(v);
  el.classList.toggle('nohead', h == null);
  if (h != null) el.style.setProperty('--h', h.toFixed(1));
  el.classList.toggle('isLate', v.delay >= 180);
  const { sel, dim } = markerLook(v);
  map?.triggerRepaint();
  el.classList.toggle('sel', sel);
  el.classList.toggle('mine', S.onboard === id);
  el.classList.toggle('dim', dim);
  el.classList.toggle('ghosted', !dim && !v.monitored);
}

function syncMarkers() {
  if (!map) return;
  const t = performance.now(), bb = map.getBounds(), w = (bb.getEast() - bb.getWest()) * .2, n = (bb.getNorth() - bb.getSouth()) * .2;
  const near = p => p[0] > bb.getWest() - w && p[0] < bb.getEast() + w && p[1] > bb.getSouth() - n && p[1] < bb.getNorth() + n;
  for (const [id, v] of S.vehicles) {
    let m = S.markers.get(id);
    if (!m) {
      const el = makeMarkerEl(id);
      const mk = new maplibregl.Marker({ element: el, anchor: 'center', pitchAlignment: 'viewport', rotationAlignment: 'viewport' })
        .setLngLat(v.pos).addTo(map);
      m = { mk, el, cur: v.pos };
      S.markers.set(id, m);
    } else if (dist(m.cur, v.pos) > .5) {
      // Glide only the buses you can see; the rest just move. Saves a lot of battery.
      if (near(m.cur) || near(v.pos)) S.anim.set(id, { from: m.cur, to: v.pos, t0: t, dur: 3600 });
      else { S.anim.delete(id); m.cur = v.pos; m.mk.setLngLat(v.pos); }
    }
    styleMarker(id, m.el);
  }
  for (const [id, m] of S.markers) if (!S.vehicles.has(id)) { m.mk.remove(); S.markers.delete(id); S.anim.delete(id); }
  if (!animating && S.anim.size) { animating = true; requestAnimationFrame(animate); }
}
let animating = false, lastFrame = 0;
function animate(t) {
  // 30 frames a second is smooth enough for a slow glide; full speed only while the camera rides along.
  if (t - lastFrame < 30 && !(S.focus?.type === 'vehicle' && S.follow)) { requestAnimationFrame(animate); return; }
  lastFrame = t;
  for (const [id, a] of S.anim) {
    const m = S.markers.get(id); if (!m) { S.anim.delete(id); continue; }
    const k = clamp((t - a.t0) / a.dur, 0, 1), e = k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    m.cur = [a.from[0] + (a.to[0] - a.from[0]) * e, a.from[1] + (a.to[1] - a.from[1]) * e];
    m.mk.setLngLat(m.cur);
    if (k >= 1) S.anim.delete(id);
  }
  if (S.set.bus3d) map?.triggerRepaint();
  if (S.anim.size) requestAnimationFrame(animate); else animating = false;
}

function renderBeacons() {
  if (!map) return;
  const want = new Set(S.favs.map(f => f.stop));
  if (S.focus?.type === 'stop') want.add(S.focus.id);
  for (const [code, b] of S.beacons) if (!want.has(code)) { b.remove(); S.beacons.delete(code); }
  for (const code of want) {
    const st = S.stops.get(code); if (!st) continue;
    let b = S.beacons.get(code);
    if (!b) {
      const el = document.createElement('div');
      el.className = 'beacon';
      el.innerHTML = `<div class="tag">${ICON.bus.replace('<svg', '<svg width="11" height="11" style="fill:#fff"')}<span></span></div><div class="pole"></div><div class="foot"></div>`;
      el.querySelector('span').textContent = st.name;
      el.addEventListener('click', e => { e.stopPropagation(); selectStop(code); });
      b = new maplibregl.Marker({ element: el, anchor: 'bottom', pitchAlignment: 'viewport', rotationAlignment: 'viewport' }).setLngLat(st.pos).addTo(map);
      S.beacons.set(code, b);
    }
    b.getElement().classList.toggle('hl', S.focus?.type === 'stop' && S.focus.id === code);
  }
}

function sheetPadding() { return { top: 60, bottom: Math.round(sheetVisible() + 20), left: 20, right: 20 }; }

function followFocus(first) {
  if (S.focus?.type !== 'vehicle' || !S.follow || !map) return;
  const v = S.vehicles.get(S.focus.id); if (!v) return;
  const h = headingOf(v);
  map.easeTo({
    center: v.pos, bearing: h ?? map.getBearing(), pitch: 64,
    zoom: first ? Math.max(map.getZoom(), 15.6) : map.getZoom(),
    padding: sheetPadding(), duration: first ? 1200 : 3400, easing: x => x
  });
}

// ---------- GPS ----------
function startGPS() {
  if (!navigator.geolocation) return;
  if (S.watch != null) navigator.geolocation.clearWatch(S.watch);
  S.watch = navigator.geolocation.watchPosition(p => {
    if (p.coords.accuracy > 200) return;
    const first = !S.me;
    S.me = [p.coords.longitude, p.coords.latitude];
    const tNow = Date.now();
    S.meHist.push({ p: S.me, t: tNow }); while (S.meHist.length > 8) S.meHist.shift();
    const old = S.meHist.find(x => tNow - x.t < 20000 && dist(x.p, S.me) > 15);
    if (old) S.meHeading = bearing(old.p, S.me);
    const prev = S.meHist[S.meHist.length - 2];
    S.meSpeed = p.coords.speed != null && p.coords.speed >= 0 ? p.coords.speed
      : prev && tNow > prev.t ? dist(prev.p, S.me) / ((tNow - prev.t) / 1000) : 0;
    updateWalkLine();
    S.gpsDenied = false;
    showMe(first);
    if (first) { renderDynamic(true); pollDepartures(); loadLastBus(); } else renderDynamic();
  }, err => { if (err.code === 1) { S.gpsDenied = true; renderDynamic(); } },
  { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}

function showMe(center) {
  if (!map || !S.me) return;
  if (!S.meMarker) {
    const el = document.createElement('div'); el.className = 'me';
    S.meMarker = new maplibregl.Marker({ element: el }).setLngLat(S.me).addTo(map);
  } else S.meMarker.setLngLat(S.me);
  if (center && !S.focus && S.view === 'home' && !S.lineFilter && dist(S.me, TURKU) < 40000) map.easeTo({ center: S.me, zoom: 15, pitch: 60, padding: sheetPadding(), duration: 1400 });
}

// ---------- bottom sheet ----------
const sheet = $('#sheet'), body = $('#sheetBody');
const snaps = () => { const H = sheet.offsetHeight; return [Math.min(190, H), Math.round(innerHeight * .5), H]; };
let snapIdx = 1;
function sheetVisible() { return snaps()[snapIdx]; }
function setSnap(i, anim = true) {
  snapIdx = clamp(i, 0, 2);
  sheet.classList.toggle('anim', anim);
  sheet.style.transform = `translateY(${sheet.offsetHeight - snaps()[snapIdx]}px)`;
}
(function dragSheet() {
  let y0 = 0, t0 = 0, start = 0, dragging = false;
  const down = e => {
    if (e.target.closest('button,input,a')) return;
    dragging = true; y0 = e.clientY; t0 = performance.now();
    start = sheet.offsetHeight - snaps()[snapIdx];
    sheet.classList.remove('anim');
    if (e.currentTarget === $('#grab')) e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = e => {
    if (!dragging) return;
    const y = clamp(start + e.clientY - y0, 0, sheet.offsetHeight - 120);
    sheet.style.transform = `translateY(${y}px)`;
  };
  const up = e => {
    if (!dragging) return; dragging = false;
    const dy = e.clientY - y0, v = dy / Math.max(1, performance.now() - t0);
    const visible = sheet.offsetHeight - clamp(start + dy, 0, sheet.offsetHeight);
    let i = snaps().map((s, k) => [Math.abs(s - visible), k]).sort((a, b) => a[0] - b[0])[0][1];
    if (Math.abs(v) > .6) i = clamp(snapIdx + (v > 0 ? -1 : 1), 0, 2);
    setSnap(i);
  };
  for (const el of [$('#grab')]) {
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }
  body.addEventListener('pointerdown', e => { if (e.target.closest('.hdr') && !e.target.closest('button,input,a')) { down(e); body.setPointerCapture?.(e.pointerId); } });
  body.addEventListener('pointermove', move);
  body.addEventListener('pointerup', up);
  body.addEventListener('pointercancel', up);
  addEventListener('resize', () => setSnap(snapIdx, false));
})();

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2200);
}

// ---------- selection ----------
async function selectVehicle(id) {
  const v = S.vehicles.get(id); if (!v) return;
  S.focus = { type: 'vehicle', id }; S.follow = true; S.view = 'vehicle';
  if (snapIdx === 2) setSnap(1);
  setRoute([]);
  for (const [vid, m] of S.markers) styleMarker(vid, m.el);
  renderBeacons(); render(); followFocus(true);
  const shape = await shapeFor(v.trip);
  if (S.focus?.id === id) setRoute(shape, lineColor(v.line));
}
function selectStop(code) {
  const st = S.stops.get(code); if (!st) return;
  S.focus = { type: 'stop', id: code }; S.view = 'stop';
  if (snapIdx === 2) setSnap(1);
  setRoute([]);
  for (const [vid, m] of S.markers) styleMarker(vid, m.el);
  renderBeacons(); render();
  map?.easeTo({ center: st.pos, zoom: Math.max(map.getZoom(), 16), pitch: 60, padding: sheetPadding(), duration: 1100 });
  departures(code, 5).then(() => { renderDynamic(); return loadNext(code); }).then(() => renderDynamic());
}
function closeFocus() {
  S.focus = null; S.view = S.lineFilter ? 'line' : 'home'; setRoute([]);
  for (const [vid, m] of S.markers) styleMarker(vid, m.el);
  renderBeacons(); render();
}

// ---------- rendering ----------
function render() {
  S.bus3d?.dispose(); S.bus3d = null;
  if (S.view === 'vehicle') renderVehicle();
  else if (S.view === 'stop') renderStop();
  else if (S.view === 'line') renderLine();
  else if (S.view === 'add1') renderAddStop();
  else if (S.view === 'add2') renderAddLine();
  else if (S.view === 'add3') renderAddConfig();
  else if (S.view === 'settings') renderSettings();
  else if (S.view === 'trip') renderTrip();
  else renderHome();
  body.scrollTop = 0;
  updateWalkLine();
}
// Live parts of the sheet are redrawn every second. Never swap them while a finger is down
// (iOS drops the tap if the element under it is replaced), and only touch the DOM when the text changed.
let pressing = 0;
addEventListener('pointerdown', () => { pressing = Date.now(); }, true);
addEventListener('pointerup', () => { setTimeout(() => { pressing = 0; }, 400); }, true);
addEventListener('pointercancel', () => { pressing = 0; }, true);
function put(el, html) { if (el && el._h !== html) { el.innerHTML = html; el._h = html; } }
function renderDynamic(force) {
  if (pressing && Date.now() - pressing < 1500 && !force) return;
  if (S.view === 'home') { if (!S.query) put($('#homeDyn'), homeDyn()); put($('#status'), statusHTML()); }
  else if (S.view === 'vehicle') put($('#vDyn'), vehicleDyn());
  else if (S.view === 'stop') put($('#sDyn'), stopDyn());
  else if (S.view === 'line') put($('#lDyn'), lineDyn());
  else if (S.view === 'trip') put($('#tDyn'), tripDyn());
}

function statusHTML() {
  if (!S.lastUpdate && S.online) return '<i class="dot"></i>Yhdistetään…';
  if (!S.online) return '<i class="dot off"></i>Ei yhteyttä · yritetään uudelleen';
  const n = [...S.vehicles.values()].filter(v => v.monitored).length;
  const wx = S.weather ? ` · ${weatherLabel(S.weather)}` : '';
  return `<i class="dot"></i>Live · ${n} bussia${wx}`;
}

function renderHome() {
  body.innerHTML = `
    <div class="hdr"><div class="t"><div class="brand">Mis ny?</div><div class="status" id="status">${statusHTML()}</div></div>
      <button class="cbtn" data-act="settings" aria-label="Asetukset"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg></button>
      <button class="cbtn" data-act="add" aria-label="Lisää oma bussi">+</button></div>
    <label class="search">${ICON.search}<input id="q" type="search" placeholder="Hae linjaa tai pysäkkiä" autocomplete="off" value="${esc(S.query)}"></label>
    <div id="homeDyn">${S.query ? searchHTML(S.query) : homeDyn()}</div>`;
  $('#q').addEventListener('input', e => {
    S.query = e.target.value.trim();
    $('#homeDyn').innerHTML = S.query ? searchHTML(S.query) : homeDyn();
  });
}

function homeDyn() {
  let h = '';
  if (S.lineFilter) h += `<div class="card chipbar" style="--tint:${lineColor(S.lineFilter)};margin-top:12px">${badge(S.lineFilter, 's')}
    <span class="grow small b">Kartalla vain linja ${esc(S.lineFilter)}</span><button class="ghost" data-act="clearfilter">Näytä kaikki</button></div>`;
  // Your own bus comes first: it is what you open the app for.
  const head = S.onboard ? onboardCard() : lastBusCard();
  let own = '', rest = '';
  if (S.favs.length) {
    const ranked = rankedFavs(), hero = heroFav(), hi = S.favs.indexOf(hero);
    own = favCard(hero, hi);
    rest = ranked.filter(x => x.i !== hi).map(x => favMini(x.f, x.i)).join('');
  }
  h = head + h + own;
  h += `<div class="card tap where" data-act="trip"><span class="ic">${ICON.search}</span><div class="grow"><div class="b">Minne olet menossa?</div>
    <div class="small muted">Bussi, vaihdot ja perilläoloaika</div></div><span class="chev">›</span></div>`;
  if (S.places.length) h += `<div class="chips" style="margin:-4px 0 6px">${S.places.slice(0, 6).map((p, i) => `<button class="chip pl" data-act="tplace" data-i="${i}">${ICON.star}<span>${esc(p.label || p.name)}</span></button>`).join('')}</div>`;
  if (rest) h += '<div class="sec">Muut omat bussit</div>' + rest;
  if (!S.favs.length) h += `<div class="card tap empty" data-act="add"><div class="ic">★</div><div><div class="b">Lisää oma bussisi</div>
      <div class="small muted">Valitse pysäkki ja linja. Sovellus kertoo, milloin lähteä ja ehditkö kävellen.</div></div></div>`;
  if (S.me) {
    h += '<div class="sec">Lähellä sinua</div>';
    const near = nearestStops(4);
    h += near.length ? near.map(nearCard).join('') : '<div class="small muted">Ladataan pysäkkejä…</div>';
  } else if (S.gpsDenied) {
    h += `<div class="card small" style="--tint:var(--warn);margin-top:14px">Salli sijainti (Asetukset → Tietosuoja → Sijaintipalvelut → Safari), niin näet kävelyajan ja milloin lähteä.</div>`;
  }
  const live = liveLines();
  if (live.length) h += `<div class="sec">Linjat liikkeellä</div><div class="chips" style="margin-top:0;padding-bottom:4px">${live.map(([l, n]) =>
    `<button class="chip" data-act="line" data-line="${esc(l)}">${badge(l, 's')}<span class="muted">${n}</span></button>`).join('')}</div>`;
  return h;
}

function ring(progress, color, big, unit) {
  const r = 36, C = 2 * Math.PI * r, p = clamp(progress, .02, 1);
  return `<div class="ring" style="--pc:${color}"><svg viewBox="0 0 80 80"><circle class="bgc" cx="40" cy="40" r="${r}" fill="none" stroke-width="7"/>
    <circle class="fg" cx="40" cy="40" r="${r}" fill="none" stroke-width="7" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - p)}"/></svg>
    <div class="c"><div class="big ${big.length > 2 ? 'w' : ''}">${esc(big)}</div>${unit ? `<div class="u">${unit}</div>` : ''}</div></div>`;
}

function favCard(f, idx) {
  const dep = S.dep.get(f.stop)?.list;
  const stop = S.stops.get(f.stop), w = walkTo(stop), t = now();
  const visits = (dep || []).filter(v => favHit(f, v) && v.exp - t > -60).slice(0, 4);
  const plans = visits.map(v => plan(v, w, f.buffer ?? 1));
  const p = plans.find(x => x.pace !== 'missed' && x.until > -30);
  const missed = plans[0]?.pace === 'missed' ? plans[0] : null;
  const next = p ? plans.find(x => x.visit.exp > p.visit.exp) : null;
  const pc = p?.pace ? PACE[p.pace].c : lineColor(f.line);
  let h = `<div class="card fav tap" style="--tint:${pc}" data-act="fav" data-i="${idx}">
    <div class="row">${badge(f.line)}<div class="grow">${f.label ? `<div class="label">${esc(f.label)}</div>` : ''}
      <div class="stopn">${esc(f.name)}</div>${f.head ? `<div class="small muted">→ ${esc(f.head)}</div>` : ''}</div>
      ${S.confirmDel === idx ? `<button class="cbtn" data-act="delfav" data-i="${idx}" style="width:70px;border-radius:18px;font-size:12px;font-weight:700;color:var(--bad)">Poista?</button>`
        : `<button class="cbtn" data-act="delfav" data-i="${idx}" aria-label="Poista suosikki">${ICON.close}</button>`}</div>`;
  h += alertsHTML(alertsFor(f.line, [{ code: f.stop, name: f.name }]));
  if (!p) {
    const nx = dep && nextList(f.stop).find(x => favHit(f, x));
    h += nx ? `<div class="main" style="margin-bottom:2px"><div class="grow"><div class="small muted">Seuraava lähtö</div>
        <div class="b" style="font-size:22px">${fmtWhen(nx.t)}</div>${w ? `<div class="small muted">Lähde klo ${fmtClock(nx.t - w.seconds - (f.buffer ?? 1) * 60)} · ${fmtDur(w.seconds)} kävelyä</div>` : ''}</div>
        <div class="b num muted">${fmtDur(nx.t - t)}</div></div></div>`
      : `<div class="small muted" style="margin-top:12px">${dep ? nextWait(f.stop) : 'Haetaan lähtöjä…'}</div></div>`;
    return h;
  }
  let big, unit = 'min', cap;
  if (p.pace === 'relaxed') { big = String(mins(p.untilLeave)); cap = `Lähde klo ${fmtClock(p.leaveAt)}`; }
  else if (p.pace === 'leaveNow') { big = 'NYT'; unit = ''; cap = 'Lähde nyt'; }
  else if (p.pace === 'atStop') { big = String(mins(p.until)); cap = 'Bussi tulee pysäkille'; }
  else { big = String(mins(p.until)); cap = 'Bussi lähtee'; }
  const remaining = p.pace === 'relaxed' ? p.untilLeave : p.until;
  const live = p.visit.veh && S.vehicles.has(p.visit.veh);
  h += `<div class="main">${ring(remaining / 900, pc, big, unit)}<div class="grow"><div class="small muted">${cap}</div>
      ${p.pace ? `<div class="verdict" style="--pc:${pc}">${PACE[p.pace].i}${PACE[p.pace].t}</div>` : '<div class="muted b">Sijainti ei käytössä</div>'}</div></div>
    <div class="facts"><span class="f b">${ICON.bus}${fmtClock(p.visit.exp)}</span>
      <span class="pill" style="--pc:${delayColor(p.visit.delay)}"><i></i>${fmtDelay(p.visit.delay)}</span>
      ${w ? `<span class="f muted">${ICON.walk}${fmtDur(w.seconds)} · ${fmtDist(w.meters)}</span>` : ''}</div>
    <div class="next">${next ? `<span>Seuraava ${fmtClock(next.visit.exp)}</span>` : ''}${missed ? `<span>· ${fmtClock(missed.visit.exp)} menee ohi</span>` : ''}
      ${live ? '<span class="go">Näytä kartalla ›</span>' : ''}</div></div>`;
  return h;
}

function nearCard(st) {
  const w = walkTo(st), list = S.dep.get(st.code)?.list, t = now();
  const up = (list || []).filter(v => v.exp > t).slice(0, 5);
  return `<div class="card tap" data-act="stop" data-code="${esc(st.code)}" style="padding:14px">
    <div class="row"><div class="grow"><div class="b">${esc(st.name)}</div>
    ${w ? `<div class="tiny muted">${fmtDur(w.seconds)} kävelyä · ${fmtDist(w.meters)}</div>` : ''}</div><span class="chev">›</span></div>
    <div class="chips">${list ? (up.length ? up.map(v => `<span class="chip">${badge(v.line, 's')}<span style="color:${v.delay >= 120 ? 'var(--hot)' : '#fff'}">${fmtDur(v.exp - t)}</span></span>`).join('')
      : nearNext(st.code)) : '<span class="tiny muted">Haetaan…</span>'}</div></div>`;
}

function nearNext(code) {
  const n = nextList(code).slice(0, 3);
  return n.length ? n.map(x => `<span class="chip">${badge(x.line, 's')}<span class="muted">${fmtWhen(x.t).replace('klo ', '')}</span></span>`).join('') : `<span class="tiny muted">${nextWait(code)}</span>`;
}
function searchHTML(q) {
  const ql = q.toLowerCase();
  const lines = [...S.routes.values()].filter(r => r.line.toLowerCase().startsWith(ql) || r.name.toLowerCase().includes(ql))
    .sort((a, b) => (b.line.toLowerCase() === ql) - (a.line.toLowerCase() === ql) || a.line.localeCompare(b.line, 'fi', { numeric: true })).slice(0, 8);
  const stops = searchStops(q, 25);
  let h = '';
  if (lines.length) h += '<div class="sec">Linjat</div>' + lines.map(r => {
    const n = [...S.vehicles.values()].filter(v => lineKey(v.line) === lineKey(r.line)).length;
    return `<div class="li" data-act="line" data-line="${esc(r.line)}">${badge(r.line)}<div class="grow small">${esc(r.name)}</div><span class="tiny muted">${n} liikkeellä</span></div>`;
  }).join('');
  if (stops.length) h += '<div class="sec">Pysäkit</div>' + stops.map(s => stopLi(s, 'stop')).join('');
  if (!h) h = `<div class="small muted" style="margin-top:16px">${S.stopList.length ? `Ei tuloksia haulle "${esc(q)}"` : 'Ladataan pysäkkejä…'}</div>`;
  return h;
}
function searchStops(q, n) {
  const ql = q.toLowerCase();
  const exact = S.stopList.filter(s => s.code.toLowerCase() === ql);
  const named = S.stopList.filter(s => s.name.toLowerCase().includes(ql))
    .sort((a, b) => (b.name.toLowerCase().startsWith(ql) - a.name.toLowerCase().startsWith(ql)) || a.name.localeCompare(b.name, 'fi'));
  return [...exact, ...named].slice(0, n);
}
function stopLi(s, act) {
  const d = S.me ? fmtDist(dist(S.me, s.pos)) : '';
  return `<div class="li" data-act="${act}" data-code="${esc(s.code)}"><span class="ico">${ICON.bus}</span>
    <div class="grow"><div class="b small">${esc(s.name)}</div><div class="tiny muted">Pysäkki ${esc(s.code)}</div></div>
    <span class="tiny muted">${d}</span><span class="chev">›</span></div>`;
}

// Vehicle view
function renderVehicle() {
  const v = S.vehicles.get(S.focus.id);
  if (!v) { body.innerHTML = `<div class="hdr"><div class="t b">Bussi ei ole enää linjalla</div><button class="cbtn" data-act="close">${ICON.close}</button></div>`; return; }
  const c = lineColor(v.line);
  body.innerHTML = `
    <div class="hdr vhdr">${badge(v.line, 'l')}<div class="t"><h2>${esc(v.dest)}</h2>${v.origin ? `<div class="small muted">Lähtöpaikka ${esc(v.origin)}</div>` : ''}</div>
      <button class="cbtn" data-act="close" aria-label="Sulje">${ICON.close}</button></div>
    <div id="bus3d" style="--c:${c}"></div>
    <div id="vDyn">${vehicleDyn()}</div>`;
  S.bus3d = mountBus3D($('#bus3d'), { color: c, line: v.line, dest: v.dest });
}
function vehicleDyn() {
  const v = S.vehicles.get(S.focus?.id);
  if (!v) return '<div class="card small muted">Bussi ei ole enää linjalla.</div>';
  const c = lineColor(v.line), sp = S.speed.get(v.id);
  const state = !v.monitored ? 'Ei seurannassa' : v.congestion ? 'Ruuhkaa' : v.atStop ? 'Pysäkillä' : 'Ajossa';
  let h = `<div class="stats">
    <div class="stat"><div class="k">Aikataulu</div><div class="v" style="color:${delayColor(v.delay)}">${Math.abs(v.delay) < 60 ? 'Ajoissa' : fmtDelayShort(v.delay)}</div></div>
    <div class="stat"><div class="k">Nopeus</div><div class="v">${v.atStop ? 'Pysäkillä' : sp != null ? Math.round(sp) + ' km/h' : '–'}</div></div>
    <div class="stat"><div class="k">Tila</div><div class="v">${state}</div></div></div>
    <button class="follow ${S.follow ? 'on' : ''}" data-act="follow"><span class="grow">${S.follow ? 'Kamera seuraa bussia' : 'Seuraa bussia kameralla'}</span><span>${S.follow ? '◉' : '○'}</span></button>
    <div class="btn2"><button class="follow ${S.onboard === v.id ? 'on' : ''}" data-act="${S.onboard === v.id ? 'offboard' : 'onboard'}" data-id="${esc(v.id)}">
      <span class="grow">${S.onboard === v.id ? 'Olet tässä bussissa' : 'Olen tässä bussissa'}</span><span>${S.onboard === v.id ? '◉' : '○'}</span></button>
      <button class="follow" data-act="share" data-id="${esc(v.id)}"><span class="grow">Jaa matka</span><span>↗</span></button></div>`;
  if (S.onboard === v.id) h += `<div class="small muted" style="margin:10px 2px 0">Napauta alta pysäkkiä, jolla jäät pois. Sovellus kertoo perilläoloajan ja muistuttaa ennen pysäkkiä.</div>`;
  // Favourite stop on this route: when to leave.
  for (const call of v.onward) {
    const f = S.favs.find(x => x.stop === call.code && lineKey(x.line) === lineKey(v.line));
    if (!f) continue;
    const w = walkTo(S.stops.get(call.code));
    const p = plan({ exp: call.exp }, w, f.buffer ?? 1);
    const pc = p.pace ? PACE[p.pace].c : 'var(--accent)';
    h += `<div class="card banner" style="--tint:${pc};margin-top:12px"><div class="bi" style="--pc:${pc}">${p.pace ? PACE[p.pace].i : ICON.star}</div>
      <div class="grow"><div class="small muted">Pysäkillä ${esc(f.name)} klo ${fmtClock(call.exp)}</div>
      <div class="verdict" style="--pc:${pc};font-size:18px">${p.pace === 'relaxed' ? `Lähde ${fmtDur(p.untilLeave)} päästä` : p.pace ? PACE[p.pace].t : `Saapuu ${fmtDur(p.until)} päästä`}</div></div></div>`;
    break;
  }
  const favStops = new Set(S.favs.map(f => f.stop));
  h += `<div class="sec">Seuraavat pysäkit</div><div class="tl" style="--c:${c}">
    <div class="now"><div class="nowdot"><i></i></div><div class="grow"><div class="tiny b" style="color:${c}">${v.atStop ? 'Pysäkillä nyt' : 'Matkalla'}</div>
    <div class="b small">${v.nextName ? (v.atStop ? esc(v.nextName) : 'Seuraavaksi ' + esc(v.nextName)) : ''}</div></div>
    <div class="num small">${v.nextT ? fmtClock(v.nextT) : ''}</div></div>`;
  h += v.onward.slice(0, 16).map(o => {
    const d = (o.exp || 0) - (o.aimed || o.exp || 0), fav = favStops.has(o.code);
    const dest = S.onboard === v.id && S.onboardDest === o.code;
    return `<div class="st ${fav ? 'favst' : ''} ${dest ? 'destst' : ''}" data-act="${S.onboard === v.id ? 'dest' : 'stop'}" data-code="${esc(o.code)}"><div class="rail"><b></b></div>
      <div class="n">${dest ? '⚑ ' : fav ? '★ ' : ''}${esc(o.name)}${dest ? ' <span class="tiny" style="color:var(--hot)">jäät tässä</span>' : ''}</div>${Math.abs(d) >= 60 ? `<span class="tiny b" style="color:${delayColor(d)}">${fmtDelayShort(d)}</span>` : ''}
      <div class="tm">${fmtClock(o.exp)}</div></div>`;
  }).join('') + '</div>';
  return h;
}

// Stop view
function renderStop() {
  const st = S.stops.get(S.focus.id), w = walkTo(st);
  body.innerHTML = `<div class="hdr"><div class="t"><div class="brand" style="font-size:24px">${esc(st?.name || S.focus.id)}</div>
    <div class="small muted">Pysäkki ${esc(S.focus.id)}${w ? ` · ${fmtDur(w.seconds)} kävelyä · ${fmtDist(w.meters)}` : ''}</div></div>
    <button class="cbtn" data-act="close" aria-label="Sulje">${ICON.close}</button></div>
    <div class="sec">Lähdöt</div><div id="sDyn">${stopDyn()}</div>`;
}
function stopDyn() {
  const code = S.focus?.id, list = S.dep.get(code)?.list, st = S.stops.get(code), w = walkTo(st), t = now();
  if (!list) return '<div class="small muted">Haetaan lähtöjä…</div>';
  const up = list.filter(v => v.exp - t > -30).slice(0, 20);
  // Lines without a live departure right now: when they leave next, by the timetable.
  const later = nextList(code).filter(x => !up.some(v => lineKey(v.line) === lineKey(x.line) && sameDest(v.dest, x.dest))).slice(0, 12);
  const laterHTML = later.length ? `<div class="sec">${up.length ? 'Muut linjat, seuraava lähtö' : 'Seuraavat lähdöt'}</div>` + later.map(x => `<div class="dep">${badge(x.line)}
    <div class="grow"><div class="b" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(x.dest)}</div><div class="meta">Aikataulu</div></div>
    <div class="b num small">${fmtWhen(x.t)}</div>
    <button class="star ${findFav(x.line, code, x.dest) ? 'on' : ''}" data-act="star" data-line="${esc(x.line)}" data-dest="${esc(x.dest)}" aria-label="Suosikki">${ICON.star}</button></div>`).join('') : '';
  if (!up.length) return laterHTML || `<div class="small muted">${nextWait(code)}</div>`;
  return up.map(v => {
    const p = plan(v, w, 1), fav = !!findFav(v.line, code, v.dest), live = v.veh && S.vehicles.has(v.veh);
    return `<div class="dep" ${live ? `data-act="veh" data-id="${esc(v.veh)}" style="cursor:pointer"` : ''}>${badge(v.line)}
      <div class="grow"><div class="b" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(v.dest)}</div>
      <div class="meta"><span class="num">${fmtClock(v.exp)}</span>${Math.abs(v.delay) >= 60 ? `<b style="color:${delayColor(v.delay)}">${fmtDelayShort(v.delay)}</b>` : ''}
      ${live ? ICON.live : ''}${p.pace ? `<b style="color:${PACE[p.pace].c}">${PACE[p.pace].t}</b>` : ''}</div></div>
      <div class="mins" style="color:${p.until < 120 ? 'var(--accent)' : '#fff'}">${p.until < 60 ? 'Nyt' : mins(p.until) + ' min'}</div>
      <button class="star ${fav ? 'on' : ''}" data-act="star" data-line="${esc(v.line)}" data-dest="${esc(v.dest)}" aria-label="Suosikki">${ICON.star}</button></div>`;
  }).join('') + laterHTML;
}

// Line view: every bus on one line, and its stops nearest to you
function liveLines() {
  const c = new Map();
  for (const v of S.vehicles.values()) c.set(v.line, (c.get(v.line) || 0) + 1);
  return [...c].sort((a, b) => a[0].localeCompare(b[0], 'fi', { numeric: true }));
}
function openLine(line) {
  S.lineFilter = line; S.focus = null; S.query = ''; S.view = 'line';
  setRoute([]);
  for (const [id, m] of S.markers) styleMarker(id, m.el);
  renderBeacons(); render(); fitLine(line);
  // Draw the line's route from one of its buses.
  const v = [...S.vehicles.values()].find(x => lineKey(x.line) === lineKey(line) && x.trip);
  if (v) shapeFor(v.trip).then(sh => { if (S.view === 'line' && S.lineFilter === line) setRoute(sh, lineColor(line)); });
}
function renderLine() {
  const l = S.lineFilter, r = S.routes.get(lineKey(l));
  body.innerHTML = `<div class="hdr">${badge(l, 'l')}<div class="t"><div class="b" style="font-size:19px">Linja ${esc(l)}</div>
    ${r?.name ? `<div class="small muted">${esc(r.name)}</div>` : ''}</div>
    <button class="cbtn" data-act="clearfilter" aria-label="Sulje">${ICON.close}</button></div>
    <div id="lDyn">${lineDyn()}</div>`;
}
function lineDyn() {
  const l = S.lineFilter;
  const buses = [...S.vehicles.values()].filter(v => lineKey(v.line) === lineKey(l))
    .map(v => [v, S.me ? dist(S.me, v.pos) : 0]).sort((a, b) => a[1] - b[1]);
  let h = `<div class="sec">${buses.length ? `${buses.length} bussia liikkeellä` : 'Ei busseja liikkeellä juuri nyt'}</div>`;
  h += buses.map(([v, d]) => `<div class="li" data-act="veh" data-id="${esc(v.id)}">${badge(v.line, 's')}
    <div class="grow"><div class="b small">→ ${esc(v.dest)}</div><div class="tiny muted">${v.nextName ? (v.atStop ? 'Pysäkillä ' : 'Seuraavaksi ') + esc(v.nextName) : ''}${S.me ? ' · ' + fmtDist(d) : ''}</div></div>
    <span class="pill" style="--pc:${delayColor(v.delay)}"><i></i>${Math.abs(v.delay) < 60 ? 'Ajoissa' : fmtDelayShort(v.delay)}</span><span class="chev">›</span></div>`).join('');
  // Stops this line serves, nearest to you first (from the live buses' upcoming stops).
  const codes = new Set();
  for (const [v] of buses) { if (v.nextCode) codes.add(v.nextCode); v.onward.forEach(o => codes.add(o.code)); }
  const stops = [...codes].map(c => S.stops.get(c)).filter(Boolean);
  if (stops.length) {
    const near = S.me ? stops.map(s => [s, dist(S.me, s.pos)]).sort((a, b) => a[1] - b[1]).slice(0, 6) : stops.slice(0, 6).map(s => [s, null]);
    h += `<div class="sec">${S.me ? 'Lähimmät pysäkit tälle linjalle' : 'Pysäkkejä tällä linjalla'}</div>`;
    h += near.map(([s, d]) => `<div class="li" data-act="lineadd" data-code="${esc(s.code)}"><span class="ico">${ICON.star}</span>
      <div class="grow"><div class="b small">${esc(s.name)}</div><div class="tiny muted">Pysäkki ${esc(s.code)}${d != null ? ' · ' + fmtDist(d) : ''}</div></div>
      <span class="tiny" style="color:var(--accent)">Lisää omaksi</span></div>`).join('');
  }
  return h;
}

// Add favourite: stop → line → settings
function renderAddStop() {
  body.innerHTML = `<div class="hdr"><button class="ghost" data-act="home">Peruuta</button><div class="t b" style="text-align:center">Valitse pysäkki</div><span style="width:50px"></span></div>
    <label class="search">${ICON.search}<input id="aq" type="search" placeholder="Pysäkin nimi tai numero" autocomplete="off"></label>
    <div id="aList">${addStopList('')}</div>`;
  $('#aq').addEventListener('input', e => { $('#aList').innerHTML = addStopList(e.target.value.trim()); });
}
function addStopList(q) {
  if (q) { const r = searchStops(q, 40); return r.length ? r.map(s => stopLi(s, 'pickstop')).join('') : '<div class="small muted" style="margin-top:14px">Ei tuloksia.</div>'; }
  const near = nearestStops(8);
  return near.length ? '<div class="sec">Lähimmät pysäkit</div>' + near.map(s => stopLi(s, 'pickstop')).join('')
    : '<div class="small muted" style="margin-top:14px">Hae pysäkkiä nimellä tai numerolla.</div>';
}
async function renderAddLine() {
  const st = S.stops.get(S.addStop);
  body.innerHTML = `<div class="hdr"><button class="ghost" data-act="add">‹ Takaisin</button><div class="t b" style="text-align:center">${esc(st.name)}</div><span style="width:60px"></span></div>
    <div class="sec">Linjat, jotka lähtevät tältä pysäkiltä</div><div id="lines"><div class="small muted">Haetaan linjoja…</div></div>
    <div class="sec">Puuttuuko linja?</div><div class="row"><label class="field grow" style="margin:0"><input id="ml" placeholder="Linjan numero, esim. 9A" autocapitalize="characters"></label>
    <button class="cbtn" data-act="manualline" style="width:48px;height:48px;border-radius:14px">›</button></div>
    <div class="tiny muted" style="margin-top:8px">Lista näyttää kolmen seuraavan päivän linjat.</div>`;
  const stopCode = S.addStop, live = await departures(stopCode, 30), sched = await loadNext(stopCode);
  if (S.view !== 'add2' || S.addStop !== stopCode) return;
  const seen = new Map(), known = new Set(live.map(v => lineKey(v.line) + '|' + v.dest.trim().toLowerCase()));
  for (const v of [...live, ...sched.filter(x => !known.has(lineKey(x.line) + '|' + x.dest.trim().toLowerCase()))]) if (!S.addOnlyLine || lineKey(v.line) === lineKey(S.addOnlyLine)) seen.set(lineKey(v.line) + '|' + v.dest, { line: v.line, dest: v.dest });
  const opts = [...seen.values()].sort((a, b) => a.line.localeCompare(b.line, 'fi', { numeric: true }) || a.dest.localeCompare(b.dest, 'fi'));
  const el = $('#lines'); if (!el) return;
  el.innerHTML = opts.length ? opts.map(o => `<div class="li" data-act="pickline" data-line="${esc(o.line)}" data-dest="${esc(o.dest)}">${badge(o.line)}
    <div class="grow b small">→ ${esc(o.dest)}</div><span class="chev">›</span></div>`).join('') : '<div class="small muted">Ei lähtöjä juuri nyt. Syötä linja alle.</div>';
}
function renderAddConfig() {
  const st = S.stops.get(S.addStop), { line, dest } = S.addLine;
  S.addBuffer = S.addBuffer ?? 1;
  body.innerHTML = `<div class="hdr"><button class="ghost" data-act="back2">‹ Takaisin</button><div class="t b" style="text-align:center">Linja ${esc(line)}</div><span style="width:60px"></span></div>
    <div class="card row" style="--tint:${lineColor(line)}">${badge(line, 'l')}<div><div class="b">${esc(st.name)}</div><div class="small muted">${dest ? '→ ' + esc(dest) : 'Kaikki suunnat'}</div></div></div>
    <label class="field"><span>Nimi (valinnainen)</span><input id="flabel" placeholder="esim. Töihin" maxlength="24"></label>
    <div class="field"><span>Varmuusmarginaali: aika pysäkillä ennen bussia</span>
      <div class="stepper"><button data-act="buf" data-d="-1">−</button><b id="bufv">${S.addBuffer} min</b><button data-act="buf" data-d="1">+</button></div></div>
    <div class="field"><span>Milloin tämä on pääbussisi</span><div class="seg" id="whenSeg">${whenSeg(S.addWhen, 'addwhen')}</div></div>
    <button class="primary" data-act="savefav">★ Tallenna omaksi bussiksi</button>`;
}
const WHEN = [['auto', 'Aina'], ['morning', 'Aamuisin'], ['evening', 'Iltaisin']];
const whenSeg = (cur, act, i = '') => WHEN.map(([k, t]) => `<button class="${cur === k ? 'on' : ''}" data-act="${act}" data-w="${k}" data-i="${i}">${t}</button>`).join('');

// ---------- morning / evening: which favourite matters right now ----------
function favPriority(f) {
  const h = helHour(), w = f.when || 'auto';
  if (w === 'morning') return h >= 4 && h < 12 ? 2 : 0;
  if (w === 'evening') return h >= 12 || h < 4 ? 2 : 0;
  return 1;
}
function rankedFavs() {
  return S.favs.map((f, i) => {
    const st = S.stops.get(f.stop);
    return { f, i, pr: favPriority(f), d: S.me && st ? dist(S.me, st.pos) : 1e9 };
  }).sort((a, b) => (b.pr - a.pr) || (a.d - b.d) || (a.i - b.i));
}
function heroFav() {
  if (S.forceHero != null && S.favs[S.forceHero]) return S.favs[S.forceHero];
  return rankedFavs()[0]?.f || null;
}
function favPlans(f) {
  const dep = S.dep.get(f.stop)?.list, w = walkTo(S.stops.get(f.stop)), t = now();
  const plans = (dep || []).filter(v => favHit(f, v) && v.exp - t > -60).slice(0, 4).map(v => plan(v, w, f.buffer ?? 1));
  return { dep, w, plans, p: plans.find(x => x.pace !== 'missed' && x.until > -30) };
}
function favMini(f, idx) {
  const { dep, p } = favPlans(f);
  const pc = p?.pace ? PACE[p.pace].c : 'var(--muted)';
  const nx = !p && dep && nextList(f.stop).find(x => favHit(f, x));
  const right = nx ? `<div style="text-align:right"><div class="b num small">${fmtWhen(nx.t)}</div><div class="tiny muted">seuraava</div></div>`
    : !p ? `<span class="tiny muted">${dep ? 'Ei lähtöjä' : '…'}</span>`
    : `<div style="text-align:right"><div class="b num" style="color:${pc}">${p.pace === 'relaxed' ? 'Lähde ' + mins(p.untilLeave) + ' min' : p.pace ? PACE[p.pace].t : mins(p.until) + ' min'}</div>
       <div class="tiny muted">Bussi ${fmtClock(p.visit.exp)}${Math.abs(p.visit.delay) >= 60 ? ' · ' + fmtDelayShort(p.visit.delay) : ''}</div></div>`;
  return `<div class="card tap row mini" style="--tint:${pc}" data-act="hero" data-i="${idx}">${badge(f.line)}
    <div class="grow">${f.label ? `<div class="label" style="font-size:10px">${esc(f.label)}</div>` : ''}<div class="b small">${esc(f.name)}</div>${f.head ? `<div class="tiny muted">→ ${esc(f.head)}</div>` : ''}${alertsFor(f.line, [{ code: f.stop, name: f.name }]).length ? '<div class="tiny" style="color:var(--warn)">⚠ Poikkeus reitillä</div>' : ''}</div>${right}</div>`;
}

// ---------- "I'm on the bus" ----------
function say(text) { try { const u = new SpeechSynthesisUtterance(text); u.lang = 'fi-FI'; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch {} }
function startOnboard(id, manual) {
  const v = S.vehicles.get(id); if (!v) return;
  S.onboard = id; S.obManual = manual; S.onboardDest = null; S.obFar = 0; S.obWarned = null;
  toast(`Olet bussissa ${v.line} → ${v.dest}`);
  for (const [vid, m] of S.markers) styleMarker(vid, m.el);
  if (S.view === 'home') render(); else renderDynamic(true);
}
function endOnboard(msg) {
  S.onboard = null; S.onboardDest = null; S.obScore.clear();
  if (msg) toast(msg);
  for (const [vid, m] of S.markers) styleMarker(vid, m.el);
  if (S.view === 'home') render(); else renderDynamic(true);
}
function detectOnboard() {
  if (!S.me) return;
  if (S.onboard) {
    const v = S.vehicles.get(S.onboard);
    if (!v) { endOnboard('Matka päättyi'); return; }
    S.obFar = dist(S.me, v.pos) > 300 ? S.obFar + 1 : 0;
    if (S.obFar >= 3) { endOnboard(S.obManual ? 'Et näytä olevan enää bussissa' : null); return; }
    if (S.onboardDest) {
      const left = v.onward.findIndex(o => o.code === S.onboardDest);
      if (left < 0 && v.nextCode !== S.onboardDest) { endOnboard('Olet perillä'); return; }
      if (v.nextCode === S.onboardDest && S.obWarned !== S.onboardDest) {
        S.obWarned = S.onboardDest;
        toast('Jää pois seuraavalla pysäkillä');
        say('Jää pois seuraavalla pysäkillä');
        try { navigator.vibrate?.([200, 100, 200]); } catch {}
      }
    }
    return;
  }
  if (S.meSpeed < 2.5) { S.obScore.clear(); return; }
  for (const v of S.vehicles.values()) {
    const d = dist(S.me, v.pos), h = headingOf(v);
    const same = S.meHeading == null || h == null || Math.abs(((S.meHeading - h + 540) % 360) - 180) < 50;
    if (d < 160 && same) {
      const n = (S.obScore.get(v.id) || 0) + 1; S.obScore.set(v.id, n);
      if (n >= 3) { startOnboard(v.id, false); return; }
    } else S.obScore.delete(v.id);
  }
}
function onboardCard() {
  const v = S.vehicles.get(S.onboard); if (!v) return '';
  const c = lineColor(v.line);
  let body2;
  if (S.onboardDest) {
    const i = v.onward.findIndex(o => o.code === S.onboardDest), call = v.onward[i];
    const nextIsDest = v.nextCode === S.onboardDest;
    if (nextIsDest) body2 = `<div class="verdict pulse" style="--pc:var(--hot)">${ICON.stand}Jää pois seuraavalla</div><div class="small muted">${esc(v.nextName || '')}</div>`;
    else if (call) body2 = `<div class="small muted">Perillä ${esc(call.name)}</div><div class="verdict" style="--pc:var(--good)">klo ${fmtClock(call.exp)} · ${fmtDur(call.exp - now())}</div>
      <div class="tiny muted">${i + 1} pysäkkiä · seuraavaksi ${esc(v.nextName || '')}</div>`;
    else body2 = `<div class="small muted">Seuraavaksi ${esc(v.nextName || '')}</div>`;
  } else body2 = `<div class="small muted">Seuraavaksi ${esc(v.nextName || '')}${v.nextT ? ' · klo ' + fmtClock(v.nextT) : ''}</div>
      <div class="ghost" style="margin-top:4px">Valitse pysäkki, jolla jäät pois ›</div>`;
  return `<div class="card tap onb" style="--tint:${c}" data-act="veh" data-id="${esc(v.id)}">
    <div class="row">${badge(v.line)}<div class="grow"><div class="label" style="color:${c}">Olet bussissa</div><div class="b">→ ${esc(v.dest)}</div></div>
    <span class="pill" style="--pc:${delayColor(v.delay)}"><i></i>${Math.abs(v.delay) < 60 ? 'Ajoissa' : fmtDelayShort(v.delay)}</span></div>
    <div style="margin-top:10px">${body2}</div>
    <div class="btn2" style="margin-top:10px"><button class="follow" data-act="share" data-id="${esc(v.id)}"><span class="grow">Jaa matka</span><span>↗</span></button>
      <button class="follow" data-act="offboard"><span class="grow">En ole bussissa</span><span>×</span></button></div></div>`;
}

// ---------- share a trip / deep links ----------
async function shareTrip(id) {
  const v = S.vehicles.get(id); if (!v) return;
  const url = location.origin + location.pathname + '#bus-' + encodeURIComponent(id);
  let text = S.onboard === id ? `Olen bussissa ${v.line} → ${v.dest}` : `Bussi ${v.line} → ${v.dest}`;
  if (S.onboard === id && S.onboardDest) {
    const c = v.onward.find(o => o.code === S.onboardDest);
    if (c) text += `, perillä ${c.name} noin klo ${fmtClock(c.exp)}`;
  }
  text += '. Seuraa livenä:';
  try { if (navigator.share) { await navigator.share({ title: 'Mis ny?', text, url }); return; } }
  catch (e) { if (e?.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text + ' ' + url); toast('Linkki kopioitu'); } catch { toast(url); }
}
function handleHash() {
  let h; try { h = decodeURIComponent(location.hash.slice(1)); } catch { return; }
  if (!h) return;
  const i = h.indexOf('-'), kind = i < 0 ? h : h.slice(0, i), val = i < 0 ? '' : h.slice(i + 1);
  if (kind === 'bus') {
    if (S.vehicles.has(val)) selectVehicle(val);
    else if (S.lastUpdate) toast('Bussi ei ole enää liikkeellä');
  } else if (kind === 'line' && val) openLine(val.toUpperCase());
  else if (kind === 'stop' && S.stops.has(val)) selectStop(val);
  else if (kind === 'to') { const [lo, la, ...nm] = val.split(','); if (+lo && +la) { S.view = 'trip'; planTrip({ name: nm.join(',') || 'Kohde', pos: [+lo, +la] }); } }
  else if (kind === 'fav') {
    const n = +val; if (S.favs[n]) { S.forceHero = n; S.focus = null; S.lineFilter = null; S.view = 'home'; setRoute([]); for (const [id, m] of S.markers) styleMarker(id, m.el); renderBeacons(); render(); }
  }
}

// ---------- settings ----------
function renderSettings() {
  const base = location.origin + location.pathname;
  body.innerHTML = `<div class="hdr"><button class="ghost" data-act="home">‹ Valmis</button><div class="t b" style="text-align:center">Asetukset</div><span style="width:60px"></span></div>
    <div class="sec">Omat bussit</div>
    ${S.favs.length ? S.favs.map((f, i) => `<div class="card" style="padding:12px 14px"><div class="row">${badge(f.line, 's')}<div class="grow b small">${esc(f.label || f.name)}${f.head ? ` <span class="muted">→ ${esc(f.head)}</span>` : ''}</div>
      <button class="ghost" data-act="copylink" data-url="${esc(base + '#fav-' + i)}">Kopioi linkki</button></div>
      <div class="seg" style="margin-top:10px">${whenSeg(f.when || 'auto', 'setwhen', i)}</div></div>`).join('')
      : '<div class="small muted">Ei omia busseja vielä.</div>'}
    <div class="sec">Kartta</div>
    <button class="follow ${S.set.bus3d ? 'on' : ''}" data-act="toggle" data-k="bus3d"><span class="grow">3D-bussit kartalla</span><span>${S.set.bus3d ? '◉' : '○'}</span></button>
    <button class="follow ${S.set.fx ? 'on' : ''}" data-act="toggle" data-k="fx"><span class="grow">Sade ja lumi kartalla</span><span>${S.set.fx ? '◉' : '○'}</span></button>
    <div class="sec">Pikakuvakkeet ja widget</div>
    <div class="card small" style="line-height:1.5">
      <div class="b" style="margin-bottom:6px">Oma bussi yhdellä napautuksella Koti-valikosta</div>
      1. Kopioi yltä oman bussin linkki.<br>
      2. Avaa <b>Pikakomennot</b>-appi → <b>+</b> → <b>Lisää toiminto</b> → <b>Avaa URL-osoitteet</b> ja liitä linkki.<br>
      3. Nimeä esim. "Töihin" ja valitse <b>Jaa → Lisää Koti-valikkoon</b>.<br>
      4. <b>Widget:</b> pidä Koti-valikkoa pohjassa → <b>Muokkaa → Lisää widget → Pikakomennot</b>. Pikakuvakkeesi näkyvät widgetissä painikkeina.
      <div class="tiny muted" style="margin-top:8px">iPhone ei salli verkkosovelluksille omia widgettejä, joten Pikakomennot-widget on lähin vaihtoehto. Linkit avautuvat Safarissa.</div>
    </div>
    <div class="sec">Reittihaku</div>
    <div class="card small" style="line-height:1.5">${S.dtKey ? 'Käytössä oma Digitransit-avaimesi.' : '<b style="color:var(--good)">Toimii valmiiksi.</b> Oma Digitransit-avain ei ole pakollinen.'}
      <label class="field" style="margin-top:8px"><input id="dtk" placeholder="${S.dtKey ? 'Vaihda avain' : 'Liitä avain tähän'}" autocomplete="off"></label>
      <button class="follow" data-act="savekey"><span class="grow">Tallenna avain</span><span>›</span></button>
      <div class="tiny muted" style="margin-top:6px">Ilmainen avain: portal-api.digitransit.fi. Avain tallentuu vain tähän puhelimeen.</div></div>
    <div class="sec">Tiedot</div>
    <div class="tiny muted" style="line-height:1.6">Bussit: Fölin avoin data. Kartta: OpenFreeMap / © OpenStreetMap. Kävelyreitit: OSRM (routing.openstreetmap.de). Sää: Open-Meteo. Reittihaku ja aikataulut: Digitransit (Waltti). Ilmakuvat: Maanmittauslaitos.</div>`;
}


// ---------- trip planner: "where are you going?" (Digitransit, Waltti region = Föli) ----------
const DT = 'https://api.digitransit.fi';
const NEXT_Q = `query($id: String!) { stop(id: $id) { stoptimesForPatterns(numberOfDepartures: 1, timeRange: 259200, omitNonPickups: true) {
  pattern { headsign route { shortName } } stoptimes { serviceDay scheduledDeparture headsign } } } }`;
S.trip = { q: '', sugg: [], dest: null, plans: null, busy: false, sel: null, err: null, at: 0, mode: 'now', t: null, wx: null };
S.places = store.get('kulku.places', []);
S.dtKey = store.get('kulku.dtkey', '');
S.sat = store.get('kulku.sat', false);
const savePlaces = () => store.set('kulku.places', S.places);
const PLAN_Q = `query($o: PlanLabeledLocationInput!, $d: PlanLabeledLocationInput!, $dt: PlanDateTimeInput!) {
  planConnection(origin: $o, destination: $d, dateTime: $dt, first: 5) {
    edges { node { start end duration walkDistance
      legs { mode duration distance headsign realtimeState
        start { scheduledTime estimated { time delay } }
        end { scheduledTime estimated { time delay } }
        from { name lat lon stop { code } }
        to { name lat lon stop { code } }
        route { shortName color }
        trip { gtfsId }
        legGeometry { points } } } } } }`;

// Route search goes straight to Digitransit with your own key, or through Kulku's proxy, which keeps a shared key hidden.
const PROXY = location.hostname.endsWith('.netlify.app') ? '/api/dt' : (store.get('kulku.proxy', '') || 'https://kulku.netlify.app/api/dt');
const hasRouting = () => !!S.dtKey || !!PROXY;
async function dtFetch(url, body) {
  if (!hasRouting()) throw new Error('nokey');
  let r;
  if (S.dtKey) r = await fetchT(url, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'digitransit-subscription-key': S.dtKey }, body: JSON.stringify(body) }
    : { headers: { 'digitransit-subscription-key': S.dtKey } });
  else r = await fetchT(body ? PROXY : PROXY + '?' + url.split('?')[1], body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}, 20000);
  if (r.status === 401 || r.status === 403) throw new Error('badkey');
  if (!r.ok) throw new Error('http ' + r.status);
  return r.json();
}
let geoT = 0;
async function geocode(q) {
  const my = ++geoT;
  // Föli stops match at once from the local list; addresses and places come from Digitransit.
  const stops = searchStops(q, 4).map(s => ({ name: s.name, sub: 'Pysäkki ' + s.code, pos: s.pos, kind: 'stop' }));
  S.trip.sugg = stops; S.trip.none = false; S.trip.err = null; renderDynamic(true);
  if (!hasRouting() || q.length < 2) return;
  const f = S.me || TURKU;
  try {
    // Autocomplete: suggestions while typing, kept to the Föli area and nearest to you first.
    const d = await dtFetch(`${DT}/geocoding/v1/autocomplete?text=${encodeURIComponent(q)}&lang=fi&focus.point.lat=${f[1]}&focus.point.lon=${f[0]}`
      + `&boundary.rect.min_lat=60.2&boundary.rect.max_lat=60.75&boundary.rect.min_lon=21.6&boundary.rect.max_lon=22.9&layers=address,venue,street,neighbourhood,locality`);
    if (my !== geoT) return;
    const places = (d.features || []).map(x => ({ name: x.properties.name, sub: [x.properties.neighbourhood, x.properties.locality].filter(Boolean).join(', '), pos: x.geometry.coordinates, kind: x.properties.layer }));
    S.trip.sugg = [...places.slice(0, 6), ...stops].slice(0, 9); S.trip.none = !S.trip.sugg.length;
  } catch (e) { if (my !== geoT) return; S.trip.err = e.message; }
  renderDynamic(true);
}
function decodePoly(s) {
  const out = []; let i = 0, lat = 0, lon = 0;
  while (i < s.length) {
    for (const k of [0, 1]) {
      let b, shift = 0, res = 0;
      do { b = s.charCodeAt(i++) - 63; res |= (b & 31) << shift; shift += 5; } while (b >= 32);
      const v = res & 1 ? ~(res >> 1) : res >> 1;
      if (k === 0) lat += v; else lon += v;
    }
    out.push([lon / 1e5, lat / 1e5]);
  }
  return out;
}
const legT = (x) => (x?.estimated?.time ? Date.parse(x.estimated.time) : Date.parse(x?.scheduledTime)) / 1000;
let tripSeq = 0;
const tripKey = p => p.legs.map(l => l.trip || l.mode).join('|');
// quiet: a background refresh that keeps the current list, the open route and the scroll position.
async function planTrip(dest, quiet) {
  const my = ++tripSeq, open = () => quiet && S.trip.sel != null ? S.trip.plans?.[S.trip.sel] : null;
  S.trip.at = Date.now();
  if (!quiet) { Object.assign(S.trip, { dest, busy: true, err: null, sel: null, plans: null }); render(); }
  const o = S.me || TURKU;
  try {
    const variables = {
      o: { location: { coordinate: { latitude: o[1], longitude: o[0] } }, label: S.me ? 'Sijaintisi' : 'Turun keskusta' },
      d: { location: { coordinate: { latitude: dest.pos[1], longitude: dest.pos[0] } }, label: dest.name }, dt: tripDateTime() };
    let d = await dtFetch(`${DT}/routing/v2/waltti/gtfs/v1`, { query: PLAN_Q, variables });
    // The normal search looks only an hour or two ahead. At night, look further for the first (or last) bus.
    if (my === tripSeq && !(d.data?.planConnection?.edges || []).some(e => e.node.legs.some(l => l.mode !== 'WALK'))) {
      const far = await dtFetch(`${DT}/routing/v2/waltti/gtfs/v1`, { query: PLAN_Q.replace('first: 5)', 'first: 5, searchWindow: "PT9H")'), variables });
      if (far.data?.planConnection?.edges?.length) d = far;
    }
    if (my !== tripSeq) return; // a newer search is already running
    if (d.errors?.length) throw new Error(d.errors[0].message);
    const mine = open();
    S.trip.plans = (d.data?.planConnection?.edges || []).map(e => e.node).map(n => ({
      start: Date.parse(n.start) / 1000, end: Date.parse(n.end) / 1000, dur: n.duration, walk: n.walkDistance,
      legs: n.legs.map(l => ({ mode: l.mode, dur: l.duration, dist: l.distance, head: l.headsign || '', live: l.realtimeState === 'UPDATED',
        start: legT(l.start), end: legT(l.end), delay: l.start?.estimated?.delay || 0, from: l.from, to: l.to,
        line: l.route?.shortName || '', color: l.route?.color ? '#' + l.route.color : null, trip: l.trip?.gtfsId || null, geom: l.legGeometry?.points ? decodePoly(l.legGeometry.points) : [] }))
    }));
    S.trip.plans.sort((a, b) => a.start - b.start);
    S.trip.err = null;
    if (mine) { // the route you are following stays open even after it has left
      let i = S.trip.plans.findIndex(p => tripKey(p) === tripKey(mine));
      if (i < 0 && mine.end > now()) { S.trip.plans.unshift(mine); i = 0; }
      S.trip.sel = i < 0 ? null : i;
    }
  } catch (e) { if (my !== tripSeq) return; if (!quiet) S.trip.err = e.message; }
  if (!quiet) loadTripWeather();
  S.trip.busy = false;
  if (S.view === 'trip') { renderDynamic(true); drawTrip(quiet); }
}
const rides = p => p.legs.filter(l => l.mode !== 'WALK');
function legChain(p) {
  return p.legs.filter(l => l.mode !== 'WALK' || l.dur > 90).map(l => l.mode === 'WALK'
    ? `<span class="lg walk">${ICON.walk}${Math.round(l.dur / 60)}</span>`
    : badge(l.line || l.mode, 's')).join('<span class="lsep">›</span>');
}
function tripCard(p, i) {
  const r = rides(p), t = now(), first = r[0];
  const lv = p.start - t, tr = Math.max(0, r.length - 1);
  const leave = lv > 3 * 3600 ? `Lähde ${fmtWhen(p.start)}` : lv > 60 ? `Lähde ${fmtDur(lv)} päästä` : lv > -60 ? 'Lähde nyt' : 'Lähti jo';
  const pc = lv > 60 ? 'var(--good)' : lv > -60 ? 'var(--accent)' : 'var(--muted)';
  return `<div class="card tap trip ${S.trip.sel === i ? 'on' : ''}" data-act="tsel" data-i="${i}" style="--tint:${pc}">
    <div class="row"><div class="grow"><div class="b" style="font-size:19px">${fmtClock(p.start)} – ${fmtClock(p.end)}</div>
      <div class="small muted">${fmtDur(p.dur)} · ${tr ? tr + (tr === 1 ? ' vaihto' : ' vaihtoa') : r.length ? 'suora' : 'kävellen'} </div></div>
      <div style="text-align:right"><div class="b" style="color:${pc}">${leave}</div>
      ${first ? `<div class="tiny muted">Bussi ${esc(first.line)} klo ${fmtClock(first.start)}${first.live ? ' ' + ICON.live : ''}</div>` : ''}</div></div>
    <div class="chain">${legChain(p)}</div></div>`;
}
function tripSteps(p) {
  let h = '<div class="tl tsteps">';
  p.legs.forEach((l, k) => {
    const c = l.mode === 'WALK' ? 'var(--muted)' : l.color ? vivid(l.color.slice(1)) : lineColor(l.line);
    const fromName = k === 0 ? (S.me ? 'Sijaintisi' : 'Turun keskusta') : l.from.name;
    if (l.mode === 'WALK') {
      if (l.dist < 25) return;
      h += `<div class="tstep" style="--c:${c}"><div class="ti">${ICON.walk}</div><div class="grow"><div class="b small">Kävele ${fmtDist(l.dist)}${k === p.legs.length - 1 ? ' perille' : ' pysäkille ' + esc(l.to.name)}</div>
        <div class="tiny muted">${fmtClock(l.start)} · ${fmtDur(l.dur)}</div></div></div>`;
    } else {
      const nextLeg = p.legs.slice(k + 1).find(x => x.mode !== 'WALK');
      h += `<div class="tstep ride" style="--c:${c}"><div class="ti">${badge(l.line || 'Bussi', 's')}</div><div class="grow">
        <div class="b small">${esc(fromName)} → ${esc(l.head || l.to.name)}</div>
        <div class="tiny muted">Lähtee <b style="color:#fff">${fmtClock(l.start)}</b>${l.live ? ' ' + ICON.live : ''}${Math.abs(l.delay) >= 60 ? ` <b style="color:${delayColor(l.delay)}">${fmtDelayShort(l.delay)}</b>` : ''}${l.from.stop?.code ? ' · pysäkki ' + esc(l.from.stop.code) : ''}</div>
        <div class="tiny" style="margin-top:4px">Jää pois: <b>${esc(l.to.name)}</b> klo ${fmtClock(l.end)} · ${fmtDur(l.dur)}</div>
        ${alertsHTML(alertsFor(l.line, [l.from, l.to], l.start))}
        ${nextLeg ? `<div class="tiny" style="color:var(--warn);margin-top:4px">Vaihto linjaan ${esc(nextLeg.line)} · ${fmtDur(nextLeg.start - l.end)} aikaa</div>` : ''}</div></div>`;
    }
  });
  return h + `<div class="tstep" style="--c:var(--good)"><div class="ti">${ICON.star}</div><div class="grow"><div class="b small">Perillä: ${esc(S.trip.dest?.name || '')}</div>
    <div class="tiny muted">klo ${fmtClock(p.end)}</div></div></div></div>`;
}
function drawTrip(keepCamera) {
  const src = map?.getSource('trip'); if (!src) return;
  const p = S.view === 'trip' && S.trip.sel != null ? S.trip.plans?.[S.trip.sel] : null;
  src.setData({ type: 'FeatureCollection', features: p ? p.legs.filter(l => l.geom.length > 1).map(l => ({ type: 'Feature',
    properties: { walk: l.mode === 'WALK', c: l.mode === 'WALK' ? '#ffffff' : (l.color ? vivid(l.color.slice(1)) : lineColor(l.line)) },
    geometry: { type: 'LineString', coordinates: l.geom } })) : [] });
  if (p && !keepCamera) {
    const pts = p.legs.flatMap(l => l.geom);
    if (pts.length) {
      const b = pts.reduce((bb, q) => bb.extend(q), new maplibregl.LngLatBounds(pts[0], pts[0]));
      try { const cam = map.cameraForBounds(b, { padding: sheetPadding(), maxZoom: 16 }); map.easeTo({ center: cam.center, zoom: cam.zoom - .3, pitch: 45, padding: sheetPadding(), duration: 1200 }); } catch {}
    }
  }
}
function renderTrip() {
  const T = S.trip;
  body.innerHTML = `<div class="hdr"><button class="ghost" data-act="home">‹ Takaisin</button><div class="t b" style="text-align:center">Minne?</div><span style="width:60px"></span></div>
    <label class="search">${ICON.search}<input id="tq" type="search" placeholder="Osoite, paikka tai pysäkki" autocomplete="off" value="${esc(T.dest && !T.q ? T.dest.name : T.q)}"></label>
    <div class="seg" id="tmode">${[['now', 'Lähde nyt'], ['dep', 'Lähtö klo'], ['arr', 'Perillä klo']].map(([m, n]) => `<button data-m="${m}" class="${T.mode === m ? 'on' : ''}">${n}</button>`).join('')}</div>
    <label class="field when" id="twrap" ${T.mode === 'now' ? 'hidden' : ''}><input id="twt" type="datetime-local" value="${helInput(T.t || defaultTripTime())}"></label>
    <div id="tDyn">${tripDyn()}</div>`;
  $('#tmode').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    T.mode = b.dataset.m; if (T.mode !== 'now' && !T.t) T.t = defaultTripTime();
    $('#tmode').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    $('#twrap').hidden = T.mode === 'now';
    if (T.dest) planTrip(T.dest);
  });
  $('#twt').addEventListener('change', e => { const v = helParse(e.target.value); if (isFinite(v)) { T.t = v; if (T.mode !== 'now' && T.dest) planTrip(T.dest); } });
  const inp = $('#tq');
  inp.addEventListener('input', e => { T.q = e.target.value.trim(); T.dest = null; T.plans = null; T.sel = null; T.busy = false; tripSeq++; drawTrip(); clearTimeout(geocode.h);
    if (!T.q) { T.sugg = []; renderDynamic(true); } else geocode.h = setTimeout(() => geocode(T.q), 180); });
  if (!T.dest && !T.plans) setTimeout(() => inp.focus(), 350);
  drawTrip();
}
function tripDyn() {
  const T = S.trip;
  let h = '';
  if (!hasRouting()) return `<div class="card small" style="--tint:var(--warn);margin-top:14px;line-height:1.5"><div class="b" style="margin-bottom:6px">Reittihaku tarvitsee Digitransit-avaimen</div>
    Hae ilmainen avain osoitteesta portal-api.digitransit.fi ja liitä se tähän. Avain tallentuu vain tähän puhelimeen.
    <label class="field" style="margin-top:10px"><input id="dtk" placeholder="Digitransit-avain" autocomplete="off"></label>
    <button class="primary" data-act="savekey">Tallenna avain</button></div>`;
  if (!T.dest) {
    if (!T.q && S.places.length) h += '<div class="sec">Tallennetut paikat</div>' + S.places.map((p, i) => `<div class="li" data-act="tplace" data-i="${i}"><span class="ico">${ICON.star}</span>
      <div class="grow"><div class="b small">${esc(p.label || p.name)}</div>${p.label ? `<div class="tiny muted">${esc(p.name)}</div>` : ''}</div>
      <button class="ghost" data-act="tdelplace" data-i="${i}" style="color:var(--muted)">Poista</button></div>`).join('');
    if (T.q) h += T.sugg.length ? '<div class="sec">Tulokset</div>' + T.sugg.map((s, i) => `<div class="li" data-act="tpick" data-i="${i}"><span class="ico">${s.kind === 'stop' ? ICON.bus : ICON.star}</span>
      <div class="grow"><div class="b small">${esc(s.name)}</div><div class="tiny muted">${esc(s.sub || '')}</div></div><span class="chev">›</span></div>`).join('')
      : `<div class="small muted" style="margin-top:14px">${T.err === 'badkey' ? 'Avain ei kelpaa. Tarkista se asetuksista.' : T.err ? 'Haku ei onnistu juuri nyt. Tarkista yhteys.' : T.none ? 'Ei tuloksia.' : 'Haetaan…'}</div>`;
    if (!T.q && !S.places.length) h += '<div class="small muted" style="margin-top:14px">Kirjoita osoite, paikka tai pysäkki. Sovellus etsii bussit, vaihdot ja perilläoloajan.</div>';
    if (!T.q && !homePlace()) h += '<div class="tiny muted" style="margin-top:12px">Vinkki: hae kotiosoitteesi ja napauta <b>Koti</b>. Silloin näet illalla, milloin viimeinen bussi kotiin lähtee.</div>';
    return h;
  }
  const saved = S.places.some(p => p.name === T.dest.name && Math.abs(p.pos[0] - T.dest.pos[0]) < 1e-4);
  h += `<div class="row" style="margin-top:12px;gap:8px"><div class="grow small muted">${S.me ? 'Sijainnistasi' : 'Turun keskustasta (sijainti ei käytössä)'}</div>
    <button class="ghost" data-act="treplan">Päivitä</button></div>`;
  if (!saved) h += `<div class="chips"><span class="tiny muted" style="align-self:center;flex:none">Tallenna:</span>${[homePlace() ? null : 'Koti', S.places.some(p => p.label === 'Työ') ? null : 'Työ'].filter(Boolean)
    .map(l => `<button class="chip pl" data-act="tsave" data-l="${l}">${ICON.star}<span>${l}</span></button>`).join('')}<button class="chip pl" data-act="tsave" data-l="">${ICON.star}<span>Muu paikka</span></button></div>`;
  if (T.busy) return h + '<div class="small muted" style="margin-top:14px">Etsitään reittejä…</div>';
  if (T.err) return h + `<div class="card small" style="--tint:var(--bad);margin-top:12px">${T.err === 'badkey' ? 'Digitransit-avain ei kelpaa. Tarkista se asetuksista.' : 'Reittiä ei saatu haettua. Yritä uudelleen.'}</div>`;
  if (!T.plans?.length) return h + '<div class="small muted" style="margin-top:14px">Reittejä ei löytynyt.</div>';
  if (T.mode !== 'now') h += tripWhenCard();
  h += `<div class="sec">${T.mode === 'arr' ? 'Perillä viimeistään ' + fmtWhen(T.t) : T.mode === 'dep' ? 'Lähtö ' + fmtWhen(T.t) + ' jälkeen' : 'Reittivaihtoehdot'}</div>` + T.plans.map((p, i) => tripCard(p, i) + (T.sel === i ? tripSteps(p) : '')).join('');
  return h;
}

// ---------- trips at a chosen time ----------
const fmtWhen = t => {
  const day = x => helInput(x).slice(0, 10), d = day(t);
  const pre = d === day(now()) ? '' : d === day(now() + 86400) ? 'huomenna '
    : new Date(t * 1000).toLocaleDateString('fi-FI', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'Europe/Helsinki' }) + ' ';
  return pre + 'klo ' + fmtClock(t);
};
const defaultTripTime = () => Math.ceil((now() + 3600) / 900) * 900;
function tripDateTime() {
  const T = S.trip, iso = t => new Date(t * 1000).toISOString();
  if (T.mode === 'arr' && T.t) return { latestArrival: iso(T.t) };
  if (T.mode === 'dep' && T.t) return { earliestDeparture: iso(T.t) };
  return { earliestDeparture: iso(now()) };
}
// Weather forecast for the hour of a planned trip (Open-Meteo, up to 16 days ahead).
async function loadTripWeather() {
  const T = S.trip; T.wx = null;
  if (T.mode === 'now' || !T.t || T.t - now() > 15 * 86400 || T.t < now()) return;
  const hr = helInput(T.t).slice(0, 13) + ':00', want = T.t;
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=60.4518&longitude=22.2666&hourly=temperature_2m,precipitation,snowfall,weather_code,wind_speed_10m&timezone=Europe%2FHelsinki&wind_speed_unit=ms&start_hour=${hr}&end_hour=${hr}`);
    const h = (await r.json()).hourly; if (!h?.time?.length || T.t !== want) return;
    T.wx = { temp: h.temperature_2m[0], rain: h.precipitation[0], snow: h.snowfall[0], code: h.weather_code[0], wind: h.wind_speed_10m[0] };
    renderDynamic(true);
  } catch {}
}
function tripWhenCard() {
  const T = S.trip, w = T.wx, far = T.t - now() > 3600;
  let wx = '';
  if (w) {
    const c = w.code, kind = w.snow > 0 || [71, 73, 75, 77, 85, 86].includes(c) ? 'lumisadetta' : w.rain > 0.1 || (c >= 51 && c <= 67) || (c >= 80 && c <= 82) ? 'sadetta'
      : c >= 95 ? 'ukkosta' : c === 45 || c === 48 ? 'sumua' : c <= 1 ? 'selkeää' : 'pilvistä';
    const tip = kind === 'lumisadetta' ? 'Varaa kävelyyn lisäaikaa ja ota aikaisempi bussi.' : kind === 'sadetta' || kind === 'ukkosta' ? 'Ota sateenvarjo mukaan.'
      : w.temp <= 0 && w.temp > -4 ? 'Voi olla liukasta.' : w.temp <= -15 ? 'Kova pakkanen, pukeudu lämpimästi.' : w.wind >= 10 ? 'Kova tuuli.' : '';
    wx = `<div class="b">${w.temp > 0 ? '+' : ''}${Math.round(w.temp)}° · ${kind}${w.wind >= 8 ? ` · tuulta ${Math.round(w.wind)} m/s` : ''}</div>${tip ? `<div class="small" style="margin-top:2px">${tip}</div>` : ''}`;
  }
  return `<div class="card small" style="margin-top:12px;line-height:1.45"><div class="tiny muted" style="margin-bottom:4px">${esc(fmtWhen(T.t))}</div>
    ${wx || (T.t - now() > 15 * 86400 ? '<div class="muted">Sääennustetta ei vielä ole näin pitkälle.</div>' : '')}
    ${far ? '<div class="tiny muted" style="margin-top:6px">Ajat ovat Fölin aikataulun mukaisia. Liveajat ja myöhästymiset näkyvät, kun lähtöön on alle tunti.</div>' : ''}</div>`;
}

// ---------- Föli service alerts (detours, stops out of use) ----------
S.alerts = [];
S.openAlert = null;
const ALERTS_Q = `{ alerts(feeds: ["FOLI"]) { id alertHeaderText alertDescriptionText effectiveStartDate effectiveEndDate
  entities { __typename ... on Route { shortName } ... on Stop { code name } } } }`;
async function loadAlerts() {
  if (!hasRouting()) return;
  try {
    let d;
    if (S.dtKey) d = await dtFetch(`${DT}/routing/v2/waltti/gtfs/v1`, { query: ALERTS_Q });
    else { const r = await fetch(PROXY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'alerts' }) }); if (!r.ok) return; d = await r.json(); }
    S.alerts = (d.data?.alerts || []).map(a => {
      const ents = a.entities || [];
      return { id: a.id, head: a.alertHeaderText || '', desc: a.alertDescriptionText || '', start: a.effectiveStartDate || 0, end: a.effectiveEndDate || 9e9,
        lines: ents.filter(e => e.__typename === 'Route').map(e => lineKey(e.shortName)), stops: ents.filter(e => e.__typename === 'Stop').map(e => String(e.code)) };
    });
    renderDynamic();
  } catch {}
}
// Alerts that touch this line or these stops at time `at`. stops: [{code, name}] or [{stop:{code}, name}].
function alertsFor(line, stops = [], at = now()) {
  const lk = line ? lineKey(line) : null;
  const codes = stops.map(x => String(x?.code ?? x?.stop?.code ?? '')).filter(Boolean);
  const names = stops.map(x => x?.name).filter(n => n && n.length >= 4);
  return S.alerts.filter(a => a.start <= at + 1800 && a.end >= at && (
    (lk && a.lines.includes(lk)) || codes.some(c => a.stops.includes(c)) ||
    (!a.lines.length && names.some(n => (a.head + ' ' + a.desc).includes(n)))));
}
function alertsHTML(list) {
  return list.slice(0, 3).map(a => `<div class="alert" data-act="alert" data-id="${esc(a.id)}"><span>⚠</span><div class="grow"><div class="b">${esc(a.head)}</div>
    ${S.openAlert === a.id && a.desc && a.desc !== a.head ? `<div class="tiny" style="margin-top:4px;opacity:.85">${esc(a.desc)}</div>` : ''}</div></div>`).join('');
}

// ---------- last bus home (evenings) ----------
S.lastBus = null;
const homePlace = () => S.places.find(p => /^koti$/i.test((p.label || '').trim())) || S.places.find(p => /koti/i.test(p.label || ''));
function eveningNow() { const h = helHour(); return h >= 19 || h < 4; }
async function loadLastBus() {
  const home = homePlace();
  if (!home || !S.me || !hasRouting() || !eveningNow() || dist(S.me, home.pos) < 600) { S.lastBus = null; return; }
  const L = S.lastBus;
  if (L && L.home === home && Date.now() - L.at < 10 * 60000 && dist(L.from, S.me) < 300 && !(L.plan && L.plan.start < now() - 60)) return;
  // Latest arrival home before 4 am: the last departure is the latest itinerary that still starts after now.
  const d0 = new Date(now() * 1000), hel = helHour();
  const limit = new Date(d0.getTime() + ((hel < 4 ? 4 - hel : 28 - hel) * 3600 - d0.getMinutes() * 60 - d0.getSeconds()) * 1000);
  try {
    const q = PLAN_Q.replace('first: 5)', 'first: 5, modes: { transitOnly: true }, searchWindow: "PT9H")');
    const d = await dtFetch(`${DT}/routing/v2/waltti/gtfs/v1`, { query: q, variables: {
      o: { location: { coordinate: { latitude: S.me[1], longitude: S.me[0] } }, label: 'Sijaintisi' },
      d: { location: { coordinate: { latitude: home.pos[1], longitude: home.pos[0] } }, label: home.label || home.name },
      dt: { latestArrival: limit.toISOString() } } });
    const its = (d.data?.planConnection?.edges || []).map(e => e.node).filter(n => n.legs.some(l => l.mode !== 'WALK'))
      .map(n => ({ start: Date.parse(n.start) / 1000, end: Date.parse(n.end) / 1000, legs: n.legs.map(l => ({ mode: l.mode, dur: l.duration, line: l.route?.shortName || '', start: legT(l.start), from: l.from })) }))
      .filter(p => p.start > now() - 60).sort((a, b) => b.start - a.start);
    S.lastBus = { at: Date.now(), from: S.me.slice(), home, plan: its[0] || null };
    renderDynamic();
  } catch {}
}
function lastBusCard() {
  const L = S.lastBus; if (!L?.plan || !eveningNow()) return '';
  const p = L.plan, left = p.start - now(); if (left < -60 || left > 4 * 3600) return '';
  const urgent = left < 15 * 60, pc = urgent ? 'var(--bad)' : 'var(--accent)';
  const ride = p.legs.find(l => l.mode !== 'WALK');
  return `<div class="card tap lastbus" style="--tint:${pc}" data-act="tplace" data-i="${S.places.indexOf(L.home)}">
    <div class="row"><span style="font-size:20px">🌙</span><div class="grow"><div class="small muted">Viimeinen bussi kotiin</div>
      <div class="b" style="font-size:19px;color:${pc}">Lähde ${left > 60 ? 'klo ' + fmtClock(p.start) : 'nyt'}</div>
      <div class="tiny muted">${ride ? `Bussi ${esc(ride.line)} klo ${fmtClock(ride.start)} · ${esc(ride.from?.name || '')} · ` : ''}kotona ${fmtClock(p.end)}</div></div>
      <div style="text-align:right"><div class="b num" style="color:${pc}">${left > 60 ? fmtDur(left) : 'NYT'}</div><div class="tiny muted">aikaa</div></div></div></div>`;
}

// ---------- events ----------
body.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act;
  if (a === 'settings') { S.view = 'settings'; setSnap(2); render(); }
  else if (a === 'trip') { S.focus = null; S.lineFilter = null; S.trip.q = ''; S.trip.dest = null; S.trip.plans = null; S.trip.sel = null; S.view = 'trip'; setSnap(2); render(); }
  else if (a === 'tpick') { const s = S.trip.sugg[+el.dataset.i]; if (s) { S.trip.q = ''; planTrip(s); setSnap(2); } }
  else if (a === 'tplace') { const p = S.places[+el.dataset.i]; if (p) { S.focus = null; S.view = 'trip'; S.trip.q = ''; planTrip(p); setSnap(2); } }
  else if (a === 'tdelplace') { e.stopPropagation(); S.places.splice(+el.dataset.i, 1); savePlaces(); S.lastBus = null; loadLastBus(); renderDynamic(true); }
  else if (a === 'tsave') { const l = el.dataset.l; S.places.push({ ...S.trip.dest, label: l }); savePlaces(); toast(l ? `Tallennettu: ${l} ★` : 'Paikka tallennettu ★'); renderDynamic(true); S.lastBus = null; loadLastBus(); }
  else if (a === 'treplan') { if (S.trip.dest) planTrip(S.trip.dest); }
  else if (a === 'alert') { e.stopPropagation(); S.openAlert = S.openAlert === el.dataset.id ? null : el.dataset.id; renderDynamic(true); }
  else if (a === 'tsel') { const i = +el.dataset.i; S.trip.sel = S.trip.sel === i ? null : i; renderDynamic(true); drawTrip(); if (S.trip.sel != null) { setSnap(1); setTimeout(() => body.querySelectorAll('.trip')[i]?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); } }
  else if (a === 'savekey') { const k = ($('#dtk')?.value || '').trim(); if (k) { S.dtKey = k; store.set('kulku.dtkey', k); toast('Avain tallennettu'); render(); } }
  else if (a === 'hero') { S.forceHero = +el.dataset.i; clearTimeout(S.heroT); S.heroT = setTimeout(() => { S.forceHero = null; renderDynamic(); }, 15 * 60000); renderDynamic(true); updateWalkLine(); body.scrollTo({ top: 0, behavior: 'smooth' }); }
  else if (a === 'onboard') startOnboard(el.dataset.id, true);
  else if (a === 'offboard') { e.stopPropagation(); endOnboard(); }
  else if (a === 'share') { e.stopPropagation(); shareTrip(el.dataset.id); }
  else if (a === 'dest') { S.onboardDest = S.onboardDest === el.dataset.code ? null : el.dataset.code; S.obWarned = null; renderDynamic(true); if (S.onboardDest) { toast('Muistutan ennen pysäkkiä'); say('Muistutan ennen pysäkkiä'); } }
  else if (a === 'addwhen') { S.addWhen = el.dataset.w; $('#whenSeg').innerHTML = whenSeg(S.addWhen, 'addwhen'); }
  else if (a === 'setwhen') { const f = S.favs[+el.dataset.i]; if (f) { f.when = el.dataset.w; saveFavs(); render(); } }
  else if (a === 'copylink') { navigator.clipboard?.writeText(el.dataset.url).then(() => toast('Linkki kopioitu'), () => toast(el.dataset.url)); }
  else if (a === 'toggle') {
    const k = el.dataset.k; S.set[k] = !S.set[k]; saveSet();
    if (k === 'bus3d') setBus3D(S.set.bus3d);
    render();
  }
  else if (a === 'add') { S.addOnlyLine = null; S.addWhen = 'auto'; S.view = 'add1'; S.addStop = null; S.addBuffer = 1; setSnap(2); render(); }
  else if (a === 'home') { S.view = 'home'; render(); drawTrip(); }
  else if (a === 'close') closeFocus();
  else if (a === 'stop') selectStop(el.dataset.code);
  else if (a === 'veh') selectVehicle(el.dataset.id);
  else if (a === 'line') openLine(el.dataset.line);
  else if (a === 'clearfilter') { S.lineFilter = null; S.focus = null; S.view = 'home'; setRoute([]); for (const [id, m] of S.markers) styleMarker(id, m.el); render(); }
  else if (a === 'lineadd') { S.addStop = el.dataset.code; S.addOnlyLine = S.lineFilter; S.addBuffer = 1; S.view = 'add2'; render(); }
  else if (a === 'follow') { S.follow = !S.follow; renderDynamic(true); followFocus(true); }
  else if (a === 'fav') {
    if (e.target.closest('[data-act="delfav"]')) return;
    const f = S.favs[+el.dataset.i]; if (!f) return;
    const t = now(), w = walkTo(S.stops.get(f.stop));
    const v = (S.dep.get(f.stop)?.list || []).filter(x => favHit(f, x) && x.exp - t > -30)
      .map(x => plan(x, w, f.buffer ?? 1)).find(p => p.pace !== 'missed');
    if (v?.visit.veh && S.vehicles.has(v.visit.veh)) selectVehicle(v.visit.veh); else selectStop(f.stop);
  }
  else if (a === 'delfav') {
    e.stopPropagation();
    const f = S.favs[+el.dataset.i]; if (!f) return;
    const i = +el.dataset.i;
    if (S.confirmDel === i) { S.confirmDel = null; S.favs.splice(i, 1); S.forceHero = null; saveFavs(); renderBeacons(); renderDynamic(true); toast('Poistettu omista busseista'); }
    else { S.confirmDel = i; renderDynamic(true); clearTimeout(S.confirmT); S.confirmT = setTimeout(() => { S.confirmDel = null; renderDynamic(); }, 3500); }
  }
  else if (a === 'star') {
    e.stopPropagation();
    const code = S.focus.id, line = el.dataset.line, dest = el.dataset.dest, f = findFav(line, code, dest);
    if (f) { S.favs = S.favs.filter(x => x !== f); toast('Poistettu omista busseista'); }
    else { S.favs.push({ line, stop: code, name: S.stops.get(code)?.name || code, head: dest, buffer: 1 }); toast(`Linja ${line} lisätty omiin busseihin`); }
    saveFavs(); renderBeacons(); renderDynamic(true);
  }
  else if (a === 'pickstop') { S.addStop = el.dataset.code; S.view = 'add2'; render(); }
  else if (a === 'pickline') { S.addLine = { line: el.dataset.line, dest: el.dataset.dest }; S.view = 'add3'; render(); }
  else if (a === 'manualline') { const l = $('#ml').value.trim().toUpperCase(); if (l) { S.addLine = { line: l, dest: '' }; S.view = 'add3'; render(); } }
  else if (a === 'back2') { S.view = 'add2'; render(); }
  else if (a === 'buf') { S.addBuffer = clamp(S.addBuffer + +el.dataset.d, 0, 10); $('#bufv').textContent = S.addBuffer + ' min'; }
  else if (a === 'savefav') {
    const st = S.stops.get(S.addStop), { line, dest } = S.addLine;
    const label = $('#flabel').value.trim(), old = findFav(line, st.code, dest);
    // Already saved: update it instead of silently ignoring the new name and settings.
    if (old) Object.assign(old, { buffer: S.addBuffer, when: S.addWhen || 'auto' }, label ? { label } : {});
    else S.favs.push({ line, stop: st.code, name: st.name, head: dest || '', buffer: S.addBuffer, label, when: S.addWhen || 'auto' });
    saveFavs(); S.view = 'home'; setSnap(1); render(); renderBeacons(); pollDepartures(true); toast(old ? 'Oma bussi päivitetty ★' : 'Tallennettu ★');
  }
});

function fitLine(line) {
  const pts = [...S.vehicles.values()].filter(v => lineKey(v.line) === lineKey(line)).map(v => v.pos);
  if (!pts.length || !map) return;
  const b = pts.reduce((bb, p) => bb.extend(p), new maplibregl.LngLatBounds(pts[0], pts[0]));
  const pad = sheetPadding();
  let cam = null;
  try { cam = map.cameraForBounds(b, { padding: pad, maxZoom: 15, bearing: map.getBearing() }); } catch {}
  const c = b.getCenter();
  map.easeTo({ center: cam?.center || c, zoom: cam?.zoom ? cam.zoom - .6 : 11.8, pitch: 45, padding: pad, duration: 1200 });
}

$('#btnLocate').addEventListener('click', () => {
  if (!S.me) { toast(S.gpsDenied ? 'Sijainti ei ole sallittu' : 'Haetaan sijaintia…'); startGPS(); return; }
  map?.easeTo({ center: S.me, zoom: Math.max(map.getZoom(), 15.5), padding: sheetPadding(), duration: 900 });
});
$('#btnPitch').addEventListener('click', () => {
  if (!map) return;
  const flat = map.getPitch() < 20;
  map.easeTo({ pitch: flat ? 62 : 0, duration: 800 });
  $('#btnPitch span').textContent = flat ? '3D' : '2D';
});
// Satellite (aerial photo) map: National Land Survey of Finland orthophotos through the Kulku proxy.
const ORTO = (location.hostname.endsWith('.netlify.app') ? '' : 'https://kulku.netlify.app') + '/api/orto/{z}/{x}/{y}';
$('#btnSat').addEventListener('click', async () => {
  if (!map) return;
  if (!S.sat) {
    try { const r = await fetch(ORTO.replace('{z}/{x}/{y}', '14/9206/4738')); if (!r.ok) throw 0; }
    catch { toast('Satelliittikuva ei ole vielä käytössä'); return; }
  }
  S.sat = !S.sat; store.set('kulku.sat', S.sat); applySat();
  toast(S.sat ? 'Satelliittikuva' : 'Kartta');
});
$('#btnNorth').addEventListener('click', () => map?.easeTo({ bearing: 0, duration: 700 }));

// ---------- loops ----------
async function pollDepartures(force) {
  const codes = new Set(S.favs.map(f => f.stop));
  if (S.view === 'home' && snapIdx > 0) nearestStops(4).forEach(s => codes.add(s.code));
  if (S.focus?.type === 'stop') codes.add(S.focus.id);
  await Promise.all([...codes].map(c => departures(c, force ? 0 : 10)));
  renderDynamic();
}

async function startMap() {
  try { await initMap(); } catch (e) {
    // No map (old phone or no connection): times, routes and favourites still work.
    console.warn('map', e); map = undefined; document.body.classList.add('nomap');
    if (snapIdx < 2) setSnap(2);
    return;
  }
  syncMarkers(); renderBeacons(); updateWalkLine(); showMe(true);
  if (S.focus?.type === 'vehicle') followFocus(true);
  else if (S.focus?.type === 'stop') map.jumpTo({ center: S.stops.get(S.focus.id)?.pos || TURKU, zoom: 16, padding: sheetPadding() });
  else if (S.lineFilter) fitLine(S.lineFilter);
}

async function main() {
  setSnap(1, false);
  render();
  // Position, buses and departures start at once; the map joins in when it is ready.
  startGPS();
  loadStatic().then(() => { pollDepartures(); if (/^#(stop|fav)-/.test(location.hash) && !S.focus && S.view === 'home') handleHash(); });
  refreshVehicles().then(() => { if (!/^#stop-/.test(location.hash) || S.stops.size) handleHash(); });
  startMap();
  addEventListener('hashchange', handleHash);
  setInterval(() => { if (!document.hidden) refreshVehicles(); }, 4000);
  startPrecipitation($('#fx'), () => S.set.fx ? S.weather : null, () => map?.getBearing() || 0);
  const wx = new URLSearchParams(location.search).get('wx');
  const loadWeather = async () => {
    try {
      S.weather = await fetchWeather();
      if (wx) Object.assign(S.weather, { kind: wx, intensity: .7, walkFactor: wx === 'snow' ? 1.2 : 1.04, note: '' });
      if (map?.isStyleLoaded()) applySun(map, S.weather);
      renderDynamic();
    } catch {}
  };
  loadWeather();
  setInterval(loadWeather, 10 * 60000);
  setInterval(() => { if (map?.isStyleLoaded()) applySun(map, S.weather); }, 5 * 60000);
  pollDepartures(true);
  loadAlerts(); setInterval(() => { if (!document.hidden) loadAlerts(); }, 5 * 60000);
  setInterval(() => { if (!document.hidden) loadLastBus(); }, 30000); setTimeout(loadLastBus, 4000);
  setInterval(() => { if (!document.hidden) pollDepartures(); }, 12000);
  setInterval(() => { if (!document.hidden && S.view === 'trip' && S.trip.dest && S.trip.plans && S.trip.mode === 'now' && !S.trip.busy && Date.now() - S.trip.at > 60000) planTrip(S.trip.dest, true); }, 15000);
  setInterval(() => { if (!document.hidden && S.view !== 'add1' && S.view !== 'add2' && S.view !== 'add3') renderDynamic(); }, 1000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js' + new URL(import.meta.url).search).catch(() => {});
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { refreshVehicles(); pollDepartures(true); } });
}
main();
