// Engine ignition, torque curve, RPM response, and clutch-stall logic.
// Belongs here: engine state & RPM math. Does NOT belong here: map, Three.js, or wheel forces.

import { boxFor } from "../vehicles.js";

export const IDLE_RPM = 800;          // default idle (rpm)
export const REDLINE = 6500;          // default redline (rpm)
export const ALMOST_STOP = 1.5 / 3.6; // m/s threshold for P/R shift and ignition stop
const CRANK_TIME = 0.65;              // s starter motor crank duration
const FLARE_TIME = 0.38;              // s startup RPM flare duration
const CLUTCH_BITE_MIN = 0.55;         // clutch pedal threshold to start in gear
// Gas needed to pull away from a stop, per gear. 1st/2nd: only for a quick release. 3rd/4th: slow release only.
const PULL_GAS = [0.08, 0.08, 0.45, 0.8, Infinity, Infinity];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function canStartEngine(car, clutchPressed = false) {
  if (car.gear === "P" || car.gear === "N") return true;
  if (car.baseTrans === "clutch" || car.trans === "clutch") {
    return car.gear === "N" || !!clutchPressed || (car.clutch || 0) >= CLUTCH_BITE_MIN;
  }
  return false;
}

export function startEngine(car, clutchPressed = false) {
  if (car.engineOn && !car.stalled) return { ok: false, reason: "running" };
  if (car.cranking > 0) return { ok: false, reason: "cranking" };
  if (!canStartEngine(car, clutchPressed)) return { ok: false, reason: "gear" };
  car.engineOn = true;
  car.stalled = false;
  car.cranking = CRANK_TIME;
  car.flareTimer = FLARE_TIME;
  car.revRate = 0;
  car.ignEvent = "start";
  return { ok: true };
}

export function stopEngine(car, force = false) {
  if (!car.engineOn) return { ok: false, reason: "off" };
  if (!force && Math.abs(car.v) > ALMOST_STOP) return { ok: false, reason: "moving" };
  car.engineOn = false;
  car.cranking = 0;
  car.flareTimer = 0;
  car.launchRun = false;
  car.launchHold = false;
  car.ignEvent = "stop";
  return { ok: true };
}

export function restartEngine(car, clutchPressed = false) {
  return startEngine(car, clutchPressed).ok;
}

export function torqueCurve(rpm, spec) {
  const t = clamp((rpm - spec.idleRpm) / (spec.redline - spec.idleRpm), 0, 1);
  if (spec.fuel === "diesel") {
    return 0.72 + 0.42 * Math.sin(Math.PI * Math.pow(t, 0.58));
  }
  if (spec.vtec) {
    const vtecBoost = t > 0.68 ? (t - 0.68) * 0.42 : 0;
    return 0.62 + 0.38 * Math.sin(Math.PI * t) + vtecBoost;
  }
  return 0.64 + 0.36 * Math.sin(Math.PI * t);
}

export function stepEngine(car, input, spec, gearState, dt) {
  const { fwd, rev, neutral, park, top, ratio, isCvt, isClutchMode, engage, inBiteZone, hold, throttle } = gearState;
  const vIdle = spec.idleRpm;
  const vRed = spec.redline;
  const vSpan = vRed - vIdle;

  if ((car.cranking || 0) > 0) {
    car.cranking = Math.max(0, car.cranking - dt);
    if (car.cranking === 0) {
      car.rpm = Math.max(car.rpm, spec.fuel === "diesel" ? 1150 : 1500);
    }
  } else if ((car.flareTimer || 0) > 0) {
    car.flareTimer = Math.max(0, car.flareTimer - dt);
  }

  // Release detection: letting go of the pedal gives no gas support in 3rd and up
  const pedal = input.clutchAmt ?? (input.clutch ? 1 : 0);
  if (pedal > 0.6) car.pedalAt = car.t;
  if (pedal >= 0.15) car.quickOff = false;
  else if (!car.quickOff && car.t - (car.pedalAt ?? -9) < 0.8) car.quickOff = true;
  car.shudder = 0;
  car.labour = 0;
  car.bog = false; // true while the engine cannot pull this gear: forces.js gives no help

  const deadNow = car.engineOn === false || car.stalled;
  const freeRev = neutral || park || !!car.air || (isClutchMode && engage < 0.18);
  let rpmTarget = vIdle;
  if ((car.cranking || 0) > 0) {
    rpmTarget = 290 + Math.sin(car.t * 36) * 55;
  } else if ((car.flareTimer || 0) > 0 && throttle < 0.05) {
    const f = car.flareTimer / FLARE_TIME;
    rpmTarget = vIdle + (spec.fuel === "diesel" ? 420 : 760) * f;
  } else if (inBiteZone && (fwd || rev) && throttle < 0.14 && Math.abs(car.v) < 2.2) {
    rpmTarget = Math.max(420, vIdle - 280 + Math.sin(car.t * 34) * 140);
  } else if (freeRev) {
    rpmTarget = vIdle + throttle * vSpan;
  } else if (isCvt) {
    const v = Math.abs(car.v);
    const vMax = spec.cvtTopKmh / 3.6;
    const speed01 = clamp01((v - 1.75) / Math.max(1, vMax - 1.75));
    const hillAdd = Math.max(0, (car.grade || 0)) * vSpan * 0.7;
    if (throttle > 0.05) {
      const demand = Math.pow(car.load || 0, 1.5);
      const flare = clamp01(v / 9);
      const hold = 0.08 + 0.58 * demand;
      const creepUp = (0.04 + 0.1 * demand) * speed01;
      rpmTarget = vIdle + vSpan * (hold * (0.45 + 0.55 * flare) + creepUp) + hillAdd;
      car.coastRpm = 0;
    } else if (v < 1.8) {
      rpmTarget = vIdle;
      car.coastRpm = 0;
    } else {
      if (!car.coastRpm) {
        car.coastRpm = Math.max(vIdle, car.rpm * 0.92);
        car.coastV = v;
      }
      const roll = clamp((v - 1.75) / Math.max(1, car.coastV - 1.75), 0, 1.0);
      rpmTarget = Math.max(vIdle, vIdle + (car.coastRpm - vIdle) * roll);
    }
  } else {
    const rev01 = clamp((Math.abs(car.v) - 1.75) / Math.max(0.5, top - 1.75), 0, 1);
    rpmTarget = vIdle + rev01 * vSpan;
    if (car.auto && throttle > 0) { // torque converter: revs follow the pedal at every speed
      const give = Math.max(0.3, 1 - Math.abs(car.v) / 35);
      rpmTarget = Math.max(rpmTarget + vSpan * 0.08 * throttle, vIdle + vSpan * 0.34 * throttle * give);
    }
    if (throttle > 0 && ratio < 1) {
      const slipFrac = car.gearIdx === 1 ? (0.06 + 0.10 * throttle) : (0.03 + 0.05 * throttle);
      rpmTarget = Math.max(rpmTarget, vIdle + (1 - ratio) * vSpan * slipFrac);
    }
  }

  if (hold) rpmTarget = spec.launchRpm + Math.sin(car.t * 30) * 50;
  const rpmFloor = (inBiteZone && (fwd || rev) && throttle < 0.14 && Math.abs(car.v) < 2.2) ? 420 : vIdle;
  rpmTarget = deadNow ? 0 : (car.cranking || 0) > 0 ? rpmTarget : clamp(rpmTarget, rpmFloor, vRed + 70);
  if (throttle > 0 && !hold && rpmTarget > vRed - 110) {
    rpmTarget = vRed - 280 + 520 * (0.5 + 0.5 * Math.sin(car.t * (spec.fuel === "diesel" ? 18 : 28)));
  }

  const rising = rpmTarget > car.rpm;
  let kRpm = spec.fuel === "diesel" ? (rising ? 3.2 : freeRev ? 2.1 : 5.4) : (rising ? 3.8 : freeRev ? 2.5 : 6.5);
  if (isClutchMode && !freeRev) kRpm = 6.5 + engage * 9.0; // tyres spin engine when clutch connects
  else if (isCvt && !freeRev) kRpm = rising ? 2.8 : 3.2;
  else if (car.auto && car.shiftBlip > 0 && !freeRev) kRpm = Math.min(kRpm, 4.2); // smooth RPM glide during auto shifts

  // Clutch car in gear: RPM blends from the free engine to the wheel speed as the clutch engages
  const idle = spec.idleRpm || 800;
  const geared = isClutchMode && !deadNow && (fwd || rev) && !hold && !car.air && (car.cranking || 0) <= 0 && engage > 0.02; // clutch fully down: engine runs free
  const limit = spec.limiterRpm || vRed;
  if (geared) {
    const i = fwd ? (car.gearIdx || 1) - 1 : 0;
    const wheel = (Math.abs(car.v) / (boxFor(spec, car).tops[i] / 3.6)) * vRed;
    const free = idle + throttle * vSpan * 0.5;
    const short = Math.max(0, 1 - wheel / idle); // how far the road speed is below idle
    const support = car.quickOff && i >= 2 ? 0 : [1, 0.8, 0.5, 0.15, 0.1, 0.08][i];
    let drive = short > 0 ? idle + short * ((free - idle) * support - idle * [0.2, 0.55, 0.8, 1, 1.1, 1.2][i]) : wheel;
    // Not rolling fast enough for this gear: either it pulls away (never stalls) or it bogs down (stalls)
    if (short > 0.4) {
      const needGas = (car.quickOff || i >= 2) && throttle < PULL_GAS[i];
      const dumped = car.quickOff && i >= 2;
      car.bog = !car.antiStall && (needGas || dumped);
      if (!car.bog && !dumped && i >= 2 && throttle >= PULL_GAS[i]) drive = Math.max(drive, idle * 0.75);
    }
    // Braked to a near stop with the clutch engaged: the wheels hold the engine and it stalls, even in 1st
    const held = (input.down || input.hand) && short > 0.4;
    let target = clamp(free * (1 - engage) + (held || car.bog ? wheel : drive) * engage, 0, limit);
    if (throttle > 0 && target >= limit - 40) target = Math.sin(car.t * 55) > 0 ? limit : limit - 300; // limiter bounce
    car.labour = engage * short * (1 - support);
    car.revRate = 0;
    car.rpm += (target - car.rpm) * (1 - Math.exp(-dt * 9));
    if (Math.abs(target - car.rpm) < 6 || target === limit) car.rpm = target;
    car.lug = car.rpm < 500 && engage > 0.5 ? (car.lug || 0) + dt : 0;
    if (car.lug > 0.25 && !car.antiStall) { car.stalled = true; car.ignEvent = "stall"; car.lug = 0; }
  } else if (deadNow) {
    car.revRate = 0;
    car.rpm += (0 - car.rpm) * (1 - Math.exp(-dt * 7.5));
    if (car.rpm < 15) car.rpm = 0;
  } else if ((car.cranking || 0) > 0) {
    car.revRate = 0;
    car.rpm += (rpmTarget - car.rpm) * (1 - Math.exp(-dt * 12));
  } else if (freeRev) {
    let want;
    const revSpeed = spec.fuel === "diesel" ? 7200 : 11000;
    if (throttle > 0) want = revSpeed * throttle * (0.55 + 0.45 * torqueCurve(car.rpm, spec));
    else if (car.rpm > vIdle + 250) want = -(2200 + 3000 * clamp01((car.rpm - vIdle) / vSpan));
    else want = (vIdle - car.rpm) * 7;
    car.revRate += (want - car.revRate) * (1 - Math.exp(-dt * 14));
    car.rpm = Math.max(vIdle - 80, car.rpm + car.revRate * dt);
    const cut = isClutchMode ? limit : vRed - 40;
    if (throttle > 0 && car.rpm > cut) { car.rpm = cut - (isClutchMode ? 300 : 220); car.revRate = 0; }
  } else {
    car.revRate = 0;
    car.rpm += (rpmTarget - car.rpm) * (1 - Math.exp(-dt * kRpm));
  }
  if (!geared) car.lug = 0; // clutch down or neutral: forget the last near-stall
  // Shake only while RPM is below idle: stronger the further below, gone within 0.25 s at idle
  const deficit = geared && !car.stalled && engage > 0.05 ? clamp01((idle - 5 - car.rpm) / (idle - 450)) : 0;
  const now = car.lugShake || 0;
  car.lugShake = deficit > now ? Math.min(deficit, now + 6 * dt) : Math.max(deficit, now - 4 * dt);
  car.throttle = throttle;
}
