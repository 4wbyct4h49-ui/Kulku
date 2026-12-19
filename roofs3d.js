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

export function createRoofLayer(maplibregl, origin, sourceId) {
  const o = maplibregl.MercatorCoordinate.fromLngLat(origin, 0);
  const s = o.meterInMercatorCoordinateUnits();
  const base = new THREE.Matrix4().makeTranslation(o.x, o.y, o.z)
    .scale(new THREE.Vector3(s, -s, s)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  let renderer, scene, camera, mesh, hemi, sun, map, timer, lastKey = '';
  const wall = new THREE.Color('#2c3446');

  function rebuild() {
    if (!map || map.getZoom() < MINZOOM) { if (mesh) mesh.visible = false; lastKey = ''; return; }
    let feats;
    try { feats = map.querySourceFeatures(sourceId, { sourceLayer: 'building' }); } catch { return; }
    const key = feats.length + ':' + map.getCenter().lng.toFixed(4) + map.getCenter().lat.toFixed(4);
    if (key === lastKey) return;       // nothing new since the last build
    lastKey = key;
    const seen = new Set(), pos = [], col = [], cc = new THREE.Color();
    for (const f of feats) {
      const pr = f.properties || {};
      const H = pr.render_height ?? 8, B = pr.render_min_height ?? 0;
      if (H > MAX_H || B > 0 || pr.hide_3d) continue;
      // Houses of the same height come merged into one MultiPolygon, so take each part.
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
      for (const poly of polys) {
      const ring = poly[0];
      if (!ring || ring.length < 4 || ring.length > 40 || poly.length > 1) continue;
      const k = ring[0][0].toFixed(6) + ring[0][1].toFixed(6) + ring.length;
      if (seen.has(k)) continue;         // the same house comes from several tiles
      seen.add(k);
      const pts = ring.slice(0, -1).map(([lng, lat]) => { const m = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0); return [(m.x - o.x) / s, (m.y - o.y) / s]; });
      const A = area(pts); if (A < 25 || A > MAX_AREA) continue;
      const r = rect(pts); if (!r || A / r.A < MIN_FILL) continue;
      let L = r.mxU - r.mnU, W = r.mxV - r.mnV, ux = r.ux, uy = r.uy;
      // The ridge runs along the long side.
      let cU = (r.mnU + r.mxU) / 2, cV = (r.mnV + r.mxV) / 2;
      const cx = cU * ux - cV * uy, cz = cU * uy + cV * ux;
      if (W > L) { [L, W] = [W, L]; [ux, uy] = [-uy, ux]; }
      if (L > MAX_LEN || W > MAX_DEPTH) continue;
      const vx = -uy, vz = ux;                  // across the ridge
      const rise = Math.min(6, Math.max(1.6, W * .38));
      const hl = L / 2, hw = W / 2;
      const P = (u, v, y) => [cx + ux * u + vx * v, y, cz + uy * u + vz * v];
      const c1 = P(-L / 2, -hw, H), c2 = P(L / 2, -hw, H), c3 = P(L / 2, hw, H), c4 = P(-L / 2, hw, H);
      const r1 = P(-hl, 0, H + rise), r2 = P(hl, 0, H + rise);
      const seed = hash(Math.round(cx * 7) ^ Math.round(cz * 13) * 31);
      cc.set(ROOF[seed % ROOF.length]);
      const tri = (a, b, d, colr) => { pos.push(...a, ...b, ...d); for (let i = 0; i < 3; i++) col.push(colr.r, colr.g, colr.b); };
      // two slopes (both windings so lighting works from any side)
      for (const [a, b, d] of [[c1, c2, r2], [c1, r2, r1], [c4, r1, r2], [c4, r2, c3]]) { tri(a, b, d, cc); tri(a, d, b, cc); }
      // gable ends in wall colour
      for (const [a, b, d] of [[c1, r1, c4], [c2, c3, r2]]) { tri(a, b, d, wall); tri(a, d, b, wall); }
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
