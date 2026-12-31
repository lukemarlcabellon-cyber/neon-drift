// Gearbox selector, automatic/CVT/sequential/H-pattern clutch shifting, and launch control.
// Belongs here: transmission state & ratios. Does NOT belong here: map, Three.js, or forces.

import { getVehicle } from "../vehicles.js";
import { ALMOST_STOP } from "./engine.js";

export const GEAR_TOPS_KMH = [30, 60, 90, 120, 150];
export const REV_TOP_KMH = 30;
export const REV_TOP = REV_TOP_KMH / 3.6;
export const LAUNCH_RPM = 4000;
export const LAUNCH_TOP = 100 / 3.6; // m/s launch control cutoff

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const moveToward = (v, t, step) => (v < t ? Math.min(t, v + step) : Math.max(t, v - step));

const gearTops = (spec) => spec.gearTopsKmh.map((k) => k / 3.6);

export function topFor(car, spec) {
  if (car.gear === "R") return REV_TOP;
  const tops = gearTops(spec);
  if (car.gear === "D") {
    const t = car.trans || (car.auto ? "auto" : "manual");
    return t === "cvt" ? tops[5] : tops[Math.min(5, Math.max(0, car.gearIdx - 1))];
  }
  return 0;
}

export function setGearboxType(car, type) {
  if (type !== "auto" && type !== "cvt" && type !== "clutch") return false;
  car.baseTrans = type;
  car.trans = type;
  car.auto = type === "auto";
  if (type === "cvt") {
    car.cvtRatio = Math.max(0.58, Math.min(3.4, 3.1 - (Math.abs(car.v) / (150 / 3.6)) * 2.15));
  } else if (type === "clutch") {
    if (car.gear === "P") { car.gear = "N"; car.gearIdx = 1; }
    else if (car.gear === "D") car.gearIdx = Math.min(6, Math.max(1, car.gearIdx));
  } else if (car.gear === "D") {
    car.gearIdx = Math.min(6, Math.max(1, car.gearIdx));
  }
  if (type !== "clutch") car.stalled = false;
  return true;
}

export function selectHPattern(car, slot, clutchPressed) {
  const isClutchMode = car.trans === "clutch";
  if (car.gear === "P" && !car.brakePedal) return { ok: false, reason: "brake" };
  if (isClutchMode && !clutchPressed && car.clutch < 0.55) {
    car.grindEvent = 0.35;
    return { ok: false, reason: "grind" };
  }
  if (slot === "R") {
    if (Math.abs(car.v) > ALMOST_STOP) {
      car.grindEvent = 0.35;
      return { ok: false, reason: "speed" };
    }
    car.gear = "R";
    car.gearIdx = 1;
    return { ok: true };
  }
  if (slot === "N") {
    car.gear = "N";
    car.gearIdx = 1;
    return { ok: true };
  }
  const n = Number(slot);
  if (n >= 1 && n <= 6) {
    const spec = getVehicle(car.vehicleId);
    const tops = gearTops(spec);
    const maxForGear = tops[n - 1];
    if (isClutchMode && car.gear === "D" && n < car.gearIdx && Math.abs(car.v) > maxForGear * 1.04) {
      car.gearIdx = n;
      car.rpm = spec.redline + 420;
      car.jerkEvent = Math.min(1, (Math.abs(car.v) - maxForGear) / 10 + 0.35);
      car.v *= Math.max(0.74, maxForGear / Math.max(1, Math.abs(car.v)));
      return { ok: true, overRev: true };
    }
    if (!isClutchMode && car.gear === "D" && n < car.gearIdx && Math.abs(car.v) > maxForGear * 1.02) {
      return { ok: false, reason: "overrev" };
    }
    car.gear = "D";
    car.gearIdx = n;
    car.shiftCooldown = 0.16;
    car.shiftBlip = 0.18;
    return { ok: true };
  }
  return { ok: false, reason: "invalid" };
}

export function setGear(car, g) {
  if (g !== "P" && g !== "R" && g !== "N" && g !== "D" && g !== "M") return false;
  if (!car.baseTrans) car.baseTrans = (car.trans === "cvt" || car.trans === "clutch") ? car.trans : "auto";
  const curSlot = car.gear === "D" && car.trans === "manual" ? "M" : car.gear;
  if (g === curSlot) return true;
  if (car.gear === "P" && !car.brakePedal) return false;
  if ((g === "P" || g === "R") && Math.abs(car.v) > ALMOST_STOP) return false;
  if (g === "M") {
    if (car.baseTrans === "clutch") return false;
    const keepIdx = car.gear === "D" ? Math.max(1, Math.min(6, car.gearIdx)) : 1;
    car.gear = "D";
    car.trans = "manual";
    car.auto = false;
    car.gearIdx = keepIdx;
    car.shiftCooldown = 0.15;
    return true;
  }
  if (g === "D") {
    const keepIdx = car.gear === "D" ? Math.max(1, Math.min(6, car.gearIdx)) : 1;
    car.gear = "D";
    car.trans = car.baseTrans;
    car.auto = car.trans === "auto";
    car.gearIdx = keepIdx;
    car.shiftCooldown = 0.15;
    return true;
  }
  car.gear = g;
  car.gearIdx = 1;
  car.shiftCooldown = 0.25;
  return true;
}

export function gearLabel(car) {
  const t = car.trans || (car.auto ? "auto" : "manual");
  if (car.gear === "D") return (t === "manual" || t === "clutch") ? String(car.gearIdx) : "D";
  return car.gear;
}

export function shiftUp(car, clutchPressed = false) {
  if (car.trans === "clutch") {
    if (!clutchPressed && car.clutch < 0.55) { car.grindEvent = 0.35; return false; }
    if (car.gear === "R") { car.gear = "N"; car.gearIdx = 1; return true; }
    if (car.gear === "N") { car.gear = "D"; car.gearIdx = 1; return true; }
    if (car.gear === "D" && car.gearIdx < 6) {
      car.gearIdx += 1;
      car.shiftCooldown = 0.16;
      car.shiftBlip = 0.18;
      return true;
    }
    return false;
  }
  if (car.trans !== "manual" || car.gear !== "D" || car.gearIdx >= 6) return false;
  const tops = gearTops(getVehicle(car.vehicleId));
  if (Math.abs(car.v) / tops[car.gearIdx - 1] < 0.2) return false;
  car.gearIdx += 1;
  car.shiftCooldown = 0.2;
  car.shiftBlip = 0.2;
  return true;
}

export function shiftDown(car, clutchPressed = false) {
  if (car.trans === "clutch") {
    if (!clutchPressed && car.clutch < 0.55) { car.grindEvent = 0.35; return false; }
    if (car.gear === "D" && car.gearIdx > 1) return selectHPattern(car, car.gearIdx - 1, true).ok;
    if (car.gear === "D" && car.gearIdx === 1) { car.gear = "N"; car.gearIdx = 1; return true; }
    if (car.gear === "N") {
      if (Math.abs(car.v) > ALMOST_STOP) { car.grindEvent = 0.35; return false; }
      car.gear = "R"; car.gearIdx = 1; return true;
    }
    return false;
  }
  if (car.trans !== "manual" || car.gear !== "D" || car.gearIdx <= 1) return false;
  const tops = gearTops(getVehicle(car.vehicleId));
  if (Math.abs(car.v) > tops[car.gearIdx - 2] * 1.02) return false;
  car.gearIdx -= 1;
  car.shiftCooldown = 0.2;
  car.shiftBlip = 0.2;
  return true;
}

export function stepGearbox(car, input, spec, dt) {
  const tops = gearTops(spec);
  const fwd = car.gear === "D", rev = car.gear === "R", neutral = car.gear === "N", park = car.gear === "P";
  const isCvt = car.trans === "cvt";
  const isClutchMode = car.trans === "clutch";
  const engineDead = car.engineOn === false || car.stalled;
  const freeRev = neutral || park;

  let throttle = 0, brake = 0;
  if (fwd) {
    if (input.up) throttle = input.gasAmt ?? 1;
    if (input.down) brake = input.brakeAmt ?? 1;
  } else if (rev) {
    if (input.down) throttle = input.brakeAmt ?? 1;
    if (input.up) brake = input.gasAmt ?? 1;
  } else if (park) {
    if (input.up) throttle = input.gasAmt ?? 1;
    if (input.down) brake = input.brakeAmt ?? 1;
  } else {
    if (input.up) throttle = input.gasAmt ?? 1;
    if (input.down) brake = input.brakeAmt ?? 1;
  }
  if (engineDead) throttle = 0;
  if (input.hand) { brake = 0; if (!neutral && !park) throttle = 0; }

  car.gas = moveToward(car.gas, throttle, (throttle ? (freeRev ? 8 : 3.6) : 6) * dt);
  car.brakeAmt = moveToward(car.brakeAmt, brake, (brake ? 8 : 10) * dt);
  throttle = (input.hand && !neutral && !park) || (brake && !neutral) ? 0 : car.gas;

  const clutchTarget = isClutchMode ? (input.clutchAmt ?? (input.clutch ? 1 : 0)) : 0;
  car.clutch = isClutchMode ? moveToward(car.clutch || 0, clutchTarget, (clutchTarget > (car.clutch || 0) ? 14 : 9) * dt) : 0;
  const engage = isClutchMode ? clamp01(1 - (car.clutch - 0.15) / 0.6) : 1;
  const inBiteZone = isClutchMode && engage > 0.1 && engage < 0.72;

  const wantHold = !!input.launch && fwd && !engineDead && Math.abs(car.v) < 0.8 && input.down && input.up;
  const hold = wantHold || (car.launchHold && fwd && !engineDead && Math.abs(car.v) < 1.2 && input.down);
  if (hold) {
    throttle = 1;
    car.gas = moveToward(car.gas, 1, 5 * dt);
    car.launchHold = true;
    car.launchRun = false;
  } else if (car.launchHold) {
    car.launchHold = false;
    if (fwd && !engineDead && input.up) { car.launchRun = true; car.t = 0; }
  }
  if (car.launchRun) {
    car.t += dt;
    if (!fwd || engineDead || !input.up || Math.abs(car.v) >= LAUNCH_TOP) {
      car.launchEnd = (!fwd || !input.up) ? "aborted" : "done";
      car.launchRun = false;
    }
  } else if (!hold && car.t > 0 && !fwd) {
    car.t = 0;
  }
  car.launchSlip = car.launchRun ? clamp01(1 - Math.abs(car.v) / 8) * 0.65 : 0;

  car.load = moveToward(car.load || 0, throttle, (throttle > (car.load || 0) ? 1.15 : 0.85) * dt);
  car.gasHeld = car.gas > 0.6 ? (car.gasHeld || 0) + dt : 0;
  if (fwd && car.auto && car.shiftCooldown === 0 && !hold) {
    const curTop = tops[car.gearIdx - 1];
    const ratio = clamp01(Math.abs(car.v) / curTop);
    const upAt = clamp(0.62 + car.load * 0.32, 0.62, 0.94);
    const lower = car.gearIdx > 1 ? Math.abs(car.v) / tops[car.gearIdx - 2] : 1;
    const kick = throttle > 0.82 && ratio < 0.68 && lower < 0.84;
    if (car.gearIdx < 6 && ratio > upAt && (car.gasHeld > 0.3 || ratio > 0.9)) {
      car.gearIdx += 1;
      car.shiftCooldown = 0.48;
      car.shiftBlip = 0.2;
    } else if (car.gearIdx > 1 && (kick || (lower < 0.62 && throttle < 0.28) || lower < 0.46)) {
      car.gearIdx -= 1;
      car.shiftCooldown = 0.52;
      car.shiftBlip = 0.16;
    }
  }

  if (fwd && isCvt) {
    const speed01 = clamp01(Math.abs(car.v) / tops[5]);
    const hillBias = clamp((car.grade || 0) * 1.4, -0.15, 0.35);
    const targetRatio = clamp(3.1 - speed01 * 2.15 + throttle * 0.75 + hillBias + (brake ? 0.35 : 0), 0.58, 3.4);
    car.cvtRatio = (car.cvtRatio || 2.6) + (targetRatio - (car.cvtRatio || 2.6)) * (1 - Math.exp(-dt * 4.2));
  }

  const top = topFor(car, spec);
  const ratio = top > 0 ? clamp01(Math.abs(car.v) / top) : 0;
  return { fwd, rev, neutral, park, top, ratio, isCvt, isClutchMode, engage, inBiteZone, hold, throttle, brake };
}
