// SAT collision detection for car OBB vs axis-aligned and rotated obstacles, plus bay check.
// Belongs here: geometric collision math. Does NOT belong here: map layout or Three.js.

import { getVehicle } from "../vehicles.js";

// SAT: oriented car box vs obstacle rect { x, z, w, d, angle? } (top-left corner when unrotated; center for rotated).
export function satCarRect(cx, cz, h, r, hw = 0.95, hl = 2.15) {
  const fx = Math.sin(h), fz = Math.cos(h), sx = -Math.cos(h), sz = Math.sin(h);
  const bx = r.x + r.w / 2, bz = r.z + r.d / 2;
  const dx = cx - bx, dz = cz - bz;
  const ang = r.angle || 0;
  const rx1 = Math.cos(ang), rz1 = Math.sin(ang);
  const rx2 = -rz1, rz2 = rx1;
  const axes = [[fx, fz], [sx, sz], [rx1, rz1], [rx2, rz2]];
  let best = Infinity, px = 0, pz = 0;
  for (let i = 0; i < 4; i++) {
    const ax = axes[i][0], az = axes[i][1];
    const carR = hl * Math.abs(fx * ax + fz * az) + hw * Math.abs(sx * ax + sz * az);
    const rectR = (r.w / 2) * Math.abs(rx1 * ax + rz1 * az) + (r.d / 2) * Math.abs(rx2 * ax + rz2 * az);
    const dist = dx * ax + dz * az;
    const overlap = carR + rectR - Math.abs(dist);
    if (overlap <= 0) return null;
    if (overlap < best) {
      best = overlap;
      const s = dist >= 0 ? 1 : -1;
      px = ax * s * overlap;
      pz = az * s * overlap;
    }
  }
  return { x: px, z: pz, depth: best };
}

export function resolveCollisions(car, obstacles) {
  const spec = getVehicle(car.vehicleId);
  const hw = spec.hw, hl = spec.hl;
  let hit = null;
  for (let iter = 0; iter < 4; iter++) {
    let found = false;
    for (const o of obstacles) {
      if (o.y1 !== undefined && ((car.y || 0) < o.y0 || (car.y || 0) > o.y1)) continue;
      const pad = o.angle ? Math.max(o.w, o.d) : 0;
      if (Math.abs(car.x - (o.x + o.w / 2)) > o.w / 2 + pad + 3) continue;
      if (Math.abs(car.z - (o.z + o.d / 2)) > o.d / 2 + pad + 3) continue;
      const mtv = satCarRect(car.x, car.z, car.h, o, hw, hl);
      if (mtv) {
        car.x += mtv.x;
        car.z += mtv.z;
        found = true;
        if (!hit) hit = { depth: mtv.depth, x: mtv.x, z: mtv.z, o };
      }
    }
    if (!found) break;
  }
  if (hit) {
    const len = Math.hypot(hit.x, hit.z) || 1;
    const into = Math.abs((Math.sin(car.h) * hit.x + Math.cos(car.h) * hit.z) / len);
    const impact = Math.abs(car.v) * into;
    car.v *= into > 0.7 ? 0 : 1 - into * 0.03;
    return { impact, x: hit.x, z: hit.z, o: hit.o, depth: hit.depth };
  }
  return null;
}

export function penetration(car, obstacles) {
  const spec = getVehicle(car.vehicleId);
  let m = 0;
  for (const o of obstacles) {
    const r = satCarRect(car.x, car.z, car.h, o, spec.hw, spec.hl);
    if (r) m = Math.max(m, r.depth);
  }
  return m;
}

export function carInsideBay(car, b) {
  const spec = getVehicle(car.vehicleId);
  const fx = Math.sin(car.h), fz = Math.cos(car.h), sx = -Math.cos(car.h), sz = Math.sin(car.h);
  for (const a of [-1, 1]) {
    for (const c of [-1, 1]) {
      const x = car.x + fx * spec.hl * a + sx * spec.hw * c;
      const z = car.z + fz * spec.hl * a + sz * spec.hw * c;
      if (x < b.x || x > b.x + b.w || z < b.z || z > b.z + b.d) return false;
    }
  }
  return true;
}
