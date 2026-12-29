// Phone helpers: merge static scenery, automatic resolution, tilt steering.
import * as THREE from "./vendor/three.module.min.js";

// Combine meshes that share a material inside each 40 m square: far fewer draw calls.
export function mergeStatic(world, keep) {
  world.updateMatrixWorld(true);
  const buckets = new Map(), c = new THREE.Vector3(), size = new THREE.Vector3();
  world.traverseVisible((o) => {
    if (!o.isMesh || o.isInstancedMesh || keep.has(o) || Array.isArray(o.material) || o.material.transparent || o.children.length) return;
    const g = o.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const b = g.boundingBox.clone().applyMatrix4(o.matrixWorld);
    b.getSize(size); b.getCenter(c);
    if (size.x > 30 || size.z > 30) return; // ground and long roads stay as they are
    const flags = ["isGround", "isPlinth", "castShadow", "halo"].filter((k) => o.userData[k]);
    const key = [o.material.uuid, Math.floor(c.x / 40), Math.floor(c.z / 40), Object.keys(g.attributes).sort(), flags, o.receiveShadow, o.renderOrder].join("|");
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(o);
  });
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const parts = list.map((o) => {
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      if (o.matrixWorld.determinant() < 0) { // mirrored piece: restore the triangle winding
        for (const a of Object.values(g.attributes)) {
          for (let i = 0; i + 2 < a.count; i += 3) {
            for (let k = 0; k < a.itemSize; k++) {
              const x = a.array[(i + 1) * a.itemSize + k];
              a.array[(i + 1) * a.itemSize + k] = a.array[(i + 2) * a.itemSize + k];
              a.array[(i + 2) * a.itemSize + k] = x;
            }
          }
        }
      }
      return g;
    });
    const merged = new THREE.BufferGeometry();
    for (const [name, first] of Object.entries(parts[0].attributes)) {
      const arr = new first.array.constructor(parts.reduce((n, g) => n + g.attributes[name].array.length, 0));
      let at = 0;
      for (const g of parts) { arr.set(g.attributes[name].array, at); at += g.attributes[name].array.length; }
      merged.setAttribute(name, new THREE.BufferAttribute(arr, first.itemSize, first.normalized));
    }
    const m = new THREE.Mesh(merged, list[0].material);
    Object.assign(m.userData, list[0].userData);
    m.castShadow = list[0].castShadow;
    m.receiveShadow = list[0].receiveShadow;
    m.renderOrder = list[0].renderOrder;
    world.add(m);
    for (const o of list) o.removeFromParent();
  }
}

// Lower the resolution while frames are slow, raise it again when there is headroom.
export function makeAutoScale(apply) {
  let scale = 1, frames = 0, since = performance.now();
  return {
    get value() { return scale; },
    tick(now) {
      frames++;
      if (now - since < 2000) return;
      const ms = (now - since) / frames;
      frames = 0; since = now;
      if (ms > 200) return; // the tab was in the background
      const next = ms > 24 ? Math.max(0.5, scale - 0.15) : ms < 17 ? Math.min(1, scale + 0.08) : scale;
      if (next !== scale) { scale = next; apply(); }
    },
  };
}

// Tilt the phone like a steering wheel. The angle at switch-on counts as straight ahead.
export function makeTilt() {
  const tilt = { on: false, axis: 0, sens: 1 };
  let zero = null;
  function read(e) {
    if (e.beta == null || e.gamma == null) return;
    const b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180;
    const x = Math.cos(b) * Math.sin(g), y = -Math.sin(b); // gravity in the phone's own axes
    const turn = ((screen.orientation ? screen.orientation.angle : window.orientation || 0) + 360) % 360;
    const right = turn === 90 ? -y : turn === 270 ? y : x;
    const deg = Math.asin(Math.max(-1, Math.min(1, right))) * 180 / Math.PI;
    if (zero === null) zero = deg;
    const d = deg - zero;
    tilt.axis = Math.sign(d) * Math.min(1, Math.max(0, Math.abs(d) - 2) * tilt.sens / 28);
  }
  tilt.set = async (on) => {
    window.removeEventListener("deviceorientation", read);
    tilt.on = false; tilt.axis = 0; zero = null;
    if (!on) return false;
    try { // iPhone asks for permission, and only after a tap
      const D = window.DeviceOrientationEvent;
      if (!D || (D.requestPermission && await D.requestPermission() !== "granted")) return false;
    } catch (e) { return false; }
    window.addEventListener("deviceorientation", read);
    tilt.on = true;
    return true;
  };
  return tilt;
}
