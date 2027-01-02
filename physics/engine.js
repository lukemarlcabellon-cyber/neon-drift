// Engine ignition, torque curve, RPM response, and clutch-stall logic.
// Belongs here: engine state & RPM math. Does NOT belong here: map, Three.js, or wheel forces.

export const IDLE_RPM = 800;          // default idle (rpm)
export const REDLINE = 6500;          // default redline (rpm)
export const ALMOST_STOP = 1.5 / 3.6; // m/s threshold for P/R shift and ignition stop
const CRANK_TIME = 1.0;               // s starter motor crank duration
const FLARE_TIME = 0.55;              // s startup RPM flare duration
const CLUTCH_BITE_MIN = 0.55;         // clutch pedal threshold to start in gear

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
  }
  if ((car.flareTimer || 0) > 0) {
    car.flareTimer = Math.max(0, car.flareTimer - dt);
  }

  // Clutch stall & anti-stall
  const engineDead = car.engineOn === false || car.stalled;
  if (isClutchMode && !engineDead && (fwd || rev) && (car.cranking || 0) <= 0) {
    const lowSpeed = Math.abs(car.v) < 2.2;
    const prevClutch = car._prevClutch ?? 0;
    const clutchDropRate = (prevClutch - car.clutch) / Math.max(dt, 1e-4);
    const analogTarget = input.clutchAmt ?? (input.clutch ? 1 : 0);

    if (inBiteZone && lowSpeed && throttle < 0.14) {
      car.shudder = clamp01((car.shudder || 0) + dt * 4.5);
    } else {
      car.shudder = Math.max(0, (car.shudder || 0) - dt * 5.0);
    }
    if (!car.dumped && lowSpeed && throttle > 0.5 && clutchDropRate > 1.15 && engage > 0.35 && car.rpm > spec.idleRpm + 750) {
      car.dumped = true;
      car.jerkEvent = 0.7;
    }
    if (car.clutch > 0.55) car.dumped = false;

    const stopped = Math.abs(car.v) < 1.2;
    const dumping = stopped && ((clutchDropRate > 1.5 && analogTarget < 0.2 && engage > 0.65 && throttle < 0.12) ||
      (car.clutch < 0.22 && Math.abs(car.v) < 0.6 && throttle < 0.08 && !input.up));
    if (dumping) {
      car.stalled = true;
      car.shudder = 0;
      car.ignEvent = "stall";
    }
  } else {
    car.shudder = Math.max(0, (car.shudder || 0) - dt * 5.0);
  }
  car._prevClutch = car.clutch;

  // Lugging: road speed too low for the gear. Smooth speeds per gear (km/h) and the gas each needs to pull away
  const running = isClutchMode && car.engineOn !== false && !car.stalled && (car.cranking || 0) <= 0;
  const n = car.gearIdx || 1, smooth = [0, 10, 25, 35, 50, 60][n - 1] / 3.6, speed = Math.abs(car.v);
  car.labour = running && fwd && engage > 0 && speed < smooth ? engage * (1 - speed / smooth) : 0;
  const pedal = input.clutchAmt ?? (input.clutch ? 1 : 0);
  const tooLittle = throttle < [0, 0.2, 0.35, 0.6, 0.75, 0.85][n - 1];
  if (pedal > 0.6) car.pedalAt = car.t; // when the pedal was last held down
  if (pedal >= 0.15) car.quickOff = false;
  else if (!car.quickOff && car.t - (car.pedalAt ?? -9) < 0.8) car.quickOff = true;
  const dumped = n >= 3 && car.quickOff && speed < smooth * 0.4; // let go instead of easing out
  const failing = car.labour > 0 && speed < smooth * 0.7 && engage > 0.45 && (tooLittle || dumped);
  car.lug = failing ? (car.lug || 0) + dt : 0;
  if (car.lug > 0.35 && !car.antiStall) { car.stalled = true; car.ignEvent = "stall"; car.labour = car.lug = 0; }
  const bite = running && (fwd || rev) && inBiteZone && speed < 3 ? 0.18 : 0;
  const shakeTo = car.stalled ? 0 : Math.max(bite, Math.min(1, car.labour * 1.4));
  car.lugShake = (car.lugShake || 0) + Math.max(-3 * dt, Math.min(3 * dt, shakeTo - (car.lugShake || 0)));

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
    const vMax = spec.gearTopsKmh[5] / 3.6;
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
  if (car.labour > 0 || (car.lugShake > 0 && inBiteZone)) { // revs sag and run rough
    rpmTarget = Math.max(450, rpmTarget * (1 - 0.3 * car.labour) + Math.sin(car.t * 31) * 170 * car.lugShake);
  }
  if (isClutchMode && !freeRev) kRpm = 6.5 + engage * 9.0; // tyres spin engine when clutch connects
  else if (isCvt && !freeRev) kRpm = rising ? 2.8 : 3.2;
  else if (car.auto && car.shiftBlip > 0 && !freeRev) kRpm = Math.min(kRpm, 4.2); // smooth RPM glide during auto shifts

  if (deadNow) {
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
    if (throttle > 0 && car.rpm > vRed - 40) { car.rpm = vRed - 260; car.revRate = 0; }
  } else {
    car.revRate = 0;
    car.rpm += (rpmTarget - car.rpm) * (1 - Math.exp(-dt * kRpm));
  }
  car.throttle = throttle;
}
