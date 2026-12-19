// Pitched roofs for small houses: OpenStreetMap footprints only give flat blocks, so roofs are
// built here as real 3D gables on top of the walls. Drawn with three.js as a MapLibre custom layer.
import * as THREE from './vendor/three.module.js';

const MINZOOM = 15.3;
const MAX_H = 9;           // only low buildings (houses, villas, sheds) get a pitched roof
const MAX_AREA = 260;      // m²; apartment blocks are bigger than this
const MAX_LEN = 26, MAX_DEPTH = 13; // metres; a long or deep block is not a house
const MIN_FILL = .78;      // footprint must nearly fill its bounding rectangle

// Turku roofs: red tile, dark sheet metal, brown, grey. Muted to suit the dark map.
const ROOF = ['#8a3a2e', '#3c4350', '#6b4a3a', '#57606e', '#7a3328'];
const hash = n => { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n ^= n >>> 4; n = Math.imul(n, 0x27d4eb2d); return (n ^ (n >>> 15)) >>> 0; };

function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
const area = r => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };

// Smallest rectangle around the points (rotating calipers over hull edges).
function rect(pts) {
  const h = hull(pts);
  if (h.length < 3) return null;
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < .01) continue;
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
    let mnU = 1e9, mxU = -1e9, mnV = 1e9, mxV = -1e9;
    for (const p of h) { const u = p[0] * ux + p[1] * uy, v = -p[0] * uy + p[1] * ux; mnU = Math.min(mnU, u); mxU = Math.max(mxU, u); mnV = Math.min(mnV, v); mxV = Math.max(mxV, v); }
    const A = (mxU - mnU) * (mxV - mnV);
    if (!best || A < best.A) best = { A, ux, uy, mnU, mxU, mnV, mxV };
  }
  return best;
}

// ---- Building details from OpenStreetMap (type, floors, roof shape), fetched straight from the phone ----
// One Overpass request per map tile (zoom 14), kept on the phone for 30 days. Data © OpenStreetMap contributors.
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const OZ = 14, KEEP = 30 * 864e5;
const TYPE = {
  house: 1, detached: 1, semidetached_house: 1, bungalow: 1, cabin: 1, farm: 1, villa: 1, hut: 1, terrace: 2,
  apartments: 3, residential: 3, dormitory: 3, hotel: 3, commercial: 4, retail: 4, office: 4, supermarket: 4,
  industrial: 5, warehouse: 5, hangar: 5, church: 6, cathedral: 6, chapel: 6,
  garage: 7, garages: 7, shed: 7, carport: 7, barn: 7, sauna: 7, school: 8, university: 8, hospital: 8, public: 8, civic: 8
};
const SHAPE = { flat: 1, dome: 1, onion: 1, gabled: 2, 'half-hipped': 2, gambrel: 2, saltbox: 2, round: 2, hipped: 3, mansard: 3, pyramidal: 4, skillion: 5 };
const osm = new Map();          // "x/y" -> { pts: [[lng, lat, type, shape]], grid } | 'loading' | 'failed'
let inflight = 0;
const lon2x = lng => Math.floor((lng + 180) / 360 * 2 ** OZ);
const lat2y = lat => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * 2 ** OZ); };
const x2lon = x => x / 2 ** OZ * 360 - 180;
const y2lat = y => 180 / Math.PI * Math.atan(Math.sinh(Math.PI - 2 * Math.PI * y / 2 ** OZ));
const G = 2000;                 // grid cells per degree for point lookups
function indexTile(pts) {
  const grid = new Map();
  for (const p of pts) { const k = Math.floor(p[0] * G) + ',' + Math.floor(p[1] * G); (grid.get(k) || grid.set(k, []).get(k)).push(p); }
  return { pts, grid };
}
function loadTile(x, y, done) {
  const key = x + '/' + y;
  if (osm.has(key)) return;
  try {
    const c = JSON.parse(localStorage.getItem('kulku.osm.' + key) || 'null');
    if (c && Date.now() - c.t < KEEP) { osm.set(key, indexTile(c.p)); return; }
  } catch {}
  if (inflight >= 2) return;    // be gentle with the free Overpass service
  osm.set(key, 'loading'); inflight++;
  const q = `[out:json][timeout:25];way["building"](${y2lat(y + 1).toFixed(6)},${x2lon(x).toFixed(6)},${y2lat(y).toFixed(6)},${x2lon(x + 1).toFixed(6)});out tags center qt;`;
  fetch(OVERPASS + '?data=' + encodeURIComponent(q)).then(r => r.ok ? r.json() : Promise.reject(r.status)).then(d => {
    const p = [];
    for (const el of d.elements || []) {
      const t = el.tags || {}, c = el.center; if (!c) continue;
      const ty = TYPE[t.building] || 0, sh = SHAPE[t['roof:shape']] || 0;
      if (ty || sh) p.push([+c.lon.toFixed(6), +c.lat.toFixed(6), ty, sh]);
    }
    osm.set(key, indexTile(p));
    try { localStorage.setItem('kulku.osm.' + key, JSON.stringify({ t: Date.now(), p })); } catch {}
  }).catch(() => { osm.set(key, 'failed'); setTimeout(() => osm.delete(key), 120000); })
    .finally(() => { inflight--; done(); });
}
function inRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// What OpenStreetMap says about the building with this outline: [type, shape], or null if unknown.
function osmInfo(ring) {
  let mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9;
  for (const [a, b] of ring) { mnx = Math.min(mnx, a); mxx = Math.max(mxx, a); mny = Math.min(mny, b); mxy = Math.max(mxy, b); }
  const t = osm.get(lon2x((mnx + mxx) / 2) + '/' + lat2y((mny + mxy) / 2));
  if (!t || typeof t === 'string') return null;
  for (let gx = Math.floor(mnx * G); gx <= Math.floor(mxx * G); gx++) for (let gy = Math.floor(mny * G); gy <= Math.floor(mxy * G); gy++) {
    for (const p of t.grid.get(gx + ',' + gy) || []) if (inRing(p[0], p[1], ring)) return [p[2], p[3]];
  }
  return null;
}

export function createRoofLayer(maplibregl, origin, sourceId) {
  const o = maplibregl.MercatorCoordinate.fromLngLat(origin, 0);
  const s = o.meterInMercatorCoordinateUnits();
  const base = new THREE.Matrix4().makeTranslation(o.x, o.y, o.z)
    .scale(new THREE.Vector3(s, -s, s)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  let renderer, scene, camera, mesh, hemi, sun, map, timer, lastKey = '';
  const wall = new THREE.Color('#2c3446');

  function rebuild() {
    if (!map || map.getZoom() < MINZOOM) { if (mesh) mesh.visible = false; lastKey = ''; return; }
    const bd = map.getBounds(), tx0 = lon2x(bd.getWest()), tx1 = lon2x(bd.getEast()), ty0 = lat2y(bd.getNorth()), ty1 = lat2y(bd.getSouth());
    let ready = 0;
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) <= 9) for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++) {
      loadTile(x, y, () => { lastKey = ''; soon(); });
      if (typeof osm.get(x + '/' + y) === 'object') ready++;
    }
    let feats;
    try { feats = map.querySourceFeatures(sourceId, { sourceLayer: 'building' }); } catch { return; }
    const key = feats.length + ':' + ready + ':' + map.getCenter().lng.toFixed(4) + map.getCenter().lat.toFixed(4);
    if (key === lastKey) return;       // nothing new since the last build
    lastKey = key;
    const seen = new Set(), pos = [], col = [], cc = new THREE.Color();
    for (const f of feats) {
      const pr = f.properties || {};
      const H = pr.render_height ?? 8, B = pr.render_min_height ?? 0;
      if (B > 0 || pr.hide_3d || H > 40) continue;
      // Houses of the same height come merged into one MultiPolygon, so take each part.
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
      for (const poly of polys) {
      const ring = poly[0];
      if (!ring || ring.length < 4 || ring.length > 40 || poly.length > 1) continue;
      const k = ring[0][0].toFixed(6) + ring[0][1].toFixed(6) + ring.length;
      if (seen.has(k)) continue;         // the same house comes from several tiles
      seen.add(k);
      const pts = ring.slice(0, -1).map(([lng, lat]) => { const m = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0); return [(m.x - o.x) / s, (m.y - o.y) / s]; });
      // Roof shape: what OpenStreetMap says, else guessed from the size (small low house = gable).
      const info = osmInfo(ring);
      let shape = info?.[1] || 0;
      const type = info?.[0] || 0;
      if (!shape && type) shape = (type === 1 || type === 6) ? 2 : type === 7 ? 2 : 1;
      const A = area(pts);
      if (shape === 1) continue;                                   // flat: the wall layer already has its roof
      if (!shape) { if (H > MAX_H || A > MAX_AREA) continue; shape = 2; }
      if (A < 12 || A > 2500) continue;
      const r = rect(pts); if (!r || A / r.A < MIN_FILL) continue;
      let L = r.mxU - r.mnU, W = r.mxV - r.mnV, ux = r.ux, uy = r.uy;
      // The ridge runs along the long side.
      let cU = (r.mnU + r.mxU) / 2, cV = (r.mnV + r.mxV) / 2;
      const cx = cU * ux - cV * uy, cz = cU * uy + cV * ux;
      if (W > L) { [L, W] = [W, L]; [ux, uy] = [-uy, ux]; }
      if (!info && (L > MAX_LEN || W > MAX_DEPTH)) continue;
      const vx = -uy, vz = ux;                  // across the ridge
      const rise = shape === 5 ? Math.min(3, W * .2) : Math.min(type === 6 ? 14 : 6, Math.max(1.6, W * (type === 6 ? .9 : .38)));
      // gable: ridge the full length; hipped: shortened ridge; pyramid: a point
      const hw = W / 2, hl = shape === 3 ? Math.max(0, L / 2 - hw) : shape === 4 ? 0 : L / 2;
      const P = (u, v, y) => [cx + ux * u + vx * v, y, cz + uy * u + vz * v];
      const c1 = P(-L / 2, -hw, H), c2 = P(L / 2, -hw, H), c3 = P(L / 2, hw, H), c4 = P(-L / 2, hw, H);
      const r1 = P(-hl, 0, H + rise), r2 = P(hl, 0, H + rise);
      const seed = hash(Math.round(cx * 7) ^ Math.round(cz * 13) * 31);
      cc.set(ROOF[seed % ROOF.length]);
      const tri = (a, b, d, colr) => { pos.push(...a, ...b, ...d); for (let i = 0; i < 3; i++) col.push(colr.r, colr.g, colr.b); };
      const both = (a, b, d, k) => { tri(a, b, d, k); tri(a, d, b, k); };   // both windings: lit from any side
      if (shape === 5) {           // skillion: one slope, high on one long side
        const h1 = P(-L / 2, hw, H + rise), h2 = P(L / 2, hw, H + rise);
        both(c1, c2, h2, cc); both(c1, h2, h1, cc); both(c1, h1, c4, wall); both(c2, c3, h2, wall); both(c4, h1, h2, wall); both(c4, h2, c3, wall);
      } else {
        both(c1, c2, r2, cc); both(c1, r2, r1, cc); both(c4, r1, r2, cc); both(c4, r2, c3, cc);
        const endc = shape === 2 ? wall : cc;                         // gable ends are wall, hip ends are roof
        both(c1, r1, c4, endc); both(c2, c3, r2, endc);
      }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    if (mesh) { mesh.geometry.dispose(); mesh.geometry = g; }
    else { mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.FrontSide })); mesh.frustumCulled = false; scene.add(mesh); }
    mesh.visible = pos.length > 0;
    map.triggerRepaint();
  }
  const soon = () => { clearTimeout(timer); timer = setTimeout(rebuild, 250); };

  return {
    id: 'k-roofs3d', type: 'custom', renderingMode: '3d',
    onAdd(m, gl) {
      map = m;
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      scene = new THREE.Scene(); camera = new THREE.Camera();
      hemi = new THREE.HemisphereLight(0xcfe2ff, 0x1a2030, 1.4); scene.add(hemi);
      sun = new THREE.DirectionalLight(0xfff1dc, 1.6); sun.position.set(-40, 50, 30); scene.add(sun);
      m.on('moveend', soon); m.on('idle', soon);
      soon();
    },
    onRemove(m) { m.off('moveend', soon); m.off('idle', soon); clearTimeout(timer); mesh?.geometry.dispose(); },
    /** 0 night … 1 day */
    setDay(day) { if (!hemi) return; hemi.intensity = .55 + day * 1.1; sun.intensity = .25 + day * 1.6; map?.triggerRepaint(); },
    render(gl, args) {
      if (!mesh || !mesh.visible || map.getZoom() < MINZOOM) return;
      camera.projectionMatrix = new THREE.Matrix4().fromArray(args.defaultProjectionData.mainMatrix).multiply(base);
      renderer.resetState();
      renderer.render(scene, camera);
    }
  };
}
