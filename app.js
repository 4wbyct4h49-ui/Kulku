// Kulku: Turun bussit livenä 3D-kartalla. Data: Föli open data (data.foli.fi).
import { mountBus3D } from './bus3d.js?v=20';
import { createBusLayer } from './bus3dmap.js?v=20';
import { applySun, fetchWeather, weatherLabel, startPrecipitation, sunDay } from './sky.js?v=20';
import { addBuildings } from './buildings.js?v=20';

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
// People who open the old address (moved.html) bring their own buses and places along in the link, once: #m={favs,places,set,to}.
(function moveIn() {
  if (!location.hash.startsWith('#m=')) return;
  let d = null; try { d = JSON.parse(decodeURIComponent(location.hash.slice(3))); } catch {}
  const text = (v, max = 90) => typeof v === 'string' ? v.slice(0, max) : '';
  const to = text(d?.to, 500);
  try { history.replaceState(null, '', location.pathname + location.search + (to[0] === '#' ? to : '')); } catch {}
  if (!d || store.get('kulku.moved', false)) return;
  const add = (key, list, clean, same) => {
    const have = store.get(key, []);
    for (const x of Array.isArray(list) ? list.slice(0, 50) : []) { const y = x && clean(x); if (y && !have.some(h => same(h, y))) have.push(y); }
    if (have.length) store.set(key, have);
  };
  add('kulku.favs', d.favs, f => /^\w{1,6}$/.test(f.line ?? '') && /^\w{1,12}$/.test(f.stop ?? '') && { line: String(f.line), stop: String(f.stop), name: text(f.name), head: text(f.head), label: text(f.label),
    buffer: clamp(Math.round(+f.buffer) || 0, 0, 15), when: ['morning', 'evening'].includes(f.when) ? f.when : 'auto' }, (a, b) => a.line === b.line && a.stop === b.stop && (a.head || '') === b.head);
  add('kulku.places', d.places, p => Array.isArray(p.pos) && p.pos.length === 2 && p.pos.every(Number.isFinite) && text(p.name) && { name: text(p.name), sub: text(p.sub), label: text(p.label), pos: p.pos },
    (a, b) => a.label && a.label === b.label || a.name === b.name);
  if (d.set && typeof d.set === 'object' && !store.get('kulku.set', null)) store.set('kulku.set', Object.fromEntries(['bus3d', 'fx', 'flat', 'big'].filter(k => typeof d.set[k] === 'boolean').map(k => [k, d.set[k]])));
  store.set('kulku.moved', true);
})();
const fmtClock = t => new Date(t * 1000).toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Helsinki' });
const fmtDur = s => { s = Math.max(0, s); if (s < 60) return '<1 min'; const m = Math.floor(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const mins = s => Math.max(0, Math.floor(s / 60));
const fmtDist = m => m < 1000 ? `${Math.round(m / 10) * 10}\u00a0m` : `${(m / 1000).toFixed(1).replace('.', ',')}\u00a0km`;
const fmtDelay = d => Math.abs(d) < 60 ? 'ajoissa' : d > 0 ? `${Math.floor(d / 60)} min myöhässä` : `${Math.floor(-d / 60)} min etuajassa`;
// "7 min päästä", "klo 16.27", "huomenna klo 7.35": how people say it, whichever is easiest to grasp.
const fmtIn = (s, t = now() + s) => s < 60 ? 'nyt' : s < 3600 ? `${Math.floor(s / 60)} min päästä` : fmtWhen(t);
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
const svg = (d, k = 'st') => `<svg class="${k}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const STAR = 'M12 3.2l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 9.7l6.1-.9z';
const ICON = {
  bus: svg('<path d="M6 2h12a3 3 0 0 1 3 3v12a2 2 0 0 1-1 1.7V21a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-2H7v2a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-2.3A2 2 0 0 1 3 17V5a3 3 0 0 1 3-3zm-.5 4v5h13V6zm1.5 8.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm10 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z"/>', 'fl'),
  walk: svg('<path d="M13.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9.8 8.9 7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3A7.3 7.3 0 0 0 19 13v-2c-1.9 0-3.5-1-4.3-2.4l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1L6 8.3V13h2V9.6z"/>', 'fl'),
  run: svg('<path d="M13.5 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9.9 19.4 9 23l-2.1-.5 1.2-5.1 2.2 2zM17 13v-2c-1.9 0-3.4-1-4.2-2.3l-1-1.6C11.4 6.4 10.7 6 10 6c-.3 0-.5 0-.8.1L4 8.3V13h2V9.6l1.8-.7-1.6 8.1L11 18l1.3-5.6L14.5 14v6h2v-7.5l-2.1-2 .6-3A7.3 7.3 0 0 0 17 13z"/>', 'fl'),
  stand: svg('<path d="M12 5.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM10 7h4a2 2 0 0 1 2 2v6h-2v8h-4v-8H8V9a2 2 0 0 1 2-2z"/>', 'fl'),
  star: svg(`<path d="${STAR}"/>`),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  chev: svg('<path d="M9 5l7 7-7 7"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="6.8"/><circle cx="12" cy="12" r="8.9" stroke-width="2.6" stroke-linecap="butt" stroke-dasharray="2.9 4.09"/>'),
  home: svg('<path d="M4 11.5 12 4.5l8 7M6.2 10v9.5h4.1V14.5h3.4v5h4.1V10"/>'),
  work: svg('<rect x="3.5" y="7.5" width="17" height="12" rx="2.4"/><path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M3.5 13h17"/>'),
  pin: svg('<path d="M12 21.2s7-6 7-11.4a7 7 0 0 0-14 0c0 5.4 7 11.4 7 11.4z"/><circle cx="12" cy="9.8" r="2.4"/>'),
  me: svg('<path d="M20.5 3.5 3.5 10.6l7 2.4 2.4 7z"/>'),
  clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.2V12l3.2 2"/>'),
  share: svg('<path d="M12 15V4M8 7.6l4-4 4 4M6.5 11H5v9h14v-9h-1.5"/>'),
  eye: svg('<circle cx="12" cy="12" r="6.2"/><circle cx="12" cy="12" r="1.4"/><path d="M12 2.6v3.2M12 18.2v3.2M2.6 12h3.2M18.2 12h3.2"/>'),
  swap: svg('<path d="M8 4.5v14M4.6 15.2 8 18.6l3.4-3.4M16 19.5v-14M12.6 8.8 16 5.4l3.4 3.4"/>'),
  moon: svg('<path d="M20 14.4A8.4 8.4 0 1 1 9.6 4a6.9 6.9 0 0 0 10.4 10.4z"/>'),
  flag: svg('<path d="M6 21V4.2h11.2L15 8.4l2.2 4.2H6"/>'),
  check: svg('<path d="M5 12.6 9.6 17 19 7.4"/>'),
  warn: svg('<path d="M12 4.2 21 19.6H3zM12 10.2v4.2M12 17v.1"/>'),
  live: '<i class="live" aria-label="Bussi on seurannassa"></i>'
};
const PACE = {
  atStop: { t: 'Olet pysäkillä', c: 'var(--good)', i: ICON.stand },
  relaxed: { t: 'Ehdit kävellen', c: 'var(--good)', i: ICON.walk },
  leaveNow: { t: 'Lähde nyt', c: 'var(--accent)', i: ICON.walk },
  brisk: { t: 'Kävele reippaasti', c: 'var(--warn)', i: ICON.walk },
  run: { t: 'Juokse!', c: 'var(--hot)', i: ICON.run },
  missed: { t: 'Et ehdi', c: 'var(--bad)', i: ICON.close }
};

// ---------- state ----------
const S = {
  vehicles: new Map(), markers: new Map(), anim: new Map(),
  heading: new Map(), anchor: new Map(), speed: new Map(), sample: new Map(),
  stops: new Map(), stopList: [], routes: new Map(),
  offset: 0, lastUpdate: 0, online: true, gtfs: null,
  me: null, meMarker: null, favs: store.get('kulku.favs', []),
  dep: new Map(), shapes: new Map(),
  view: 'home', focus: null, follow: true, lineFilter: null,
  calls: new Map(), groups: [], lines: new Map(), recent: store.get('kulku.recent', []),
  beacons: new Map(), bus3d: null,
  walk: new Map(), walkBusy: new Set(), weather: null,
  meHist: [], meSpeed: 0, meHeading: null,
  onboard: null, onboardDest: null, obManual: false, obScore: new Map(), obFar: 0, obWarned: null,
  forceHero: null,
  set: Object.assign({ bus3d: true, fx: true, flat: false, big: false }, store.get('kulku.set', {}))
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
      const ver = S.gtfs + '/2'; // the number after the slash is the format of the saved copy
      if (cached?.v === ver) return; // timetable version unchanged: the saved stop list is current
      const [stops, routes] = await Promise.all([getJSON(`/gtfs/v0/${S.gtfs}/stops`, 45000), getJSON(`/gtfs/v0/${S.gtfs}/routes`, 45000)]);
      const slim = { v: ver,
        stops: Object.entries(stops).map(([k, s]) => [s.stop_code || k, s.stop_name, +s.stop_lon, +s.stop_lat]),
        routes: routes.map(r => [r.route_short_name, r.route_long_name || '', r.route_color || '', r.route_id])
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
  S.routes = new Map(d.routes.map(([line, name, color, id]) => [lineKey(line), { line, name, color, id }]));
  groupStops();
  for (const [id, m] of S.markers) styleMarker(id, m.el);
  renderBeacons();
  // Fresh stop data must not wipe out what someone is typing or the place they have scrolled to.
  addStopDots();
  if (S.view === 'stop' || S.view === 'group' || S.view === 'line') render(); else renderDynamic(true);
}

// Stops that belong together: both sides of a street, or the platforms of a square ("Kauppatori A1", "Kauppatori B4").
const PLATFORM = /,?\s+(?:laituri\s+\w+|tulolaituri|[A-ZÅÄÖ]{1,2}\d{0,2})$/;
function groupStops() {
  const by = new Map();
  for (const s of S.stopList) { const n = s.name.replace(PLATFORM, ''); if (!by.has(n)) by.set(n, []); by.get(n).push(s); }
  S.groups = [];
  for (const [name, list] of by) {
    const near = [];
    for (const s of list) {
      let g = near.find(c => dist(c.stops[0].pos, s.pos) < 450);
      if (!g) { g = { name, stops: [], key: s.code }; near.push(g); }
      g.stops.push(s); s.group = g;
    }
    S.groups.push(...near);
  }
}
const platformOf = st => st.group && st.name !== st.group.name ? st.name.slice(st.group.name.length).replace(/^[,\s]+/, '') : '';

function parseVehicle(id, v) {
  const lon = +v.longitude, lat = +v.latitude;
  return {
    id, line: v.publishedlinename || v.lineref || '?', dest: v.destinationname || '', origin: v.originname || '',
    disp: v.next_destinationdisplay || v.destinationname || '', dir: v.__directionid != null ? +v.__directionid : null, nextAimed: v.next_aimeddeparturetime || v.next_aimedarrivaltime || null,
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
    indexCalls();
    S.lastUpdate = Date.now(); S.online = true;
    syncMarkers();
    detectOnboard();
    guideTick();
    followFocus();
    renderDynamic();
  } catch { S.online = false; } finally { vmBusy = false; }
}

// Which buses are on their way to which stop. The live feed lists every coming stop of every bus,
// so departures around you need no extra requests.
function indexCalls() {
  const m = new Map(), add = (code, v, exp, aimed) => {
    if (!code || !exp) return;
    if (!m.has(code)) m.set(code, []);
    m.get(code).push({ id: v.trip, line: v.line, dest: v.disp, veh: v.id, monitored: v.monitored, exp, aimed: aimed || exp, delay: aimed ? exp - aimed : 0 });
  };
  for (const v of S.vehicles.values()) if (v.onward.length) { // the last call is where the bus empties: nothing to board there
    add(v.nextCode, v, v.nextT, v.nextAimed);
    for (const o of v.onward.slice(0, -1)) add(o.code, v, o.exp, o.aimed);
  }
  S.calls = m;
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
    })).filter(x => x.exp && !callsLeft(x, code, 1)).sort((a, b) => a.exp - b.exp);
    S.dep.set(code, { t: Date.now(), list });
    if (S.favs.some(f => f.stop === code && !list.some(v => favHit(f, v)))) loadNext(code);
    return list;
  } catch { return c?.list || []; }
}

// True when this bus has fewer than n stops left after this one: it ends here, or so close that it takes nobody anywhere.
function callsLeft(x, code, n) {
  const v = S.vehicles.get(x.veh); if (!v || v.trip !== x.id || !v.onward.length) return false;
  return v.onward.slice(-n).some(o => o.code === code && Math.abs(o.exp - x.exp) < 180);
}
const sameDest = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const favHit = (f, v) => lineKey(v.line) === lineKey(f.line) && (!f.head || sameDest(v.dest, f.head));
// The live feed only covers the next hour or so. For nights and rare lines, ask the timetable when each line leaves next.
S.next = new Map();
async function loadNexts(codes) {
  const stale = codes.filter(code => { const c = S.next.get(code); return !c || (!c.busy && Date.now() - c.t > (c.list.some(x => x.t < now()) ? 60000 : 10 * 60000)); }).slice(0, 32);
  if (!stale.length || !hasRouting()) return;
  for (const code of stale) S.next.set(code, { t: Date.now(), list: S.next.get(code)?.list || [], busy: true });
  let got = null;
  try {
    const d = S.dtKey ? await dtFetch(`${DT}/routing/v2/waltti/gtfs/v1`, { query: NEXTS_Q, variables: { ids: stale.map(c => 'FOLI:' + c) } }) : await dtFetch(PROXY, { op: 'nexts', stops: stale });
    got = new Map((d.data?.stops || []).filter(Boolean).map(st => {
      const best = new Map();
      for (const p of st.stoptimesForPatterns || []) {
        const x = p.stoptimes?.[0], line = p.pattern?.route?.shortName; if (!x || !line) continue;
        const it = { line, dest: x.headsign || p.pattern.headsign || '', t: x.serviceDay + x.scheduledDeparture }, k = lineKey(line) + '|' + it.dest.toLowerCase();
        if (!best.has(k) || best.get(k).t > it.t) best.set(k, it);
      }
      return [String(st.code), [...best.values()].sort((a, b) => a.t - b.t)];
    }));
  } catch {}
  for (const code of stale) S.next.set(code, { t: Date.now() - (got ? 0 : 9.5 * 60000), list: got ? got.get(code) || [] : S.next.get(code)?.list || [] }); // after a failure, try again in half a minute
  renderDynamic();
}
const loadNext = code => loadNexts([code]).then(() => S.next.get(code)?.list || []);
const nextWait = code => S.next.get(code)?.busy ? 'Haetaan seuraavaa lähtöä…' : 'Ei lähtöjä lähiaikoina.';
// Everything known about departures from a stop, best source first: the stop's live feed (about an hour ahead),
// buses already on the road, then the timetable.
function timesAt(code) {
  const t = now(), c = S.dep.get(code), fresh = c && Date.now() - c.t < 90000;
  const out = (fresh ? c.list : S.calls.get(code) || []).filter(v => v.exp - t > -30);
  for (const x of S.next.get(code)?.list || []) {
    if (x.t < t || (fresh && x.t < t + 2400)) continue;
    if (out.some(v => lineKey(v.line) === lineKey(x.line) && sameDest(v.dest, x.dest) && (v.exp <= x.t || Math.abs(v.aimed - x.t) < 90))) continue;
    out.push({ id: `${x.line}-${x.t}`, line: x.line, dest: x.dest, veh: null, monitored: false, aimed: x.t, exp: x.t, delay: 0 });
  }
  return out.sort((a, b) => a.exp - b.exp);
}

// A line's two directions with stops and shape, from the timetable, so that a line has a page even at night.
async function loadLine(line) {
  const k = lineKey(line), r = S.routes.get(k), c = S.lines.get(k);
  if (!r?.id || !hasRouting() || c?.dirs || (c && Date.now() - c.t < 30000)) return c;
  S.lines.set(k, { t: Date.now(), dirs: null });
  try {
    const variables = { id: 'FOLI:' + r.id, day: helInput(now()).slice(0, 10).replace(/-/g, '') };
    const d = S.dtKey ? await dtFetch(`${DT}/routing/v2/waltti/gtfs/v1`, { query: LINE_Q, variables }) : await dtFetch(PROXY, { op: 'line', route: r.id, day: variables.day });
    const by = new Map();
    for (const p of d.data?.route?.patterns || []) { // of the many variants of a direction, the one driven most today
      const w = p.tripsForDate.length * 1000 + p.stops.length, b = by.get(p.directionId);
      if (!b || w > b.w) by.set(p.directionId, { w, dir: p.directionId, head: p.headsign || '', stops: p.stops.map(x => String(x.code)), geom: decodePoly(p.patternGeometry?.points || '') });
    }
    if (by.size) S.lines.set(k, { t: Date.now(), dirs: [...by.values()].sort((a, b) => a.dir - b.dir) });
  } catch {}
  return S.lines.get(k);
}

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
  if (S.view === 'home' && !S.onboard && !S.guide) { const h = heroFav(); return h ? S.stops.get(h.stop) : null; }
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
let nearCache = {};
function nearestStops(n, within = Infinity) {
  if (!S.me) return [];
  if (nearCache.src !== S.stopList || dist(nearCache.at, S.me) > 15) {
    const k = Math.cos(rad(S.me[1]));
    const list = S.stopList.map(s => [s, ((s.pos[0] - S.me[0]) * k) ** 2 + (s.pos[1] - S.me[1]) ** 2]).sort((a, b) => a[1] - b[1]).slice(0, 40)
      .map(([s]) => ({ s, d: dist(S.me, s.pos) }));
    nearCache = { src: S.stopList, at: S.me, list };
  }
  return nearCache.list.filter(x => x.d <= within).slice(0, n).map(x => x.s);
}
// A quick walking estimate that asks nobody; the street route is used where it is already known.
function walkQuick(st) {
  if (!S.me) return null;
  const c = S.walk.get(st.code);
  if (c && dist(c.from, S.me) < 60) return { ...c, seconds: c.sec * WF() };
  const meters = dist(S.me, st.pos) * 1.3;
  return { meters, sec: meters / WALK, seconds: meters / WALK * WF() };
}

// ---------- map ----------
let map;
async function pickStyle() {
  for (const s of ['dark', 'fiord', 'liberty']) {
    try { const r = await fetchT(`https://tiles.openfreemap.org/styles/${s}`, {}, 15000); if (r.ok) return r.json(); } catch {}
  }
  throw new Error('offline');
}

const tilt = deg => S.set.flat ? 0 : deg; // the flat map stays flat whatever the camera does

async function initMap() {
  const saved = store.get('kulku.cam', null);
  map = new maplibregl.Map({
    container: 'map', style: await pickStyle(),
    center: saved?.c || TURKU, zoom: saved?.z || 14.2, pitch: tilt(55), bearing: saved?.b ?? 0,
    maxPitch: 78, attributionControl: { compact: true }, fadeDuration: 0
  });
  map.on('style.load', decorateStyle);
  const turned = () => {
    const b = map.getBearing();
    document.documentElement.style.setProperty('--mb', b);
    $('#compass').style.transform = `rotate(${-b}deg)`;
    $('#btnNorth').hidden = Math.abs(b) < 2; // like in Apple Maps: a compass only when the map is turned
  };
  map.on('rotate', turned); turned();
  const far = () => document.body.classList.toggle('far', map.getZoom() < 13); // from far away the signs of your own stops would only cover the map
  map.on('zoom', far); far();
  for (const ev of ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart']) {
    map.on(ev, e => { if (e.originalEvent && S.follow && (S.view === 'vehicle' || S.view === 'guide')) { S.follow = false; renderDynamic(true); } });
  }
  map.on('moveend', () => store.set('kulku.cam', { c: map.getCenter().toArray(), z: map.getZoom(), b: map.getBearing() }));
  map.on('click', tapMap);
  // The credits stay behind the (i) button once they have been shown.
  map.once('idle', () => setTimeout(() => $('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'), 5000));
}

// Base map colours: streets you can follow and names you can read, on a calm dark ground.
const LAND = { ground: '#0a101c', water: '#143a66', park: '#10261f', path: '#25314a', minor: '#2f3c58', major: '#465a80', motorway: '#5b719c', casing: '#0d1422',
  street: '#c3cfe4', place: '#e6edf9', house: '#1b2539', houseLine: '#33425f' };
let styled = false, labelsFrom, flatHouses = [];
function decorateStyle() {
  const style = map.getStyle();
  const vec = Object.entries(style.sources).find(([, s]) => s.type === 'vector')?.[0];
  // Labels that sit above every road and area layer; buildings and our lines go right under them,
  // so streets never paint across roofs.
  const lastGround = style.layers.reduce((n, l, i) => l.type !== 'symbol' ? i : n, -1);
  const firstSymbol = labelsFrom = style.layers.slice(lastGround + 1).find(l => l.type === 'symbol')?.id;
  const paint = (id, k, v) => { try { map.setPaintProperty(id, k, v); } catch {} }, lay = (id, k, v) => { try { map.setLayoutProperty(id, k, v); } catch {} };
  const local = ['coalesce', ['get', 'name:fi'], ['get', 'name']];
  flatHouses = [];
  for (const { id, type } of style.layers) {
    if (type === 'background') paint(id, 'background-color', LAND.ground);
    else if (type === 'fill-extrusion') lay(id, 'visibility', 'none');
    else if (type === 'fill') {
      if (/water/.test(id)) paint(id, 'fill-color', LAND.water);
      else if (/park/.test(id)) paint(id, 'fill-color', LAND.park);
      else if (/building/.test(id)) { flatHouses.push(id); paint(id, 'fill-color', LAND.house); paint(id, 'fill-outline-color', LAND.houseLine); }
    } else if (type === 'line') {
      if (/waterway/.test(id)) paint(id, 'line-color', LAND.water);
      else if (/casing/.test(id)) paint(id, 'line-color', LAND.casing);
      else if (/motorway/.test(id)) paint(id, 'line-color', LAND.motorway);
      else if (/major/.test(id)) paint(id, 'line-color', LAND.major);
      else if (/minor/.test(id) && /highway/.test(id)) { paint(id, 'line-color', LAND.minor); paint(id, 'line-opacity', 1); }
      else if (/path/.test(id)) paint(id, 'line-color', LAND.path);
    } else if (type === 'symbol') {
      if (/poi/.test(id)) lay(id, 'visibility', 'none');
      else if (/highway_name/.test(id)) {
        lay(id, 'text-field', local); lay(id, 'text-transform', 'none'); lay(id, 'text-size', ['interpolate', ['linear'], ['zoom'], 13, 11, 17, 15]);
        paint(id, 'text-color', LAND.street); paint(id, 'text-halo-color', '#060a13'); paint(id, 'text-halo-width', 1.6);
      } else if (/^place/.test(id)) {
        lay(id, 'text-field', local); lay(id, 'text-size', /suburb|other/.test(id) ? 12 : 14);
        paint(id, 'text-color', LAND.place); paint(id, 'text-halo-color', '#060a13'); paint(id, 'text-halo-width', 1.6);
      } else if (/water_name/.test(id)) { lay(id, 'text-field', local); paint(id, 'text-color', '#8fbdf0'); paint(id, 'text-halo-color', '#0a1a30'); }
    }
  }
  if (vec) addBuildings(map, vec, firstSymbol, sunDay());
  const line = (id, source, paintProps, filter) => map.addLayer({ id, type: 'line', source, ...(filter ? { filter } : {}), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: paintProps }, firstSymbol);
  const none = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
  if (!map.getSource('route')) {
    map.addSource('route', none);
    line('route-edge', 'route', { 'line-color': '#050912', 'line-width': 9, 'line-opacity': .75 });
    line('route-core', 'route', { 'line-color': '#5cdcff', 'line-width': 5 });
  }
  if (!map.getSource('walk')) {
    map.addSource('walk', none);
    line('walk-edge', 'walk', { 'line-color': '#0a1a30', 'line-width': 9, 'line-opacity': .7 });
    line('walk-dots', 'walk', { 'line-color': '#ffffff', 'line-width': 5, 'line-dasharray': [0.1, 1.8] });
  }
  if (!map.getSource('trip')) {
    map.addSource('trip', none);
    line('trip-edge', 'trip', { 'line-color': '#050912', 'line-width': 10, 'line-opacity': .75 }, ['!', ['get', 'walk']]);
    line('trip-ride', 'trip', { 'line-color': ['get', 'c'], 'line-width': 6 }, ['!', ['get', 'walk']]);
    line('trip-walk', 'trip', { 'line-color': '#ffffff', 'line-width': 5, 'line-dasharray': [0.1, 1.8] }, ['get', 'walk']);
  }
  styled = true;
  addStopDots();
  setBus3D(S.set.bus3d);
  applyLook();
  applySun(map, S.weather);
  updateWalkLine();
  if (S.route) setRoute(S.route.coords, S.route.color);
  drawTrip(true);
}

// Every stop as a dot you can tap; names appear when you are close enough to read them.
function addStopDots() {
  if (!map || !styled || !S.stopList.length) return;
  const data = { type: 'FeatureCollection', features: S.stopList.map(s => ({ type: 'Feature', properties: { c: s.code, n: s.name }, geometry: { type: 'Point', coordinates: s.pos } })) };
  const src = map.getSource('stops'); if (src) { src.setData(data); return; }
  map.addSource('stops', { type: 'geojson', data });
  map.addLayer({ id: 'k-stops', type: 'circle', source: 'stops', minzoom: 13.8, paint: {
    'circle-radius': ['interpolate', ['linear'], ['zoom'], 13.8, 1.8, 15.5, 4, 18, 8], 'circle-color': '#f2f7ff',
    'circle-stroke-color': '#1566d6', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 13.8, .8, 16, 2, 18, 3], 'circle-opacity': .95 } }, labelsFrom);
  map.addLayer({ id: 'k-stopnames', type: 'symbol', source: 'stops', minzoom: 16.2, layout: { 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Regular'], 'text-size': 12,
    'text-anchor': 'top', 'text-offset': [0, .8], 'text-optional': true }, paint: { 'text-color': '#ffffff', 'text-halo-color': '#0b2c5c', 'text-halo-width': 1.6 } },
    map.getLayer('k-bus3d') ? 'k-bus3d' : undefined);
}
function tapMap(e) {
  if (!map.getLayer('k-stops') || map.getZoom() < 13.8) return;
  const r = 18, p = e.point; let best = null, bd = 1e9;
  for (const f of map.queryRenderedFeatures([[p.x - r, p.y - r], [p.x + r, p.y + r]], { layers: ['k-stops'] })) {
    const q = map.project(f.geometry.coordinates), d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bd) { bd = d; best = String(f.properties.c); }
  }
  if (best) openStop(best);
}

// 3D houses, flat city map or aerial photo: one place decides what is visible.
function applyLook() {
  $('#btnPitch').classList.toggle('on', !S.set.flat);
  $('#btnSat').classList.toggle('on', !!S.sat);
  if (!map?.getLayer('k-buildings')) return;
  const sat = !!S.sat, flat = !!S.set.flat;
  if (sat && !map.getSource('orto')) map.addSource('orto', { type: 'raster', tiles: [ORTO], tileSize: 256, minzoom: 5, maxzoom: 16,
    bounds: [18, 58.5, 33, 71], attribution: 'Ilmakuva © <a href="https://www.maanmittauslaitos.fi/">Maanmittauslaitos</a>' });
  // The photo sits under our route lines and labels; the drawn 3D blocks would hide the real roofs, so they rest.
  if (sat && !map.getLayer('k-sat')) map.addLayer({ id: 'k-sat', type: 'raster', source: 'orto',
    paint: { 'raster-brightness-max': .86, 'raster-saturation': -.12, 'raster-contrast': .05, 'raster-fade-duration': 150 } }, 'k-buildings');
  const show = (id, on) => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); };
  show('k-sat', sat);
  for (const id of ['k-buildings', 'k-walls', 'k-roofs', 'k-roofs3d']) show(id, !sat && !flat);
  for (const id of flatHouses) show(id, !sat && flat);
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
  const line = S.lineFilter || (S.focus?.type === 'vehicle' ? S.vehicles.get(S.focus.id)?.line : null);
  return { sel, dim: !sel && !!line && lineKey(v.line) !== lineKey(line) };
}
const restyle = () => { for (const [id, m] of S.markers) styleMarker(id, m.el); };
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
  if (color) { map.setPaintProperty('route-core', 'line-color', color); }
}

function makeMarkerEl(id) {
  const el = document.createElement('div');
  el.className = 'bus';
  el.innerHTML = '<div class="sh"></div><div class="cone"></div><div class="orb"><span></span></div><div class="late"></div>';
  el.addEventListener('click', e => { e.stopPropagation(); openVehicle(id); });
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
// With the sheet fully open the map is hidden: nothing is drawn, so lists scroll smoothly and the battery lasts.
const covered = () => snapIdx === 2 && innerWidth < 700;
function settleMarkers() {
  for (const [id, m] of S.markers) { const v = S.vehicles.get(id); if (v) { m.cur = v.pos; m.mk.setLngLat(v.pos); } }
  S.anim.clear(); map?.triggerRepaint();
}
function animate(t) {
  if (covered()) { S.anim.clear(); animating = false; return; }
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
  const legs = S.view === 'route' ? routeNow()?.legs : S.view === 'guide' ? S.guide?.legs : null;
  const want = new Set(legs ? legs.filter(l => l.mode !== 'WALK' && l.from.stop).map(l => String(l.from.stop.code)) : S.favs.map(f => f.stop));
  if (S.focus?.type === 'stop') want.add(S.focus.id);
  for (const [code, b] of S.beacons) if (!want.has(code)) { b.remove(); S.beacons.delete(code); }
  for (const code of want) {
    const st = S.stops.get(code); if (!st) continue;
    let b = S.beacons.get(code);
    if (!b) {
      const el = document.createElement('div');
      el.className = 'beacon';
      el.innerHTML = `<div class="tag">${ICON.bus}<span></span></div><div class="pole"></div><div class="foot"></div>`;
      el.querySelector('span').textContent = st.name;
      el.addEventListener('click', e => { e.stopPropagation(); openStop(code); });
      b = new maplibregl.Marker({ element: el, anchor: 'bottom', pitchAlignment: 'viewport', rotationAlignment: 'viewport' }).setLngLat(st.pos).addTo(map);
      S.beacons.set(code, b);
    }
    b.getElement().classList.toggle('hl', !!legs || (S.focus?.type === 'stop' && S.focus.id === code));
  }
}

function sheetPadding() { return innerWidth >= 700 ? { top: 60, bottom: 40, left: 460, right: 80 } : { top: 70, bottom: Math.round(Math.min(sheetVisible(), innerHeight * .6) + 20), left: 24, right: 64 }; }

function followFocus(first) {
  if (!S.follow || !map || covered()) return;
  if (S.view === 'guide') { followGuide(first); return; }
  if (S.view !== 'vehicle') return;
  const v = S.vehicles.get(S.focus.id); if (!v) return;
  const h = headingOf(v);
  map.easeTo({
    center: v.pos, bearing: S.set.flat ? 0 : h ?? map.getBearing(), pitch: tilt(60),
    zoom: first ? Math.max(map.getZoom(), 15.6) : map.getZoom(),
    padding: sheetPadding(), duration: first ? 1200 : 3400, easing: x => x
  });
}

// ---------- GPS ----------
// New people get to press a button that says why before iOS asks for permission.
async function initGPS() {
  if (!navigator.geolocation) { S.gps = 'none'; return; }
  let ok = store.get('kulku.gps', S.favs.length > 0);
  if (!ok) try { ok = (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted'; } catch {}
  if (ok) startGPS(); else { S.gps = 'ask'; renderDynamic(true); }
}
function startGPS() {
  if (!navigator.geolocation) return;
  if (S.gps !== 'on') S.gps = 'wait';
  if (S.watch != null) navigator.geolocation.clearWatch(S.watch);
  S.watch = navigator.geolocation.watchPosition(p => {
    if (S.gps !== 'on') { S.gps = 'on'; store.set('kulku.gps', true); }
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
    showMe(first);
    guideTick();
    if (first) { renderDynamic(true); pollDepartures(); loadLastBus(); if (S.view === 'trip' && !S.trip.from) planTrip(); } else renderDynamic();
  }, err => { if (err.code === 1) { S.gps = 'denied'; store.set('kulku.gps', false); renderDynamic(true); } },
  { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}

function showMe(center) {
  if (!map || !S.me) return;
  if (!S.meMarker) {
    const el = document.createElement('div'); el.className = 'me';
    S.meMarker = new maplibregl.Marker({ element: el }).setLngLat(S.me).addTo(map);
  } else S.meMarker.setLngLat(S.me);
  if (center && S.view === 'home' && dist(S.me, TURKU) < 40000) map.easeTo({ center: S.me, zoom: 15.4, pitch: tilt(55), padding: sheetPadding(), duration: 1200 });
}

// ---------- bottom sheet ----------
// Three heights: a strip, half the screen, and full. Pulling the content up opens the sheet first and scrolls
// only when it is fully open, the way Apple Maps does it, so nothing ever stays hidden below the screen edge.
const sheet = $('#sheet'), body = $('#sheetBody');
let snapIdx = 1;
const wide = () => innerWidth >= 700; // on a tablet or computer the sheet is a fixed side panel
const cssPx = name => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
const snaps = () => {
  const H = sheet.offsetHeight; if (wide()) return [H, H, H];
  const end = 18 + cssPx('--sab'), strip = 26 + (body.querySelector('.pk')?.offsetHeight || 80) + end;
  // At half height the first card or list of the home screen can always be read, on a small phone and with big text too.
  const top = S.view === 'home' && body.querySelector('#dyn > .card, #dyn > .list, #dyn > .skel, #dyn > .hint');
  const all = top && (top.matches('.ask') ? top : top.querySelector('.facts')), least = top ? top.offsetTop + 9.5 * parseFloat(document.documentElement.style.fontSize) : 0;
  const need = top ? Math.min(innerHeight * .74, Math.max(top.matches('.ask') ? 0 : least, all ? all.getBoundingClientRect().bottom - sheet.getBoundingClientRect().top + body.scrollTop : 0) + end) : 0;
  return [Math.min(strip, H), Math.round(Math.max(innerHeight * .54, need, Math.min(H, strip + 120))), H];
};
let half = 0, dragging = false; // the half height as it was last set, and whether a finger is moving the sheet
function keepHalf() { if (half && !dragging && !wide() && Math.abs(snaps()[1] - half) > 12) setSnap(1); }
function sheetVisible() { return snaps()[snapIdx]; }
function setSnap(i, anim = true) {
  const was = snapIdx;
  snapIdx = clamp(i, 0, 2);
  sheet.classList.toggle('anim', anim);
  sheet.style.transform = `translate3d(0,${sheet.offsetHeight - snaps()[snapIdx]}px,0)`;
  document.body.dataset.snap = snapIdx; half = snapIdx === 1 ? snaps()[1] : 0; dragging = false;
  if (snapIdx < 2 && !wide() && body.scrollTop) body.scrollTo({ top: 0, behavior: anim ? 'smooth' : 'auto' });
  if (was === 2 && snapIdx < 2) settleMarkers();
}
(function sheetGestures() {
  let g = null, dragged = false;
  const start = (x, y, target) => {
    dragged = false;
    if (wide() || target.closest('#bus3d canvas')) { g = null; return; }
    g = { x, y, y0: new DOMMatrixReadOnly(getComputedStyle(sheet).transform).m42, mode: target.closest('#grab') ? 'sheet' : '', inBody: !!target.closest('#sheetBody'), hist: [] };
  };
  const move = (x, y, e) => {
    if (!g || g.mode === 'native') return;
    if (!g.mode) {
      const dx = x - g.x, dy = y - g.y;
      if (Math.hypot(dx, dy) < 5) return;
      const scrolls = snapIdx === 2 && (dy < 0 || body.scrollTop > 0);
      g.mode = Math.abs(dy) > Math.abs(dx) && !scrolls ? 'sheet' : 'native';
      if (g.mode === 'native') { if (Math.abs(dy) > Math.abs(dx)) document.activeElement?.blur?.(); return; }
      g.y = y;
    }
    if (e.cancelable) e.preventDefault();
    if (!dragged) { dragged = dragging = true; sheet.classList.remove('anim'); document.activeElement?.blur?.(); }
    const to = g.y0 + y - g.y;
    sheet.style.transform = `translate3d(0,${clamp(to, 0, sheet.offsetHeight - 70)}px,0)`;
    if (g.inBody) body.scrollTop = Math.max(0, -to); // past the top the content follows the same finger
    g.hist.push([performance.now(), y]); if (g.hist.length > 5) g.hist.shift();
  };
  const end = () => {
    const w = g; g = null;
    if (!w || w.mode !== 'sheet' || !dragged) return;
    const a = w.hist[0], b = w.hist[w.hist.length - 1], idle = performance.now() - b[0] > 90;
    const v = idle || b[0] === a[0] ? 0 : (b[1] - a[1]) / (b[0] - a[0]); // px per ms, down is positive
    const y = w.y0 + b[1] - w.y;
    if (y < 0) { setSnap(2); if (v < -.15) fling(-v); return; }
    const want = sheet.offsetHeight - (y + v * 190);
    setSnap(snaps().map((s, i) => [Math.abs(s - want), i]).sort((p, q) => p[0] - q[0])[0][1]);
  };
  const fling = v => {
    let last = performance.now();
    const step = t => { const dt = Math.min(34, t - last); last = t; body.scrollTop += v * dt; v *= .997 ** dt; if (v > .03 && !g) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };
  sheet.addEventListener('touchstart', e => { if (e.touches.length === 1) start(e.touches[0].clientX, e.touches[0].clientY, e.target); else end(); }, { passive: true });
  sheet.addEventListener('touchmove', e => { if (e.touches.length === 1) move(e.touches[0].clientX, e.touches[0].clientY, e); }, { passive: false });
  sheet.addEventListener('touchend', end); sheet.addEventListener('touchcancel', end);
  sheet.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || !e.target.closest('#grab,.hdr') || e.target.closest('button,input,a')) return;
    start(e.clientX, e.clientY, e.target);
    const mm = ev => move(ev.clientX, ev.clientY, ev);
    addEventListener('pointermove', mm); addEventListener('pointerup', () => { removeEventListener('pointermove', mm); end(); }, { once: true });
  });
  $('#grab').addEventListener('click', () => { if (!dragged) setSnap(snapIdx === 1 ? 2 : 1); });
  body.addEventListener('wheel', e => { if (snapIdx < 2 && e.deltaY > 0) setSnap(2); }, { passive: true });
  let turned = wide();
  addEventListener('resize', () => {
    setSnap(snapIdx, false);
    if (wide() !== turned) { turned = wide(); requestAnimationFrame(() => { map?.resize(); reframe(); }); } // the phone was turned
  });
  // Typing needs room: open fully at once (an animation would confuse the iPhone keyboard), and keep the list above the keys.
  body.addEventListener('focusin', e => { if (e.target.matches('input')) setSnap(2, false); });
  body.addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement?.matches?.('input')) scrollTo(0, 0); }, 60));
  const vv = window.visualViewport;
  vv?.addEventListener('resize', () => { const kb = innerHeight - vv.height; document.documentElement.style.setProperty('--kb', kb > 120 ? kb + 'px' : '0px'); });
})();

function toast(msg, act) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${act ? `<button>${esc(act.label)}</button>` : ''}`;
  t.classList.toggle('act', !!act); t.classList.add('show');
  if (act) t.querySelector('button').onclick = () => { t.classList.remove('show'); act.fn(); };
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), act ? 6000 : 2600);
}

// ---------- moving between screens ----------
// Every screen opens on top of the previous one, and back always returns exactly there: same list, same place, same map.
// The browser history follows along, so the swipe from the screen edge works too.
const BLANK = { focus: null, lineFilter: null, lineDir: null, group: null, q: '', pick: null, edit: null, only: null, more: false };
const nav = [];
const shot = () => {
  const o = { view: S.view, adding: S.adding, trip: S.trip, snap: snapIdx, top: body.scrollTop, cam: map ? { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() } : null };
  for (const k in BLANK) o[k] = S[k];
  return o;
};
function show(view, st, snap, dir) {
  Object.assign(S, BLANK, st, { view });
  if (snap != null) setSnap(document.body.classList.contains('nomap') ? 2 : snap, view !== 'search');
  render(dir);
}
function go(view, st = {}, snap = null) {
  nav.push(shot());
  try { history.pushState({ n: nav.length }, ''); } catch {}
  show(view, st, snap, 1);
}
let afterBack = null, moves = 0; // afterBack: what to do once the previous screen is back, such as using the address that was just chosen
function restore(n) {
  const o = nav[n]; if (!o) return;
  moves++;
  nav.length = n;
  const { snap, top, cam, view, ...st } = o;
  show(view, st, snap, -1);
  if (snap === 2) body.scrollTop = top;
  if ((view === 'vehicle' || view === 'guide') && S.follow) followFocus(true);
  else if (cam && map && !(view === 'home' && S.guide)) map.easeTo({ ...cam, duration: 700 });
  const f = afterBack; afterBack = null; f?.();
}
function back(steps = 1, then = null) {
  afterBack = then;
  if (!nav.length) { afterBack = null; if (S.view !== 'home') show('home', {}, 1, -1); then?.(); return; }
  const n = Math.max(0, nav.length - steps), my = ++moves;
  if (history.state?.n !== nav.length) { restore(n); return; }
  history.go(n - nav.length);
  setTimeout(() => { if (my === moves) restore(n); }, 400); // the button must work even if the browser stays silent
}
const goHome = then => back(nav.length, then);
addEventListener('popstate', e => { const n = e.state?.n || 0; if (n < nav.length) restore(n); else if (n > nav.length) history.replaceState({ n: nav.length }, ''); });

// ---------- drawing the sheet ----------
const VIEW = {};
const calm = matchMedia('(prefers-reduced-motion: reduce)');
function fragment(html) {
  const t = document.createElement('template'); t.innerHTML = html;
  for (const x of t.content.querySelectorAll('[data-act]:not(button)')) { x.setAttribute('role', 'button'); x.tabIndex = 0; } // for VoiceOver
  return t.content;
}
function render(dir = 0) {
  S.bus3d?.dispose(); S.bus3d = null;
  const V = VIEW[S.view];
  body.replaceChildren(fragment(V.html()));
  document.body.dataset.view = S.view;
  body.scrollTop = 0;
  renderDynamic(true);
  V.mount?.();
  if (dir && !calm.matches) body.animate?.([{ opacity: 0, transform: `translateX(${dir * 24}px)` }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.3,1)' });
  if (snapIdx === 0) setSnap(0); // the strip is as tall as this screen's header
  viewOnMap();
}
// What belongs on the map with this screen.
function viewOnMap() {
  restyle(); renderBeacons(); updateWalkLine(); drawTrip(true);
  const v = S.view === 'vehicle' ? S.vehicles.get(S.focus.id) : null;
  if (v) { setRoute([]); shapeFor(v.trip).then(sh => { if (S.view === 'vehicle' && S.focus?.id === v.id) setRoute(sh, lineColor(v.line)); }); }
  else if (S.view === 'line') drawLine(); else setRoute([]);
}

// Live texts are refreshed every second. Only what really changed is touched, so scrolled rows stay put,
// bars glide instead of jumping, and a tap never lands on something that was just replaced.
let pressing = 0;
addEventListener('pointerdown', () => { pressing = Date.now(); }, true);
addEventListener('pointerup', () => { setTimeout(() => { pressing = 0; }, 400); }, true);
addEventListener('pointercancel', () => { pressing = 0; }, true);
function morph(a, b) {
  let x = a.firstChild;
  for (const y of [...b.childNodes]) {
    const key = y.dataset?.key;
    if (key && x?.dataset?.key !== key) { // a row that moved: bring the old one here
      let k = x; while (k && k.dataset?.key !== key) k = k.nextSibling;
      if (k) { a.insertBefore(k, x); x = k; } else { a.insertBefore(y, x); continue; }
    }
    if (!x) { a.appendChild(y); continue; }
    if (x.nodeName !== y.nodeName || (!key && x.dataset?.key)) { a.insertBefore(y, x); if (!x.dataset?.key) { const old = x; x = x.nextSibling; old.remove(); } continue; }
    if (y.nodeType !== 1) { if (x.data !== y.data) x.data = y.data; }
    else {
      const busy = x === document.activeElement && x.nodeName === 'INPUT';
      if (!busy) {
        for (const { name } of [...x.attributes]) if (!y.hasAttribute(name)) x.removeAttribute(name);
        for (const { name, value } of [...y.attributes]) if (x.getAttribute(name) !== value) { x.setAttribute(name, value); if (name === 'value') x.value = value; }
      }
      morph(x, y);
    }
    x = x.nextSibling;
  }
  while (x) { const n = x.nextSibling; x.remove(); x = n; }
}
function paint(el, html) {
  if (!el || html == null || el._h === html) return;
  el._h = html; morph(el, fragment(html));
}
function renderDynamic(force) {
  if (!force && pressing && Date.now() - pressing < 1500) return;
  const V = VIEW[S.view];
  paint($('#sub'), V.sub?.());
  paint($('#dyn'), V.dyn?.());
  if (S.view === 'home') keepHalf();
}

// Building blocks shared by all screens.
const header = (title, { sub = '', right = '' } = {}) => `<div class="hdr pk"><button class="rbtn" data-act="back" aria-label="Takaisin">${ICON.back}</button>
  <div class="t"><h1>${title}</h1><div class="sub" id="sub">${sub}</div></div>${right}${nav.length > 1 ? `<button class="rbtn" data-act="home" aria-label="Sulje ja palaa alkuun">${ICON.close}</button>` : ''}</div>`;
const sec = (title, right = '') => `<div class="sec"><h2>${title}</h2>${right}</div>`;
const row = ({ act, data = '', key = '', icon = '', title, sub = '', right = '', cls = '' }) => `<div class="li ${cls}" ${act ? `data-act="${act}"` : ''} ${data} ${key ? `data-key="${esc(key)}"` : ''}>${icon}
  <div class="grow"><div class="li-t">${title}</div>${sub ? `<div class="li-s">${sub}</div>` : ''}</div>${right}</div>`;
const ico = (i, cls = '') => `<span class="ico ${cls}">${i}</span>`;
const skeleton = n => `<div class="skel">${'<i></i>'.repeat(n)}</div>`;
const isLive = v => !!v.monitored || !!(v.veh && S.vehicles.has(v.veh));
const punctual = v => isLive(v) ? `<span style="color:${delayColor(v.delay)}">${fmtDelay(v.delay)}</span>` : 'aikataulun mukaan';
const walkText = w => `<span class="nw">${ICON.walk}${fmtDur(Math.max(60, Math.round(w.seconds / 60) * 60))}</span>`;
const minsLeft = s => s < 60 ? '<b>nyt</b>' : s < 3600 ? `<b>${Math.floor(s / 60)}</b> min` : '';
const leaves = v => { const s = v.exp - now(); return `<div class="left ${isLive(v) ? 'on' : ''}">${s < 3600 ? minsLeft(s) : `<span class="at">${fmtSoon(v.exp)}</span>`}</div>`; };

// One plain sentence that says what to do now.
function tell(p) {
  if (!p.pace) return p.until < 3600 ? `Bussi lähtee ${fmtIn(p.until)}` : `Lähtee ${fmtWhen(p.visit.exp)}`;
  if (p.pace === 'atStop') return `Bussi tulee ${fmtIn(p.until)}`;
  if (p.pace === 'relaxed') return `Lähde ${fmtIn(p.untilLeave, p.leaveAt)}`;
  return PACE[p.pace].t;
}

// ---------- home ----------
const inApp = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);

VIEW.home = {
  html: () => `<div class="pk"><div class="hdr"><div class="t"><h1 class="brand">Mis ny?</h1><div class="sub" id="sub"></div></div>
      <button class="rbtn" data-act="settings" aria-label="Asetukset">${ICON.gear}</button></div>
    <button class="search big" data-act="search">${ICON.search}<span>Osoite, pysäkki tai linja</span></button></div>
    <div id="dyn"></div>`,
  sub: () => {
    if (!S.online) return `<span class="off">${ICON.warn}Ei yhteyttä, yritetään uudelleen</span>`;
    if (!S.lastUpdate) return 'Yhdistetään…';
    const n = [...S.vehicles.values()].filter(v => v.monitored).length;
    return `${n ? `${ICON.live}${n} ${n === 1 ? 'bussi' : 'bussia'} liikkeellä` : 'Ei busseja liikkeellä'}${S.weather ? ' · ' + weatherLabel(S.weather) : ''}`;
  },
  dyn: () => {
    const own = S.favs.length ? sec('Omat bussit', `<button class="link" data-act="addfav">${ICON.plus}Lisää</button>`) + rankedFavs().map(x => ownCard(x.f, x.i)).join('') : '';
    const add = S.favs.length ? '' : `<div class="card tip" data-act="addfav">${ico(ICON.star, 'accent')}<div class="grow"><div class="li-t">Lisää oma bussi</div>
      <div class="li-s">Näet heti, milloin sinun pitää lähteä.</div></div>${ICON.chev}</div>`;
    return (S.guide ? guideCard() : S.onboard ? onboardCard() : lastBusCard()) + placeChips() + own + nearSection() + add + stopsSection() + moreSection();
  }
};

// Home and work are one tap away. Until they are saved, the same buttons ask for the address.
const placeLike = word => S.places.find(p => (p.label || '').trim().toLowerCase() === word) || S.places.find(p => (p.label || '').toLowerCase().includes(word));
const homePlace = () => placeLike('koti'), workPlace = () => placeLike('työ');
function placeChips() {
  const h = homePlace(), w = workPlace();
  const chip = (p, icon, label) => `<button class="place" data-act="toplace" data-i="${S.places.indexOf(p)}">${icon}<span>${esc(label)}</span></button>`;
  const empty = (kind, icon, label) => `<button class="place new" data-act="setplace" data-kind="${kind}">${icon}<span>${label}</span></button>`;
  return `<div class="places">${h ? chip(h, ICON.home, 'Koti') : empty('home', ICON.home, 'Lisää koti')}${w ? chip(w, ICON.work, 'Työ') : empty('work', ICON.work, 'Lisää työ')}
    ${S.places.filter(p => p !== h && p !== w).map(p => chip(p, ICON.star, p.label || p.name)).join('')}</div>`;
}

const favName = f => f.label || f.head || f.name;
const favFrom = f => f.label ? `${f.name}${f.head ? ' → ' + f.head : ''}` : f.head ? `Pysäkiltä ${f.name}` : 'Kaikki suunnat';
function favPlans(f) {
  const w = walkTo(S.stops.get(f.stop));
  const plans = timesAt(f.stop).filter(v => favHit(f, v)).slice(0, 8).map(v => plan(v, w, f.buffer ?? 1));
  return { w, plans, p: plans.find(x => x.pace !== 'missed') };
}
function ownCard(f, i) {
  const { w, plans, p } = favPlans(f), miss = plans[0]?.pace === 'missed' && p ? plans[0] : null;
  const top = `<div class="row">${badge(f.line)}<div class="grow"><div class="li-t">${esc(favName(f))}</div><div class="li-s">${esc(favFrom(f))}</div></div>
    <button class="link quiet" data-act="edit" data-i="${i}">Muokkaa</button></div>`;
  const alerts = alertsHTML(alertsFor(f.line, [{ code: f.stop, name: f.name }]));
  if (!p) return `<div class="card own" data-act="own" data-i="${i}" data-key="own${i}">${top}${S.dep.has(f.stop) || plans.length ? `<div class="facts">${plans.length ? 'Et ehdi enää seuraavaan bussiin.' : nextWait(f.stop)}</div>` : skeleton(1)}${alerts}</div>`;
  const tone = p.pace ? PACE[p.pace].c : 'var(--ink)', then = plans.filter(x => x.visit.exp > p.visit.exp).slice(0, 2).map(x => fmtClock(x.visit.exp));
  return `<div class="card own" style="--tone:${tone}" data-act="own" data-i="${i}" data-key="own${i}">${top}
    <div class="tell">${tell(p)}</div>
    <div class="facts">${ICON.bus}<b>${p.until < 3600 ? fmtClock(p.visit.exp) : fmtWhen(p.visit.exp)}</b><span>${punctual(p.visit)}</span>${w && p.pace !== 'atStop' ? walkText(w) : ''}</div>
    ${p.until < 3600 ? `<div class="bar"><i style="width:${Math.round(clamp((p.pace === 'relaxed' ? p.untilLeave : p.until) / 1200, .02, 1) * 100)}%"></i></div>` : ''}
    ${miss ? `<div class="then">Klo ${fmtClock(miss.visit.exp)} lähtevään et enää ehdi</div>` : ''}<div class="then foot"><span>${then.length ? `Sen jälkeen ${then.join(' ja ')}` : ''}</span><b>${p.visit.veh && S.vehicles.has(p.visit.veh) ? 'Näytä kartalla' : 'Kaikki lähdöt'}${ICON.chev}</b></div>${alerts}</div>`;
}

// Every line and direction that leaves close to you, each from the nearest stop where you can still catch it.
function nearRows() {
  const t = now(), by = new Map();
  let stops = nearestStops(30, 650); if (stops.length < 4) stops = nearestStops(4);
  for (const st of stops) {
    const w = walkQuick(st);
    for (const v of timesAt(st.code)) {
      if (v.exp - t < w.meters / RUN || callsLeft(v, st.code, 3)) continue;
      const k = lineKey(v.line) + '|' + String(v.dest).trim().toLowerCase(), b = by.get(k);
      if (!b) by.set(k, { k, st, w, v }); else if (b.st === st && !b.next) b.next = v;
    }
  }
  return [...by.values()].sort((a, b) => a.v.exp - b.v.exp);
}
const nearRow = (x, star) => row({ act: star ? 'star' : 'stop', key: x.k, icon: badge(x.v.line), title: esc(x.v.dest), cls: 'dep',
  data: star ? favData(x.v.line, x.st.code, x.v.dest) : `data-code="${esc(x.st.code)}"`,
  sub: `${esc(x.st.name)} · ${walkText(x.w)}`, right: star ? starBtn(x.v.line, x.st.code, x.v.dest) : `<div class="soon">${leaves(x.v)}${x.next && x.next.exp - now() < 3600 ? `<div class="li-s">sitten ${mins(x.next.exp - now())} min</div>` : ''}</div>` });
function nearSection() {
  if (!S.me) {
    if (S.gps === 'ask') return `<div class="card ask">${ico(ICON.me, 'accent')}<div class="li-t">Näytä bussit läheltäsi</div>
      <div class="li-s">Näet lähimmät lähdöt ja sen, milloin ehdit bussiin. Sijaintiasi käytetään vain kävelyaikojen ja reittien laskemiseen.</div>
      <button class="primary" data-act="gps">Käytä sijaintiani</button></div>`;
    if (S.gps === 'denied') return `<div class="card ask"><div class="li-t">Sijainti ei ole käytössä</div>
      <div class="li-s">Ilman sijaintia sovellus ei tiedä, milloin ehdit bussiin. Avaa puhelimen Asetukset, hae sieltä <b>Sijaintipalvelut</b> ja salli sijainti Safarille. Avaa sitten Mis ny? uudelleen.</div>
      <button class="wide" data-act="gps">Yritä uudelleen</button></div>`;
    return S.gps === 'none' ? '' : sec('Lähtee läheltäsi') + skeleton(3);
  }
  const all = nearRows(), n = S.more ? 24 : S.favs.length ? 5 : 6;
  // "Nothing leaves" is said only when the timetable has been asked too: at night the live feed alone is empty.
  const asked = !hasRouting() || nearestStops(4).every(s => S.next.get(s.code)?.busy === undefined && S.next.has(s.code));
  if (!all.length) return sec('Lähtee läheltäsi') + (S.lastUpdate && S.stopList.length && asked ? '<div class="hint">Läheltäsi ei lähde busseja juuri nyt.</div>' : skeleton(3));
  return sec('Lähtee läheltäsi') + `<div class="list">${all.slice(0, n).map(x => nearRow(x)).join('')}</div>`
    + (all.length > n || S.more ? `<button class="wide" data-act="more">${S.more ? 'Näytä vähemmän' : 'Näytä lisää'}</button>` : '');
}
const groupSub = g => g.stops.length === 1 ? `Pysäkki ${esc(g.stops[0].code)}` : g.stops.some(platformOf) ? `${g.stops.length} laituria` : `${g.stops.length} pysäkkiä`;
const groupDist = g => S.me ? Math.min(...g.stops.map(s => dist(S.me, s.pos))) : null;
function groupRow(g, act = 'group', data = `data-code="${esc(g.key)}"`) {
  const d = groupDist(g);
  return row({ act, data, key: 'g' + g.key, icon: ico(ICON.bus), title: esc(g.name), sub: `${groupSub(g)}${d != null ? ' · ' + fmtDist(d) : ''}`, right: ICON.chev });
}
function stopsSection() {
  const gs = [...new Set(nearestStops(40).map(s => s.group))].slice(0, 4);
  return gs.length ? sec('Pysäkit lähellä') + `<div class="list">${gs.map(g => groupRow(g)).join('')}</div>` : '';
}
function moreSection() {
  const n = activeAlerts().length;
  let h = `<div class="sec"></div><div class="list">${row({ act: 'lines', icon: ico(ICON.bus), title: 'Kaikki linjat', sub: 'Katso linjan reitti ja bussit kartalla', right: ICON.chev })}
    ${row({ act: 'alerts', icon: ico(ICON.warn), title: 'Liikennetiedotteet', sub: n ? `${n} voimassa nyt` : 'Ei poikkeuksia', right: ICON.chev })}</div>`;
  if (isIOS && !inApp && !store.get('kulku.installed', false)) h += `<div class="card ask"><div class="li-t">Lisää Mis ny? Koti-valikkoon</div>
    <div class="li-s">Paina osoiterivin vieressä <b>···</b> ja sitten <b>Jaa</b> ${ICON.share}. Joissakin puhelimissa Jaa on suoraan alareunassa. Valitse <b>Lisää Koti-valikkoon</b>, niin sovellus saa oman kuvakkeen.</div>
    <button class="wide" data-act="noinstall">Selvä</button></div>`;
  return h;
}

// ---------- own buses: order and star ----------
function favPriority(f) {
  const h = helHour(), w = f.when || 'auto';
  if (w === 'morning') return h >= 4 && h < 12 ? 2 : 0;
  if (w === 'evening') return h >= 12 || h < 4 ? 2 : 0;
  return 1;
}
function rankedFavs() {
  return S.favs.map((f, i) => {
    const st = S.stops.get(f.stop);
    return { f, i, pr: i === S.forceHero ? 9 : favPriority(f), d: S.me && st ? Math.round(dist(S.me, st.pos) / 60) : 1e9 };
  }).sort((a, b) => (b.pr - a.pr) || (a.d - b.d) || (a.i - b.i));
}
const heroFav = () => rankedFavs()[0]?.f || null;
const favData = (line, stop, dest) => `data-line="${esc(line)}" data-stop="${esc(stop)}" data-dest="${esc(dest)}"`;
const starBtn = (line, stop, dest) => { const on = !!findFav(line, stop, dest); return `<button class="star ${on ? 'on' : ''}" data-act="star" ${favData(line, stop, dest)} aria-label="${on ? 'Poista omista busseista' : 'Lisää omiin busseihin'}">${ICON.star}</button>`; };
function toggleFav(line, stop, dest) {
  const f = findFav(line, stop, dest);
  if (f) return removeFav(f);
  S.favs.push({ line, stop, name: S.stops.get(stop)?.name || stop, head: dest, buffer: 1, when: 'auto' });
  saveFavs(); renderBeacons(); pollDepartures(true);
  toast(`Linja ${line} lisätty omiin busseihin`);
  if (S.adding) { S.adding = false; goHome(); } else renderDynamic(true);
}
function removeFav(f) {
  const i = S.favs.indexOf(f); if (i < 0) return;
  S.favs.splice(i, 1); S.forceHero = null; saveFavs(); renderBeacons(); renderDynamic(true);
  toast(`Linja ${f.line} poistettu omista busseista`, { label: 'Kumoa', fn: () => { S.favs.splice(i, 0, f); saveFavs(); renderBeacons(); renderDynamic(true); } });
}

// Edit one own bus. Changes are saved as you make them.
const WHEN = [['auto', 'Aina'], ['morning', 'Aamuisin'], ['evening', 'Iltaisin']];
VIEW.edit = {
  html: () => {
    const f = S.edit;
    return header('Oma bussi') + `<div class="card row">${badge(f.line, 'l')}<div class="grow"><div class="li-t">${esc(f.head || f.name)}</div><div class="li-s">Pysäkiltä ${esc(f.name)}</div></div></div>
      <label class="field"><span>Nimi</span><input id="flabel" placeholder="Esimerkiksi Töihin" maxlength="24" value="${esc(f.label || '')}" autocomplete="off" enterkeyhint="done"></label>
      <div id="dyn"></div>`;
  },
  dyn: () => {
    const f = S.edit, b = f.buffer ?? 1, i = S.favs.indexOf(f);
    return `<div class="field"><span>Kuinka paljon aikaisemmin haluat olla pysäkillä?</span>
        <div class="stepper"><button data-act="buf" data-d="-1" aria-label="Vähemmän">−</button><b>${b} min</b><button data-act="buf" data-d="1" aria-label="Enemmän">+</button></div></div>
      <div class="field"><span>Milloin tämä bussi näytetään ylimpänä?</span><div class="seg">${WHEN.map(([k, t]) => `<button class="${(f.when || 'auto') === k ? 'on' : ''}" data-act="when" data-w="${k}">${t}</button>`).join('')}</div></div>
      <button class="wide" data-act="copylink" data-i="${i}">Kopioi linkki pikakuvaketta varten</button>
      <button class="wide bad" data-act="delfav">Poista omista busseista</button>`;
  },
  mount: () => {
    const inp = $('#flabel');
    inp.addEventListener('input', () => { S.edit.label = inp.value.trim(); saveFavs(); });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); });
  }
};

// ---------- one search for everything: addresses, places, stops and lines ----------
// The same screen also asks for a single thing ("Missä kotisi on?") when something needs an address.
const ASK = {
  home: { title: 'Missä kotisi on?', ph: 'Kotiosoite' }, work: { title: 'Missä työpaikkasi on?', ph: 'Työpaikan osoite' },
  place: { title: 'Mikä paikka tallennetaan?', ph: 'Osoite tai paikka' }, from: { title: 'Mistä lähdet?', ph: 'Osoite, paikka tai pysäkki' },
  to: { title: 'Minne menet?', ph: 'Osoite, paikka tai pysäkki' }, fav: { title: 'Lisää oma bussi', ph: 'Pysäkki tai linjan numero' },
  lines: { title: 'Kaikki linjat', ph: 'Linjan numero tai paikka' }
};
S.sugg = { q: '', list: [], err: null };
const wantsPlace = () => !!S.pick && S.pick !== 'fav' && S.pick !== 'lines';
let movingLines = new Set(); // counted once per visit, so the grid does not shuffle under the finger
VIEW.search = {
  html: () => {
    const A = ASK[S.pick];
    return `<div class="pk"><div class="hdr"><button class="rbtn" data-act="back" aria-label="Takaisin">${ICON.back}</button>
      <label class="search">${ICON.search}<input id="q" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="${A ? A.ph : 'Osoite, pysäkki tai linja'}" aria-label="Haku" value="${esc(S.q)}">
      <button class="clear" data-act="clearq" aria-label="Tyhjennä" ${S.q ? '' : 'hidden'}>${ICON.close}</button></label></div>
      ${A ? `<h1 class="askt">${A.title}</h1>` : ''}</div><div id="dyn"></div>`;
  },
  dyn: () => S.q.trim() ? searchResults(S.q.trim()) : searchStart(),
  mount: () => {
    const inp = $('#q'); movingLines = new Set();
    inp.addEventListener('input', () => {
      S.q = inp.value; $('.clear').hidden = !S.q; body.scrollTop = 0; renderDynamic(true);
      clearTimeout(geocode.h); const q = S.q.trim();
      if (q.length > 1 && S.pick !== 'fav' && S.pick !== 'lines') geocode.h = setTimeout(() => geocode(q), 180);
    });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); });
    if (S.pick === 'fav') loadNexts(nearestStops(30, 650).map(s => s.code));
  }
};
function openSearch(st = {}, focus = true) {
  go('search', st, 2);
  if (focus) $('#q')?.focus({ preventScroll: true }); // inside the tap, or iPhone does not open the keyboard
}
let geoN = 0;
async function geocode(q) {
  const my = ++geoN;
  if (!hasRouting()) return;
  const f = S.me || TURKU;
  try {
    const d = await dtFetch(`${DT}/geocoding/v1/autocomplete?text=${encodeURIComponent(q)}&lang=fi&focus.point.lat=${f[1]}&focus.point.lon=${f[0]}`
      + '&boundary.rect.min_lat=60.2&boundary.rect.max_lat=60.75&boundary.rect.min_lon=21.6&boundary.rect.max_lon=22.9&layers=address,venue,street,neighbourhood,locality');
    if (my !== geoN) return;
    const seen = new Set();
    const ql = q.toLowerCase(), far = p => (p.name.toLowerCase().startsWith(ql) ? 0 : 1e5) + dist(f, p.pos);
    S.sugg = { q, err: null, list: (d.features || []).map(({ properties: x, geometry: g }) => ({ name: x.name, pos: g.coordinates,
      sub: x.label?.startsWith(x.name + ', ') ? x.label.slice(x.name.length + 2) : x.locality || x.localadmin || '' }))
      .filter(p => { const k = p.name + p.sub; return !seen.has(k) && seen.add(k); }).sort((a, b) => far(a) - far(b)).slice(0, 7) };
  } catch (e) { if (my !== geoN) return; S.sugg = { q, list: [], err: e.message }; }
  if (S.view === 'search') renderDynamic(true);
}
function matchLines(q) {
  const ql = q.toLowerCase();
  return [...S.routes.values()].filter(r => r.line.toLowerCase().startsWith(ql) || (ql.length > 2 && r.name.toLowerCase().includes(ql)))
    .sort((a, b) => (b.line.toLowerCase() === ql) - (a.line.toLowerCase() === ql) || byLine(a.line, b.line)).slice(0, 7);
}
const byLine = (a, b) => a.localeCompare(b, 'fi', { numeric: true });
function matchGroups(q, n) {
  const ql = q.toLowerCase(), at = S.me && dist(S.me, TURKU) < 60000 ? S.me : TURKU, out = [], digits = /^\d+$/.test(q); // a bare number is a line or a stop number
  for (const g of S.groups) {
    const nm = g.name.toLowerCase(), i = nm.indexOf(ql);
    const s = g.stops.some(x => x.code.toLowerCase() === ql || (ql.length > nm.length && x.name.toLowerCase().startsWith(ql))) ? -1 : digits ? 9 : i === 0 ? 0 : i > 0 && /[\s-]/.test(nm[i - 1]) ? 1 : i > 0 ? 2 : 9;
    if (s < 9) out.push([s * 6000 + dist(at, g.stops[0].pos), g]);
  }
  return out.sort((a, b) => a[0] - b[0]).slice(0, n).map(x => x[1]);
}
const placeData = p => `data-p="${esc(JSON.stringify({ name: p.name, sub: p.sub || '', pos: p.pos, ...(p.label ? { label: p.label } : {}) }))}"`;
const placeRow = (p, icon = ICON.pin) => row({ act: 'place', data: placeData(p), key: 'p' + p.name + p.pos, icon: ico(icon), title: esc(p.label || p.name), sub: esc(p.label ? p.name : p.sub || ''), right: S.pick ? ICON.chev : '<span class="go">Reitti</span>' });
function lineRow(r) {
  const n = [...S.vehicles.values()].filter(v => lineKey(v.line) === lineKey(r.line)).length;
  return row({ act: 'line', data: `data-line="${esc(r.line)}"`, key: 'l' + r.line, icon: badge(r.line), title: esc(r.name.replace(/\s*-\s*/g, '–') || 'Linja ' + r.line), sub: n ? `${n} ${n === 1 ? 'bussi' : 'bussia'} liikkeellä` : '', right: ICON.chev });
}
function searchResults(q) {
  const asks = S.pick, place = wantsPlace(), noPlaces = asks === 'fav' || asks === 'lines', ql = q.toLowerCase();
  const lines = place ? [] : matchLines(q), number = asks === 'lines' || lines.some(r => r.line.toLowerCase().startsWith(ql));
  const groups = asks === 'lines' ? [] : matchGroups(q, lines.length ? 6 : 10);
  const mine = noPlaces ? [] : S.places.filter(p => `${p.label || ''} ${p.name}`.toLowerCase().includes(ql));
  const near = S.sugg.q && (q.startsWith(S.sugg.q) || S.sugg.q.startsWith(q)); // while typing, the previous answer stays until the next one is here
  const places = noPlaces || q.length < 2 || !near ? [] : S.sugg.list, busy = !noPlaces && q.length > 1 && S.sugg.q !== q;
  const stopPlace = g => { const s = S.me ? g.stops.reduce((a, b) => dist(S.me, a.pos) < dist(S.me, b.pos) ? a : b) : g.stops[0]; return { name: g.name, sub: 'Pysäkki', pos: s.pos }; };
  const A = lines.length ? sec('Linjat') + `<div class="list">${lines.map(lineRow).join('')}</div>` : '';
  const B = groups.length ? sec('Pysäkit') + `<div class="list">${groups.map(g => place ? groupRow(g, 'place', placeData(stopPlace(g))) : groupRow(g)).join('')}</div>` : '';
  const C = mine.length || places.length ? sec('Paikat ja osoitteet') + `<div class="list">${mine.map(p => placeRow(p, ICON.star)).join('')}${places.map(p => placeRow(p)).join('')}</div>`
    : busy ? sec('Paikat ja osoitteet') + skeleton(2) : S.sugg.err && !noPlaces ? '<div class="hint">Osoitehaku ei onnistu juuri nyt. Tarkista yhteys.</div>' : '';
  // A number means a line. A word means a stop or a place; lines that only mention it come last.
  const exactStop = groups.length && groups[0].name.toLowerCase().startsWith(ql);
  const h = place ? C + B : (number ? A : '') + (exactStop ? B + C : C + B) + (number ? '' : A);
  return h || (S.stopList.length ? `<div class="hint">Ei tuloksia haulle ”${esc(q)}”. Tarkista kirjoitusasu.</div>` : skeleton(4));
}
function remember(x) {
  const id = r => r.t + (r.line || r.code || r.name);
  S.recent = [x, ...S.recent.filter(r => id(r) !== id(x))].slice(0, 6); store.set('kulku.recent', S.recent);
}
function recentRow(r) {
  if (r.t === 'line') { const x = S.routes.get(lineKey(r.line)); return x ? lineRow(x) : ''; }
  if (r.t === 'group') { const g = S.stops.get(r.code)?.group; return g ? groupRow(g) : ''; }
  return placeRow(r, ICON.clock);
}
function searchStart() {
  const asks = S.pick;
  if (asks === 'fav') {
    const all = nearRows();
    return `<div class="hint">Napauta tähteä sen bussin kohdalla, jota käytät usein. Jos se ei ole listassa, hae pysäkin nimellä tai linjan numerolla.</div>`
      + (all.length ? sec('Lähtee läheltäsi') + `<div class="list">${all.slice(0, 40).map(x => nearRow(x, true)).join('')}</div>` : S.me ? skeleton(4) : '');
  }
  if (wantsPlace()) {
    const recent = S.recent.filter(r => r.t === 'place'), saved = asks === 'from' || asks === 'to' ? S.places : [];
    return (asks === 'from' ? `<div class="list">${row({ act: 'fromme', icon: ico(ICON.me, 'accent'), title: 'Nykyinen sijainti', sub: S.me ? 'Käytä paikkaa, jossa olet nyt' : 'Sijainti ei ole käytössä' })}</div>` : '')
      + (saved.length ? sec('Omat paikat') + `<div class="list">${saved.map(p => placeRow(p, ICON.star)).join('')}</div>` : '')
      + (recent.length ? sec('Viimeksi haetut') + `<div class="list">${recent.map(r => placeRow(r, ICON.clock)).join('')}</div>` : '');
  }
  if (!movingLines.size) movingLines = new Set([...S.vehicles.values()].map(v => lineKey(v.line)));
  const live = movingLines, lines = [...S.routes.values()].sort((a, b) => byLine(a.line, b.line));
  const grid = list => `<div class="grid">${list.map(r => `<button data-act="line" data-line="${esc(r.line)}" aria-label="Linja ${esc(r.line)}">${badge(r.line)}</button>`).join('')}</div>`;
  const on = lines.filter(r => live.has(lineKey(r.line))), off = lines.filter(r => !live.has(lineKey(r.line)));
  return (!asks && S.recent.length ? sec('Viimeksi haetut', '<button class="link" data-act="forget">Tyhjennä</button>') + `<div class="list">${S.recent.map(recentRow).join('')}</div>` : '')
    + (on.length ? sec('Linjat liikkeellä nyt') + grid(on) : '') + (off.length ? sec('Muut linjat') + grid(off) : '');
}
// Something was chosen in a search that asked for one thing.
function answer(kind, p) {
  if (kind === 'from' || kind === 'to') return back(1, () => { S.trip[kind === 'from' ? 'from' : 'dest'] = p; planTrip(); });
  const label = kind === 'home' ? 'Koti' : kind === 'work' ? 'Työ' : '', old = kind === 'home' ? homePlace() : kind === 'work' ? workPlace() : null;
  if (old) S.places.splice(S.places.indexOf(old), 1);
  S.places.push({ ...p, label }); savePlaces(); S.lastBus = null; loadLastBus();
  toast(label ? `${label} tallennettu` : 'Paikka tallennettu');
  back();
}

// ---------- a named place with several stops: choose the bus and direction, not the side of the street ----------
VIEW.group = {
  html: () => header(esc(S.group.name)) + '<div id="dyn"></div>',
  sub: () => { const d = groupDist(S.group); return `${groupSub(S.group)}${d != null ? ' · ' + fmtDist(d) : ''}`; },
  dyn: () => {
    const g = S.group, by = new Map();
    for (const st of g.stops) for (const v of timesAt(st.code)) { const k = `${lineKey(v.line)}|${String(v.dest).trim().toLowerCase()}|${st.code}`; if (!by.has(k)) by.set(k, { k, st, v }); }
    let all = [...by.values()].sort((a, b) => byLine(a.v.line, b.v.line) || a.v.exp - b.v.exp);
    const names = [...new Set(all.map(x => x.v.line))];
    if (S.only) all = all.filter(x => lineKey(x.v.line) === lineKey(S.only));
    const wait = g.stops.some(s => S.next.get(s.code)?.busy);
    return `<button class="wide" data-act="togroup">${ICON.flag}Hae reitti tänne</button>` + (names.length > 6 ? onlyChips(names) : '')
      + (all.length ? sec('Mihin suuntaan olet menossa?') + `<div class="list">${all.map(x => row({ act: 'stop', key: x.k, cls: 'dep', data: `data-code="${esc(x.st.code)}"`, icon: badge(x.v.line), title: esc(x.v.dest),
        sub: `${platformOf(x.st) ? 'Laituri ' + esc(platformOf(x.st)) : 'Pysäkki ' + esc(x.st.code)}`, right: leaves(x.v) + starBtn(x.v.line, x.st.code, x.v.dest) })).join('')}</div>` : wait ? skeleton(4) : '<div class="hint">Ei lähtöjä kolmeen päivään.</div>');
  }
};
const onlyChips = names => `<div class="only"><button class="${S.only ? '' : 'on'}" data-act="only" data-line="">Kaikki</button>${names.map(l => `<button class="${lineKey(S.only) === lineKey(l) ? 'on' : ''}" data-act="only" data-line="${esc(l)}">${esc(l)}</button>`).join('')}</div>`;
function openGroup(g) {
  if (g.stops.length === 1) return openStop(g.stops[0].code);
  go('group', { group: g }, 2);
  loadNexts(g.stops.map(s => s.code));
  const near = [...g.stops].sort((a, b) => S.me ? dist(S.me, a.pos) - dist(S.me, b.pos) : 0);
  near.slice(0, 6).forEach(s => departures(s.code, 20).then(() => renderDynamic()));
  if (map) map.easeTo({ center: near[0].pos, zoom: Math.max(map.getZoom(), 15.6), padding: sheetPadding(), duration: 900 });
}

// ---------- one stop: what leaves next ----------
VIEW.stop = {
  html: () => header(esc(S.stops.get(S.focus.id)?.name || S.focus.id)) + '<div id="dyn"></div>',
  sub: () => { const st = S.stops.get(S.focus.id), w = walkTo(st); return `Pysäkki ${esc(S.focus.id)}${w ? ` · ${walkText(w)} · ${fmtDist(w.meters)}` : ''}`; },
  dyn: () => {
    const code = S.focus.id, st = S.stops.get(code), w = walkTo(st), all = timesAt(code), names = [...new Set(all.map(v => v.line))].sort(byLine);
    const list = (S.only ? all.filter(v => lineKey(v.line) === lineKey(S.only)) : all).slice(0, 30);
    const h = `<button class="wide" data-act="tostop">${ICON.flag}Hae reitti tänne</button>` + alertsHTML(alertsFor(null, [{ code, name: st?.name }])) + (names.length > 3 ? onlyChips(names) : '');
    if (!list.length) return h + (S.dep.has(code) && !S.next.get(code)?.busy ? '<div class="hint">Ei lähtöjä lähiaikoina.</div>' : skeleton(4));
    return h + sec('Lähdöt') + `<div class="list">${list.map(v => {
      const p = plan(v, w, 0), hurry = p.pace && !['relaxed', 'atStop', 'leaveNow'].includes(p.pace) && p.until < 1200;
      return row({ act: v.veh && S.vehicles.has(v.veh) ? 'veh' : '', data: `data-id="${esc(v.veh || '')}"`, key: 'd' + v.id, cls: 'dep' + (p.pace === 'missed' ? ' gone' : ''), icon: badge(v.line), title: esc(v.dest),
        sub: `${fmtClock(v.exp)} · ${punctual(v)}${hurry ? ` · <b style="color:${PACE[p.pace].c}">${PACE[p.pace].t}</b>` : ''}`, right: leaves(v) + starBtn(v.line, code, v.dest) });
    }).join('')}</div><div class="hint">${ICON.live}Vihreä aika tulee suoraan bussista. Napauta sitä, niin näet bussin kartalla.</div>`;
  }
};
function openStop(code) {
  const st = S.stops.get(code); if (!st) return;
  if (S.view === 'stop' && S.focus.id === code) return;
  const s = { focus: { type: 'stop', id: code } };
  if (S.view === 'stop') show('stop', s, 1, 0); else go('stop', s, 1);
  map?.easeTo({ center: st.pos, zoom: Math.max(map.getZoom(), 16), pitch: tilt(55), padding: sheetPadding(), duration: 900 });
  departures(code, 5).then(() => renderDynamic()); loadNext(code);
}

// ---------- one line: direction, nearest stop, buses ----------
function lineDirs(line) {
  const got = S.lines.get(lineKey(line))?.dirs; if (got) return got;
  const by = new Map(); // until the timetable answers: directions of the buses that are moving
  for (const v of S.vehicles.values()) if (lineKey(v.line) === lineKey(line)) {
    const k = v.dir ?? v.disp, d = by.get(k) || { dir: v.dir, head: v.disp, stops: [], geom: [] };
    d.stops = [...new Set([...d.stops, v.nextCode, ...v.onward.map(o => o.code)])].filter(Boolean); by.set(k, d);
  }
  return [...by.values()].sort((a, b) => a.dir - b.dir);
}
const nearestOn = d => { let best = null; if (S.me) for (const c of d.stops.slice(0, -1)) { const s = S.stops.get(c); if (s) { const m = dist(S.me, s.pos); if (!best || m < best.m) best = { s, m }; } } return best?.s || null; };
const dirNow = dirs => dirs[Math.min(S.lineDir ?? 0, dirs.length - 1)];
VIEW.line = {
  html: () => { const l = S.lineFilter, r = S.routes.get(lineKey(l)); const name = r?.name.replace(/\s*-\s*/g, '–') || 'Linja ' + l; return header(`${badge(l, 'l')}<span class="${name.length > 26 ? 'long' : ''}">${esc(name)}</span>`) + '<div id="dyn"></div>'; },
  sub: () => { const n = [...S.vehicles.values()].filter(v => lineKey(v.line) === lineKey(S.lineFilter)).length; return n ? `${n} ${n === 1 ? 'bussi' : 'bussia'} liikkeellä nyt` : ''; },
  dyn: () => {
    const l = S.lineFilter, dirs = lineDirs(l), info = S.lines.get(lineKey(l));
    if (!dirs.length) return info && !info.dirs && Date.now() - info.t < 15000 ? skeleton(4) : '<div class="hint">Tällä linjalla ei ole busseja liikkeellä juuri nyt.</div>';
    const d = dirNow(dirs), near = nearestOn(d);
    let h = dirs.length > 1 ? `<div class="hint">Valitse suunta</div><div class="seg dirs">${dirs.map((x, i) => `<button class="${x === d ? 'on' : ''}" data-act="dir" data-i="${i}">${esc(x.head)}</button>`).join('')}</div>` : '';
    h += alertsHTML(alertsFor(l));
    if (near) {
      const next = timesAt(near.code).filter(v => lineKey(v.line) === lineKey(l)), w = walkTo(near), v = next[0], p = next.map(x => plan(x, w)).find(x => x.pace !== 'missed');
      h += `<div class="card own" style="--tone:${p?.pace ? PACE[p.pace].c : 'var(--ink)'}" data-act="stop" data-code="${esc(near.code)}"><div class="row">${ico(ICON.pin, 'accent')}<div class="grow"><div class="li-t">${esc(near.name)}</div><div class="li-s">Lähin pysäkkisi · ${walkText(w)}</div></div>
        ${v ? starBtn(v.line, near.code, v.dest) : ''}</div>${p ? `<div class="tell">${tell(p)}</div><div class="facts">${ICON.bus}<b>${p.until < 3600 ? fmtClock(p.visit.exp) : fmtWhen(p.visit.exp)}</b><span>${punctual(p.visit)}</span></div>` : `<div class="facts">${nextWait(near.code)}</div>`}</div>`;
    }
    const buses = [...S.vehicles.values()].filter(v => lineKey(v.line) === lineKey(l) && (d.dir == null || v.dir == null ? v.disp === d.head : v.dir === d.dir)).sort((a, b) => S.me ? dist(S.me, a.pos) - dist(S.me, b.pos) : 0);
    h += sec(buses.length ? 'Bussit liikkeellä' : 'Ei busseja liikkeellä juuri nyt');
    if (buses.length) h += `<div class="list">${buses.map(v => row({ act: 'veh', data: `data-id="${esc(v.id)}"`, key: 'v' + v.id, icon: ico(ICON.bus), title: `${v.atStop ? 'Pysäkillä' : 'Seuraavaksi'} ${esc(v.nextName || '')}`,
      sub: `<span style="color:${delayColor(v.delay)}">${fmtDelay(v.delay)}</span>${S.me ? ' · ' + fmtDist(dist(S.me, v.pos)) + ' sinusta' : ''}`, right: ICON.chev })).join('')}</div>`;
    const stops = d.stops.map(c => S.stops.get(c)).filter(Boolean);
    h += `<button class="wide" data-act="more">${S.more ? 'Piilota pysäkit' : `Näytä kaikki ${stops.length} pysäkkiä`}</button>`;
    if (S.more) h += `<div class="tl" style="--c:${lineColor(l)}">${stops.map(s => `<div class="st ${s === near ? 'favst' : ''}" data-act="stop" data-code="${esc(s.code)}"><div class="rail"><b></b></div><div class="n">${esc(s.name)}</div>${s === near ? '<span class="li-s">lähin</span>' : ''}</div>`).join('')}</div>`;
    return h;
  }
};
function openLine(line) {
  const st = { lineFilter: line };
  if (S.view === 'line') show('line', st, 1, 0); else go('line', st, 1);
  fitLine(line);
  loadLine(line).then(() => {
    if (S.view !== 'line' || S.lineFilter !== line) return;
    for (const d of lineDirs(line)) { const n = nearestOn(d); if (n) { departures(n.code, 20).then(() => renderDynamic()); loadNext(n.code); } }
    renderDynamic(true); drawLine(true);
  });
}
function drawLine(fit) {
  const d = dirNow(lineDirs(S.lineFilter)); if (!d) return;
  if (d.geom.length) { setRoute(d.geom, lineColor(S.lineFilter)); if (fit) fitTo(d.geom); return; }
  const v = [...S.vehicles.values()].find(x => lineKey(x.line) === lineKey(S.lineFilter) && x.dir === d.dir && x.trip);
  if (v) shapeFor(v.trip).then(sh => { if (S.view === 'line') setRoute(sh, lineColor(v.line)); });
}
function fitTo(pts, maxZoom = 15.5, signs = []) {
  if (!map || !pts.length) return;
  const b = pts.reduce((bb, p) => bb.extend(p), new maplibregl.LngLatBounds(pts[0], pts[0])), padding = sheetPadding();
  // A stop's sign stands centred over the stop: keep half its width free on the side where the stop is, so no button covers it.
  const west = b.getWest(), span = b.getEast() - west || 1, side = { left: 0, right: 0 };
  for (const s of signs) { const x = (s.pos[0] - west) / span, half = Math.min(90, s.name.length * 3.8 + 22); if (Math.abs(x - .5) < .55 && Math.abs(x - .5) > .15) side[x < .5 ? 'left' : 'right'] = half; }
  padding.left += Math.max(0, side.left - 16); padding.right += side.right; if (signs.length) padding.top += 34;
  // The map already carries the padding of its last move, so only the difference is asked for here.
  const p = map.getPadding(), more = {}; for (const k in padding) more[k] = padding[k] - (p[k] || 0);
  let cam = null; try { cam = map.cameraForBounds(b, { padding: more, maxZoom, bearing: 0 }); } catch {}
  map.easeTo({ center: b.getCenter(), zoom: cam ? cam.zoom - (S.set.flat ? 0 : .3) : 12, bearing: 0, pitch: tilt(35), padding, duration: 1000 });
}
const signsOf = legs => legs.filter(l => l.mode !== 'WALK' && l.from.stop).map(l => S.stops.get(String(l.from.stop.code))).filter(Boolean);
const fitLine = line => fitTo([...S.vehicles.values()].filter(v => lineKey(v.line) === lineKey(line)).map(v => v.pos), 14.5);

// ---------- one bus ----------
VIEW.vehicle = {
  html: () => {
    const v = S.vehicles.get(S.focus.id);
    if (!v) return header('Bussi') + '<div class="hint">Tämä bussi ei ole enää liikkeellä.</div>';
    return header(`${badge(v.line, 'l')}<span>${esc(v.disp || v.dest)}</span>`) + `<div id="bus3d" style="--c:${lineColor(v.line)}"></div><div id="dyn"></div>`;
  },
  sub: () => {
    const v = S.vehicles.get(S.focus.id), sp = v && S.speed.get(v.id); if (!v) return '';
    return `<span style="color:${v.monitored ? delayColor(v.delay) : 'inherit'}">${v.monitored ? fmtDelay(v.delay) : 'ei seurannassa'}</span> · ${v.atStop ? 'pysäkillä' : v.congestion ? 'ruuhkassa' : sp != null ? Math.round(sp) + ' km/h' : 'ajossa'}`;
  },
  dyn: () => {
    const v = S.vehicles.get(S.focus.id); if (!v) return '<div class="hint">Tämä bussi ei ole enää liikkeellä.</div>';
    const c = lineColor(v.line), on = S.onboard === v.id;
    const act = (a, icon, label, lit) => `<button class="${lit ? 'on' : ''}" data-act="${a}" data-id="${esc(v.id)}">${icon}<span>${label}</span></button>`;
    let h = `<div class="acts">${act('follow', ICON.eye, S.follow ? 'Seurataan' : 'Seuraa', S.follow)}${act(on ? 'offboard' : 'onboard', ICON.bus, on ? 'Olet kyydissä' : 'Olen kyydissä', on)}${act('share', ICON.share, 'Jaa', false)}</div>`;
    if (on) h += onboardNow(v); else h += catchCard(v);
    const mine = new Set(S.favs.filter(f => lineKey(f.line) === lineKey(v.line)).map(f => f.stop));
    h += sec(on && !S.onboardDest ? 'Napauta pysäkkiä, jolla jäät pois' : 'Seuraavat pysäkit') + `<div class="tl" style="--c:${c}">
      <div class="now"><div class="nowdot"><i></i></div><div class="grow"><div class="li-t">${v.nextName ? esc(v.nextName) : 'Matkalla'}</div><div class="li-s">${v.atStop ? 'Pysäkillä nyt' : 'Seuraava pysäkki'}</div></div><div class="tm">${v.nextT ? fmtClock(v.nextT) : ''}</div></div>`;
    h += v.onward.slice(0, S.more ? 99 : 14).map(o => {
      const d = (o.exp || 0) - (o.aimed || o.exp || 0), out = on && S.onboardDest === o.code;
      return `<div class="st ${mine.has(o.code) ? 'favst' : ''} ${out ? 'destst' : ''}" data-act="${on ? 'dest' : 'stop'}" data-code="${esc(o.code)}" data-key="${esc(o.code)}"><div class="rail"><b></b></div>
        <div class="n">${esc(o.name)}${out ? '<em>jäät tässä</em>' : mine.has(o.code) ? '<em>oma pysäkki</em>' : ''}</div><div class="tm">${Math.abs(d) >= 60 ? `<i style="color:${delayColor(d)}">${d > 0 ? '+' : '−'}${Math.floor(Math.abs(d) / 60)}</i>` : ''}${fmtClock(o.exp)}</div></div>`;
    }).join('') + '</div>';
    if (v.onward.length > 14) h += `<button class="wide" data-act="more">${S.more ? 'Näytä vähemmän' : 'Näytä kaikki pysäkit'}</button>`;
    return h;
  },
  mount: () => { const v = S.vehicles.get(S.focus.id); if (v && $('#bus3d')) try { S.bus3d = mountBus3D($('#bus3d'), { color: lineColor(v.line), line: v.line, dest: v.disp || v.dest }); } catch { $('#bus3d').remove(); } }
};
function openVehicle(id) {
  if (!S.vehicles.has(id)) { toast('Bussi ei ole enää liikkeellä'); return; }
  if (S.view === 'vehicle' && S.focus.id === id) { S.follow = true; renderDynamic(true); followFocus(true); return; }
  S.follow = true;
  const st = { focus: { type: 'vehicle', id } };
  if (S.view === 'vehicle') show('vehicle', st, 1, 0); else go('vehicle', st, 1);
  followFocus(true);
}
// "Can I still make it to this bus?" Your own stop if it is on the way, otherwise the easiest stop to reach.
function catchCard(v) {
  const calls = [{ code: v.nextCode, name: v.nextName, exp: v.nextT }, ...v.onward].filter(o => o.code && o.exp);
  const fav = S.favs.find(f => lineKey(f.line) === lineKey(v.line) && calls.some(o => o.code === f.stop));
  let call = fav && calls.find(o => o.code === fav.stop);
  if (!call && S.me) {
    let best = null;
    for (const o of calls.slice(0, -1)) {
      const st = S.stops.get(o.code), w = st && walkQuick(st); if (!w || w.meters > 1500 || o.exp - now() < w.seconds) continue;
      if (!best || w.seconds < best.s - 30) best = { s: w.seconds, o };
    }
    call = best?.o;
  }
  if (!call) return '';
  const p = plan({ exp: call.exp }, walkTo(S.stops.get(call.code)), fav?.buffer ?? 1), tone = p.pace ? PACE[p.pace].c : 'var(--ink)';
  return `<div class="card own" style="--tone:${tone}" data-act="stop" data-code="${esc(call.code)}"><div class="li-s">${fav ? 'Oma pysäkkisi' : 'Ehdit kyytiin pysäkillä'} <b>${esc(call.name || '')}</b></div>
    <div class="tell">${tell({ ...p, visit: { exp: call.exp } })}</div><div class="facts">${ICON.bus}<b>${fmtClock(call.exp)}</b>${p.walk ? walkText(p.walk) : ''}</div></div>`;
}

// ---------- "I'm on the bus" ----------
function say(text) { try { const u = new SpeechSynthesisUtterance(text); u.lang = 'fi-FI'; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch {} }
let lock = null;
// Reminders only work while the screen is on, so it stays on during a ride or a guided trip.
async function keepAwake() {
  const want = !!(S.guide || (S.onboard && S.onboardDest)) && !document.hidden;
  try { if (want && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } else if (!want && lock) { await lock.release(); lock = null; } } catch {}
}
function startOnboard(id, manual, dest = null) {
  const v = S.vehicles.get(id); if (!v) return;
  Object.assign(S, { onboard: id, obManual: manual, onboardDest: dest, obFar: 0, obWarned: null });
  if (!S.guide) toast(`Olet kyydissä: ${v.line} → ${v.disp || v.dest}`);
  restyle(); renderDynamic(true); keepAwake();
}
function endOnboard(msg) {
  S.onboard = null; S.onboardDest = null; S.obScore.clear();
  if (msg) toast(msg);
  restyle(); renderDynamic(true); keepAwake();
}
function remindExit(v) {
  if (v.nextCode !== S.onboardDest || S.obWarned === S.onboardDest) return;
  S.obWarned = S.onboardDest;
  toast('Jää pois seuraavalla pysäkillä'); say('Jää pois seuraavalla pysäkillä');
  try { navigator.vibrate?.([200, 100, 200]); } catch {}
}
function detectOnboard() {
  if (!S.me) return;
  if (S.onboard) {
    const v = S.vehicles.get(S.onboard);
    if (!v) { endOnboard(S.guide ? null : 'Matka päättyi'); return; }
    S.obFar = dist(S.me, v.pos) > 300 ? S.obFar + 1 : 0;
    if (S.obFar >= 3) { endOnboard(S.obManual ? 'Et näytä olevan enää bussissa' : null); return; }
    if (S.onboardDest) {
      if (v.nextCode !== S.onboardDest && !v.onward.some(o => o.code === S.onboardDest)) { endOnboard(S.guide ? null : 'Olet perillä'); return; }
      remindExit(v);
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
// The same three facts in the bus screen and on the home card: where you get off, when, and how many stops are left.
function onboardNow(v) {
  const i = v.onward.findIndex(o => o.code === S.onboardDest), call = v.onward[i];
  if (!S.onboardDest) return '';
  if (v.nextCode === S.onboardDest) return `<div class="card own" style="--tone:var(--hot)"><div class="tell">Jää pois seuraavalla</div><div class="facts"><b>${esc(v.nextName || '')}</b></div></div>`;
  return call ? `<div class="card own" style="--tone:var(--good)"><div class="li-s">Jäät pois pysäkillä <b>${esc(call.name)}</b></div><div class="tell">${fmtDur(call.exp - now())} jäljellä</div>
    <div class="facts">${ICON.clock}<b>${fmtClock(call.exp)}</b><span>${i + 1} pysäkin päästä</span></div></div>` : '';
}
function onboardCard() {
  const v = S.vehicles.get(S.onboard); if (!v) return '';
  const now1 = onboardNow(v);
  return `<div class="card own" style="--tone:${lineColor(v.line)}" data-act="veh" data-id="${esc(v.id)}"><div class="row">${badge(v.line)}<div class="grow"><div class="li-t">Olet kyydissä</div><div class="li-s">→ ${esc(v.disp || v.dest)}</div></div>
    <button class="link" data-act="offboard">Lopeta</button></div>${now1 ? '' : `<div class="facts"><span>Seuraavaksi ${esc(v.nextName || '')}</span></div><div class="then accent">Valitse pysäkki, jolla jäät pois, niin saat muistutuksen.</div>`}</div>${now1}`;
}

// ---------- sharing and links ----------
async function shareText(text, url = '') {
  try { if (navigator.share) { await navigator.share({ title: 'Mis ny?', text, ...(url ? { url } : {}) }); return; } }
  catch (e) { if (e?.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(`${text} ${url}`.trim()); toast('Kopioitu. Voit liittää sen viestiin.'); } catch { toast(url || text); }
}
const appUrl = () => location.origin + location.pathname;
function shareBus(id) {
  const v = S.vehicles.get(id); if (!v) return;
  let text = `${S.onboard === id ? 'Olen bussissa' : 'Bussi'} ${v.line} → ${v.disp || v.dest}`;
  const c = S.onboard === id && S.onboardDest ? v.onward.find(o => o.code === S.onboardDest) : null;
  if (c) text += `, perillä ${c.name} noin klo ${fmtClock(c.exp)}`;
  shareText(text + '. Seuraa livenä:', `${appUrl()}#bus-${encodeURIComponent(id)}`);
}
// Links into the app: #bus-ID, #line-6, #stop-1901, #to-lon,lat,name and #fav-0 (used by home screen shortcuts).
function openHash() {
  let h; try { h = decodeURIComponent(location.hash.slice(1)); } catch { return; }
  const i = h.indexOf('-'), kind = h.slice(0, Math.max(i, 0)), val = h.slice(i + 1); if (!kind) return;
  if (kind === 'bus' ? !S.lastUpdate : kind === 'stop' || kind === 'line' ? !S.stopList.length : false) return; // comes back when the data is here
  try { history.replaceState(history.state, '', location.pathname + location.search); } catch {}
  if (kind === 'bus') openVehicle(val);
  else if (kind === 'line') openLine(val.toUpperCase());
  else if (kind === 'stop') openStop(val);
  else if (kind === 'to') { const [lo, la, ...nm] = val.split(','); if (+lo && +la) openTrip({ name: nm.join(',') || 'Kohde', pos: [+lo, +la] }); }
  else if (kind === 'fav' && S.favs[+val]) { S.forceHero = +val; if (S.view === 'home') { renderDynamic(true); viewOnMap(); } else goHome(); }
}

// ---------- Digitransit: addresses, routes, timetable, notices ----------
const DT = 'https://api.digitransit.fi';
S.places = store.get('kulku.places', []);
S.dtKey = store.get('kulku.dtkey', '');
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
// The next three queries live in the proxy too; these copies are for people who use their own key.
const NEXTS_Q = `query($ids: [String]) { stops(ids: $ids) { code stoptimesForPatterns(numberOfDepartures: 1, timeRange: 259200, omitNonPickups: true) {
  pattern { headsign route { shortName } } stoptimes { serviceDay scheduledDeparture headsign } } } }`;
const LINE_Q = `query($id: String!, $day: String!) { route(id: $id) { shortName longName patterns {
  headsign directionId stops { code } patternGeometry { points } tripsForDate(serviceDate: $day) { gtfsId } } } }`;
const ALERTS_Q = `{ alerts(feeds: ["FOLI"]) { id alertHeaderText alertDescriptionText effectiveStartDate effectiveEndDate
  entities { __typename ... on Route { shortName } ... on Stop { code name } } } }`;

// Requests go straight to Digitransit with your own key, or through the app's proxy, which keeps the shared key hidden.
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
const legT = x => (x?.estimated?.time ? Date.parse(x.estimated.time) : Date.parse(x?.scheduledTime)) / 1000;
const fmtWhen = t => {
  const day = x => helInput(x).slice(0, 10), d = day(t);
  const pre = d === day(now()) ? '' : d === day(now() + 86400) ? 'huomenna '
    : new Date(t * 1000).toLocaleDateString('fi-FI', { weekday: 'short', ...(t - now() < 6 * 86400 ? {} : { day: 'numeric', month: 'numeric' }), timeZone: 'Europe/Helsinki' }) + ' ';
  return pre + 'klo\u00a0' + fmtClock(t);
};
// The same for the narrow column at the end of a row: "07.51" today, "ma 07.51" on another day.
const fmtSoon = t => (helInput(t).slice(0, 10) === helInput(now()).slice(0, 10) ? '' : new Date(t * 1000).toLocaleDateString('fi-FI', { weekday: 'short', timeZone: 'Europe/Helsinki' }) + ' ') + fmtClock(t);

// ---------- trips: from, to, when ----------
const newTrip = dest => ({ from: null, dest, plans: null, sel: null, busy: false, err: null, at: 0, seq: 0, mode: 'now', t: null, wx: null });
S.trip = newTrip(null);
const rides = p => p.legs.filter(l => l.mode !== 'WALK');
const tripKey = p => p.legs.map(l => l.trip || l.mode).join('|');
function openTrip(dest) {
  go('trip', {}, 2); S.trip = newTrip(dest); planTrip();
}
// quiet: a background refresh that keeps the list and the chosen route in place.
async function planTrip(quiet) {
  const T = S.trip; if (!T.dest) return;
  const my = ++T.seq;
  T.at = Date.now();
  if (!quiet) Object.assign(T, { busy: true, err: null, sel: null, plans: null, wx: null });
  if (S.view === 'trip') renderDynamic(true);
  const from = T.from?.pos || S.me || TURKU, dest = T.dest;
  try {
    const variables = {
      o: { location: { coordinate: { latitude: from[1], longitude: from[0] } }, label: T.from?.name || 'Lähtöpaikka' },
      d: { location: { coordinate: { latitude: dest.pos[1], longitude: dest.pos[0] } }, label: dest.name }, dt: tripDateTime() };
    let d = await dtFetch(`${DT}/routing/v2/waltti/gtfs/v1`, { query: PLAN_Q, variables });
    // The normal search looks only an hour or two ahead. At night, look further for the first (or last) bus.
    if (my === T.seq && !(d.data?.planConnection?.edges || []).some(e => e.node.legs.some(l => l.mode !== 'WALK'))) {
      const far = await dtFetch(`${DT}/routing/v2/waltti/gtfs/v1`, { query: PLAN_Q.replace('first: 5)', 'first: 5, searchWindow: "PT9H")'), variables });
      if (far.data?.planConnection?.edges?.length) d = far;
    }
    if (my !== T.seq) return; // a newer search is already running
    if (d.errors?.length) throw new Error(d.errors[0].message);
    const mine = quiet && S.view === 'route' && T.sel != null ? T.plans?.[T.sel] : null;
    T.plans = (d.data?.planConnection?.edges || []).map(e => e.node).map(n => ({
      start: Date.parse(n.start) / 1000, end: Date.parse(n.end) / 1000, dur: n.duration, walk: n.walkDistance,
      legs: n.legs.map(l => ({ mode: l.mode, dur: l.duration, dist: l.distance, head: l.headsign || '', live: l.realtimeState === 'UPDATED',
        start: legT(l.start), end: legT(l.end), delay: l.start?.estimated ? legT(l.start) - Date.parse(l.start.scheduledTime) / 1000 : 0, from: l.from, to: l.to,
        line: l.route?.shortName || '', color: l.route?.color ? '#' + l.route.color : null, trip: l.trip?.gtfsId || null, geom: l.legGeometry?.points ? decodePoly(l.legGeometry.points) : [] }))
    }));
    T.plans = T.plans.filter(p => p.start > now() - 60);
    // The planner has you at the stop the very second the bus leaves. Leave a minute earlier when there is time for it.
    const earliest = T.mode === 'dep' && T.t ? T.t : now();
    for (const p of T.plans) {
      const [w, r] = p.legs, at = w?.mode === 'WALK' && r ? r.start - w.dur - 60 : 0;
      if (at && at >= earliest && at < p.start) { p.start = w.start = at; p.dur = p.end - at; }
    }
    // Leaving now: the next one first. Arriving by a time: the one that lets you leave last comes first.
    T.plans.sort((a, b) => T.mode === 'arr' ? b.start - a.start : a.start - b.start);
    T.err = null;
    if (mine) { // the route you are looking at stays open even after it has left
      let i = T.plans.findIndex(p => tripKey(p) === tripKey(mine));
      if (i < 0) { T.plans.unshift(mine); i = 0; }
      T.sel = i;
    }
  } catch (e) { if (my !== T.seq) return; if (!quiet) T.err = e.message; }
  if (!quiet) loadTripWeather(T);
  T.busy = false;
  if (S.trip === T && (S.view === 'trip' || S.view === 'route')) { renderDynamic(true); drawTrip(true); }
}
function legChain(p) {
  return p.legs.filter(l => l.mode !== 'WALK' || l.dur > 90).map(l => l.mode === 'WALK'
    ? `<span class="lg">${ICON.walk}${Math.round(l.dur / 60)}</span>` : badge(l.line || 'Bussi')).join('<span class="lsep">›</span>');
}
const changes = p => { const n = rides(p).length - 1; return n < 0 ? 'kävellen' : n === 0 ? 'ei vaihtoja' : n === 1 ? '1 vaihto' : `${n} vaihtoa`; };
// For a trip planned for a certain time the clock time says more than a countdown.
const leaveText = p => { const s = p.start - now(); return s > 60 ? `Lähde ${S.trip.mode === 'now' ? fmtIn(s, p.start) : fmtWhen(p.start)}` : s > -60 ? 'Lähde nyt' : 'Lähti jo'; };
const leaveTone = p => { const s = p.start - now(); return s > 60 ? 'var(--good)' : s > -60 ? 'var(--accent)' : 'var(--muted)'; };
function tripCard(p, i, first) {
  const r = rides(p)[0];
  return `<div class="card trip" data-act="route" data-i="${i}" data-key="${esc(tripKey(p) + p.start)}" style="--tone:${leaveTone(p)}">
    <div class="row top"><div class="grow"><div class="tell">${leaveText(p)}</div><div class="li-s">${r ? `Bussi ${esc(r.line)} klo\u00a0${fmtClock(r.start)}, ${esc(r.from.name)}` : 'Kävele koko matka'}</div></div>
      <div class="arrive"><div class="li-s ${first ? 'first' : ''}">${first ? 'Ensin perillä' : 'Perillä'}</div><b>${fmtClock(p.end)}</b></div></div>
    <div class="chain">${legChain(p)}</div>
    <div class="then">${fmtDur(p.dur)} · ${changes(p)} · kävelyä ${fmtDist(p.walk)}</div></div>`;
}
const fromName = () => S.trip.from?.name || (S.me ? 'Nykyinen sijainti' : 'Turun keskusta');
VIEW.trip = {
  html: () => header('Reitti') + '<div id="dyn"></div>',
  dyn: () => {
    const T = S.trip, modes = [['now', 'Lähde nyt'], ['dep', 'Lähtö klo'], ['arr', 'Perillä klo']];
    const saved = T.dest && S.places.some(p => Math.abs(p.pos[0] - T.dest.pos[0]) < 1e-4 && Math.abs(p.pos[1] - T.dest.pos[1]) < 1e-4);
    let h = `<div class="card ft"><div class="grow"><button data-act="ask" data-kind="from"><i class="a"></i><span>Mistä</span><b>${esc(fromName())}</b></button>
      <button data-act="ask" data-kind="to"><i class="b"></i><span>Minne</span><b>${esc(T.dest?.label || T.dest?.name || 'Valitse')}</b></button></div>
      <button class="rbtn" data-act="swap" aria-label="Vaihda suunta">${ICON.swap}</button></div>
      <div class="seg">${modes.map(([m, n]) => `<button class="${T.mode === m ? 'on' : ''}" data-act="mode" data-m="${m}">${n}</button>`).join('')}</div>`;
    if (T.mode !== 'now') h += `<label class="field when"><span>${T.mode === 'arr' ? 'Milloin haluat olla perillä?' : 'Milloin haluat lähteä?'}</span><input id="twt" type="datetime-local" value="${helInput(T.t)}"></label>`;
    if (T.busy) return h + skeleton(3).replace('skel', 'skel tall');
    if (T.err) return h + `<div class="card ask"><div class="li-t">Reittiä ei saatu haettua</div><div class="li-s">${T.err === 'badkey' ? 'Oma Digitransit-avaimesi ei kelpaa. Tarkista se asetuksista.' : 'Tarkista yhteys ja yritä uudelleen.'}</div><button class="primary" data-act="retrip">Yritä uudelleen</button></div>`;
    if (T.mode !== 'now') h += tripWhenCard();
    if (!T.plans?.length) return h + '<div class="hint">Reittejä ei löytynyt. Kokeile toista aikaa tai paikkaa.</div>';
    const best = T.mode !== 'arr' && T.plans.length > 1 ? T.plans.reduce((a, b) => b.end < a.end ? b : a) : null;
    h += sec(T.mode === 'arr' ? `Perillä viimeistään ${fmtWhen(T.t)}` : T.mode === 'dep' ? `Lähtö ${fmtWhen(T.t)} jälkeen` : 'Valitse reitti', saved ? '' : `<button class="link" data-act="saveplace">${ICON.star}Tallenna paikka</button>`);
    return h + T.plans.map((p, i) => tripCard(p, i, p === best)).join('');
  },
  mount: () => {
    body.querySelector('#dyn').addEventListener('change', e => { if (e.target.id !== 'twt') return; const t = helParse(e.target.value); if (isFinite(t)) { S.trip.t = t; planTrip(); } });
  }
};

// One route: what to do, step by step.
function stepsHTML(legs, dest, end, at = -1, riding = false) {
  let h = '<div class="steps">';
  legs.forEach((l, k) => {
    const cls = at < 0 ? '' : k < at ? 'past' : k === at ? 'cur' : '';
    if (l.mode === 'WALK') {
      if (l.dist < 25) return;
      h += `<div class="step ${cls}"><div class="ti">${ico(ICON.walk)}</div><div class="grow"><div class="li-t">Kävele ${k === legs.length - 1 ? 'perille' : 'pysäkille ' + esc(l.to.name)}</div><div class="li-s">${fmtClock(l.start)} · ${fmtDur(l.dur)} · ${fmtDist(l.dist)}</div></div></div>`;
      return;
    }
    const b = legLive(l), late = Math.round(b.dep - l.start) + l.delay, next = legs.slice(k + 1).find(x => x.mode !== 'WALK');
    h += `<div class="step ride ${cls}" style="--c:${l.color ? vivid(l.color.slice(1)) : lineColor(l.line)}" ${b.v ? `data-act="veh" data-id="${esc(b.v.id)}"` : ''}><div class="ti">${badge(l.line || 'Bussi')}</div><div class="grow">
      <div class="li-t">${k === at && riding ? 'Olet bussissa' : 'Nouse bussiin'} ${esc(l.line)}</div><div class="li-s">Suunta ${esc(l.head || l.to.name)}</div>
      <div class="hop"><b>${fmtClock(b.dep)}</b><span>${esc(l.from.name)}${l.from.stop?.code ? ` <small>pysäkki ${esc(l.from.stop.code)}</small>` : ''}</span></div>
      <div class="hop"><b>${fmtClock(b.arr)}</b><span>${esc(l.to.name)} <small>jää pois tässä</small></span></div>
      <div class="li-s">${b.live ? `${ICON.live}<span style="color:${delayColor(late)}">${fmtDelay(late)}</span>${b.v ? ' · katso bussi kartalla' : ''}` : 'Aikataulun mukaan'}</div>
      ${alertsHTML(alertsFor(l.line, [l.from, l.to], l.start))}${next ? `<div class="li-s warn">Vaihda bussiin ${esc(next.line)}, aikaa ${fmtDur(next.start - l.end)}</div>` : ''}</div></div>`;
  });
  return h + `<div class="step"><div class="ti">${ico(ICON.flag, 'good')}</div><div class="grow"><div class="li-t">Perillä klo\u00a0${fmtClock(end)}</div><div class="li-s">${esc(dest)}</div></div></div></div>`;
}
const routeNow = () => S.trip.plans?.[S.trip.sel];
VIEW.route = {
  html: () => header(esc(S.trip.dest?.label || S.trip.dest?.name || 'Reitti'), { right: `<button class="rbtn" data-act="sharetrip" aria-label="Jaa reitti">${ICON.share}</button>` }) + '<div id="dyn"></div>',
  sub: () => { const p = routeNow(); return p ? `Perillä ${fmtSoon(p.end)} · ${fmtDur(p.dur)}` : ''; },
  dyn: () => {
    const p = routeNow(); if (!p) return '<div class="hint">Reitti ei ole enää saatavilla.</div>';
    const soon = p.start - now() < 3600;
    return `<div class="tell big" style="--tone:${leaveTone(p)}">${leaveText(p)}</div>
      <button class="primary" data-act="guide">${soon ? 'Aloita opastus' : 'Ota matka talteen'}</button>
      <div class="hint">${soon ? 'Sovellus kertoo askel kerrallaan, mitä teet seuraavaksi.' : 'Näet etusivulla, milloin sinun pitää lähteä.'}</div>` + stepsHTML(p.legs, S.trip.dest?.name || '', p.end);
  }
};
function drawTrip(keepCamera) {
  const src = map?.getSource('trip'); if (!src) return;
  const legs = S.view === 'route' ? routeNow()?.legs : S.guide && (S.view === 'guide' || S.view === 'home') ? S.guide.legs : null;
  src.setData({ type: 'FeatureCollection', features: (legs || []).filter(l => l.geom.length > 1).map(l => ({ type: 'Feature',
    properties: { walk: l.mode === 'WALK', c: l.mode === 'WALK' ? '#ffffff' : l.color ? vivid(l.color.slice(1)) : lineColor(l.line) }, geometry: { type: 'LineString', coordinates: l.geom } })) });
  if (legs && !keepCamera) fitTo(legs.flatMap(l => l.geom), 16, signsOf(legs));
}

// ---------- trips at a chosen time ----------
const defaultTripTime = () => Math.ceil((now() + 3600) / 900) * 900;
function tripDateTime() {
  const T = S.trip, iso = t => new Date(t * 1000).toISOString();
  if (T.mode === 'arr' && T.t) return { latestArrival: iso(T.t) };
  if (T.mode === 'dep' && T.t) return { earliestDeparture: iso(T.t) };
  return { earliestDeparture: iso(now()) };
}
// Weather forecast for the hour of a planned trip (Open-Meteo, up to 16 days ahead).
async function loadTripWeather(T) {
  if (T.mode === 'now' || !T.t || T.t - now() > 15 * 86400 || T.t < now()) return;
  const hr = helInput(T.t).slice(0, 13) + ':00', want = T.t;
  try {
    const r = await fetchT(`https://api.open-meteo.com/v1/forecast?latitude=60.4518&longitude=22.2666&hourly=temperature_2m,precipitation,snowfall,weather_code,wind_speed_10m&timezone=Europe%2FHelsinki&wind_speed_unit=ms&start_hour=${hr}&end_hour=${hr}`);
    const h = r.json().hourly; if (!h?.time?.length || T.t !== want) return;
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
    wx = `Sää silloin: ${w.temp > 0 ? '+' : ''}${Math.round(w.temp)}°, ${kind}${w.wind >= 8 ? `, tuulta ${Math.round(w.wind)} m/s` : ''}. ${tip}`;
  }
  return `<div class="hint">${wx ? wx + ' ' : ''}${far ? 'Ajat ovat aikataulun mukaisia. Myöhästymiset näkyvät, kun lähtöön on alle tunti.' : ''}</div>`;
}

// ---------- guided trip: always the one next thing to do ----------
const saveGuide = () => store.set('kulku.guide', S.guide);
const herePos = x => [x.lon, x.lat];
// The bus of one leg if it is on the road, and the expected times at both ends.
function legLive(l) {
  const ref = String(l.trip || '').replace(/^FOLI:/, ''), from = String(l.from.stop?.code || ''), to = String(l.to.stop?.code || '');
  let v = null; if (ref) for (const x of S.vehicles.values()) if (x.trip === ref) { v = x; break; }
  const at = code => !v ? null : v.nextCode === code ? v.nextT : v.onward.find(o => o.code === code)?.exp || null;
  const dep = at(from), arr = at(to), sm = dep ? null : S.dep.get(from)?.list.find(x => x.id === ref);
  return { v, dep: dep || sm?.exp || l.start, arr: arr || l.end, live: !!dep || !!sm?.monitored || (!!v && !!arr), left: !!v && !dep && !!arr, done: !!v && !dep && !arr };
}
function startGuide(p) {
  const d = S.trip.dest;
  S.guide = { legs: p.legs.filter(l => l.mode !== 'WALK' || l.dist >= 25), start: p.start, end: p.end, dest: { name: d.label || d.name, pos: d.pos }, here: !S.trip.from, at: S.me, out: false, i: 0, on: false, said: {} };
  say(p.start - now() < 3600 ? 'Opastus alkaa' : 'Matka on tallessa');
  saveGuide(); guideTick(); goHome(openGuide); keepAwake();
}
function openGuide() { go('guide', {}, 1); S.follow = true; followFocus(true); }
// The map shows what matters at each step: the way to the stop, the bus coming closer, then the ride itself.
let guideShown = '';
function followGuide(first) {
  const g = S.guide, L = g?.legs[g.i]; if (!L) return;
  const bus = L.mode === 'WALK' ? null : legLive(L).v?.pos, me = S.me && dist(S.me, herePos(L.from)) < 5000 ? S.me : null;
  if (g.on && (bus || me)) { map.easeTo({ center: bus || me, zoom: first ? 14.8 : map.getZoom(), pitch: tilt(50), padding: sheetPadding(), duration: first ? 1200 : 3400, easing: x => x }); return; }
  const at = p => p ? p.map(x => x.toFixed(3)).join() : '', key = `${g.i}|${at(me)}|${at(bus)}`;
  if (!first && key === guideShown) return;
  guideShown = key;
  const stop = herePos(L.from);
  fitTo([...(me ? [me] : []), ...(L.mode === 'WALK' && L.geom.length ? L.geom : [stop]), ...(bus && dist(bus, stop) < 4000 ? [bus] : [])], 17, signsOf(g.legs.slice(g.i, g.i + 2)));
}
function endGuide(msg) {
  const inView = S.view === 'guide';
  S.guide = null; saveGuide(); keepAwake();
  if (msg) { toast(msg); say(msg); }
  if (inView) goHome(); else { renderDynamic(true); viewOnMap(); }
}
const guideRide = () => { const g = S.guide; return g ? g.legs.slice(g.i).find(l => l.mode !== 'WALK') || null : null; };
function guideTick() {
  const g = S.guide; if (!g || !S.lastUpdate) return;
  const t = now(), L = g.legs[g.i], near = (pos, m) => S.me && dist(S.me, pos) < m, was = g.i + '/' + g.on;
  if (t > g.end + 2 * 3600) { endGuide(); return; }
  const next = () => { g.i++; g.on = false; };
  if (g.at && S.me && dist(g.at, S.me) > 40 && g.start - t < 1800) g.out = true;
  if (L?.mode === 'WALK') {
    const ride = g.legs[g.i + 1];
    if (!ride) { if (S.me ? near(g.dest.pos, 60) : t > L.end) next(); }
    else {
      const b = legLive(ride);
      if ((S.onboard && b.v?.id === S.onboard) || near(herePos(ride.from), 40) || (!S.me && t > b.dep - 60)) next();
    }
  } else if (L && !g.on) {
    const b = legLive(L), away = S.me ? dist(S.me, herePos(L.from)) : 0;
    const aboard = S.onboard ? b.v?.id === S.onboard || (!b.v && lineKey(S.vehicles.get(S.onboard)?.line) === lineKey(L.line)) : S.me ? b.left && dist(S.me, b.v.pos) < 150 && away > 90 : t > b.dep + 45;
    if (aboard) { g.on = true; g.miss = false; const id = S.onboard || b.v?.id; if (id && S.me) startOnboard(id, true, String(L.to.stop?.code || '') || null); }
    else g.miss = S.me && away < 400 ? (b.left ? dist(S.me, b.v.pos) > 220 : b.done || (!b.v && t > b.dep + 240)) : false;
  } else if (L) {
    const b = legLive(L), v = b.v;
    if (S.me ? near(herePos(L.to), 60) && (!v || v.atStop || v.nextCode !== String(L.to.stop?.code)) || (b.done && !near(v.pos, 200)) || (!v && t > b.arr + 300) : t > b.arr + 45) { next(); if (S.onboard) { S.onboard = null; S.onboardDest = null; } }
  }
  if (g.i >= g.legs.length) { endGuide(`Olet perillä: ${g.dest.name}`); return; }
  if (was !== g.i + '/' + g.on) { saveGuide(); if (S.view === 'guide' || S.view === 'home') viewOnMap(); followFocus(true); }
  const n = guideNow(); // said aloud once, at the moment it matters
  if (n?.say && !g.said[n.say]) { g.said[n.say] = 1; saveGuide(); say(n.say); }
}
function guideNow() {
  const g = S.guide, L = g?.legs[g.i]; if (!L) return null;
  const t = now(), walk = L.mode === 'WALK', ride = walk ? g.legs[g.i + 1] : L;
  if (!ride) { const m = S.me ? dist(S.me, g.dest.pos) * 1.3 : L.dist; return { icon: ICON.walk, tone: 'var(--good)', title: 'Kävele perille', sub: `<b>${esc(g.dest.name)}</b> · ${fmtDist(m)} · ${fmtDur(m / WALK * WF())}`, say: g.i ? 'Kävele perille' : '' }; }
  const b = legLive(ride), bus = `${ICON.bus}<b>${esc(ride.line)}</b> klo\u00a0${fmtClock(b.dep)}${b.live ? ` <span style="color:${delayColor(b.dep - ride.start + ride.delay)}">${fmtDelay(b.dep - ride.start + ride.delay)}</span>` : ''}`;
  if (walk) {
    const st = S.stops.get(String(ride.from.stop?.code)), here = g.here && S.me && dist(S.me, herePos(ride.from)) < 5000;
    const w = here ? (st ? walkTo(st) : null) || { meters: L.dist, seconds: L.dur } : { meters: Math.max(L.dist, 60), seconds: L.dur }, p = plan({ exp: b.dep }, w, 1), to = `Pysäkille <b>${esc(ride.from.name)}</b>`, facts = `${bus} ${walkText(w)}`;
    if (p.pace === 'missed') return { icon: ICON.close, tone: 'var(--bad)', title: `Et ehdi bussiin ${esc(ride.line)}`, sub: bus, retry: true, say: `Et ehdi bussiin ${ride.line}` };
    if (p.pace === 'relaxed' && !g.i && !g.out) return { icon: ICON.clock, tone: 'var(--good)', title: `Lähde ${fmtIn(p.untilLeave, p.leaveAt)}`, sub: to, bus: facts };
    return { icon: ICON.walk, tone: PACE[p.pace].c, title: p.pace === 'atStop' ? 'Olet pysäkillä' : p.pace === 'relaxed' || (g.out && p.pace === 'leaveNow') ? 'Kävele pysäkille' : PACE[p.pace].t, sub: to, bus: facts,
      say: p.pace === 'run' ? 'Juokse bussiin' : g.i ? `Kävele pysäkille ${ride.from.name}` : p.pace === 'leaveNow' && !g.out ? `Lähde nyt pysäkille ${ride.from.name}` : '' };
  }
  if (g.miss) return { icon: ICON.close, tone: 'var(--bad)', title: `Bussi ${esc(ride.line)} meni jo`, sub: 'Voit hakea uuden reitin tästä paikasta.', retry: true, say: `Bussi ${ride.line} meni jo` };
  if (!g.on) return { icon: ICON.stand, tone: b.dep - t < 90 ? 'var(--accent)' : 'var(--good)', title: `Bussi ${esc(ride.line)} tulee ${fmtIn(b.dep - t, b.dep)}`, sub: `Odota pysäkillä <b>${esc(ride.from.name)}</b>`, bus, then: `Suunta ${esc(ride.head)}`, say: b.dep - t < 75 ? `Bussi ${ride.line} tulee kohta` : '' };
  const code = String(ride.to.stop?.code || ''), k = b.v ? b.v.onward.findIndex(o => o.code === code) : -1, last = b.v?.nextCode === code;
  if (last && b.v) { const f = S.onboardDest === code; if (!f) { S.onboardDest = code; } remindExit(b.v); }
  return { icon: last ? ICON.flag : ICON.bus, tone: last ? 'var(--hot)' : 'var(--accent)', title: last ? 'Jää pois seuraavalla' : `Jää pois ${fmtIn(b.arr - t, b.arr)}`, sub: `Pysäkillä <b>${esc(ride.to.name)}</b>`, bus: `${ICON.clock}<b>klo\u00a0${fmtClock(b.arr)}</b>${k > 0 ? `${k + 1} pysäkin päästä` : ''}` };
}
function guideCard(open) {
  const g = S.guide, n = guideNow(); if (!n) return '';
  return `<div class="card guide" style="--tone:${n.tone}" ${open ? '' : 'data-act="openguide"'}><div class="row">${ico(n.icon, 'tone')}<div class="grow"><div class="tell">${n.title}</div><div class="li-s">${n.sub}</div></div></div>
    ${n.bus ? `<div class="facts">${n.bus}</div>` : ''}${n.then ? `<div class="then">${n.then}</div>` : ''}${n.retry ? '<button class="primary" data-act="replan">Etsi uusi reitti</button>' : ''}
    <div class="dots">${g.legs.map((_, i) => `<i class="${i < g.i ? 'past' : i === g.i ? 'cur' : ''}"></i>`).join('')}<span>${esc(g.dest.name)} klo\u00a0${fmtClock(g.end)}</span></div></div>`;
}
VIEW.guide = {
  html: () => header(esc(S.guide?.dest.name || 'Matka'), { right: '<button class="link" data-act="endguide">Lopeta</button>' }) + '<div id="dyn"></div>',
  sub: () => S.guide ? `Perillä noin klo\u00a0${fmtClock(S.guide.end)}` : '',
  dyn: () => { const g = S.guide; return g ? guideCard(true) + sec('Koko matka') + stepsHTML(g.legs, g.dest.name, g.end, g.i, g.on) + '<div class="hint">Pidä sovellus auki, niin saat ääniohjeet. Näyttö pysyy päällä matkan ajan.</div>' : '<div class="hint">Matka on päättynyt.</div>'; }
};

// ---------- Föli service alerts (detours, stops out of use) ----------
Object.assign(S, { alerts: [], openAlert: null, lastBus: null });
const activeAlerts = () => { const t = now(); return S.alerts.filter(a => a.start <= t && a.end >= t); };
// Alerts that touch this line or these stops at time `at`. stops: [{code, name}] or [{stop:{code}, name}].
function alertsFor(line, stops = [], at = now()) {
  const lk = line ? lineKey(line) : null;
  const codes = stops.map(x => String(x?.code ?? x?.stop?.code ?? '')).filter(Boolean);
  const names = stops.map(x => x?.name).filter(n => n && n.length >= 4);
  return S.alerts.filter(a => a.start <= at + 1800 && a.end >= at && (
    (lk && a.lines.includes(lk)) || codes.some(c => a.stops.includes(c)) ||
    (!a.lines.length && names.some(n => (a.head + ' ' + a.desc).includes(n)))));
}
function alertBox(a, tags = '') {
  const more = a.desc && a.desc !== a.head, open = S.openAlert === a.id;
  return `<div class="alert" ${more ? `data-act="alert" data-id="${esc(a.id)}"` : ''} data-key="a${esc(a.id)}">${ICON.warn}<div class="grow"><b>${esc(a.head)}</b>${tags}${open && more ? `<p>${esc(a.desc)}</p>` : more ? '<div class="li-s">Lue lisää</div>' : ''}</div></div>`;
}
const alertsHTML = list => list.slice(0, 3).map(a => alertBox(a)).join('');
VIEW.alerts = {
  html: () => header('Liikennetiedotteet') + '<div id="dyn"></div>',
  dyn: () => {
    const t = now(), on = activeAlerts(), later = S.alerts.filter(a => a.start > t), one = a => alertBox(a, a.lines.length ? `<div class="tags">${a.lines.slice().sort(byLine).slice(0, 12).map(l => badge(l, 's')).join('')}</div>` : '');
    return (on.length ? on.map(one).join('') : '<div class="hint">Ei poikkeuksia juuri nyt. Bussit kulkevat normaaleja reittejään.</div>') + (later.length ? sec('Tulossa') + later.map(one).join('') : '');
  }
};

// ---------- last bus home (evenings) ----------
const eveningNow = () => { const h = helHour(); return h >= 19 || h < 4; };
function lastBusCard() {
  const L = S.lastBus; if (!L?.plan || !eveningNow()) return '';
  const p = L.plan, left = p.start - now(); if (left < -60 || left > 4 * 3600) return '';
  const ride = p.legs.find(l => l.mode !== 'WALK');
  return `<div class="card own" style="--tone:${left < 900 ? 'var(--bad)' : 'var(--accent)'}" data-act="toplace" data-i="${S.places.indexOf(L.home)}"><div class="row">${ico(ICON.moon, 'tone')}<div class="grow"><div class="li-s">Viimeinen bussi kotiin</div><div class="tell">Lähde ${left > 60 ? fmtIn(left, p.start) : 'nyt'}</div></div></div>
    ${ride ? `<div class="facts">${ICON.bus}<b>${esc(ride.line)}</b><span>klo\u00a0${fmtClock(ride.start)}, ${esc(ride.from?.name || '')}</span></div>` : ''}<div class="then">Kotona ${fmtClock(p.end)}</div></div>`;
}

// ---------- settings ----------
const toggle = (k, title, sub = '') => `<div class="li" data-act="toggle" data-k="${k}" aria-pressed="${!!S.set[k]}"><div class="grow"><div class="li-t">${title}</div>${sub ? `<div class="li-s">${sub}</div>` : ''}</div><i class="sw ${S.set[k] ? 'on' : ''}"></i></div>`;
const fold = (id, title, html) => `<div class="fold ${S.only === id ? 'open' : ''}"><div class="li" data-act="fold" data-id="${id}"><div class="grow"><div class="li-t">${title}</div></div>${ICON.chev}</div>${S.only === id ? `<div class="foldb">${html}</div>` : ''}</div>`;
VIEW.settings = {
  html: () => header('Asetukset') + '<div id="dyn"></div>',
  dyn: () => {
    const place = (p, kind, icon, name) => row({ act: 'setplace', data: `data-kind="${kind}"`, icon: ico(icon), title: name, sub: p ? esc(p.name) : 'Ei asetettu', right: p ? `<button class="link" data-act="delplace" data-i="${S.places.indexOf(p)}">Poista</button>` : ICON.chev });
    const h = homePlace(), w = workPlace(), rest = S.places.filter(p => p !== h && p !== w);
    return sec('Omat bussit', `<button class="link" data-act="addfav">${ICON.plus}Lisää</button>`)
      + (S.favs.length ? `<div class="list">${S.favs.map((f, i) => row({ act: 'edit', data: `data-i="${i}"`, key: 'f' + favKey(f.line, f.stop, f.head), icon: badge(f.line), title: esc(favName(f)), sub: esc(favFrom(f)), right: ICON.chev })).join('')}</div>` : '<div class="hint">Ei omia busseja vielä.</div>')
      + sec('Omat paikat', `<button class="link" data-act="setplace" data-kind="place">${ICON.plus}Lisää</button>`)
      + `<div class="list">${place(h, 'home', ICON.home, 'Koti')}${place(w, 'work', ICON.work, 'Työ')}${rest.map(p => row({ act: 'toplace', data: `data-i="${S.places.indexOf(p)}"`, icon: ico(ICON.star), title: esc(p.label || p.name), sub: esc(p.sub || ''), right: `<button class="link" data-act="delplace" data-i="${S.places.indexOf(p)}">Poista</button>` })).join('')}</div>`
      + sec('Näyttö') + `<div class="list">${toggle('big', 'Suurempi teksti')}${toggle('bus3d', '3D-bussit kartalla')}${toggle('fx', 'Sade ja lumi kartalla')}</div>`
      + sec('Ohjeet') + `<div class="list">${fold('help', 'Näin sovellus toimii', `<p><b>Omat bussit.</b> Kortti kertoo, milloin sinun pitää lähteä. Aika laskee mukaan kävelymatkan ja bussin myöhästymisen.</p>
          <p><b>Värit.</b> <b style="color:var(--good)">Vihreä</b>: ehdit hyvin. <b style="color:var(--accent)">Sininen</b>: lähde nyt. <b style="color:var(--warn)">Keltainen</b>: kävele reippaasti. <b style="color:var(--hot)">Oranssi</b>: juokse. <b style="color:var(--bad)">Punainen</b>: et ehdi.</p>
          <p><b>Kartta.</b> Napauta bussia tai valkoista pysäkkipistettä. 3D-painike vaihtaa kartan litteäksi ja takaisin.</p>
          <p><b>Reitti.</b> Hae osoite tai napauta Koti. Valitse reitti ja paina Aloita opastus.</p>
          <p><b>Olen kyydissä.</b> Avaa bussi, paina Olen kyydissä ja napauta pysäkkiä, jolla jäät pois. Saat muistutuksen ajoissa.</p>`)}
        ${fold('widget', 'Oma bussi puhelimen Koti-valikkoon', `<p>1. Avaa oma bussi yltä ja paina <b>Kopioi linkki pikakuvaketta varten</b>.</p><p>2. Avaa <b>Pikakomennot</b>-appi, paina <b>+</b> ja valitse <b>Lisää toiminto → Avaa URL-osoitteet</b>. Liitä linkki.</p>
          <p>3. Anna nimi, esimerkiksi Töihin, ja valitse <b>Jaa → Lisää Koti-valikkoon</b>.</p><p>4. Widget: pidä Koti-valikkoa pohjassa ja valitse <b>Muokkaa → Lisää widget → Pikakomennot</b>.</p>`)}
        ${fold('key', 'Oma Digitransit-avain', `<p>${S.dtKey ? 'Reittihaku käyttää omaa avaintasi.' : 'Reittihaku toimii ilman omaa avainta, joten tätä ei yleensä tarvita.'}</p><label class="field"><input id="dtk" placeholder="${S.dtKey ? 'Vaihda avain' : 'Liitä avain tähän'}" autocomplete="off" aria-label="Digitransit-avain"></label>
          <button class="wide" data-act="savekey">Tallenna avain</button>${S.dtKey ? '<button class="wide bad" data-act="delkey">Poista avain</button>' : ''}<p>Avain tallentuu vain tähän puhelimeen.</p>`)}</div>`
      + '<div class="hint">Bussit: Fölin avoin data. Kartta: OpenFreeMap, © OpenStreetMap. Kävelyreitit: OSRM (routing.openstreetmap.de). Sää: Open-Meteo. Reittihaku ja aikataulut: Digitransit (Waltti). Ilmakuvat: Maanmittauslaitos.</div>';
  }
};

// ---------- what a tap does ----------
const stopPos = code => { const s = S.stops.get(code); return s && { name: s.name, sub: 'Pysäkki ' + s.code, pos: s.pos }; };
const nearestIn = g => S.me ? g.stops.reduce((a, b) => dist(S.me, a.pos) <= dist(S.me, b.pos) ? a : b) : g.stops[0];
const ACT = {
  back: () => back(), home: () => goHome(),
  settings: () => go('settings', {}, 2), alerts: () => go('alerts', {}, 2),
  // searching
  search: () => openSearch(),
  lines: () => openSearch({ pick: 'lines' }, false),
  clearq: () => { const q = $('#q'); q.value = S.q = ''; $('.clear').hidden = true; S.sugg = { q: '', list: [], err: null }; renderDynamic(true); q.focus({ preventScroll: true }); },
  forget: () => { S.recent = []; store.set('kulku.recent', []); renderDynamic(true); },
  place: el => { const p = JSON.parse(el.dataset.p); if (S.pick) answer(S.pick, p); else { remember({ t: 'place', ...p }); openTrip(p); } },
  fromme: () => { if (!S.me) startGPS(); answer('from', null); },
  setplace: el => openSearch({ pick: el.dataset.kind }),
  ask: el => openSearch({ pick: el.dataset.kind }),
  // stops, lines and buses
  stop: el => openStop(el.dataset.code),
  group: el => { const g = S.stops.get(el.dataset.code)?.group; if (!g) return; if (S.view === 'search' && !S.pick) remember({ t: 'group', code: g.key }); openGroup(g); },
  line: el => { if (S.view === 'search' && S.pick !== 'fav') remember({ t: 'line', line: el.dataset.line }); openLine(el.dataset.line); },
  veh: el => openVehicle(el.dataset.id),
  only: el => { S.only = el.dataset.line || null; renderDynamic(true); },
  dir: el => { S.lineDir = +el.dataset.i; renderDynamic(true); drawLine(true); },
  more: () => { S.more = !S.more; renderDynamic(true); },
  follow: () => { S.follow = !S.follow; renderDynamic(true); followFocus(true); },
  onboard: el => startOnboard(el.dataset.id, true), offboard: () => endOnboard('Matka lopetettu'),
  share: el => shareBus(el.dataset.id),
  dest: el => {
    const code = el.dataset.code; S.onboardDest = S.onboardDest === code ? null : code; S.obWarned = null; renderDynamic(true); keepAwake();
    if (S.onboardDest) { toast('Saat muistutuksen ennen pysäkkiä'); say('Muistutan ennen pysäkkiä'); }
  },
  // own buses
  addfav: () => { openSearch({ pick: 'fav' }, false); S.adding = true; },
  own: el => {
    const f = S.favs[+el.dataset.i], v = f && favPlans(f).p?.visit; if (!f) return;
    if (v?.veh && S.vehicles.has(v.veh)) openVehicle(v.veh); else openStop(f.stop);
  },
  star: el => toggleFav(el.dataset.line, el.dataset.stop, el.dataset.dest),
  edit: el => { const f = S.favs[+el.dataset.i]; if (f) go('edit', { edit: f }, 2); },
  buf: el => { S.edit.buffer = clamp((S.edit.buffer ?? 1) + +el.dataset.d, 0, 15); saveFavs(); renderDynamic(true); },
  when: el => { S.edit.when = el.dataset.w; saveFavs(); renderDynamic(true); },
  copylink: el => { const u = `${appUrl()}#fav-${el.dataset.i}`; navigator.clipboard?.writeText(u).then(() => toast('Linkki kopioitu'), () => toast(u)); },
  delfav: () => { const f = S.edit; back(1, () => removeFav(f)); },
  // trips
  toplace: el => { const p = S.places[+el.dataset.i]; if (p) openTrip(p); },
  tostop: () => { const p = stopPos(S.focus.id); if (p) openTrip(p); },
  togroup: () => openTrip({ name: S.group.name, sub: 'Pysäkki', pos: nearestIn(S.group).pos }),
  swap: () => { const T = S.trip, here = { name: S.me ? 'Nykyinen sijainti' : 'Turun keskusta', pos: S.me || TURKU }; [T.from, T.dest] = [T.dest, T.from || here]; planTrip(); },
  mode: el => { const T = S.trip; T.mode = el.dataset.m; if (T.mode !== 'now' && (!T.t || T.t < now())) T.t = defaultTripTime(); planTrip(); },
  retrip: () => planTrip(),
  saveplace: () => {
    const p = S.trip.dest; S.places.push({ name: p.name, sub: p.sub || '', pos: p.pos, label: '' }); savePlaces(); renderDynamic(true);
    toast('Paikka tallennettu etusivulle', { label: 'Kumoa', fn: () => { S.places.pop(); savePlaces(); renderDynamic(true); } });
  },
  delplace: el => {
    const i = +el.dataset.i, p = S.places[i]; if (!p) return;
    const save = () => { savePlaces(); S.lastBus = null; loadLastBus(); renderDynamic(true); };
    S.places.splice(i, 1); save(); toast(`${p.label || p.name} poistettu`, { label: 'Kumoa', fn: () => { S.places.splice(i, 0, p); save(); } });
  },
  route: el => { S.trip.sel = +el.dataset.i; go('route', {}, 1); drawTrip(); pollDepartures(); },
  sharetrip: () => {
    const p = routeNow(), d = S.trip.dest, r = p && rides(p); if (!p) return;
    shareText(`Olen perillä ${d.label || d.name} ${fmtWhen(p.end)}. ${r.length ? `Bussi ${r.map(l => l.line).join(', sitten ')}, lähtö ${fmtClock(r[0].start)} pysäkiltä ${r[0].from.name}.` : 'Kävelen koko matkan.'}`);
  },
  guide: () => { const p = routeNow(); if (p) startGuide(p); },
  openguide: () => openGuide(),
  endguide: () => endGuide('Opastus lopetettu'),
  replan: () => { const d = S.guide?.dest; if (!d) return; S.guide = null; saveGuide(); keepAwake(); goHome(() => openTrip(d)); },
  // the rest
  gps: () => { startGPS(); renderDynamic(true); },
  noinstall: () => { store.set('kulku.installed', true); renderDynamic(true); },
  alert: el => { S.openAlert = S.openAlert === el.dataset.id ? null : el.dataset.id; renderDynamic(true); },
  toggle: el => { const k = el.dataset.k; S.set[k] = !S.set[k]; saveSet(); if (k === 'bus3d') setBus3D(S.set.bus3d); textSize(); renderDynamic(true); },
  fold: el => { S.only = S.only === el.dataset.id ? null : el.dataset.id; renderDynamic(true); },
  savekey: () => { const k = ($('#dtk')?.value || '').trim(); if (!k) return; S.dtKey = k; store.set('kulku.dtkey', k); $('#dtk').value = ''; renderDynamic(true); toast('Avain tallennettu'); },
  delkey: () => { S.dtKey = ''; store.set('kulku.dtkey', ''); renderDynamic(true); toast('Avain poistettu'); }
};
body.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el && !el.disabled) ACT[el.dataset.act]?.(el); });
body.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-act]:not(button)')) e.target.click(); });

// ---------- map buttons ----------
$('#btnLocate').addEventListener('click', () => {
  if (S.view === 'guide' && S.guide) { S.follow = true; followFocus(true); return; }
  if (S.me) { map?.easeTo({ center: S.me, zoom: Math.max(map.getZoom(), 15.5), padding: sheetPadding(), duration: 900 }); return; }
  startGPS(); toast(S.gps === 'denied' ? 'Salli sijainti puhelimen asetuksista' : 'Haetaan sijaintia…');
});
$('#btnPitch').addEventListener('click', () => {
  S.set.flat = !S.set.flat; saveSet(); applyLook();
  map?.easeTo({ pitch: tilt(60), bearing: S.set.flat ? 0 : map.getBearing(), duration: 800 });
});
$('#btnNorth').addEventListener('click', () => map?.easeTo({ bearing: 0, duration: 700 }));
// Aerial photos: National Land Survey of Finland through the proxy. The button appears only when they really are available.
const ORTO = (location.hostname.endsWith('.netlify.app') ? '' : 'https://kulku.netlify.app') + '/api/orto/{z}/{x}/{y}';
S.sat = false;
$('#btnSat').addEventListener('click', () => { S.sat = !S.sat; store.set('kulku.sat', S.sat); applyLook(); });
async function checkSat() {
  try { if (!(await fetchT(ORTO.replace('{z}/{x}/{y}', '14/9206/4738'))).ok) return; } catch { return; }
  $('#btnSat').hidden = false; S.sat = store.get('kulku.sat', false); applyLook();
}

// ---------- notices and the last bus home ----------
async function loadAlerts() {
  if (!hasRouting()) return;
  try {
    const d = S.dtKey ? await dtFetch(`${DT}/routing/v2/waltti/gtfs/v1`, { query: ALERTS_Q }) : await dtFetch(PROXY, { op: 'alerts' });
    S.alerts = (d.data?.alerts || []).map(a => {
      const ents = a.entities || [];
      return { id: a.id, head: a.alertHeaderText || '', desc: a.alertDescriptionText || '', start: a.effectiveStartDate || 0, end: a.effectiveEndDate || 9e9,
        lines: ents.filter(e => e.__typename === 'Route').map(e => lineKey(e.shortName)), stops: ents.filter(e => e.__typename === 'Stop').map(e => String(e.code)) };
    });
    renderDynamic();
  } catch {}
}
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

// ---------- loops ----------
// Live times for the stops that matter right now: own buses, the stop on screen, the trip under way and the nearest few.
async function pollDepartures(force) {
  const codes = new Set(S.favs.map(f => f.stop)), leg = guideRide();
  if (S.focus?.type === 'stop') codes.add(S.focus.id);
  if (leg?.from.stop) codes.add(String(leg.from.stop.code));
  if (S.view === 'route') for (const l of rides(routeNow() || { legs: [] })) if (l.from.stop && l.start - now() < 3600) codes.add(String(l.from.stop.code));
  if (S.view === 'line') for (const d of lineDirs(S.lineFilter)) { const s = nearestOn(d); if (s) codes.add(s.code); }
  if (S.view === 'home' && snapIdx > 0) nearestStops(4).forEach(s => codes.add(s.code));
  if (S.view === 'home' || S.pick === 'fav') { const near = nearestStops(30, 650); loadNexts((near.length < 4 ? nearestStops(4) : near).map(s => s.code)); }
  if (S.view === 'group') loadNexts(S.group.stops.map(s => s.code));
  await Promise.all([...codes].map(c => departures(c, force ? 0 : 10)));
  renderDynamic();
}

// Text follows the size chosen in the iPhone's own settings, within limits the screen can take.
function textSize() {
  let px = 17;
  try {
    if (CSS.supports('font', '-apple-system-body') && CSS.supports('-webkit-touch-callout', 'none')) {
      const p = document.createElement('span'); p.style.font = '-apple-system-body'; document.body.append(p);
      px = parseFloat(getComputedStyle(p).fontSize) || 17; p.remove();
    }
  } catch {}
  document.documentElement.style.fontSize = clamp(px * (S.set.big ? 1.18 : 1), 15.5, 24) + 'px';
  setSnap(snapIdx, false);
}

async function startMap() {
  try { await initMap(); } catch (e) {
    // No map (old phone or no connection): times, routes and own buses still work.
    console.warn('map', e); map = undefined; document.body.classList.add('nomap');
    if (snapIdx < 2) setSnap(2);
    if (e.message === 'offline') setTimeout(startMap, 15000);
    return;
  }
  if (document.body.classList.contains('nomap')) { document.body.classList.remove('nomap'); if (S.view === 'home' && !body.scrollTop) setSnap(1); }
  syncMarkers(); showMe(); reframe();
  map.once('style.load', () => { viewOnMap(); reframe(); }); // only now the map can draw a route that was opened before it was ready
}
// Brings what is being looked at into the free part of the map: when the map is ready, and after the phone is turned.
function reframe() {
  if (!map) return;
  const stop = S.focus?.type === 'stop' ? S.stops.get(S.focus.id)?.pos : null;
  if (S.view === 'vehicle' || S.view === 'guide') { S.follow = true; followFocus(true); }
  else if (S.view === 'route') drawTrip();
  else if (S.view === 'line') drawLine(true);
  else if (stop) map.jumpTo({ center: stop, zoom: 16, padding: sheetPadding() });
  else showMe(true);
}

async function main() {
  try { history.replaceState(null, ''); } catch {}
  S.guide = store.get('kulku.guide', null);
  textSize(); render(); setSnap(1, false);
  // Position, buses and departures start at once; the map joins in when it is ready.
  initGPS();
  loadStatic().then(() => { pollDepartures(); openHash(); });
  refreshVehicles().then(openHash);
  startMap(); checkSat(); openHash();
  addEventListener('hashchange', openHash);
  const every = (sec, f) => setInterval(() => { if (!document.hidden) f(); }, sec * 1000);
  every(4, refreshVehicles);
  startPrecipitation($('#fx'), () => S.set.fx && !covered() ? S.weather : null, () => map?.getBearing() || 0);
  const wx = new URLSearchParams(location.search).get('wx');
  const loadWeather = async () => {
    try {
      S.weather = await fetchWeather();
      if (wx) Object.assign(S.weather, { kind: wx, intensity: .7, walkFactor: wx === 'snow' ? 1.2 : 1.04, note: '' });
      if (map?.isStyleLoaded()) applySun(map, S.weather);
      renderDynamic();
    } catch { if (!S.weather) setTimeout(loadWeather, 60000); }
  };
  loadWeather(); setInterval(loadWeather, 10 * 60000);
  every(300, () => { if (map?.isStyleLoaded()) applySun(map, S.weather); });
  pollDepartures(true); every(12, pollDepartures);
  loadAlerts(); every(300, loadAlerts);
  every(30, loadLastBus); setTimeout(loadLastBus, 4000);
  every(15, () => { const T = S.trip; if ((S.view === 'trip' || S.view === 'route') && T.plans && !T.busy && Date.now() - T.at > 60000 && (T.mode === 'now' || (T.plans[0]?.start ?? 0) - now() < 3600)) planTrip(true); });
  every(1, renderDynamic);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js' + new URL(import.meta.url).search).catch(() => {});
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { refreshVehicles(); pollDepartures(true); keepAwake(); } });
}
main();
