// GLB car bodies and the car selection screen.
// All 4 standardized GLBs: units in meters, ground at y=0, centered, front +Z, car's left +X.
// Wheel nodes: FL, FR, RL, RR with pivots already at wheel centers.
import * as THREE from "./vendor/three.module.min.js";
import { mergeGeometries } from "./vendor/addons/BufferGeometryUtils.js";

const CACHE_BUST = "?v=2";

// Exact model-space lamp coordinates [x, y, z, width, height] (mirrored at +x and -x).
// Placed 0.02 m outside the surface (+z for head, -z for tail).
export const MODELS = {
  vios: {
    file: "toyota_vios_2007.glb", bytes: 1850000, length: 4.4, halfWidth: 0.88,
    paint: "material_10",
    head: [0.66, 0.69, 1.81, 0.29, 0.18],
    tail: [0.62, 0.80, -1.96, 0.29, 0.20],
  },
  civic: {
    file: "honda_civic_eg_1993.glb", bytes: 425000, length: 4.2, halfWidth: 0.88,
    paint: "Material_25",
    head: [0.57, 0.61, 1.82, 0.39, 0.11],
    tail: [0.57, 0.76, -1.91, 0.40, 0.13],
  },
  innova: {
    file: "toyota_innova_2017.glb", bytes: 2050000, length: 4.75, halfWidth: 0.93,
    paint: "Skin",
    head: [0.68, 0.95, 2.12, 0.30, 0.14],
    tail: [0.59, 1.20, -2.23, 0.52, 0.18],
  },
  // Credit: "Toyota Hilux 2007" by David_Holiday (Sketchfab), CC-BY-4.0.
  hilux: {
    file: "toyota_hilux_2007.glb", bytes: 1269548, length: 5.1, halfWidth: 0.95,
    paint: "vpc_v1_006_carpaint_1",
    head: [0.71, 0.92, 2.37, 0.34, 0.20],
    tail: [0.83, 0.85, -2.45, 0.14, 0.33],
  },
};

const cache = new Map();

export function loadCar(id, player, onProgress) {
  const cfg = MODELS[id];
  if (!cfg) return Promise.resolve(null);
  if (!cache.has(id)) {
    const url = new URL(`./models/${cfg.file}${CACHE_BUST}`, import.meta.url).href;
    // Loaded on demand: a missing loader file must not stop the whole game.
    const job = import("./vendor/addons/GLTFLoader.js")
      .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url, (e) => onProgress?.(Math.min(1, e.loaded / (e.total || cfg.bytes)))))
      .then((gltf) => prepare(gltf.scene, cfg));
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

export function prepare(src, cfg) {
  const body = new THREE.Group();
  const wheels = new THREE.Group();
  const root = new THREE.Group();
  root.add(body, wheels);

  // Locate the 4 standardized wheel nodes (FL, FR, RL, RR) without transforming parts.
  const WHEEL_NAMES = ["FL", "FR", "RL", "RR"];
  const wheelNodes = {};
  let paint = null;

  src.updateMatrixWorld(true);
  src.traverse((o) => {
    if (WHEEL_NAMES.includes(o.name)) wheelNodes[o.name] = o;
    if (!o.isMesh) return;
    const m = o.material;
    if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    if (m.name === cfg.paint) {
      paint = m;
      m.metalness = 0.36;
      m.roughness = 0.24;
      m.transparent = false;
      m.depthWrite = true;
      m.alphaTest = 0;
    }
    if (m.emissive) m.emissive.setHex(0);
    // Keep every glass material exactly as modeled (e.g. Innova "glass_dark" stays dark & opaque).
    o.castShadow = !m.transparent;
  });

  if (WHEEL_NAMES.some((n) => !wheelNodes[n])) {
    throw new Error(`Missing standardized wheel node(s) in ${cfg.file}`);
  }

  // White paint texture mask keeps cut-outs while letting any chosen paint color read true.
  if (paint?.map?.image && typeof document !== "undefined") {
    const img = paint.map.image, cv = document.createElement("canvas");
    cv.width = img.width; cv.height = img.height;
    const x = cv.getContext("2d");
    x.drawImage(img, 0, 0);
    x.globalCompositeOperation = "source-in";
    x.fillStyle = "#fff"; x.fillRect(0, 0, cv.width, cv.height);
    const t = paint.map.clone();
    t.source = new THREE.Source(cv);
    t.needsUpdate = true;
    paint.map = t;
  }

  // Build wheel list using each GLB node's exact wheel-center pivot (no rotation offsets).
  const list = WHEEL_NAMES.map((name) => {
    const node = wheelNodes[name];
    const b = new THREE.Box3().setFromObject(node, true);
    const r = Math.max(0.2, (b.max.y - b.min.y) / 2);
    const pivot = new THREE.Group();
    pivot.rotation.order = "YXZ";
    node.getWorldPosition(pivot.position);
    wheels.add(pivot);
    pivot.updateMatrixWorld(true);
    pivot.attach(node);
    // Keep wheel node local transform clean so rotation.x (spin) and rotation.y (steer) are pure.
    node.rotation.set(0, 0, 0);
    return {
      name,
      pivot,
      roll: pivot, // spin on pivot.rotation.x, steer on pivot.rotation.y with order 'YXZ'
      front: name === "FL" || name === "FR",
      r,
      y: pivot.position.y,
    };
  });

  // Attach remaining body meshes directly under body and merge same-material pieces.
  body.add(src);
  body.updateMatrixWorld(true);
  mergeByMaterial(src);
  body.updateMatrixWorld(true);

  // Additive glow lamp planes mounted 0.02 m outside each lens as children of body (model root).
  const head = new THREE.MeshBasicMaterial({
    color: new THREE.Color("#fff2cc"),
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });
  const tail = new THREE.MeshBasicMaterial({
    color: new THREE.Color("#ff1a1a"),
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });

  const [hx, hy, hz, hw, hh] = cfg.head;
  const [tx, ty, tz, tw, th] = cfg.tail;
  const headGeo = new THREE.PlaneGeometry(hw, hh);
  const tailGeo = new THREE.PlaneGeometry(tw, th);
  for (const s of [1, -1]) {
    const hMesh = new THREE.Mesh(headGeo, head);
    hMesh.position.set(s * hx, hy, hz + 0.02); // +Z facing forward, 0.02 m outside surface
    hMesh.castShadow = false;
    body.add(hMesh);

    const tMesh = new THREE.Mesh(tailGeo, tail);
    tMesh.position.set(s * tx, ty, tz - 0.02); // -Z facing rearward, 0.02 m outside surface
    tMesh.rotation.y = Math.PI;
    tMesh.castShadow = false;
    body.add(tMesh);
  }

  return { root, body, wheels, parts: list, paint, head, tail, hl: cfg.length / 2, hw: cfg.halfWidth };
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
