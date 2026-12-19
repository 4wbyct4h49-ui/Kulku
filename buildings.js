// Detailed 3D buildings: window facades drawn on the walls, a separate lighter roof cap,
// and windows that light up after dark. Facades are painted on a canvas, so no image files are needed.

const S = 128;                       // facade tile size in pixels
const KINDS = {
  // wall colour, window colour by day, window grid (columns, rows), window size (w, h) inside a cell
  low:  { wall: [44, 52, 70], glass: [26, 34, 52], cols: 14, rows: 18, ww: .5, wh: .55 },   // houses, old town
  mid:  { wall: [52, 60, 82], glass: [28, 40, 62], cols: 16, rows: 20, ww: .58, wh: .55 },   // apartment blocks
  tall: { wall: [40, 52, 78], glass: [34, 56, 88], cols: 12, rows: 22, ww: .9, wh: .7 }   // office glass
};

// Deterministic pseudo-random so a lit window stays lit between redraws.
const rnd = seed => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

function facade(kind, day) {
  const k = KINDS[kind], data = new Uint8ClampedArray(S * S * 4), r = rnd(kind.length * 977 + 13);
  const shade = .55 + day * .45;
  const set = (x, y, c, a = 255) => { const i = (y * S + x) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = a; };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) set(x, y, k.wall.map(v => v * shade));
  const cw = S / k.cols, ch = S / k.rows;
  for (let row = 0; row < k.rows; row++) for (let col = 0; col < k.cols; col++) {
    const lit = r() < (1 - day) * .32, warm = r() < .8;
    const glow = lit ? (warm ? [255, 196, 120] : [170, 215, 255]) : k.glass.map(v => v * (.7 + day * .6));
    const x0 = Math.round(col * cw + cw * (1 - k.ww) / 2), x1 = Math.round(x0 + cw * k.ww);
    const y0 = Math.round(row * ch + ch * (1 - k.wh) / 2), y1 = Math.round(y0 + ch * k.wh);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      // sky reflection on the upper part of glass by day
      const refl = !lit && day > .3 && (y - y0) < (y1 - y0) * .35 ? 22 * day : 0;
      set(x, y, glow.map(v => Math.min(255, v + refl)));
    }
    if (kind !== 'tall') for (let x = x0 - 1; x <= x1; x++) set(Math.max(0, Math.min(S - 1, x)), Math.min(S - 1, y1), k.wall.map(v => v * shade * 1.35)); // sill
  }
  if (kind === 'tall') for (let row = 0; row <= k.rows; row++) { // floor bands
    const y = Math.min(S - 1, Math.round(row * ch)); for (let x = 0; x < S; x++) set(x, y, k.wall.map(v => v * shade * 1.3));
  }
  return { width: S, height: S, data };
}

let lastDay = -1;
/** Repaint facades for the current daylight (0 night … 1 day). Cheap; called with the sun update. */
export function updateFacades(map, day) {
  if (!map.getLayer('k-walls')) return;
  const q = Math.round(day * 8) / 8;
  if (q === lastDay) return;
  lastDay = q;
  for (const kind of Object.keys(KINDS)) map.updateImage('k-fac-' + kind, facade(kind, q));
  map.triggerRepaint();
}

const H = ['coalesce', ['get', 'render_height'], 8];
const growH = v => ['interpolate', ['linear'], ['zoom'], 12.5, 0, 14.5, v];

/** Adds walls with windows and roof caps under the label layers. */
export function addBuildings(map, source, before, day) {
  if (map.getLayer('k-walls')) return;
  lastDay = Math.round(day * 8) / 8;
  for (const kind of Object.keys(KINDS)) if (!map.hasImage('k-fac-' + kind)) map.addImage('k-fac-' + kind, facade(kind, lastDay));
  const filter = ['!=', ['get', 'hide_3d'], true];
  // Simple blocks while zoomed out (patterns get noisy far away), detailed walls when close.
  map.addLayer({
    id: 'k-buildings', type: 'fill-extrusion', source, 'source-layer': 'building', minzoom: 12.5, maxzoom: 15, filter,
    paint: {
      'fill-extrusion-color': ['interpolate', ['linear'], H, 0, '#151c2c', 25, '#1c2740', 80, '#283a5e'],
      'fill-extrusion-height': growH(H), 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': 0.9, 'fill-extrusion-vertical-gradient': true
    }
  }, before);
  map.addLayer({
    id: 'k-walls', type: 'fill-extrusion', source, 'source-layer': 'building', minzoom: 15, filter,
    paint: {
      'fill-extrusion-pattern': ['step', H, 'k-fac-low', 13, 'k-fac-mid', 32, 'k-fac-tall'],
      'fill-extrusion-height': H, 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': 1, 'fill-extrusion-vertical-gradient': true
    }
  }, before);
  // Roof cap: a thin slab on top hides the window pattern on the roof and gives a parapet edge.
  map.addLayer({
    id: 'k-roofs', type: 'fill-extrusion', source, 'source-layer': 'building', minzoom: 15, filter,
    paint: {
      'fill-extrusion-color': ['step', H, '#3a4258', 13, '#434d66', 32, '#4b5a7c'],
      'fill-extrusion-height': ['+', H, 0.35], 'fill-extrusion-base': ['max', 0, ['-', H, 0.6]],
      'fill-extrusion-opacity': 1, 'fill-extrusion-vertical-gradient': false
    }
  }, before);
}

/** Roof and far-building colours that follow daylight. */
export function tintBuildings(map, day, mix) {
  if (map.getLayer('k-buildings')) {
    const lo = mix('151c2c', '2a3550', day), mid = mix('1c2740', '3a4a6c', day), hi = mix('283a5e', '50648e', day);
    map.setPaintProperty('k-buildings', 'fill-extrusion-color', ['interpolate', ['linear'], H, 0, lo, 25, mid, 80, hi]);
  }
  if (map.getLayer('k-roofs')) {
    map.setPaintProperty('k-roofs', 'fill-extrusion-color',
      ['step', H, mix('272d3d', '58607a', day), 13, mix('2c3447', '626d8a', day), 32, mix('323d56', '6a7ca3', day)]);
  }
  updateFacades(map, day);
}
