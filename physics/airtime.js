// Crest takeoff, ballistic airtime, and landing impact using shared GRAVITY.
// Belongs here: vertical flight & pitch tilt. Does NOT belong here: map coordinates or Three.js.

import { GRAVITY } from "./forces.js";

const TAKEOFF_SPEED = 10;   // m/s minimum speed to leave a crest
const LOOKAHEAD_S = 0.20;   // s ahead to check road drop-off
const CLEARANCE_M = 0.02;   // m clearance needed to trigger takeoff
const LAND_COOLDOWN = 0.30; // s settle before next takeoff

export function stepAirtime(car, surface, heightAheadFn, dt) {
  const vx = car.v * Math.sin(car.h);
  const vz = car.v * Math.cos(car.h);
  const climb = vx * surface.slopeX + vz * surface.slopeZ;
  const gradeSlope = surface.slopeX * Math.sin(car.h) + surface.slopeZ * Math.cos(car.h);

  car.wait = Math.max(0, (car.wait || 0) - dt);
  let air = car.air;
  let landed = 0;
  const falling = (car.climb || 0) - climb > 1.5 * dt;

  if (!air && surface.canJump && !car.wait && falling && Math.abs(car.v) > TAKEOFF_SPEED) {
    const aheadY = surface.y + (car.climb || 0) * LOOKAHEAD_S - 0.5 * GRAVITY * LOOKAHEAD_S * LOOKAHEAD_S;
    const roadAhead = heightAheadFn(car.x + vx * LOOKAHEAD_S, car.z + vz * LOOKAHEAD_S, surface.y);
    if (aheadY - roadAhead > CLEARANCE_M) {
      air = car.air = { y: surface.y, vy: Math.max(0, car.climb || climb || 0), t: 0 };
    }
  }

  if (air) {
    air.y += air.vy * dt - 0.5 * GRAVITY * dt * dt;
    air.vy -= GRAVITY * dt;
    air.t += dt;
    if (air.t > 0.05 && air.y <= surface.y && air.vy < climb) {
      landed = climb - air.vy;
      car.air = null;
      car.wait = LAND_COOLDOWN;
    } else {
      air.y = Math.max(air.y, surface.y);
    }
  }

  car.climb = climb;
  const ease = 1 - Math.exp(-dt * (car.air ? 2.2 : 14));
  car.tilt = (car.tilt ?? gradeSlope) + (gradeSlope - (car.tilt ?? gradeSlope)) * ease;
  return landed;
}
