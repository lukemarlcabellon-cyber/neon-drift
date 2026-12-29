// Free Roam terrain. Height depends only on map x (east-west), so north-south roads stay level.
import * as THREE from "./vendor/three.module.min.js";
const STEP = 2, HALF = 190; // HALF = roam world width / 2
// [map x, grade]: 9% climb, 16% steep hill, then 6%. Flat elsewhere (town, parking lot, cross streets).
const P = [[197, 0], [205, .09], [255, .09], [263, 0], [277, 0], [283, .16], [337, .16], [343, 0], [356, 0], [362, .06], [374, .06], [380, 0]];
const gradeAt = (x) => {
  for (let i = 1; i < P.length; i++) if (x >= P[i - 1][0] && x < P[i][0])
    return P[i - 1][1] + (P[i][1] - P[i - 1][1]) * (x - P[i - 1][0]) / (P[i][0] - P[i - 1][0]);
  return 0;
};
const H = [0];
for (let x = 0; x < 380; x += STEP) H.push(H[H.length - 1] + (gradeAt(x + .5) + gradeAt(x + 1.5)));
let on = false;
export const enableHills = (v) => { on = v; };
// wx is the 3D scene x. Linear between samples, matching the sliced meshes exactly.
export function heightAt(wx) {
  if (!on) return 0;
  const t = Math.max(0, Math.min(H.length - 1, (wx + HALF) / STEP)), i = Math.min(H.length - 2, Math.floor(t));
  return H[i] + (H[i + 1] - H[i]) * (t - i);
}
let level = 0; // car park floor, for skid marks and smoke
export const setCarLevel = (y) => { level = y; };
export const fxHeight = (wx) => level > 0.05 ? level : heightAt(wx);
export const slopeAt = (wx) => (heightAt(wx + 1) - heightAt(wx - 1)) / 2;

// Cut triangles into 2 m slices along x and lift them onto the ground.
function drape(geo, matrix) {
  const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(matrix);
  const names = ["position", "normal", "uv"].filter((n) => g.attributes[n]);
  const out = names.map(() => []);
  const count = g.attributes.position.count;
  const clip = (poly, limit, sign) => poly.flatMap((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const da = sign * (a[0][0] - limit), db = sign * (b[0][0] - limit);
    const res = da >= 0 ? [a] : [];
    if (da * db < 0) {
      const t = da / (da - db);
      res.push(a.map((v, k) => v.map((c, j) => c + (b[k][j] - c) * t)));
    }
    return res;
  });
  for (let i = 0; i < count; i += 3) {
    const tri = [0, 1, 2].map((k) => names.map((n) => {
      const a = g.attributes[n];
      return [a.getX(i + k), a.getY(i + k), a.getZ(i + k)].slice(0, a.itemSize);
    }));
    const xs = tri.map((v) => v[0][0]);
    for (let x = Math.floor(Math.min(...xs) / STEP) * STEP; x < Math.max(...xs); x += STEP) {
      const poly = clip(clip(tri, x, 1), x + STEP, -1);
      for (let k = 1; k + 1 < poly.length; k++) {
        for (const v of [poly[0], poly[k], poly[k + 1]]) {
          names.forEach((n, j) => out[j].push(...(n === "position" ? [v[j][0], v[j][1] + heightAt(v[j][0]), v[j][2]] : v[j])));
        }
      }
    }
  }
  const res = new THREE.BufferGeometry();
  names.forEach((n, j) => res.setAttribute(n, new THREE.Float32BufferAttribute(out[j], g.attributes[n].itemSize)));
  return res;
}

// Flat things bend to the slope; tall things move up whole.
export function applyHills(root) {
  if (!on) return;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3(), m = new THREE.Matrix4(), c = new THREE.Vector3();
  const lift = () => heightAt(box.max.x - box.min.x > 8 ? box.max.x : box.getCenter(c).x);
  for (const o of [...root.children]) {
    if (o.isInstancedMesh) {
      o.geometry.computeBoundingBox();
      const flat = [];
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        box.copy(o.geometry.boundingBox).applyMatrix4(m);
        if (box.max.y < .6) flat.push(m.clone());
        else { m.elements[13] += lift(); o.setMatrixAt(i, m); }
      }
      if (flat.length) { // every instance of a flat set lies on the ground
        for (const mat of flat) {
          const mesh = new THREE.Mesh(drape(o.geometry, mat), o.material);
          mesh.receiveShadow = o.receiveShadow;
          mesh.userData = { ...o.userData };
          root.add(mesh);
        }
        root.remove(o);
      } else {
        o.instanceMatrix.needsUpdate = true;
        o.boundingSphere = null;
      }
      continue;
    }
    box.setFromObject(o);
    if (o.isMesh && box.max.y < .6) {
      o.geometry = drape(o.geometry, o.matrixWorld);
      o.position.set(0, 0, 0);
      o.rotation.set(0, 0, 0);
      o.scale.set(1, 1, 1);
    } else if (o.isLineSegments && box.max.y < .6) o.visible = false; // ground grid
    else o.position.y += box.isEmpty() ? heightAt(o.position.x) : lift();
  }
}

// Airtime: if the road drops away faster than gravity pulls the car down, it takes off.
// ground = { y, sx } under the car. Returns how hard it landed (m/s), or 0.
const POP = 1.4; // a little extra lift so jumps are easy to feel
export function fly(car, ground, dt) {
  const climb = car.v * ground.sx * Math.sin(car.h); // the road's up or down speed under the car
  const was = car.air;
  const vy = (was ? was.vy : car.climb || 0) - 9.81 * dt;
  const y = (was ? was.y : car.y || 0) + vy * dt;
  car.climb = climb;
  if (y > ground.y + (was ? 0 : 0.0015)) {
    if (was) Object.assign(was, { y, vy });
    else if (Math.abs(car.v) > 12) car.air = { y, vy: vy > 0 ? vy * POP : vy, sx: ground.sx };
    return 0;
  }
  car.air = null;
  return was ? Math.max(0, climb - vy) : 0;
}
