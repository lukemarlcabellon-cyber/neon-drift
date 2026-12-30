// GLB car bodies and the car selection screen.
import * as THREE from "./vendor/three.module.min.js";
import { mergeGeometries } from "./vendor/addons/BufferGeometryUtils.js";

// Only cars listed here use a model; the rest keep the code-built body.
// matTune tunes per-material finish without blindly forcing FrontSide everywhere.
export const MODELS = {
  civic: {
    file: "honda_civic_sir-ii_eg_93.glb", bytes: 645716, yaw: Math.PI, length: 4.2, halfWidth: 0.88,
    paint: "Material_25", wheel: ["Material_56", "Material_47", "Material_48"],
    head: [0.54, 0.64], tail: [0.66, 0.79], rev: [0.46, 0.79], ind: [0.78, 0.62, 0.8, 0.79],
    matTune: {
      Material_25: { metalness: 0.38, roughness: 0.22, transparent: false, depthWrite: true, alphaTest: 0, side: THREE.FrontSide },
      Material_31: { transparent: true, opacity: 0.45, roughness: 0.08, metalness: 0.1, depthWrite: false },
      Material_34: { color: new THREE.Color(0x16181e), roughness: 0.72, metalness: 0.05 }, // hide red factory pillar/jamb trim
      Material_35: { color: new THREE.Color(0x16181e), roughness: 0.72, metalness: 0.05 }, // hide red factory mirror triangle/rocker
      Material_56: { color: new THREE.Color(0x3a3e48), metalness: 0.04, roughness: 0.85, side: THREE.DoubleSide }, // matte rubber (was metalness:1)
      Material_47: { metalness: 0.6, roughness: 0.3, side: THREE.DoubleSide }, // EG6 alloy blades
      Material_48: { metalness: 0.72, roughness: 0.28, side: THREE.DoubleSide }, // hub metal
    },
  },
  vios: {
    file: "2007_toyota_vios_low_poly.glb", bytes: 3781200, yaw: 0, length: 4.4, halfWidth: 0.88,
    paint: "material_10", spin: /^(RIM|TYRE)_[LR][FR]/, hub: /^WHEEL_/,
    interior: /^(interior|doorin|toy_yariss_08_cockpit_interior)/i,
    head: [0.62, 0.7], tail: [0.68, 0.78], rev: [0.59, 0.74], ind: [0.74, 0.68, 0.72, 0.80],
    matTune: {
      material_10: { metalness: 0.35, roughness: 0.24 },
      chrome: { metalness: 0.92, roughness: 0.14 },
      glass: { transparent: true, opacity: 0.35, roughness: 0.08, metalness: 0.15, depthWrite: false },
    },
  },
  innova: {
    file: "2017_toyota_innova.glb", bytes: 2969816, yaw: 0, length: 4.75, halfWidth: 0.93,
    paint: "Skin", spin: /^(FL|FR|RL|RR)\d*_\d+$/,
    head: [0.66, 0.85], tail: [0.7, 1.18], rev: [0.54, 1.1], ind: [0.78, 0.85, 0.74, 1.25],
    darkGlass: { y0: 1.06, y1: 1.66, zb0: -2.14, zb1: -1.86, zf0: 1.1, zf1: 0.46, w0: 0.78, w1: 0.66 },
    matTune: {
      Skin: { metalness: 0.35, roughness: 0.24 },
    },
  },
  // Credit: "Toyota Hilux 2007" by David_Holiday (Sketchfab), CC-BY-4.0.
  hilux: {
    file: "toyota_hilux_2007.glb", bytes: 1269548, yaw: 0, length: 5.1, halfWidth: 0.95,
    paint: "vpc_v1_006_carpaint_1", spin: /^(FL|FR|RL|RR)$/,
    head: [0.68, 0.88], tail: [0.76, 0.95], rev: [0.76, 0.82], ind: [0.79, 0.88, 0.76, 1.06],
    matTune: {
      vpc_v1_006_carpaint_1: { metalness: 0.38, roughness: 0.22 },
      vpc_v1_006_13: { color: new THREE.Color(0x090b10), transparent: false, opacity: 1, roughness: 0.08, metalness: 0.28, depthWrite: true }, // dark tinted windows & windshield
      vpc_v1_006_03: { transparent: true, opacity: 0.22, roughness: 0.08, metalness: 0.15, depthWrite: false }, // headlight lens
      vpc_v1_006_09: { transparent: true, opacity: 0.72, roughness: 0.12, metalness: 0.1, depthWrite: false }, // taillight lens
      vpc_v1_006_14: { metalness: 0.88, roughness: 0.18 }, // bright chrome
      vpc_v1_006_18: { metalness: 0.82, roughness: 0.22 }, // brushed silver trim
      vpc_v1_006_23: { metalness: 0.86, roughness: 0.2 },  // alloy rims
    },
  },
};
const cache = new Map();

export function loadCar(id, player, onProgress) {
  const cfg = MODELS[id];
  if (!cfg) return Promise.resolve(null);
  if (!cache.has(id)) {
    const url = new URL(`./models/${cfg.file}`, import.meta.url).href;
    // Loaded on demand: a missing loader file must not stop the whole game.
    const job = import("./vendor/addons/GLTFLoader.js")
      .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url, (e) => onProgress?.(Math.min(1, e.loaded / (e.total || cfg.bytes)))))
      .then((gltf) => prepare(gltf.scene, cfg, player));
    job.catch(() => cache.delete(id)); // allow a retry
    cache.set(id, job);
  }
  return cache.get(id);
}

function mergeByMaterial(root) {
  const groups = new Map(), inv = root.matrixWorld.clone().invert();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const key = o.material.uuid + Object.keys(o.geometry.attributes).sort() + !!o.geometry.index + (o.matrixWorld.determinant() < 0);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  });
  for (const meshes of groups.values()) {
    if (meshes.length < 2 || meshes[0].matrixWorld.determinant() < 0) continue;
    const geos = meshes.map((o) => o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)));
    const merged = mergeGeometries(geos);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, meshes[0].material);
    mesh.castShadow = !meshes[0].material.transparent;
    for (const o of meshes) o.removeFromParent();
    root.add(mesh);
  }
}

export function prepare(src, cfg, player) {
  const fit = new THREE.Group();
  fit.add(src);
  fit.rotation.y = cfg.yaw;
  fit.updateMatrixWorld(true);
  // Drop stray objects parked far from the car (the Vios file has two).
  const strays = [];
  src.traverse((o) => {
    if (!o.isMesh) return;
    const b = new THREE.Box3().setFromObject(o, true);
    if (b.getSize(new THREE.Vector3()).length() > 20 && b.getCenter(new THREE.Vector3()).length() > 50) strays.push(o);
  });
  for (const o of strays) o.removeFromParent();
  let box = new THREE.Box3().setFromObject(fit, true);
  fit.scale.setScalar(cfg.length / (box.max.z - box.min.z));
  fit.updateMatrixWorld(true);
  box.setFromObject(fit, true);
  const c = box.getCenter(new THREE.Vector3());
  fit.position.set(-c.x, -box.min.y, -c.z); // centred, tyres on the ground
  fit.updateMatrixWorld(true);

  const wheelParts = [[], [], [], []], hubParts = [[], [], [], []], interiorParts = [];
  const under = (o, re) => { for (; o && o !== fit; o = o.parent) if (re && re.test(o.name)) return true; return false; };
  const matTune = cfg.matTune || {};
  let paint = null;
  fit.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    if (m.transparent && m.opacity > 0.9 && m.name !== cfg.paint) {
      m.transparent = false; m.depthWrite = true; m.alphaTest = 0.3;
    }
    const tune = matTune[m.name];
    if (tune) Object.assign(m, tune);
    if (m.emissive) m.emissive.setHex(0); // lamps are driven by the game
    if (m.name === cfg.paint) paint = m;
    const isInterior = !!cfg.interior && under(o, cfg.interior);
    if (isInterior) {
      o.castShadow = false;
      o.userData.isInterior = true;
      interiorParts.push(o);
      return;
    }
    o.castShadow = !m.transparent;
    const spins = cfg.wheel ? cfg.wheel.includes(m.name) : under(o, cfg.spin);
    if (spins || under(o, cfg.hub)) {
      const p = new THREE.Box3().setFromObject(o, true).getCenter(new THREE.Vector3());
      (spins ? wheelParts : hubParts)[(p.z > 0 ? 0 : 2) + (p.x > 0 ? 0 : 1)].push(o);
    }
  });
  if (wheelParts.some((w) => !w.length)) throw new Error("wheels not found");

  // White texture that keeps the original cut-outs, so any paint color shows true.
  if (paint?.map?.image && typeof document !== "undefined") {
    const img = paint.map.image, cv = document.createElement("canvas");
    cv.width = img.width; cv.height = img.height;
    const x = cv.getContext("2d");
    x.drawImage(img, 0, 0);
    if (cfg.paintDark) {
      // Black body in a shared texture: whiten only the dark pixels, keep badges and trim.
      const px = x.getImageData(0, 0, cv.width, cv.height), p = px.data;
      for (let i = 0; i < p.length; i += 4) if (p[i] + p[i + 1] + p[i + 2] < 120) p[i] = p[i + 1] = p[i + 2] = 235;
      x.putImageData(px, 0, 0);
    } else {
      x.globalCompositeOperation = "source-in";
      x.fillStyle = "#fff"; x.fillRect(0, 0, cv.width, cv.height);
    }
    const t = paint.map.clone();
    t.source = new THREE.Source(cv);
    t.needsUpdate = true;
    paint.map = t;
  }

  const root = new THREE.Group(), body = new THREE.Group(), wheels = new THREE.Group();
  const interior = new THREE.Group();
  interior.userData.isInterior = true;
  interior.visible = false; // hidden in chase view & picker so it cannot clutter the exterior
  root.add(body, wheels);
  const list = wheelParts.map((parts, i) => {
    const b = new THREE.Box3();
    for (const o of parts) b.union(new THREE.Box3().setFromObject(o, true));
    const pivot = new THREE.Group(), roll = new THREE.Group();
    pivot.rotation.order = "YXZ";
    b.getCenter(pivot.position);
    pivot.add(roll);
    pivot.updateMatrixWorld(true);
    for (const o of parts) roll.attach(o);
    for (const o of hubParts[i]) pivot.attach(o); // calipers steer but do not spin
    wheels.add(pivot);
    return { pivot, roll, front: i < 2, r: (b.max.y - b.min.y) / 2, y: pivot.position.y };
  });
  // Detach interior meshes before merging exterior so they never share a merged draw call.
  for (const o of interiorParts) interior.attach(o);
  // Stand the car on its tyres, then merge same-material pieces to cut draw calls.
  const floor = Math.min(...list.map((w) => w.y - w.r));
  for (const w of list) { w.y -= floor; w.pivot.position.y = w.y; }
  fit.position.y -= floor;
  interior.position.y -= floor;
  body.add(fit, interior);
  body.updateMatrixWorld(true);
  mergeByMaterial(fit);
  body.updateMatrixWorld(true);

  // Lamps are laid onto the real bodywork by casting a ray at it from the front or rear.
  const ray = new THREE.Raycaster();
  const surface = (x, y, end) => {
    ray.set(new THREE.Vector3(x, y, end * 6), new THREE.Vector3(0, 0, -end));
    return ray.intersectObject(fit, true).find((h) => !h.object.material?.transparent && end * h.point.z > cfg.length * 0.3)?.point;
  };
  // A thin skin of points laid on the bodywork; parts that miss the car are simply left out.
  const lamp = (x, y, end, w, h, mat) => {
    for (let k = 0; k < 6 && !surface(x, y, end); k++) x *= 0.95;
    const NX = 8, NY = 4, pts = [], pos = [];
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) {
      pts.push(surface(x + (i / NX - 0.5) * w, y + (j / NY - 0.5) * h, end));
    }
    const tri = (...t) => {
      const v = t.map((i) => pts[i]);
      if (v.some((p) => !p) || Math.max(...v.map((p) => p.z)) - Math.min(...v.map((p) => p.z)) > 0.2) return;
      for (const p of v) pos.push(p.x, p.y, p.z + end * 0.008);
    };
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
      tri(a, b, d); tri(a, d, c);
    }
    if (!pos.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    mat.side = THREE.DoubleSide;
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -1;
    mat.polygonOffsetUnits = -1;
    body.add(new THREE.Mesh(geo, mat));
  };
  const head = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.2, 1.15, 0.98),
    transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const tail = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1, 0.08, 0.06),
    transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  for (const s of [1, -1]) { // +x is the car's left
    const ind = s > 0 ? player.indLeftMat : player.indRightMat;
    lamp(s * cfg.head[0], cfg.head[1], 1, 0.28, 0.085, head);
    lamp(s * cfg.tail[0], cfg.tail[1], -1, 0.2, 0.085, tail);
    lamp(s * cfg.rev[0], cfg.rev[1], -1, 0.11, 0.07, player.revMat);
    lamp(s * cfg.ind[0], cfg.ind[1], 1, 0.08, 0.06, ind);
    lamp(s * cfg.ind[2], cfg.ind[3], -1, 0.07, 0.09, ind);
  }
  // Optional glossy dark window shell tucked inside pillars (fills models missing glass meshes, e.g. Innova).
  if (cfg.darkGlass) {
    const g = cfg.darkGlass;
    const verts = new Float32Array([
      -g.w0, g.y0, g.zb0,  g.w0, g.y0, g.zb0,  g.w0, g.y0, g.zf0, -g.w0, g.y0, g.zf0, // bottom ring (0..3)
      -g.w1, g.y1, g.zb1,  g.w1, g.y1, g.zb1,  g.w1, g.y1, g.zf1, -g.w1, g.y1, g.zf1, // top ring (4..7)
    ]);
    const idx = [
      2, 3, 7, 2, 7, 6, // front windshield
      0, 1, 5, 0, 5, 4, // rear window
      1, 2, 6, 1, 6, 5, // +x side windows
      3, 0, 4, 3, 4, 7, // -x side windows
    ];
    const gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute("position", new THREE.BufferAttribute(verts, 3));
    gGeo.setIndex(idx);
    gGeo.computeVertexNormals();
    const gMat = new THREE.MeshStandardMaterial({
      color: 0x0b0e14, metalness: 0.25, roughness: 0.08, side: THREE.DoubleSide,
    });
    const glassShell = new THREE.Mesh(gGeo, gMat);
    glassShell.castShadow = false;
    body.add(glassShell);
  }
  return { root, body, wheels, interior, parts: list, paint, head, tail, hl: cfg.length / 2, hw: cfg.halfWidth };
}

const PAINTS = ["#c8102e", "#e6ecf5", "#1b1d24", "#8b93a3", "#1f5fd0", "#ffb000", "#1f9d63", "#5ef2ff"];

export function makePicker({ wrap, specs, order, current, choose, paintOf, setPaint, preview, env, onClose }) {
  const style = document.createElement("style");
  style.textContent = `.picking .overlay,.picking .side-btns,.picking .touch-controls,.picking #gauges,.picking .hud,.picking #minimap{visibility:hidden!important}
.picker{position:absolute;inset:auto 0 0;z-index:40;display:grid;gap:10px;justify-items:center;padding:14px 12px calc(14px + env(safe-area-inset-bottom,0px));background:#11131f;color:#fff}
.picker div{display:flex;flex-wrap:wrap;gap:8px;justify-content:center}
.picker button{min-width:44px;min-height:44px;border:2px solid #444a66;border-radius:8px;background:#1d2033;color:#fff;font:inherit;padding:0 12px}
.picker button[aria-pressed="true"]{border-color:#fff}
.car-load{position:absolute;left:50%;top:12px;transform:translateX(-50%);z-index:45;background:#11131f;color:#fff;padding:8px 12px;border-radius:8px;font-size:13px}
.car-load progress{display:block;width:180px}`;
  document.head.appendChild(style);
  const el = document.createElement("section");
  el.className = "picker"; el.hidden = true; el.style.display = "none";
  el.setAttribute("aria-label", "Choose a car");
  el.innerHTML = `<strong></strong><div class="cars"></div><div class="paints"></div><button type="button" class="done">Drive this car</button>`;
  wrap.appendChild(el);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x2a2f45);
  scene.environment = env || null;
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(3, 6, 4);
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x333344, 1.6));
  const floor = new THREE.Mesh(new THREE.CircleGeometry(3.2, 48), new THREE.MeshStandardMaterial({ color: 0x3c4260 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.005;
  const turn = new THREE.Group();
  scene.add(floor, turn);
  const cam = new THREE.PerspectiveCamera(38, 1, 0.1, 50);

  const button = (parent, label, pressed, fn) => {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = label;
    b.setAttribute("aria-pressed", String(pressed));
    b.onclick = fn;
    parent.appendChild(b);
    return b;
  };
  function refresh() {
    const id = current();
    el.querySelector("strong").textContent = specs[id].name;
    const cars = el.querySelector(".cars"), paints = el.querySelector(".paints");
    cars.textContent = ""; paints.textContent = "";
    for (const v of order) button(cars, specs[v].short, v === id, () => { choose(v); refresh(); });
    PAINTS.forEach((col, i) => {
      const b = button(paints, "", col === paintOf(id), () => { setPaint(id, col); refresh(); });
      b.style.background = col;
      b.setAttribute("aria-label", `Paint color ${i + 1}`);
    });
    turn.clear();
    turn.add(preview());
  }
  const api = {
    open: false,
    show() { api.open = true; wrap.classList.add("picking"); el.hidden = false; el.style.display = ""; refresh(); },
    hide() { api.open = false; wrap.classList.remove("picking"); el.hidden = true; el.style.display = "none"; turn.clear(); onClose(); },
    refresh() { if (api.open) refresh(); },
    render(renderer) {
      const c = renderer.domElement;
      cam.aspect = c.clientWidth / Math.max(1, c.clientHeight);
      const d = Math.max(7.5, 9 / cam.aspect);
      cam.position.set(0, d * 0.33, d);
      cam.lookAt(0, -d * 0.08, 0); // keeps the car above the panel
      cam.updateProjectionMatrix();
      turn.rotation.y = performance.now() * 0.0005;
      renderer.render(scene, cam);
    },
  };
  el.querySelector(".done").onclick = () => api.hide();
  return api;
}
