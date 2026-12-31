// Free Roam terrain. Height depends only on map x (east-west), so north-south roads stay level.
import * as THREE from "./vendor/three.module.min.js";
const STEP = 2, HALF = 700; // HALF = roam world width / 2 (1400 m)
// [map x, grade]: flat city (0..270), 9% climb, 14% mountain climb, summit plateau (435..530),
// -10% descent into rural valley, gentle foothills, then flat eastern rural & highway loop (760..1400).
const P = [
  [270, 0], [278, .09], [336, .09], [344, 0],
  [362, 0], [370, .14], [430, .14], [438, 0],
  [526, 0], [536, -.10], [642, -.10], [652, 0],
  [668, 0], [676, .04], [708, .04], [716, 0],
  [724, 0], [732, -.04], [764, -.04], [772, 0],
];
const gradeAt = (x) => {
  for (let i = 1; i < P.length; i++) if (x >= P[i - 1][0] && x < P[i][0])
    return P[i - 1][1] + (P[i][1] - P[i - 1][1]) * (x - P[i - 1][0]) / (P[i][0] - P[i - 1][0]);
  return 0;
};
const H = [0];
for (let x = 0; x < 1400; x += STEP) H.push(H[H.length - 1] + (gradeAt(x + .5) + gradeAt(x + 1.5)));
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
      if (flat.length) { // keep flat instances batched; only drape instances over hills
        const keepFlat = [];
        for (const mat of flat) {
          box.copy(o.geometry.boundingBox).applyMatrix4(mat);
          let flatSpan = true;
          for (let x = Math.floor(box.min.x / STEP) * STEP; x <= box.max.x + STEP; x += STEP) {
            if (heightAt(x) !== 0) { flatSpan = false; break; }
          }
          if (flatSpan) keepFlat.push(mat);
          else {
            const mesh = new THREE.Mesh(drape(o.geometry, mat), o.material);
            mesh.receiveShadow = o.receiveShadow;
            mesh.userData = { ...o.userData };
            root.add(mesh);
          }
        }
        if (keepFlat.length === flat.length) { /* all flat: leave original InstancedMesh intact */ }
        else {
          keepFlat.forEach((mat, idx) => o.setMatrixAt(idx, mat));
          o.count = keepFlat.length;
          o.instanceMatrix.needsUpdate = true;
          o.boundingSphere = null;
          if (!keepFlat.length) root.remove(o);
        }
      } else {
        o.instanceMatrix.needsUpdate = true;
        o.boundingSphere = null;
      }
      continue;
    }
    box.setFromObject(o);
    if (o.isMesh && box.max.y < .6) {
      // Skip slicing meshes sitting on a flat level (either ground y=0 or the east plateau y=15.9).
      const h0 = heightAt(box.min.x);
      let flatSpan = true;
      for (let x = Math.floor(box.min.x / STEP) * STEP; x <= box.max.x + STEP; x += STEP) {
        if (Math.abs(heightAt(x) - h0) > 1e-4) { flatSpan = false; break; }
      }
      if (!flatSpan) {
        o.geometry = drape(o.geometry, o.matrixWorld);
        o.position.set(0, 0, 0);
        o.rotation.set(0, 0, 0);
        o.scale.set(1, 1, 1);
      } else if (h0 !== 0) {
        o.position.y += h0;
      }
    } else if (o.isLineSegments && box.max.y < .6) o.visible = false; // ground grid
    else o.position.y += box.isEmpty() ? heightAt(o.position.x) : lift();
  }
}

// Airtime: if the road drops away faster than gravity pulls the car down, it takes off.
// ground = { y, sx } under the car. Sets car.tilt (the body's slope) and returns the landing speed.
export function fly(car, ground, dt) {
  const vx = car.v * Math.sin(car.h); // east-west speed: hills only change along x
  const climb = vx * ground.sx;
  car.wait = Math.max(0, (car.wait || 0) - dt); // settle before taking off again
  let air = car.air, landed = 0;
  const falling = (car.climb || 0) - climb > 3 * dt; // the road is dropping away right now
  if (!air && !car.wait && falling && Math.abs(car.v) > 12) {
    // Take off only for a real jump: a quarter second ahead the car would clear the road.
    const T = 0.25, ahead = ground.y + (car.climb || 0) * T - 4.905 * T * T;
    if (ahead - heightAt(car.x - HALF + vx * T) > 0.08) air = car.air = { y: ground.y, vy: Math.max(0, car.climb || 0), t: 0 };
  }
  if (air) {
    air.y += air.vy * dt - 4.905 * dt * dt;
    air.vy -= 9.81 * dt;
    air.t += dt;
    if (air.t > 0.05 && air.y <= ground.y && air.vy < climb) {
      landed = climb - air.vy;
      car.air = null;
      car.wait = 0.35;
    } else air.y = Math.max(air.y, ground.y);
  }
  car.climb = climb;
  // The nose turns gradually in the air, and quickly but smoothly on the ground.
  const ease = 1 - Math.exp(-dt * (car.air ? 2.2 : 14));
  car.tilt = (car.tilt ?? ground.sx) + (ground.sx - (car.tilt ?? ground.sx)) * ease;
  return landed;
}
