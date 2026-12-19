// Real 3D buses driving on the map: a MapLibre custom layer drawn with three.js.
// One instanced mesh per bus part, so 100+ buses cost only a handful of draw calls.
import * as THREE from './vendor/three.module.js';

function mergeGeometries(list) {
  const parts = list.map(g => g.index ? g.toNonIndexed() : g);
  const count = parts.reduce((n, g) => n + g.attributes.position.count, 0);
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    o += g.attributes.position.count;
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  m.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return m;
}
const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

function bodyGeometry(L, H, W, r) {
  const s = new THREE.Shape(), x0 = -L / 2;
  s.moveTo(x0 + r, 0); s.lineTo(x0 + L - r, 0); s.quadraticCurveTo(x0 + L, 0, x0 + L, r);
  s.lineTo(x0 + L, H - r * 1.3); s.quadraticCurveTo(x0 + L, H, x0 + L - r * 1.3, H);
  s.lineTo(x0 + r, H); s.quadraticCurveTo(x0, H, x0, H - r); s.lineTo(x0, r); s.quadraticCurveTo(x0, 0, x0 + r, 0);
  const b = .18;
  return new THREE.ExtrudeGeometry(s, { depth: W - b * 2, bevelEnabled: true, bevelThickness: b, bevelSize: b * .9, bevelSegments: 2, curveSegments: 4 })
    .translate(0, 0, -(W - b * 2) / 2);
}

export function createBusLayer(maplibregl, origin, getBuses) {
  const L = 12, W = 2.55, clr = .35, H = 2.6;
  const o = maplibregl.MercatorCoordinate.fromLngLat(origin, 0);
  const s = o.meterInMercatorCoordinateUnits();
  const MAX = 400;
  let renderer, scene, camera, meshes, ring, map;
  const tmp = new THREE.Object3D(), col = new THREE.Color(), dark = new THREE.Color('#0b1020');
  const shown = new Map(); // id -> smoothed heading
  const base = new THREE.Matrix4().makeTranslation(o.x, o.y, o.z)
    .scale(new THREE.Vector3(s, -s, s)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));

  function build() {
    scene = new THREE.Scene();
    camera = new THREE.Camera();
    scene.add(new THREE.HemisphereLight(0xcfe2ff, 0x1a2030, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(30, 60, 20); scene.add(sun);

    const body = new THREE.InstancedMesh(bodyGeometry(L, H, W, .45).translate(0, clr, 0),
      new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: .35, roughness: .3 }), MAX);
    const glass = new THREE.InstancedMesh(mergeGeometries([
      box(L - 1.2, 1.1, W + .06, -.25, clr + 1.75, 0),
      box(.08, 1.7, W - .3, L / 2 + .02, clr + 1.6, 0),
      box(1.15, 2.05, .06, L / 2 - 1.25, clr + 1.1, W / 2 + .02),
      box(1.15, 2.05, .06, -.6, clr + 1.1, W / 2 + .02),
      box(1.15, 2.05, .06, -3.4, clr + 1.1, W / 2 + .02)
    ]), new THREE.MeshStandardMaterial({ color: 0x05070c, metalness: .9, roughness: .12 }), MAX);
    const roof = new THREE.InstancedMesh(mergeGeometries([
      box(3.2, .32, 1.9, -1.4, clr + H + .14, 0), box(2, .22, 1.7, 2.6, clr + H + .09, 0)
    ]), new THREE.MeshStandardMaterial({ color: 0xd8dce4, roughness: .45 }), MAX);
    const wheels = [];
    for (const x of [L / 2 - 2.7, -L / 2 + 3.1]) for (const z of [W / 2 - .12, -W / 2 + .12])
      wheels.push(new THREE.CylinderGeometry(.5, .5, .32, 12).rotateX(Math.PI / 2).translate(x, .5, z));
    const tyres = new THREE.InstancedMesh(mergeGeometries(wheels), new THREE.MeshStandardMaterial({ color: 0x0a0a0c, roughness: .9 }), MAX);
    const lights = new THREE.InstancedMesh(mergeGeometries([
      box(L - .8, .06, W + .08, 0, clr + 1.16, 0),                     // accent light line
      box(.08, .16, .45, L / 2 + .04, clr + .55, W / 2 - .38), box(.08, .16, .45, L / 2 + .04, clr + .55, -W / 2 + .38)
    ]), new THREE.MeshBasicMaterial({ color: 0x9af2ff }), MAX);
    const tails = new THREE.InstancedMesh(mergeGeometries([
      box(.08, .42, .18, -L / 2 - .04, clr + .8, W / 2 - .38), box(.08, .42, .18, -L / 2 - .04, clr + .8, -W / 2 + .38)
    ]), new THREE.MeshBasicMaterial({ color: 0xff2238 }), MAX);
    meshes = [body, glass, roof, tyres, lights, tails];
    for (const m of meshes) { m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); }
    body.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);

    ring = new THREE.Mesh(new THREE.RingGeometry(9, 10.5, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x5cdcff, transparent: true, opacity: .8, depthWrite: false }));
    ring.visible = false; scene.add(ring);
  }

  const layer = {
    id: 'k-bus3d', type: 'custom', renderingMode: '3d',
    onAdd(m, gl) {
      map = m;
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      build();
    },
    render(gl, args) {
      const buses = getBuses();
      const zoom = map.getZoom();
      const k = Math.min(14, Math.max(2.2, Math.pow(2, 16.8 - zoom)));    // exaggerated like Apple Maps so buses read at a glance
      const n = Math.min(MAX, buses.length);
      const t = performance.now() / 1000;
      ring.visible = false;
      for (let i = 0; i < n; i++) {
        const b = buses[i];
        const mc = maplibregl.MercatorCoordinate.fromLngLat(b.pos, 0);
        const x = (mc.x - o.x) / s, z = (mc.y - o.y) / s;
        // Smoothly turn towards the new heading.
        let h = shown.get(b.id);
        const target = b.heading ?? h ?? 0;
        if (h == null) h = target;
        let d = ((target - h + 540) % 360) - 180;
        h += d * .08;
        shown.set(b.id, h);
        const sel = b.selected;
        tmp.position.set(x, 0, z);
        tmp.rotation.set(0, Math.PI / 2 - h * Math.PI / 180, 0);
        tmp.scale.setScalar(k * (sel ? 1.25 : 1));
        tmp.updateMatrix();
        for (const m of meshes) m.setMatrixAt(i, tmp.matrix);
        col.set(b.color);
        if (b.dim) col.lerp(dark, .82);
        meshes[0].setColorAt(i, col);
        if (sel) {
          ring.visible = true;
          ring.position.set(x, .3, z);
          ring.scale.setScalar(k * (1 + (t % 1.6) / 1.6 * .5));
          ring.material.opacity = .9 * (1 - (t % 1.6) / 1.6);
          ring.material.color.set(b.color);
        }
      }
      if (shown.size > n + 60) { const live = new Set(buses.map(x => x.id)); for (const id of shown.keys()) if (!live.has(id)) shown.delete(id); }
      for (const m of meshes) { m.count = n; m.instanceMatrix.needsUpdate = true; }
      if (meshes[0].instanceColor) meshes[0].instanceColor.needsUpdate = true;
      camera.projectionMatrix = new THREE.Matrix4().fromArray(args.defaultProjectionData.mainMatrix).multiply(base);
      renderer.resetState();
      renderer.render(scene, camera);
      if (ring.visible) map.triggerRepaint();
    }
  };
  return layer;
}
