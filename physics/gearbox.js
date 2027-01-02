// Gearbox selector, automatic/CVT/sequential/H-pattern clutch shifting, and launch control.
// Belongs here: transmission state & ratios. Does NOT belong here: map, Three.js, or forces.

import { getVehicle, boxFor } from "../vehicles.js";
import { ALMOST_STOP } from "./engine.js";

export const GEAR_TOPS_KMH = [30, 60, 90, 120, 150];
export const REV_TOP_KMH = 30;
export const REV_TOP = REV_TOP_KMH / 3.6;
export const LAUNCH_RPM = 4000;
export const LAUNCH_TOP = 100 / 3.6; // m/s launch control cutoff

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const moveToward = (v, t, step) => (v < t ? Math.min(t, v + step) : Math.max(t, v - step));

const gearTops = (spec, car) => boxFor(spec, car).tops.map((k) => k / 3.6);
const gearCount = (car) => boxFor(getVehicle(car.vehicleId), car).tops.length;

export function topFor(car, spec) {
  if (car.gear === "R") return REV_TOP;
  const tops = gearTops(spec, car);
  if (car.gear === "D") {
    const t = car.trans || (car.auto ? "auto" : "manual");
    return t === "cvt" ? spec.cvtTopKmh / 3.6 : tops[Math.min(tops.length - 1, Math.max(0, car.gearIdx - 1))];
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
    else if (car.gear === "D") car.gearIdx = Math.min(gearCount(car), Math.max(1, car.gearIdx));
  } else if (car.gear === "D") {
    car.gearIdx = Math.min(gearCount(car), Math.max(1, car.gearIdx));
  }
  if (type !== "clutch") car.stalled = false;
  return true;
}

export function selectHPattern(car, slot, clutchPressed) {
  const isClutchMode = car.trans === "clutch";
  if (car.gear === "P" && !car.brakePedal) return { ok: false, reason: "brake" };
  // Already in this gear: nothing moves, so nothing grinds
  if ((slot === "R" && car.gear === "R") || (car.gear === "D" && Number(slot) === car.gearIdx)) return { ok: true };
  if (slot === "N") {
    car.gear = "N";
    car.gearIdx = 1;
    return { ok: true };
  }
  const noClutch = isClutchMode && !clutchPressed && car.clutch < 0.55;
  if (slot === "R") {
    if (Math.abs(car.v) > ALMOST_STOP) {
      car.grindEvent = 0.45; car.grindTrigger = true;
      return { ok: false, reason: "speed" };
    }
    if (noClutch) { car.grindEvent = 0.45; car.grindTrigger = true; car.jerkEvent = 0.35; }
    car.gear = "R";
    car.gearIdx = 1;
    return { ok: true, ground: noClutch };
  }
  const n = Number(slot);
  if (n >= 1 && n <= gearCount(car)) {
    const spec = getVehicle(car.vehicleId);
    const tops = gearTops(spec, car);
    const maxForGear = tops[n - 1];
    if (noClutch) { car.grindEvent = 0.45; car.grindTrigger = true; car.jerkEvent = 0.35; }
    if (isClutchMode && car.gear === "D" && n < car.gearIdx && Math.abs(car.v) > maxForGear * 1.04) {
      car.gearIdx = n;
      car.rpm = spec.redline + 420;
      car.jerkEvent = Math.min(1, (Math.abs(car.v) - maxForGear) / 10 + 0.35);
      car.v *= Math.max(0.74, maxForGear / Math.max(1, Math.abs(car.v)));
      return { ok: true, overRev: true, ground: noClutch };
    }
    if (!isClutchMode && car.gear === "D" && n < car.gearIdx && Math.abs(car.v) > maxForGear * 1.02) {
      return { ok: false, reason: "overrev" };
    }
    car.gear = "D";
    car.gearIdx = n;
    car.shiftCooldown = 0.16;
    car.shiftBlip = 0.18;
    return { ok: true, ground: noClutch };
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
    const keepIdx = car.gear === "D" ? Math.max(1, Math.min(gearCount(car), car.gearIdx)) : 1;
    car.gear = "D";
    car.trans = "manual";
    car.auto = false;
    car.gearIdx = keepIdx;
    car.shiftCooldown = 0.15;
    return true;
  }
  if (g === "D") {
    const keepIdx = car.gear === "D" ? Math.max(1, Math.min(gearCount(car), car.gearIdx)) : 1;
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
    const noClutch = !clutchPressed && car.clutch < 0.55;
    if (car.gear === "R") { car.gear = "N"; car.gearIdx = 1; return true; } // shifting to N never grinds
    if (noClutch) { car.grindEvent = 0.45; car.grindTrigger = true; car.jerkEvent = 0.35; }
    if (car.gear === "N") { car.gear = "D"; car.gearIdx = 1; return true; }
    if (car.gear === "D" && car.gearIdx < gearCount(car)) {
      car.gearIdx += 1;
      car.shiftCooldown = 0.16;
      car.shiftBlip = 0.18;
      return true;
    }
    return false;
  }
  if (car.trans !== "manual" || car.gear !== "D" || car.gearIdx >= gearCount(car)) return false;
  const tops = gearTops(getVehicle(car.vehicleId), car);
  if (Math.abs(car.v) / tops[car.gearIdx - 1] < 0.2) return false;
  car.gearIdx += 1;
  car.shiftCooldown = 0.2;
  car.shiftBlip = 0.2;
  return true;
}

export function shiftDown(car, clutchPressed = false) {
  if (car.trans === "clutch") {
    if (car.gear === "D" && car.gearIdx > 1) return selectHPattern(car, car.gearIdx - 1, clutchPressed).ok;
    if (car.gear === "D" && car.gearIdx === 1) { car.gear = "N"; car.gearIdx = 1; return true; } // to N: free
    if (car.gear === "N") {
      if (Math.abs(car.v) > ALMOST_STOP) { car.grindEvent = 0.45; car.grindTrigger = true; return false; }
      if (!clutchPressed && car.clutch < 0.55) { car.grindEvent = 0.45; car.grindTrigger = true; car.jerkEvent = 0.35; }
      car.gear = "R"; car.gearIdx = 1; return true;
    }
    return false;
  }
  if (car.trans !== "manual" || car.gear !== "D" || car.gearIdx <= 1) return false;
  const tops = gearTops(getVehicle(car.vehicleId), car);
  if (Math.abs(car.v) > tops[car.gearIdx - 2] * 1.02) return false;
  car.gearIdx -= 1;
  car.shiftCooldown = 0.2;
  car.shiftBlip = 0.2;
  return true;
}

export function stepGearbox(car, input, spec, dt) {
  const tops = gearTops(spec, car);
  const fwd = car.gear === "D", rev = car.gear === "R", neutral = car.gear === "N", park = car.gear === "P";
  const isCvt = car.trans === "cvt";
  const isClutchMode = car.trans === "clutch";
  const engineDead = car.engineOn === false || car.stalled;
  const freeRev = neutral || park;

  const prevClutch = car.clutch || 0;
  const analogTarget = isClutchMode ? (input.clutchAmt != null ? clamp01(input.clutchAmt) : (input.clutch ? 1 : 0)) : 0;
  car.clutch = moveToward(prevClutch, analogTarget, (analogTarget > prevClutch || (isClutchMode && Math.abs(car.v) > 2) ? 10 : isClutchMode ? 0.9 : 2.1) * dt);
  const engage = isClutchMode ? clamp01((0.65 - car.clutch) / (0.65 - 0.35)) : 1;
  const inBiteZone = isClutchMode && car.clutch >= 0.35 && car.clutch <= 0.65;

  let throttle = 0, brake = 0;
  if (fwd || rev) {
    if (input.up) throttle = input.gasAmt ?? 1;
    if (input.down) brake = input.brakeAmt ?? 1;
  } else if (park) {
    if (input.up) throttle = input.gasAmt ?? 1;
    brake = Math.abs(car.v) > 0.05 ? 1 : 0;
  } else {
    if (input.up) throttle = input.gasAmt ?? 1;
    if (input.down) brake = input.brakeAmt ?? 1;
  }
  if (engineDead) throttle = 0;
  if (input.hand) { brake = 0; if (!neutral && !park) throttle = 0; }

  car.gas = moveToward(car.gas, throttle, (throttle ? (freeRev ? 8 : 3.6) : 6) * dt);
  car.brakeAmt = moveToward(car.brakeAmt, brake, (brake ? 3 : 8) * dt);
  throttle = (input.hand && !neutral && !park) || (brake && !neutral) ? 0 : car.gas;

  // Launch control (D only, from a stop)
  car.t += dt;
  const stopped = Math.abs(car.v) < 0.4;
  const hold = fwd && !engineDead && !!input.launch && input.up && input.down && stopped && !car.launchRun;
  if (car.launchRun) {
    if (!input.up || input.down || !fwd) { car.launchRun = false; car.launchEnd = "cut"; }
    else if (Math.abs(car.v) >= LAUNCH_TOP) { car.launchRun = false; car.launchEnd = "100"; }
  }
  if (car.launchHold && !hold && fwd && input.up && !input.down && !car.launchRun && Math.abs(car.v) < 1.2) {
    car.launchRun = true;
    car.launchEnd = "";
  }
  car.launchHold = hold;
  if (hold) {
    throttle = 1;
    car.gas = moveToward(car.gas, 1, 5 * dt);
    brake = 1;
    car.brakeAmt = moveToward(car.brakeAmt, 1, 6 * dt);
  }
  car.launchSlip = car.launchRun ? clamp01(1 - Math.abs(car.v) / (55 / 3.6)) * 0.8 + 0.2 : 0;

  const modeT = car.trans || (car.auto ? "auto" : "manual");
  car.auto = modeT === "auto";
  car.load = moveToward(car.load || 0, throttle, (throttle > (car.load || 0) ? 1.15 : 0.85) * dt);
  car.gasHeld = car.gas > 0.6 ? (car.gasHeld || 0) + dt : 0;
  const rawThr = (fwd || rev) && !engineDead && !input.hand && !brake && input.up ? (input.gasAmt ?? 1) : 0;
  if ((car._prevRawThr || 0) - rawThr > 0.14) car.liftHold = 0.65;
  else car.liftHold = Math.max(0, (car.liftHold || 0) - dt);
  car._prevRawThr = rawThr;

  const maxGear = tops.length;
  if (car.gearIdx > maxGear) car.gearIdx = maxGear;
  if (fwd && !isCvt && !isClutchMode && car.shiftCooldown <= 0) {
    const v = Math.abs(car.v);
    const i = car.gearIdx;
    const ratio = v / tops[i - 1];
    const slopeUp = (car.grade || 0) > 0.04, slopeDown = (car.grade || 0) < -0.04;
    const upFrac = Math.min(slopeUp ? 0.87 : 0.85, 0.21 + 0.64 * Math.pow(car.load, 1.3) + (slopeUp ? 0.18 * car.load : 0));
    const upAt = car.launchRun ? 0.88 : upFrac;
    const lower = i > 1 ? v / tops[i - 2] : 1;
    const kick = throttle > 0.82 && ratio < 0.68 && lower < 0.82;
    // Engine braking only when off the gas; with any throttle, shifts follow the pedal
    const engineBrake = slopeDown && throttle < 0.05;
    const downAt = brake || engineBrake ? 0.46 : 0.28;
    const upMin = downAt + 0.10;
    let step = 0;
    const self = modeT === "auto" || car.launchRun;
    // Part-throttle kickdown with hysteresis band so it never hunts between two gears
    const more = throttle > 0.58 && lower < Math.min(0.68, upFrac - 0.24);
    if (i > 1 && ((self && (kick || more)) || lower < (modeT === "auto" ? downAt : 0.24))) step = -1;
    else if (self && i < maxGear && ratio > Math.max(upAt, upMin) && !brake && !(engineBrake && ratio < 0.9) && (car.liftHold <= 0 || ratio > 0.94)) step = 1;
    if (step) {
      car.gearIdx += step;
      car.shiftCooldown = car.launchRun ? 0.18 : step > 0 ? 0.65 : 0.50;
      car.shiftBlip = car.launchRun ? 0.08 : 0.22;
      if (kick) car.load = Math.max(car.load, 0.85);
    }
  }

  if (fwd && isCvt) {
    const v = Math.abs(car.v);
    car.gearIdx = clamp(Math.floor(v / (30 / 3.6)) + 1, 1, tops.length);
    car.shiftBlip = 0;
    const speed01 = clamp01(v / (150 / 3.6));
    const hillBias = clamp((car.grade || 0) * 6, -0.35, 0.7);
    const targetRatio = clamp(3.1 - speed01 * 2.15 + throttle * 0.75 + hillBias + (brake ? 0.35 : 0), 0.58, 3.4);
    car.cvtRatio = (car.cvtRatio || 2.6) + (targetRatio - (car.cvtRatio || 2.6)) * (1 - Math.exp(-dt * 2.8));
  }

  const top = topFor(car, spec);
  const ratio = top > 0 ? clamp01(Math.abs(car.v) / top) : 0;
  return { fwd, rev, neutral, park, top, ratio, isCvt, isClutchMode, engage, inBiteZone, hold, throttle, brake };
}
