// Car meshes, GLB model loading, car picker, and player/parked car lights.
// Belongs here: all vehicle visual representation. Does NOT belong here: physics, map, or audio.

import * as THREE from "./vendor/three.module.min.js";
import { mergeGeometries } from "./vendor/addons/BufferGeometryUtils.js";
import { getVehicle } from "./vehicles.js";
import { createGfxAssets, createSkyDome, buildRoundedCarMesh, buildVehicleVariant, updatePlayerCarLights } from "./gfx.js";

export { createGfxAssets, createSkyDome, buildRoundedCarMesh, buildVehicleVariant, updatePlayerCarLights };

const cache = new Map();

export function loadCar(id, player, onProgress) {
  const spec = getVehicle(id);
  const cfg = spec.model;
  if (!cfg) return Promise.resolve(null);
  if (!cache.has(id)) {
    const url = new URL(`./models/${cfg.file}`, import.meta.url).href;
    const job = import("./vendor/addons/GLTFLoader.js")
      .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url, (e) => onProgress?.(Math.min(1, e.loaded / (e.total || cfg.bytes)))))
      .then((gltf) => prepare(gltf.scene, cfg));
    job.catch(() => cache.delete(id));
    cache.set(id, job);
  }
  return cache.get(id);
}

function mergeByMaterial(root) {
  root.updateMatrixWorld(true);
  const groups = new Map(), inv = root.matrixWorld.clone().invert();
  root.traverse((o) => {
    if (!o.isMesh || Array.isArray(o.material)) return;
    const key = o.material.uuid + "|" + Object.keys(o.geometry.attributes).sort().join(",");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  });
  for (const meshes of groups.values()) {
    if (meshes.length < 2) continue;
    const geos = meshes.map((o) => {
      const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(m);
      if (m.determinant() < 0) {
        for (const a of Object.values(g.attributes)) {
          for (let i = 0; i + 2 < a.count; i += 3) {
            for (let k = 0; k < a.itemSize; k++) {
              const tmp = a.array[(i + 1) * a.itemSize + k];
              a.array[(i + 1) * a.itemSize + k] = a.array[(i + 2) * a.itemSize + k];
              a.array[(i + 2) * a.itemSize + k] = tmp;
            }
          }
        }
      }
      return g;
    });
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, meshes[0].material);
    mesh.castShadow = !meshes[0].material.transparent;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    for (const o of meshes) o.removeFromParent();
    root.add(mesh);
  }
}

function maskPaintTexture(mat) {
  if (!mat?.map?.image || typeof document === "undefined") return;
  const img = mat.map.image, cv = document.createElement("canvas");
  const scale = Math.min(1, 1024 / Math.max(img.width || 1, img.height || 1));
  cv.width = Math.max(1, Math.round(img.width * scale));
  cv.height = Math.max(1, Math.round(img.height * scale));
  const x = cv.getContext("2d");
  x.drawImage(img, 0, 0, cv.width, cv.height);
  x.globalCompositeOperation = "source-in";
  x.fillStyle = "#fff";
  x.fillRect(0, 0, cv.width, cv.height);
  const t = mat.map.clone();
  t.source = new THREE.Source(cv);
  t.needsUpdate = true;
  mat.map = t;
}

export function prepare(src, cfg) {
  const body = new THREE.Group();
  const wheels = new THREE.Group();
  const root = new THREE.Group();
  root.add(body, wheels);

  const WHEEL_NAMES = ["FL", "FR", "RL", "RR"];
  const wheelNodes = {};
  const paintSet = new Set(cfg.paints || []);
  const paintMats = [], paintPairs = [], headMats = [], tailMats = [];
  const clonedByUuid = new Map(), maskedUuids = new Set();

  src.updateMatrixWorld(true);
  src.traverse((o) => {
    if (WHEEL_NAMES.includes(o.name)) wheelNodes[o.name] = o;
    if (!o.isMesh) return;
    if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    let m = o.material;
    const name = m.name || "";
    if (name.startsWith("lamp_head") || name.startsWith("lamp_tail")) {
      if (!clonedByUuid.has(m.uuid)) {
        const cl = m.clone();
        cl.emissiveIntensity = 1.0;
        clonedByUuid.set(m.uuid, cl);
        if (name.startsWith("lamp_head")) headMats.push(cl);
        else tailMats.push(cl);
      }
      o.material = clonedByUuid.get(m.uuid);
      o.castShadow = false;
      return;
    }
    if (paintSet.has(name) && !maskedUuids.has(m.uuid)) {
      maskedUuids.add(m.uuid);
      m.metalness = 0.36; m.roughness = 0.24;
      maskPaintTexture(m);
      const phys = new THREE.MeshPhysicalMaterial({
        name: m.name, color: m.color, map: m.map,
        metalness: 0.26, roughness: 0.34,
        clearcoat: 1.0, clearcoatRoughness: 0.05, reflectivity: 0.9, side: m.side,
      });
      paintMats.push(m, phys);
      paintPairs.push({ std: m, phys });
    }
    o.castShadow = !m.transparent;
  });

  if (WHEEL_NAMES.some((n) => !wheelNodes[n])) throw new Error(`Missing wheel node(s) in ${cfg.file}`);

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
    node.rotation.set(0, 0, 0);
    return { name, pivot, roll: pivot, front: name === "FL" || name === "FR", r, y: pivot.position.y };
  });

  body.add(src);
  body.updateMatrixWorld(true);
  mergeByMaterial(src);
  for (const p of list) {
    mergeByMaterial(p.pivot);
    p.pivot.traverse((o) => { if (o.isMesh) { o.matrixAutoUpdate = false; o.updateMatrix(); } });
  }
  src.traverse((o) => { if (o.isMesh) { o.matrixAutoUpdate = false; o.updateMatrix(); } });
  body.updateMatrixWorld(true);

  const setClearcoat = (on) => {
    body.traverse((o) => {
      if (!o.isMesh) return;
      for (const pair of paintPairs) {
        if (o.material === pair.std || o.material === pair.phys) {
          o.material = on ? pair.phys : pair.std;
          break;
        }
      }
    });
  };
  return {
    root, body, wheels, parts: list,
    paint: paintMats[0] || null, paints: paintMats, headMats, tailMats, setClearcoat,
    hl: cfg.length / 2, hw: cfg.halfWidth,
  };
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
  const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(3, 6, 4);
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x333344, 1.6));
  const floor = new THREE.Mesh(new THREE.CircleGeometry(3.2, 48), new THREE.MeshStandardMaterial({ color: 0x3c4260 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.005;
  const turn = new THREE.Group();
  scene.add(floor, turn);
  const cam = new THREE.PerspectiveCamera(38, 1, 0.1, 50);

  const button = (parent, label, pressed, fn) => {
    const b = document.createElement("button"); b.type = "button"; b.textContent = label;
    b.setAttribute("aria-pressed", String(pressed)); b.onclick = fn; parent.appendChild(b); return b;
  };
  function refresh() {
    const id = current();
    el.querySelector("strong").textContent = specs[id].name;
    const cars = el.querySelector(".cars"), paints = el.querySelector(".paints");
    cars.textContent = ""; paints.textContent = "";
    for (const v of order) button(cars, specs[v].short, v === id, () => { choose(v); refresh(); });
    PAINTS.forEach((col, i) => {
      const b = button(paints, "", col === paintOf(id), () => { setPaint(id, col); refresh(); });
      b.style.background = col; b.setAttribute("aria-label", `Paint color ${i + 1}`);
    });
    turn.clear(); turn.add(preview());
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
      cam.lookAt(0, -d * 0.08, 0);
      cam.updateProjectionMatrix();
      turn.rotation.y = performance.now() * 0.0005;
      renderer.render(scene, cam);
    },
  };
  el.querySelector(".done").onclick = () => api.hide();
  return api;
}
