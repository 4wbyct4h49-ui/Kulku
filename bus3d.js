// Real-time 3D bus in the line's colour, floating over holographic rings (three.js).
import * as THREE from './vendor/three.module.js';

function signTexture(line, dest) {
  const c = document.createElement('canvas'); c.width = 768; c.height = 96;
  const g = c.getContext('2d');
  g.fillStyle = '#050505'; g.fillRect(0, 0, 768, 96);
  g.fillStyle = '#ffb82e'; g.shadowColor = '#ffb82e'; g.shadowBlur = 10;
  g.font = '900 66px ui-monospace, Menlo, monospace'; g.textBaseline = 'middle';
  g.fillText(line, 22, 50);
  g.font = '700 50px ui-monospace, Menlo, monospace';
  g.fillText(dest.toUpperCase().slice(0, 18), 210, 52, 540);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function radialTexture(inner, outer) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, inner); gr.addColorStop(1, outer);
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}
function roundedBodyGeometry(L, H, W, r) {
  // Side profile with rounded corners, extruded across the width with bevels.
  const s = new THREE.Shape(), x0 = -L / 2, y0 = 0;
  s.moveTo(x0 + r, y0); s.lineTo(x0 + L - r, y0); s.quadraticCurveTo(x0 + L, y0, x0 + L, y0 + r);
  s.lineTo(x0 + L, y0 + H - r * 1.3); s.quadraticCurveTo(x0 + L, y0 + H, x0 + L - r * 1.3, y0 + H);
  s.lineTo(x0 + r, y0 + H); s.quadraticCurveTo(x0, y0 + H, x0, y0 + H - r);
  s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0);
  const bevel = .22;
  const g = new THREE.ExtrudeGeometry(s, { depth: W - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * .9, bevelSegments: 5, curveSegments: 10 });
  g.translate(0, 0, -(W - bevel * 2) / 2);
  return g;
}

export function mountBus3D(host, { color, line, dest }) {
  const w = host.clientWidth || 360, h = host.clientHeight || 190;
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' }); }
  catch { return { dispose() {} }; }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(w, h);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, w / h, .5, 200);
  camera.position.set(15.5, 7.4, 15.5);
  camera.lookAt(0, 1.6, 0);

  // Environment for reflections: sky gradient with two soft light panels.
  const env = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(50, 32, 16);
  const cols = [], top = new THREE.Color('#bcd8ff'), mid = new THREE.Color('#29406a'), bot = new THREE.Color('#05070c');
  const pos = skyGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 50, c = y > 0 ? mid.clone().lerp(top, y) : mid.clone().lerp(bot, -y * 1.5);
    cols.push(c.r, c.g, c.b);
  }
  skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  env.add(new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  for (const [x, y, z, s] of [[20, 25, 10, 18], [-25, 12, -15, 12]]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(s, s), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
    p.position.set(x, y, z); p.lookAt(0, 0, 0); env.add(p);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(env, .04).texture;
  scene.environment = envTex;

  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(10, 18, 8); scene.add(key);
  const rim = new THREE.DirectionalLight(0x74c0ff, 1.6); rim.position.set(-14, 8, -12); scene.add(rim);
  scene.add(new THREE.AmbientLight(0x8899bb, .35));

  const stage = new THREE.Group(); scene.add(stage);
  const bus = new THREE.Group(); stage.add(bus);
  const L = 12, W = 2.55, clr = .38, H = 2.62;
  const col = new THREE.Color(color);

  const paint = new THREE.MeshPhysicalMaterial({ color: col, metalness: .35, roughness: .24, clearcoat: 1, clearcoatRoughness: .05 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x05070a, metalness: .9, roughness: .05, clearcoat: 1 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: .85 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xc8ccd4, metalness: 1, roughness: .25 });
  const roof = new THREE.MeshStandardMaterial({ color: 0xd4d8e0, metalness: .2, roughness: .4 });
  const skirtMat = new THREE.MeshStandardMaterial({ color: col.clone().multiplyScalar(.4), metalness: .3, roughness: .4 });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); bus.add(m); return m; };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

  const body = new THREE.Mesh(roundedBodyGeometry(L, H, W, .45), paint); body.position.y = clr; bus.add(body);
  add(box(L - .3, .5, W + .02), skirtMat, 0, clr + .28, 0);
  add(box(L - 1.2, 1.12, W + .04), glass, -.25, clr + 1.78, 0);                 // window band
  add(box(.06, 1.7, W - .34), glass, L / 2 + .02, clr + 1.62, 0);                 // windscreen
  add(box(.06, .85, W - .7), glass, -L / 2 - .02, clr + 1.92, 0);                 // rear window
  for (const x of [L / 2 - 1.25, -.6, -3.4]) add(box(1.15, 2.1, .05), glass, x, clr + 1.1, W / 2 + .03); // doors
  const strip = new THREE.MeshBasicMaterial({ color: 0x8ef0ff });
  add(box(L - .8, .05, W + .06), strip, 0, clr + 1.17, 0);                       // accent light line
  add(box(3.2, .32, 1.9), roof, -1.4, clr + H + .14, 0);
  add(box(2, .22, 1.7), roof, 2.6, clr + H + .09, 0);

  const signTex = signTexture(line, dest);
  const signMat = new THREE.MeshBasicMaterial({ map: signTex, toneMapped: false });
  const front = add(new THREE.PlaneGeometry(W - .5, .34), signMat, L / 2 + .07, clr + H - .32, 0); front.rotation.y = Math.PI / 2;
  add(new THREE.PlaneGeometry(1.9, .25), signMat, L / 2 - 2.9, clr + 2.12, W / 2 + .06);

  const head = new THREE.MeshBasicMaterial({ color: 0xffffff }), tail = new THREE.MeshBasicMaterial({ color: 0xff2030 });
  for (const z of [W / 2 - .38, -W / 2 + .38]) {
    add(box(.06, .14, .44), head, L / 2 + .05, clr + .55, z);
    add(box(.06, .42, .16), tail, -L / 2 - .05, clr + .78, z);
  }
  for (const x of [L / 2 - 2.7, -L / 2 + 3.1]) for (const z of [W / 2 - .12, -W / 2 + .12]) {
    const t = add(new THREE.CylinderGeometry(.5, .5, .34, 28), rubber, x, .5, z); t.rotation.x = Math.PI / 2;
    const hb = add(new THREE.CylinderGeometry(.28, .28, .36, 20), steel, x, .5, z); hb.rotation.x = Math.PI / 2;
  }

  // Contact shadow and holo rings.
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(16, 16), new THREE.MeshBasicMaterial({ map: radialTexture('rgba(0,0,0,.6)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false }));
  sh.rotation.x = -Math.PI / 2; sh.position.y = .01; stage.add(sh);
  const glowCol = col.clone().lerp(new THREE.Color('#ffffff'), .25);
  for (const [r, o] of [[7.4, .95], [8.3, .35]]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, .035, 8, 160), new THREE.MeshBasicMaterial({ color: glowCol, transparent: true, opacity: o, toneMapped: false }));
    ring.rotation.x = Math.PI / 2; ring.position.y = .02; stage.add(ring);
  }
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), new THREE.MeshBasicMaterial({ map: radialTexture(`rgba(${col.r * 255 | 0},${col.g * 255 | 0},${col.b * 255 | 0},.28)`, 'rgba(0,0,0,0)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.rotation.x = -Math.PI / 2; glow.position.y = .005; stage.add(glow);

  let raf = 0, alive = true, drag = null, spin = 0;
  const t0 = performance.now();
  const frame = t => {
    if (!alive) return;
    const s = (t - t0) / 1000;
    if (!drag) spin += .006;
    bus.rotation.y = spin;
    bus.position.y = Math.sin(s * 1.4) * .12 + .12;
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  // Spin with a finger.
  const el = renderer.domElement;
  el.style.touchAction = 'pan-y';
  el.addEventListener('pointerdown', e => { drag = { x: e.clientX, s: spin }; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', e => { if (drag) spin = drag.s + (e.clientX - drag.x) * .012; });
  const end = () => { drag = null; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);

  const ro = new ResizeObserver(() => {
    const W2 = host.clientWidth, H2 = host.clientHeight; if (!W2 || !H2) return;
    renderer.setSize(W2, H2); camera.aspect = W2 / H2; camera.updateProjectionMatrix();
  });
  ro.observe(host);

  return {
    dispose() {
      alive = false; cancelAnimationFrame(raf); ro.disconnect();
      scene.traverse(o => { o.geometry?.dispose(); const m = o.material; (Array.isArray(m) ? m : m ? [m] : []).forEach(x => { x.map?.dispose(); x.dispose(); }); });
      envTex.dispose(); pmrem.dispose(); renderer.dispose(); renderer.forceContextLoss?.(); el.remove();
    }
  };
}
