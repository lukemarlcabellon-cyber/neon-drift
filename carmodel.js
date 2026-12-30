// GLB car bodies and the car selection screen.
import * as THREE from "./vendor/three.module.min.js";

// Only cars listed here use a model; the rest keep the code-built body.
export const MODELS = {
  civic: {
    file: "honda_civic_sir-ii_eg_93.glb", bytes: 645716, yaw: Math.PI, length: 4.2, halfWidth: 0.88,
    paint: "Material_25", wheel: ["Material_56", "Material_47", "Material_48"],
    head: [0.6, 0.64], tail: [0.66, 0.79], rev: [0.46, 0.79], ind: [0.78, 0.62, 0.8, 0.79],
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

export function prepare(src, cfg, player) {
  const fit = new THREE.Group();
  fit.add(src);
  fit.rotation.y = cfg.yaw;
  fit.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(fit, true);
  fit.scale.setScalar(cfg.length / (box.max.z - box.min.z));
  fit.updateMatrixWorld(true);
  box.setFromObject(fit, true);
  const c = box.getCenter(new THREE.Vector3());
  fit.position.set(-c.x, -box.min.y, -c.z); // centred, tyres on the ground
  fit.updateMatrixWorld(true);

  const wheelParts = [[], [], [], []];
  let paint = null;
  fit.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    o.castShadow = true;
    if (m.transparent && m.opacity > 0.9) { m.transparent = false; m.depthWrite = true; m.alphaTest = 0.3; }
    if (m.emissive) m.emissive.setHex(0); // lamps are driven by the game
    if (m.name === cfg.paint) paint = m;
    if (cfg.wheel.includes(m.name)) {
      const p = new THREE.Box3().setFromObject(o, true).getCenter(new THREE.Vector3());
      wheelParts[(p.z > 0 ? 0 : 2) + (p.x > 0 ? 0 : 1)].push(o);
    }
  });
  if (wheelParts.some((w) => !w.length)) throw new Error("wheels not found");

  // White texture that keeps the original cut-outs, so any paint color shows true.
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

  const root = new THREE.Group(), body = new THREE.Group(), wheels = new THREE.Group();
  root.add(body, wheels);
  const list = wheelParts.map((parts, i) => {
    const b = new THREE.Box3();
    for (const o of parts) b.union(new THREE.Box3().setFromObject(o, true));
    const pivot = new THREE.Group(), roll = new THREE.Group();
    b.getCenter(pivot.position);
    pivot.add(roll);
    pivot.updateMatrixWorld(true);
    for (const o of parts) roll.attach(o);
    wheels.add(pivot);
    return { pivot, roll, front: i < 2, r: (b.max.y - b.min.y) / 2, y: pivot.position.y };
  });
  body.add(fit);

  // Lamps are laid onto the real bodywork by casting a ray at it from the front or rear.
  body.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  const lamp = (x, y, end, w, h, mat) => {
    ray.set(new THREE.Vector3(x, y, end * 6), new THREE.Vector3(0, 0, -end));
    const hit = ray.intersectObject(fit, true)[0];
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.02), mat);
    m.position.set(x, y, hit ? hit.point.z + end * 0.012 : end * cfg.length / 2);
    body.add(m);
  };
  const head = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 1.65, 1.45) });
  for (const s of [1, -1]) { // +x is the car's left
    const ind = s > 0 ? player.indLeftMat : player.indRightMat;
    lamp(s * cfg.head[0], cfg.head[1], 1, 0.2, 0.06, head);
    lamp(s * cfg.tail[0], cfg.tail[1], -1, 0.2, 0.09, player.tailMat);
    lamp(s * cfg.rev[0], cfg.rev[1], -1, 0.11, 0.07, player.revMat);
    lamp(s * cfg.ind[0], cfg.ind[1], 1, 0.08, 0.06, ind);
    lamp(s * cfg.ind[2], cfg.ind[3], -1, 0.07, 0.09, ind);
  }
  return { root, body, wheels, parts: list, paint, hl: cfg.length / 2, hw: cfg.halfWidth };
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
