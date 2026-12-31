// NEON DRIFT — simulation core. No DOM, no rendering.
// Units: meters, seconds, radians. Heading h: forward = (sin h, 0, cos h); +Z is "south" on the map.

import { G, garageWalls, inGarage, garageSurface } from "./garage.js";
import { getVehicle } from "./vehicles.js";

export const CAR = { hw: 0.95, hl: 2.15, wheelbase: 2.7, maxSteer: 0.6 };
export const IDLE_RPM = 800;
export const REDLINE = 6500;
export const GEAR_TOPS_KMH = [30, 60, 90, 120, 150];
export const GEAR_TOPS = GEAR_TOPS_KMH.map((k) => k / 3.6);
export const LAUNCH_RPM = 4000;
export const LAUNCH_TOP = 100 / 3.6; // launch control ends at 100 km/h
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const REV_TOP_KMH = 30;
export const REV_TOP = REV_TOP_KMH / 3.6;
export const ALMOST_STOP = 1.5 / 3.6; // P and R are accepted only below this speed

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const moveToward = (v, t, step) => (v < t ? Math.min(t, v + step) : Math.max(t, v - step));

// Handling. Steering is sharp up to PARK_SPEED; above it the car understeers.
export const PARK_SPEED = 20 / 3.6;
export const TYRE_GRIP = 9.2;   // sideways grip when coasting (m/s^2)
export const GRIP_ON_GAS = 7.4; // drive force uses some of the grip
export const GRIP_BRAKING = 10.2; // weight on the front tyres
const UNDERSTEER_SPEED = 14;    // smaller = runs wide sooner (m/s)

// ---------- Car state ----------
export function makeCar() {
  return {
    x: 0, z: 0, h: 0, v: 0, steer: 0,
    gear: "D", gearIdx: 1, rpm: IDLE_RPM, revRate: 0, auto: true, trans: "auto", baseTrans: "auto", cvtRatio: 2.6, vehicleId: "civic",
    drivetrain: "fwd", weightShift: 0, wheelSpin: 0, oversteer: 0,
    engineOn: true, cranking: 0, flareTimer: 0, ignEvent: "",
    clutch: 0, shudder: 0, stalled: false, antiStall: false, grindEvent: 0, jerkEvent: 0,
    shiftCooldown: 0, throttle: 0, shiftBlip: 0, gas: 0, brakeAmt: 0, grip: TYRE_GRIP, slip: 0,
    t: 0, launchRun: false, launchHold: false, launchEnd: "", launchSlip: 0,
  };
}

export function placeCar(car, p) {
  car.x = p.x;
  car.z = p.z;
  car.h = p.h;
  car.v = 0;
  car.air = null;
  car.climb = 0;
  car.tilt = undefined;
  car.wait = 0;
  car.y = p.y || 0;
  car.steer = 0;
  car.gear = "D";
  car.gearIdx = 1;
  car.cvtRatio = 2.6;
  car.clutch = 0;
  car.shudder = 0;
  car.stalled = false;
  car.engineOn = true;
  car.cranking = 0;
  car.flareTimer = 0;
  car.ignEvent = "";
  car.weightShift = 0;
  car.wheelSpin = 0;
  car.oversteer = 0;
  if (!car.baseTrans) car.baseTrans = (car.trans === "cvt" || car.trans === "clutch") ? car.trans : "auto";
  car.trans = car.baseTrans;
  car.auto = car.trans === "auto";
  car.grindEvent = 0;
  car.jerkEvent = 0;
  car.rpm = IDLE_RPM;
  car.revRate = 0;
  car.shiftCooldown = 0;
  car.throttle = 0;
  car.shiftBlip = 0;
  car.gas = 0;
  car.brakeAmt = 0;
  car.grip = TYRE_GRIP;
  car.slip = 0;
  car.t = 0;
  car.launchRun = false;
  car.launchHold = false;
  car.launchEnd = "";
  car.launchSlip = 0;
}

function carGearTops(car) {
  return getVehicle(car.vehicleId).gearTopsKmh.map((k) => k / 3.6);
}
function topFor(car) {
  if (car.gear === "R") return REV_TOP;
  const tops = carGearTops(car);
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

export function canStartEngine(car, clutchPressed = false) {
  if (car.gear === "P" || car.gear === "N") return true;
  if (car.baseTrans === "clutch" || car.trans === "clutch") {
    return !!clutchPressed || (car.clutch || 0) >= 0.55;
  }
  return false;
}

export function startEngine(car, clutchPressed = false) {
  if (car.engineOn && !car.stalled) return { ok: false, reason: "running" };
  if (car.cranking > 0) return { ok: false, reason: "cranking" };
  if (!canStartEngine(car, clutchPressed)) return { ok: false, reason: "gear" };
  car.engineOn = true;
  car.stalled = false;
  car.cranking = 1.0; // ~1s starter motor crank
  car.flareTimer = 0.55;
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

// Direct gear selection for H-pattern / number keys (R, N, 1..6)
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
    const tops = carGearTops(car);
    const maxForGear = tops[n - 1];
    // Bad downshift in clutch mode: over-revs engine and jerks/brakes car instead of blocking
    if (isClutchMode && car.gear === "D" && n < car.gearIdx && Math.abs(car.v) > maxForGear * 1.04) {
      const spec = getVehicle(car.vehicleId);
      car.gearIdx = n;
      car.rpm = spec.redline + 420;
      car.jerkEvent = Math.min(1, (Math.abs(car.v) - maxForGear) / 10 + 0.35);
      car.v *= Math.max(0.74, maxForGear / Math.max(1, Math.abs(car.v)));
      return { ok: true, overRev: true };
    }
    // Semi-auto refuses downshifts that would over-rev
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

// ---------- Gear selector ----------
export function setGear(car, g) {
  if (g !== "P" && g !== "R" && g !== "N" && g !== "D" && g !== "M") return false;
  if (!car.baseTrans) car.baseTrans = (car.trans === "cvt" || car.trans === "clutch") ? car.trans : "auto";
  const curSlot = car.gear === "D" && car.trans === "manual" ? "M" : car.gear;
  if (g === curSlot) return true;
  if (car.gear === "P" && !car.brakePedal) return false; // shift lock: hold the brake to leave P
  if ((g === "P" || g === "R") && Math.abs(car.v) > ALMOST_STOP) return false;
  if (g === "M") {
    if (car.baseTrans === "clutch") return false;
    const keepIdx = car.gear === "D" ? Math.max(1, Math.min(6, car.gearIdx)) : 1;
    car.gear = "D";
    car.trans = "manual"; // temporary sequential mode; baseTrans stays auto/cvt
    car.auto = false;
    car.gearIdx = keepIdx;
    car.shiftCooldown = 0.15;
    return true;
  }
  if (g === "D") {
    const keepIdx = car.gear === "D" ? Math.max(1, Math.min(6, car.gearIdx)) : 1;
    car.gear = "D";
    car.trans = car.baseTrans; // restores CVT or Auto every time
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
    // Order: R -> N -> 1 -> 2 -> 3 -> 4 -> 5 -> 6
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
  const tops = carGearTops(car);
  if (Math.abs(car.v) / tops[car.gearIdx - 1] < 0.2) return false;
  car.gearIdx += 1;
  car.shiftCooldown = 0.2;
  car.shiftBlip = 0.2;
  return true;
}

export function shiftDown(car, clutchPressed = false) {
  if (car.trans === "clutch") {
    if (!clutchPressed && car.clutch < 0.55) { car.grindEvent = 0.35; return false; }
    // Order: 6 -> 5 -> 4 -> 3 -> 2 -> 1 -> N -> R (R only when almost stopped)
    if (car.gear === "D" && car.gearIdx > 1) {
      return selectHPattern(car, car.gearIdx - 1, true).ok;
    }
    if (car.gear === "D" && car.gearIdx === 1) { car.gear = "N"; car.gearIdx = 1; return true; }
    if (car.gear === "N") {
      if (Math.abs(car.v) > ALMOST_STOP) { car.grindEvent = 0.35; return false; }
      car.gear = "R"; car.gearIdx = 1; return true;
    }
    return false;
  }
  if (car.trans !== "manual" || car.gear !== "D" || car.gearIdx <= 1) return false;
  const tops = carGearTops(car);
  if (Math.abs(car.v) > tops[car.gearIdx - 2] * 1.02) return false; // semi-auto refuses over-rev
  car.gearIdx -= 1;
  car.shiftCooldown = 0.2;
  car.shiftBlip = 0.2;
  return true;
}

export function torqueCurve(rpm, vehicleId = "civic") {
  const spec = getVehicle(vehicleId);
  const t = clamp((rpm - spec.idleRpm) / (spec.redline - spec.idleRpm), 0, 1);
  if (spec.fuel === "diesel") {
    // Turbodiesel: huge low-end torque peaking early (20-55% RPM), tapers near redline
    return 0.72 + 0.42 * Math.sin(Math.PI * Math.pow(t, 0.58));
  }
  if (spec.vtec) {
    // Civic VTEC: pulls strong down low and gets a crisp top-end surge above ~70% RPM
    const vtecBoost = t > 0.68 ? (t - 0.68) * 0.42 : 0;
    return 0.62 + 0.38 * Math.sin(Math.PI * t) + vtecBoost;
  }
  return 0.64 + 0.36 * Math.sin(Math.PI * t);
}

// ---------- Physics step ----------
export function stepCar(car, input, dt) {
  car.brakePedal = !!input.down; // read by the Park shift lock
  if (car.air) { // no grip in the air: the car keeps its speed and direction
    car.x += Math.sin(car.h) * car.v * dt;
    car.z += Math.cos(car.h) * car.v * dt;
    return;
  }
  car.shiftCooldown = Math.max(0, car.shiftCooldown - dt);
  car.shiftBlip = Math.max(0, car.shiftBlip - dt);
  car.grindEvent = Math.max(0, (car.grindEvent || 0) - dt);
  car.jerkEvent = Math.max(0, (car.jerkEvent || 0) - dt);
  const wasCranking = (car.cranking || 0) > 0;
  if (wasCranking) {
    car.cranking = Math.max(0, car.cranking - dt);
    if (car.cranking === 0) {
      // Catch! Jump RPM into the startup flare (~1500 rpm gas, scaled for diesel)
      const sp0 = getVehicle(car.vehicleId);
      car.rpm = Math.max(car.rpm, sp0.fuel === "diesel" ? 1150 : 1500);
      car.flareTimer = 0.55;
    }
  } else if ((car.flareTimer || 0) > 0) {
    car.flareTimer = Math.max(0, car.flareTimer - dt);
  }
  const engineDead = car.engineOn === false || car.stalled || (car.cranking || 0) > 0;
  const modeT0 = car.trans || (car.auto ? "auto" : "manual");
  const isClutchMode = modeT0 === "clutch";
  const prevClutch = car.clutch || 0;
  const analogTarget = isClutchMode ? (input.clutchAmt != null ? clamp01(input.clutchAmt) : (input.clutch ? 1 : 0)) : 0;
  // Pedal presses fast, releases smoothly through the bite zone (even when finger/Shift lifts instantly)
  car.clutch = moveToward(prevClutch, analogTarget, (analogTarget > prevClutch ? 10 : 2.1) * dt);
  const clutchDropRate = (prevClutch - car.clutch) / Math.max(dt, 1e-4);
  // Bite zone: 35% to 65% pedal travel. Above 0.65 = disengaged (0), below 0.35 = fully engaged (1).
  const engage = isClutchMode ? clamp01((0.65 - car.clutch) / (0.65 - 0.35)) : 1;
  const inBiteZone = isClutchMode && car.clutch >= 0.35 && car.clutch <= 0.65;
  const fwd = car.gear === "D";
  const rev = car.gear === "R";
  const park = car.gear === "P";

  let throttle = 0;
  let brake = 0;
  if (fwd || rev) {
    if (input.up) throttle = input.gasAmt ?? 1;
    if (input.down) brake = input.brakeAmt ?? 1;
  } else if (park) { // P: gas revs the engine, the car stays locked
    if (input.up) throttle = input.gasAmt ?? 1;
    brake = Math.abs(car.v) > 0.05 ? 1 : 0;
  } else { // N: gas revs the engine, S brakes
    if (input.up) throttle = input.gasAmt ?? 1;
    if (input.down) brake = input.brakeAmt ?? 1;
  }
  const neutral = !fwd && !rev && !park;
  const freeRev = (!fwd && !rev) || (isClutchMode && engage < 0.08); // N, P, or clutch in rev freely
  if (engineDead) throttle = 0;
  if (input.hand) { brake = 0; if (!neutral && !park) throttle = 0; }

  // Pedals build up gradually and release quickly, so a short tap is gentle.
  car.gas = moveToward(car.gas, throttle, (throttle ? (freeRev ? 8 : 3.6) : 6) * dt);
  car.brakeAmt = moveToward(car.brakeAmt, brake, (brake ? 3 : 8) * dt);
  throttle = (input.hand && !neutral && !park) || (brake && !neutral) ? 0 : car.gas;

  // ---------- Launch control (D only, from a stop) ----------
  car.t += dt;
  const stopped = Math.abs(car.v) < 0.4;
  const hold = fwd && !engineDead && !!input.launch && input.up && input.down && stopped && !car.launchRun;
  if (car.launchRun) {
    if (!input.up || input.down || !fwd) { car.launchRun = false; car.launchEnd = "cut"; }
    else if (Math.abs(car.v) >= LAUNCH_TOP) { car.launchRun = false; car.launchEnd = "100"; }
  }
  // Brake released while gas is still down: go.
  if (car.launchHold && !hold && fwd && input.up && !input.down && !car.launchRun && Math.abs(car.v) < 1.2) {
    car.launchRun = true;
    car.launchEnd = "";
  }
  car.launchHold = hold;
  if (hold) {
    // Brake and gas together: brake holds the car, engine sits at 4000 rpm.
    throttle = 1;
    car.gas = moveToward(car.gas, 1, 5 * dt);
    brake = 1;
    car.brakeAmt = moveToward(car.brakeAmt, 1, 6 * dt);
  }
  car.launchSlip = car.launchRun ? clamp01(1 - Math.abs(car.v) / (55 / 3.6)) * 0.8 + 0.2 : 0;

  // Front-wheel steering: full lock and quick below 20 km/h, calmer above it.
  const keys = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const sIn = keys || input.axis || 0; // axis: mouse steering, -1 to 1
  const over = Math.max(0, Math.abs(car.v) - PARK_SPEED);
  const target = sIn * CAR.maxSteer * (1 - 0.3 * Math.min(1, over / 30));
  const unwinding = sIn === 0 || target * car.steer < 0;
  const calm = 1 / (1 + over / 8);
  const sr = 3.2 * (unwinding ? Math.max(0.75, calm) : calm) * dt;
  car.steer += clamp(target - car.steer, -sr, sr);

  const spec = getVehicle(car.vehicleId);
  const vIdle = spec.idleRpm, vRed = spec.redline, vSpan = vRed - vIdle;
  const vTops = spec.gearTopsKmh.map((k) => k / 3.6);
  const vMax = vTops[5];

  // Transmission mode sync ("auto" | "cvt" | "manual")
  const modeT = car.trans || (car.auto ? "auto" : "manual");
  car.auto = modeT === "auto";
  const isCvt = fwd && modeT === "cvt";

  // Smooth engine load follows the pedal faster on press, calmer on lift.
  car.load = moveToward(car.load || 0, throttle, (throttle > (car.load || 0) ? 1.15 : 0.85) * dt);
  car.gasHeld = car.gas > 0.6 ? (car.gasHeld || 0) + dt : 0;

  // Automatic & Manual stepped gearbox (skipped when CVT or H-pattern clutch is active in D).
  if (fwd && !isCvt && !isClutchMode && car.shiftCooldown <= 0) {
    const v = Math.abs(car.v);
    const i = car.gearIdx;
    const ratio = v / vTops[i - 1];
    const slopeUp = (car.grade || 0) > 0.04, slopeDown = (car.grade || 0) < -0.04;
    // Smooth adaptive shift points scaled to each vehicle's real RPM band (diesel shifts earlier than gas!)
    const upFrac = Math.min(0.95, 0.25 + 0.69 * Math.pow(car.load, 1.3) + (slopeUp ? 0.16 : 0));
    const upAt = car.launchRun ? 0.94 : upFrac;
    const lower = i > 1 ? v / vTops[i - 2] : 1;
    // Responsive real-world kickdown: mashing throttle below 68% of current gear drops down cleanly.
    const kick = throttle > 0.82 && ratio < 0.68 && lower < 0.84;
    const downAt = brake || slopeDown ? 0.46 : 0.28;
    // Upshift point must stay above the next gear's downshift point, or the box hunts.
    const upMin = downAt + 0.08;
    let step = 0;
    const self = modeT === "auto" || car.launchRun;
    if (i > 1 && ((self && kick) || lower < (modeT === "auto" ? downAt : 0.24))) step = -1;
    else if (self && i < 6 && ratio > Math.max(upAt, upMin) && !brake && !(slopeDown && car.load < 0.45 && ratio < 0.45)) step = 1;
    if (step) {
      car.gearIdx += step;
      car.shiftCooldown = car.launchRun ? 0.18 : step > 0 ? 0.55 : 0.42;
      car.shiftBlip = car.launchRun ? 0.08 : 0.2;
      if (kick) car.load = Math.max(car.load, 0.85);
    }
  }
  if (isCvt) {
    // Keep gearIdx synced softly for any HUD/FX helpers, while ratio moves continuously.
    const v = Math.abs(car.v);
    car.gearIdx = clamp(Math.floor(v / (30 / 3.6)) + 1, 1, 6);
    car.shiftBlip = 0;
    // Continuous ratio target: 3.4 (short launch) down to 0.58 (tall highway cruise).
    const speed01 = clamp01(v / (150 / 3.6));
    const hillBias = clamp((car.grade || 0) * 6, -0.35, 0.7);
    const targetRatio = clamp(3.1 - speed01 * 2.15 + throttle * 0.75 + hillBias + (brake ? 0.35 : 0), 0.58, 3.4);
    car.cvtRatio = (car.cvtRatio || 2.6) + (targetRatio - (car.cvtRatio || 2.6)) * (1 - Math.exp(-dt * 2.8));
  }

  // Engine speed: idle 800, rises with speed and throttle, redline 6500.
  const top = topFor(car);
  const ratio = top > 0 ? clamp(Math.abs(car.v) / top, 0, 1) : 0;
  let rpmTarget;
  // Manual clutch bite-point shudder, stall, and high-RPM dump jolt/wheelspin
  car.shudder = moveToward(car.shudder || 0, 0, 6 * dt);
  if (isClutchMode && !engineDead && (fwd || rev) && !hold && !car.launchRun) {
    const lowSpeed = Math.abs(car.v) < (fwd ? 2.4 : 1.8);
    // In bite zone without gas: slight shudder as engine lugs
    if (inBiteZone && lowSpeed && throttle < 0.14) {
      car.shudder = Math.max(car.shudder, 0.35 + 0.25 * (0.5 + 0.5 * Math.sin(car.t * 36)));
    }
    // High-RPM clutch dump: sudden release with high revs causes wheelspin burst + jolt!
    // Only when pulling away with plenty of gas, and only once per clutch press,
    // so a normal gear change never flings the car forward.
    if (engage < 0.05) car.dumped = false;
    if (!car.dumped && lowSpeed && throttle > 0.5 && clutchDropRate > 1.15 && engage > 0.35 && car.rpm > vIdle + 1800) {
      car.dumped = true;
      car.wheelSpin = Math.max(car.wheelSpin || 0, 0.85);
      car.jerkEvent = Math.max(car.jerkEvent || 0, 0.65);
      car.v += (fwd ? 1 : -1) * 0.5;
    }
    const dumping = (clutchDropRate > 1.25 && analogTarget < 0.25 && engage > 0.45 && throttle < 0.2) ||
                    (car.clutch < 0.25 && Math.abs(car.v) < 0.9 && throttle < 0.08 && !input.up);
    if (lowSpeed && dumping) {
      if (car.antiStall) {
        car.rpm = Math.max(car.rpm, vIdle + 180);
      } else {
        car.stalled = true;
        car.ignEvent = "stall";
        car.shudder = 0.9;
        car.launchRun = false;
        car.launchHold = false;
        car.jerkEvent = Math.max(car.jerkEvent || 0, 0.6);
      }
    }
  }
  // Lugging: a tall gear fully engaged at very low speed shudders, then stalls.
  const lugging = isClutchMode && !engineDead && fwd && car.gearIdx >= 3 && engage > 0.6 &&
    !car.antiStall && !car.launchRun && Math.abs(car.v) < vTops[car.gearIdx - 1] * 0.12;
  car.lugTime = lugging ? (car.lugTime || 0) + dt : 0;
  if (lugging) car.shudder = Math.max(car.shudder, 0.7);
  if (car.lugTime > 0.6) {
    car.stalled = true;
    car.ignEvent = "stall";
    car.lugTime = 0;
    car.jerkEvent = Math.max(car.jerkEvent || 0, 0.6);
  }
  if (car.engineOn === false || car.stalled) {
    rpmTarget = 0;
  } else if ((car.cranking || 0) > 0) {
    rpmTarget = 290 + Math.sin(car.t * 42) * 55;
  } else if ((car.flareTimer || 0) > 0 && throttle < 0.05) {
    const flarePeak = spec.fuel === "diesel" ? 1150 : 1500;
    rpmTarget = vIdle + (flarePeak - vIdle) * (car.flareTimer / 0.55);
  } else if (inBiteZone && (fwd || rev) && throttle < 0.14 && Math.abs(car.v) < 2.2) {
    // Engine lugs under bite load without gas: RPM dips below idle with subtle pulse
    rpmTarget = Math.max(420, vIdle - 190 * engage + Math.sin(car.t * 34) * 35);
  } else if (freeRev) {
    rpmTarget = vIdle + throttle * vSpan;
  } else if (isCvt) {
    const v = Math.abs(car.v);
    const speed01 = clamp01((v - 1.75) / (vMax - 1.75));
    const hillAdd = Math.max(0, (car.grade || 0)) * vSpan * 0.7;
    if (throttle > 0.05) {
      // Revs follow the pedal: low and quiet when light, near peak power when floored.
      const demand = Math.pow(car.load || 0, 1.5);
      const flare = clamp01(v / 9); // the belt takes up as the car pulls away
      const hold = 0.16 + 0.62 * demand;
      const creepUp = (0.04 + 0.1 * demand) * speed01; // revs drift up slowly with speed
      rpmTarget = vIdle + vSpan * (hold * (0.6 + 0.4 * flare) + creepUp) + hillAdd;
      car.coastRpm = 0;
    } else if (v < 1.8) {
      rpmTarget = vIdle;
      car.coastRpm = 0;
    } else {
      // Lifted off, on any road: keep the revs high and let them fall only with road speed.
      if (!car.coastRpm) {
        car.coastRpm = Math.max(car.rpm, vIdle + vSpan * (0.3 + 0.25 * speed01));
        car.coastV = v;
      }
      const roll = clamp((v - 1.75) / Math.max(1, car.coastV - 1.75), 0, 1.3);
      rpmTarget = Math.min(vIdle + vSpan * 0.85, vIdle + (car.coastRpm - vIdle) * roll);
    }
  } else {
    const rev01 = clamp((Math.abs(car.v) - 1.75) / (top - 1.75), 0, 1);
    rpmTarget = vIdle + rev01 * vSpan;
    if (throttle > 0 && ratio < 1) rpmTarget = Math.max(rpmTarget, vIdle + (1 - ratio) * vSpan * (car.gearIdx === 1 ? 0.36 : 0.12));
  }
  if (hold) rpmTarget = spec.launchRpm + Math.sin(car.t * 30) * 50;
  const rpmFloor = (inBiteZone && (fwd || rev) && throttle < 0.14 && Math.abs(car.v) < 2.2) ? 420 : vIdle;
  rpmTarget = (car.engineOn === false || car.stalled) ? 0 : (car.cranking || 0) > 0 ? rpmTarget : clamp(rpmTarget, rpmFloor, vRed + 70);
  if (throttle > 0 && !hold && rpmTarget > vRed - 110) {
    rpmTarget = vRed - 280 + 520 * (0.5 + 0.5 * Math.sin(car.t * (spec.fuel === "diesel" ? 18 : 28)));
  }
  const rising = rpmTarget > car.rpm;
  let kRpm = spec.fuel === "diesel" ? (rising ? 4.2 : freeRev ? 2.1 : 5.4) : (rising ? 5.2 : freeRev ? 2.5 : 6.5);
  if (isCvt && !freeRev) kRpm = rising ? 2.8 : 3.2; // a CVT changes revs smoothly
  if (car.engineOn === false || car.stalled) {
    car.revRate = 0;
    car.rpm += (0 - car.rpm) * (1 - Math.exp(-dt * 7.5));
    if (car.rpm < 15) car.rpm = 0;
  } else if ((car.cranking || 0) > 0) {
    car.revRate = 0;
    car.rpm += (rpmTarget - car.rpm) * (1 - Math.exp(-dt * 12));
  } else if (freeRev) {
    let want;
    const revSpeed = spec.fuel === "diesel" ? 7200 : 11000;
    if (throttle > 0) want = revSpeed * throttle * (0.55 + 0.45 * torqueCurve(car.rpm, car.vehicleId));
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

  // Drive force. Launch control adds a short, strong boost from a stop.
  let a = 0;
  if (!engineDead && throttle > 0 && top > 0 && ratio < 0.999 && !hold && engage > 0.02) {
    const base = (fwd ? 8 : 4.2) * spec.power;
    const boost = car.launchRun ? 1.15 : 1;
    const thrCurve = Math.min(1, 0.22 + 0.78 * Math.pow(throttle, 0.52));
    a = (fwd ? 1 : -1) * thrCurve * base * boost * engage * torqueCurve(car.rpm, car.vehicleId) * (1 - 0.5 * ratio * ratio * ratio);
    if (fwd && isCvt) {
      a *= clamp(0.32 + ((car.cvtRatio || 2.6) - 0.58) * 0.15, 0.34, 0.68) * (1 - 0.35 * ratio);
    } else if (fwd) {
      a *= spec.torqueMult[car.gearIdx - 1];
      if (car.gearIdx > 2) a *= car.launchRun ? 1 : 0.72 + 0.28 * clamp01((car.rpm - vIdle) / (vSpan * 0.45));
    }
  }
  if (car.shiftBlip > 0 && !car.launchRun && !isCvt) a *= 0.6; // crisp shift torque dip

  // Part 3: Drivetrain & weight shift
  const drv = car.drivetrain || "fwd"; // "fwd" | "rwd" | "awd"
  const brakeDec = brake ? 8.5 * car.brakeAmt * spec.brakeScale : 0;
  const targetShift = clamp((a - brakeDec) / 9.5, -1, 1); // + = rear loaded (accel), - = front loaded (brake)
  car.weightShift = (car.weightShift || 0) + (targetShift - (car.weightShift || 0)) * (1 - Math.exp(-dt * 5.2));
  const frontLoad = clamp(0.5 - car.weightShift * 0.22, 0.28, 0.72);
  const rearLoad = 1 - frontLoad;

  // Hard-start wheelspin & traction limit per drivetrain
  const maxDriveGrip = (drv === "awd" ? 1.18 : drv === "rwd" ? (0.62 + rearLoad * 0.72) : (0.58 + frontLoad * 0.62)) * spec.gripScale * 8.4;
  const absA = Math.abs(a);
  if (!engineDead && absA > maxDriveGrip * 0.86) {
    const excessSpin = clamp01((absA - maxDriveGrip * 0.86) / (maxDriveGrip * 0.58));
    car.wheelSpin = moveToward(car.wheelSpin || 0, excessSpin * (drv === "awd" ? 0.3 : 1.0), 8 * dt);
    // Spinning tyres lose some forward bite
    a = Math.sign(a) * (maxDriveGrip * 0.86 + (absA - maxDriveGrip * 0.86) * (drv === "awd" ? 0.78 : 0.45));
  } else {
    car.wheelSpin = moveToward(car.wheelSpin || 0, 0, 7 * dt);
  }
  car.v += a * dt;
  const grade = car.grade || 0; // rise per metre ahead
  car.v -= 9.81 * grade / Math.hypot(1, grade) * dt; // gravity, also in N; brakes below hold it

  // Creep: in D or R the car rolls gently (about 6 km/h) with no pedals pressed.
  const dir = fwd ? 1 : rev ? -1 : 0;
  const creeping = dir !== 0 && !engineDead && !brake && !input.hand && (!isClutchMode || engage > 0.12);
  if (creeping && car.v * dir < 1.7) car.v += dir * 1.2 * dt;

  // Brakes, handbrake, rolling friction and air drag.
  let dec;
  if (input.hand) dec = 13;
  else if (park) dec = 20;
  else if (brake) dec = (1.5 + 8 * car.brakeAmt) * spec.brakeScale;
  else if (creeping && car.v * dir <= 1.75) dec = 0;
  else dec = 0.35 + 0.0006 * car.v * car.v;
  // Engine braking: lifting off slows the car, more in low gears and at high revs.
  // It fades out near creep speed, so parking feels the same.
  if (!engineDead && dir !== 0 && !brake && !input.hand && car.v * dir > 1.75 && (!isClutchMode || engage > 0.15)) {
    // A CVT has one gentle, even engine-braking feel at any speed.
    const pull = (rev ? 2.4 : isCvt ? 1.1 : [3.0, 2.2, 1.6, 1.2, 0.95, 0.78][car.gearIdx - 1]) * engage;
    const revs = clamp01((car.rpm - vIdle) / vSpan);
    const fade = clamp01((car.v * dir - 1.75) / 2.5);
    // Downhill, engine braking builds with revs, so gravity can still gain speed first.
    const downhill = (car.grade || 0) * dir < -0.04;
    const drag = downhill ? Math.max(0, revs - 0.3) * (isCvt ? 1.6 : 1) : 0.35 + 0.65 * revs;
    dec += pull * drag * fade * clamp01(1 - car.gas / 0.15); // gone once the pedal is past 15%
  }
  car.v = moveToward(car.v, 0, dec * dt);

  // Engine braking keeps the car at or below the gear's rev limit.
  if (top > 0 && Math.abs(car.v) > top) car.v = moveToward(car.v, Math.sign(car.v) * top, 9 * dt);

  // Grip changes over a fraction of a second, like weight moving on the springs.
  const gripTarget = (brake ? GRIP_BRAKING : throttle > 0 ? GRIP_ON_GAS : TYRE_GRIP) * spec.gripScale;
  car.grip = moveToward(car.grip, gripTarget, 6 * dt);

  // Part 3: Bicycle model with weight shift + FWD understeer / RWD oversteer / AWD balance
  if (Math.abs(car.v) > 1e-4) {
    const fast = Math.max(0, Math.abs(car.v) - PARK_SPEED);
    const underMult = drv === "fwd" ? (1 + throttle * 0.65) : drv === "awd" ? (1 + throttle * 0.22) : 0.94;
    const reach = CAR.wheelbase * (1 + underMult * (fast / UNDERSTEER_SPEED) ** 2);
    const wanted = (car.v / reach) * Math.tan(car.steer);
    const most = car.grip / Math.abs(car.v);

    // RWD power oversteer: tail steps out under throttle + steering, catchable by countersteering
    let yawRate = clamp(wanted, -most, most);
    if (drv === "rwd" && fast > 1.2 && throttle > 0.35 && car.v > 0) {
      const slideBuild = throttle * Math.abs(car.steer) * clamp01(fast / 12) * 0.72;
      const counter = Math.sign(car.oversteer || 0) !== 0 && Math.sign(car.steer) === -Math.sign(car.oversteer) ? 2.4 : 0;
      const targetOver = Math.sign(car.steer || car.oversteer || 0) * slideBuild;
      if (counter > 0) {
        car.oversteer = moveToward(car.oversteer || 0, 0, counter * dt);
      } else {
        car.oversteer = moveToward(car.oversteer || 0, targetOver, 1.9 * dt);
      }
      yawRate += car.oversteer * 0.95;
    } else {
      car.oversteer = moveToward(car.oversteer || 0, 0, (drv === "rwd" ? 2.2 : 4.5) * dt);
    }
    car.h -= yawRate * dt;

    // Combined slip: front understeer slide, RWD tail slide, or wheelspin
    const excess = fast > 0 ? clamp((Math.abs(wanted) / most - 1.05) / 0.8, 0, 1) : 0;
    const combinedSlip = clamp01(Math.max(excess, Math.abs(car.oversteer || 0) * 1.15, (car.wheelSpin || 0) * 0.55));
    car.slip = moveToward(car.slip, combinedSlip, 6 * dt);
    car.v = moveToward(car.v, 0, 2.2 * car.slip * dt);
    car.x += Math.sin(car.h) * car.v * dt;
    car.z += Math.cos(car.h) * car.v * dt;
  } else {
    car.slip = moveToward(car.slip, (car.wheelSpin || 0) * 0.5, 6 * dt);
    car.oversteer = 0;
  }
  car.speedKmh = Math.abs(car.v) * 3.6;
}

// ---------- Collisions ----------
// SAT: oriented car box against an axis-aligned rect {x,z,w,d} (top-left corner). Returns push-out vector or null.
export function satCarRect(cx, cz, h, r) {
  const fx = Math.sin(h), fz = Math.cos(h), sx = -Math.cos(h), sz = Math.sin(h);
  const bx = r.x + r.w / 2, bz = r.z + r.d / 2;
  const dx = cx - bx, dz = cz - bz;
  const axes = [[fx, fz], [sx, sz], [1, 0], [0, 1]];
  let best = Infinity, px = 0, pz = 0;
  for (let i = 0; i < 4; i++) {
    const ax = axes[i][0], az = axes[i][1];
    const carR = CAR.hl * Math.abs(fx * ax + fz * az) + CAR.hw * Math.abs(sx * ax + sz * az);
    const rectR = (r.w / 2) * Math.abs(ax) + (r.d / 2) * Math.abs(az);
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

const GRID_CELL = 24;
function getSpatialGrid(world) {
  if (world._grid) return world._grid;
  const map = new Map();
  const large = [];
  for (const o of world.obstacles) {
    if (o.kind === "bound") { large.push(o); continue; }
    const x0 = Math.floor(o.x / GRID_CELL), x1 = Math.floor((o.x + o.w) / GRID_CELL);
    const z0 = Math.floor(o.z / GRID_CELL), z1 = Math.floor((o.z + o.d) / GRID_CELL);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 16) { large.push(o); continue; }
    for (let gx = x0; gx <= x1; gx++) {
      for (let gz = z0; gz <= z1; gz++) {
        const key = `${gx},${gz}`;
        let list = map.get(key);
        if (!list) { list = []; map.set(key, list); }
        list.push(o);
      }
    }
  }
  return (world._grid = { map, large });
}

export function queryObstacles(world, x, z, pad = 4) {
  const { map, large } = getSpatialGrid(world);
  const out = [...large];
  const seen = new Set();
  const x0 = Math.floor((x - pad) / GRID_CELL), x1 = Math.floor((x + pad) / GRID_CELL);
  const z0 = Math.floor((z - pad) / GRID_CELL), z1 = Math.floor((z + pad) / GRID_CELL);
  for (let gx = x0; gx <= x1; gx++) {
    for (let gz = z0; gz <= z1; gz++) {
      const list = map.get(`${gx},${gz}`);
      if (!list) continue;
      for (const o of list) if (!seen.has(o)) { seen.add(o); out.push(o); }
    }
  }
  return out;
}

export function resolveCollisions(car, world) {
  let hit = null;
  const r = world.kind === "roam" ? railHit(car) : null;
  if (r) {
    car.x += r.x;
    car.z += r.z;
    hit = { depth: r.depth, x: r.x, z: r.z, o: { kind: "barrier" } };
  }
  const nearby = queryObstacles(world, car.x, car.z, 4);
  for (let iter = 0; iter < 4; iter++) {
    let found = false;
    for (const o of nearby) {
      if (o.y1 !== undefined && ((car.y || 0) < o.y0 || (car.y || 0) > o.y1)) continue;
      if (Math.abs(car.x - (o.x + o.w / 2)) > o.w / 2 + 3) continue;
      if (Math.abs(car.z - (o.z + o.d / 2)) > o.d / 2 + 3) continue;
      const mtv = satCarRect(car.x, car.z, car.h, o);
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
    // Only the speed into the surface is lost, so a graze slides and a head-on hit stops.
    const len = Math.hypot(hit.x, hit.z) || 1;
    const into = Math.abs((Math.sin(car.h) * hit.x + Math.cos(car.h) * hit.z) / len);
    const impact = Math.abs(car.v) * into;
    car.v *= into > 0.7 ? 0 : 1 - into * 0.03;
    return { impact, x: hit.x, z: hit.z, o: hit.o, depth: hit.depth };
  }
  return null;
}

export function penetration(car, world) {
  let m = 0;
  for (const o of world.obstacles) {
    const r = satCarRect(car.x, car.z, car.h, o);
    if (r) m = Math.max(m, r.depth);
  }
  return m;
}

export function carInsideBay(car, b) {
  const fx = Math.sin(car.h), fz = Math.cos(car.h), sx = -Math.cos(car.h), sz = Math.sin(car.h);
  for (const a of [-1, 1]) {
    for (const c of [-1, 1]) {
      const x = car.x + fx * CAR.hl * a + sx * CAR.hw * c;
      const z = car.z + fz * CAR.hl * a + sz * CAR.hw * c;
      if (x < b.x || x > b.x + b.w || z < b.z || z > b.z + b.d) return false;
    }
  }
  return true;
}

// ---------- World builders ----------
export const CAR_COLORS = ["#ff5f7e", "#ffb84d", "#7dffb2", "#b388ff", "#ff8a4c", "#4fc3ff", "#e6e9f5"];

function makeWorld(w, d) {
  return {
    w, d,
    start: { x: w / 2, z: d / 2, h: Math.PI },
    target: null,
    obstacles: [],
    roads: [],
    lots: [],
    bays: [],
  };
}

function building(wd, x, z, w, d, height = 10) {
  const o = { x, z, w, d, kind: "building", height };
  wd.obstacles.push(o);
  return o;
}

function barrier(wd, x, z, w, d, height = 1.1) {
  const o = { x, z, w, d, kind: "barrier", height };
  wd.obstacles.push(o);
  return o;
}

// Parked car. horiz: true = car points along X.
function parked(wd, cx, cz, horiz, dir, color) {
  const w = horiz ? 4.3 : 1.9;
  const d = horiz ? 1.9 : 4.3;
  const o = {
    x: cx - w / 2, z: cz - d / 2, w, d, kind: "car", color, height: 1.45,
    rotY: horiz ? (dir < 0 ? -Math.PI / 2 : Math.PI / 2) : (dir < 0 ? Math.PI : 0),
  };
  wd.obstacles.push(o);
  return o;
}

function addBounds(wd) {
  const T = 30;
  wd.obstacles.push(
    { x: -T, z: -T, w: wd.w + 2 * T, d: T, kind: "bound" },
    { x: -T, z: wd.d, w: wd.w + 2 * T, d: T, kind: "bound" },
    { x: -T, z: 0, w: T, d: wd.d, kind: "bound" },
    { x: wd.w, z: 0, w: T, d: wd.d, kind: "bound" },
  );
}

// Winding hill road: centre line z = windZ(x), half width hw, guardrails on both edges.
export const WIND = { x0: 265, x1: 620, z: 380, amp: 22, wave: 118, hw: 6.5 };
export const windZ = (x) => WIND.z + WIND.amp * (1 - Math.cos((x - WIND.x0) * 2 * Math.PI / WIND.wave));

// Push the car off a guardrail, square to the road's direction.
function railHit(car) {
  if (car.x < WIND.x0 + 6 || car.x > WIND.x1) return null;
  const s = (windZ(car.x + 0.5) - windZ(car.x - 0.5));
  const len = Math.hypot(1, s), nx = -s / len, nz = 1 / len;
  const d = (car.z - windZ(car.x)) / len;
  const ext = CAR.hl * Math.abs(Math.sin(car.h) * nx + Math.cos(car.h) * nz)
    + CAR.hw * Math.abs(-Math.cos(car.h) * nx + Math.sin(car.h) * nz);
  const depth = Math.abs(d) + ext - WIND.hw;
  if (depth <= 0 || Math.abs(d) > WIND.hw + 0.5) return null;
  const sign = d > 0 ? -1 : 1;
  return { x: nx * sign * depth, z: nz * sign * depth, depth };
}

// ---------- Free roam (1400m x 900m connected city, highway, mountain & rural map) ----------
export function makeRoamWorld() {
  const wd = makeWorld(1400, 900);
  wd.kind = "roam";
  const HR = 7; // 14 m wide city & rural avenues
  const HW = 9; // 18 m wide long straight highways
  // Long straight north highway (z=30, 1.36km) & city avenues (z=130, 230)
  wd.roads.push({ x: 0, z: 30 - HW, w: 1360, d: HW * 2, dir: "h" });
  for (const c of [130, 230]) wd.roads.push({ x: 0, z: c - HR, w: 1360, d: HR * 2, dir: "h" });
  // City north-south avenues + rural & eastern highway connectors
  const vCenters = [40, 140, 240, 340, 440, 540, 840, 1120, 1340];
  for (const c of vCenters) {
    const len = c < 250 || c >= 540 ? 790 : 250;
    wd.roads.push({ x: c - HR, z: 20, w: HR * 2, d: len, dir: "v" });
  }
  wd.roads.push({ x: 0, z: 254, w: 245, d: 12, dir: "h" }); // residential street (to car park & houses)
  wd.roads.push({ x: 540, z: 480 - HR, w: 800, d: HR * 2, dir: "h" }); // rural valley road
  wd.roads.push({ x: 0, z: 780 - HW, w: 1360, d: HW * 2, dir: "h" }); // south straight highway boulevard

  // Highway rest stop / top-speed turnaround plaza at east end
  wd.lots.push({ x: 1265, z: 145, w: 64, d: 72 });
  // Rural rest-stop parking lot
  wd.lots.push({ x: 860, z: 492, w: 68, d: 44 });
  for (let i = 0; i < 12; i++) {
    const bay = { x: 866 + i * 4.8, z: 496, w: 4.2, d: 6.2, open: "south" };
    wd.bays.push(bay);
    if (i % 3 === 1) parked(wd, bay.x + 2.1, bay.z + 3.1, false, 1, CAR_COLORS[i % CAR_COLORS.length]);
  }

  // Ambient traffic lanes for lightweight AI cars across wider roads
  wd.trafficLanes = [
    { axis: "x", fixed: 34,  min: 20, max: 1330, dir: 1,  speed: 19 },
    { axis: "x", fixed: 26,  min: 20, max: 1330, dir: -1, speed: 18 },
    { axis: "x", fixed: 133.5, min: 20, max: 1330, dir: 1, speed: 14 },
    { axis: "x", fixed: 126.5, min: 20, max: 1330, dir: -1, speed: 14 },
    { axis: "x", fixed: 233.5, min: 20, max: 1330, dir: 1, speed: 12 },
    { axis: "x", fixed: 483.5, min: 550, max: 1330, dir: 1, speed: 15 },
    { axis: "x", fixed: 784, min: 20, max: 1330, dir: -1, speed: 20 },
    { axis: "z", fixed: 243.5, min: 30, max: 770, dir: 1, speed: 12 },
    { axis: "z", fixed: 543.5, min: 30, max: 770, dir: 1, speed: 13 },
    { axis: "z", fixed: 843.5, min: 30, max: 770, dir: -1, speed: 15 },
  ];

  // Residential houses, western parking lot, multi-storey car park, and mountain summit viewpoint
  const tints = [0x6b7299, 0x8a6a7d, 0x5f8088];
  [44, 62, 80, 98, 124, 142, 160, 178, 198, 216].forEach((x, i) => {
    wd.obstacles.push({ x: x - 6, z: 240, w: 10, d: 9, height: 3.6, kind: "house", color: tints[i % 3] });
  });
  // Rural houses & farmsteads scattered along the valley road (x: 680..1080)
  [700, 745, 790, 960, 1015, 1065].forEach((x, i) => {
    wd.obstacles.push({ x, z: 454, w: 12, d: 10, height: 4.0, kind: "house", color: tints[(i + 1) % 3] });
    if (i % 2 === 0) wd.obstacles.push({ x: x + 6, z: 502, w: 11, d: 9, height: 3.8, kind: "house", color: tints[(i + 2) % 3] });
  });

  wd.lots.push({ x: 40, z: 268, w: 62, d: 30 });
  for (let i = 0; i < 13; i++) {
    const bay = { x: 43 + i * 4.4, z: 278, w: 4, d: 6, open: "north" };
    wd.bays.push(bay);
    if (i % 3 === 0) parked(wd, bay.x + 2, bay.z + 3, false, 1, CAR_COLORS[i % CAR_COLORS.length]);
  }
  wd.obstacles.push(...garageWalls());
  for (let i = 0; i < 5; i++) if (i % 2 === 0) Object.assign(parked(wd, 144 + i * 4.4, 293, false, 1, CAR_COLORS[i]), { y0: -1, y1: 2 });

  // Mountain summit viewpoint overlook (on flat summit plateau x=465..495)
  wd.lots.push({ x: 462, z: 356, w: 28, d: 36 });
  for (const [x, z, w, d] of [[462, 355.4, 28, 0.6], [462, 392, 28, 0.6], [489.4, 356, 0.6, 36]]) {
    wd.obstacles.push({ x, z, w, d, height: 0.9, kind: "rail" });
  }

  const cols = [[47, 133], [147, 233], [247, 333], [347, 433], [447, 533]];
  const rows = [[39, 123], [137, 223]];
  wd.blockCols = cols;
  wd.blockRows = rows;
  const heights = [10, 15, 20, 24, 12, 18, 22, 14, 17, 21];
  let hi = 0;
  cols.forEach(([x0, x1], ci) => {
    rows.forEach(([z0, z1], ri) => {
      if (ci === 1 && ri === 1) return; // central parking lot
      if (ci === 4 && ri === 1) return; // east drift plaza (open tarmac)
      const bw = (x1 - x0 - 10) / 2; // two towers with a gap
      const bd = z1 - z0 - 10;
      building(wd, x0 + 3, z0 + 5, bw, bd, heights[hi++ % heights.length]);
      building(wd, x1 - 3 - bw, z0 + 5, bw, bd, heights[hi++ % heights.length]);
    });
  });

  // East Drift Plaza (wide open lot for sliding & donuts)
  wd.lots.push({ x: 451, z: 141, w: 78, d: 78 });
  for (let i = 0; i < 7; i++) {
    const bx = 456 + i * 10.5;
    wd.bays.push({ x: bx, z: 146, w: 4.2, d: 6.2, open: "south" });
  }

  // Rural & industrial landmarks
  for (const [wx, wz, ww, wdLen, wh] of [
    [60, 340, 52, 26, 8],
    [160, 560, 60, 32, 10],
    [280, 620, 58, 30, 9],
    [560, 300, 56, 36, 11],
    [940, 330, 46, 28, 7],
    [1145, 260, 52, 34, 9],
    [1145, 560, 60, 36, 10],
  ]) {
    building(wd, wx, wz, ww, wdLen, wh);
  }
  // South highway overlook parking lot
  wd.lots.push({ x: 620, z: 792, w: 140, d: 18 });

  // Central city parking lot (ci=1, ri=1)
  wd.lots.push({ x: 151, z: 141, w: 78, d: 78 });
  const rowsLot = [
    { z: 146, open: "south", skip: (i) => i % 4 === 2 },
    { z: 204, open: "north", skip: (i) => i % 5 === 3 },
  ];
  rowsLot.forEach((row, ri) => {
    for (let i = 0; i < 15; i++) {
      const bay = { x: 155 + i * 4.6, z: row.z, w: 4.1, d: 6.2, open: row.open };
      wd.bays.push(bay);
      if (!row.skip(i)) {
        parked(wd, bay.x + bay.w / 2, bay.z + bay.d / 2, false, i % 2 ? 1 : -1, CAR_COLORS[(ri * 4 + i) % CAR_COLORS.length]);
      }
    }
  });

  addBounds(wd);
  wd.start = { x: 62, z: 126.5, h: Math.PI / 2 };
  return wd;
}

// ---------- Parking challenges ----------
function bayRow(wd, centers, cz, w, d, open, skip, colors, horiz) {
  centers.forEach((c, i) => {
    const bay = horiz
      ? { x: c - d / 2, z: cz - w / 2, w: d, d: w, open }
      : { x: c - w / 2, z: cz - d / 2, w, d, open };
    wd.bays.push(bay);
    if (skip != null && i === skip) return;
    parked(wd, c, cz, !!horiz, i % 2 ? 1 : -1, colors[i % colors.length]);
  });
}

export function buildLevel1() {
  const wd = makeWorld(70, 46);
  wd.kind = "challenge";
  wd.start = { x: 35, z: 36.5, h: Math.PI };
  wd.lots.push({ x: 18, z: 8.2, w: 34, d: 34 });
  wd.target = { x: 33, z: 9.5, w: 4.0, d: 5.8, open: "south" };
  const cols = ["#ff5f7e", "#ffb84d", "#4fc3ff", "#b388ff", "#7dffb2", "#ff8a4c"];
  const centers = [];
  for (let i = 0; i < 7; i++) centers.push(35 + (i - 3) * 4.4);
  bayRow(wd, centers, 12.4, 4.0, 5.8, "south", 3, cols, false);
  barrier(wd, 20, 7.8, 30, 0.8, 1.1);
  building(wd, 2, 4, 14.5, 38, 12);
  building(wd, 53.5, 4, 14.5, 38, 13);
  building(wd, 21, 1.0, 28, 6.2, 9);
  addBounds(wd);
  return wd;
}

export function buildLevel2() {
  // Back It In: reverse into a center bay flanked by parked cars.
  const wd = makeWorld(72, 50);
  wd.kind = "challenge";
  wd.start = { x: 43, z: 28, h: Math.PI / 2 };
  wd.lots.push({ x: 16, z: 8.5, w: 40, d: 34 });
  wd.target = { x: 34, z: 10, w: 4.0, d: 5.8, open: "south" };
  const cols = ["#ffb84d", "#ff5f7e", "#7dffb2", "#4fc3ff", "#b388ff", "#ff8a4c", "#e6e9f5"];
  const centers = [];
  for (let i = 0; i < 7; i++) centers.push(36 + (i - 3) * 4.4);
  bayRow(wd, centers, 12.9, 4.0, 5.8, "south", 3, cols, false);
  // Guiding barriers framing the aisle
  barrier(wd, 20, 8.2, 32, 0.8, 1.1);
  barrier(wd, 18, 35.5, 36, 0.8, 1.0);
  building(wd, 2, 4, 12.5, 42, 13);
  building(wd, 57.5, 4, 12.5, 42, 12);
  building(wd, 20, 1.0, 32, 6.2, 10);
  addBounds(wd);
  return wd;
}

export function buildLevel3() {
  // Tight Turn: swing around a center island into a narrow forward side bay.
  const wd = makeWorld(78, 52);
  wd.kind = "challenge";
  wd.start = { x: 19, z: 40, h: Math.PI / 2 };
  wd.lots.push({ x: 12, z: 7, w: 54, d: 38 });
  wd.target = { x: 54, z: 9.5, w: 4.2, d: 6.0, open: "south" };
  const cols = ["#4fc3ff", "#ff8a4c", "#b388ff", "#7dffb2", "#ff5f7e", "#ffb84d"];
  const centers = [];
  for (let i = 0; i < 6; i++) centers.push(38 + i * 4.5);
  bayRow(wd, centers, 12.5, 4.2, 6.0, "south", 4, cols, false);
  // Opposite parked row leaving a tight turning lane
  bayRow(wd, [24, 28.5, 33], 37, 4.0, 5.8, "north", null, cols.slice(1), false);
  // Center divider forcing a clean wide arc before entering
  barrier(wd, 34, 24, 16, 1.2, 1.1);
  barrier(wd, 14, 7.6, 50, 0.8, 1.1);
  building(wd, 1, 4, 10, 44, 14);
  building(wd, 67, 4, 10, 44, 11);
  building(wd, 16, 1.0, 46, 5.5, 9);
  addBounds(wd);
  return wd;
}

export function buildLevel4() {
  // Parallel Park: classic curb-side slot between two parked cars.
  const wd = makeWorld(74, 44);
  wd.kind = "challenge";
  wd.start = { x: 24, z: 22, h: Math.PI / 2 };
  wd.lots.push({ x: 12, z: 10, w: 50, d: 26 });
  wd.target = { x: 38.2, z: 11.4, w: 6.4, d: 3.1, open: "south" };
  // Curb-side parallel row (gap between cars at x=31 and x=49 gives ~6.8m clear length)
  const cols = ["#ff5f7e", "#4fc3ff", "#ffb84d", "#7dffb2", "#b388ff"];
  bayRow(wd, [22, 31.2, 41.4, 51.6], 12.95, 3.1, 6.4, "south", 2, cols, true);
  // Cars parked across the narrow street to test steering lock
  bayRow(wd, [25, 35, 45, 55], 31, 3.1, 6.2, "north", null, cols.slice(2).concat(cols), true);
  barrier(wd, 14, 10.1, 46, 0.7, 1.0);
  building(wd, 1, 4, 10, 36, 12);
  building(wd, 63, 4, 10, 36, 14);
  building(wd, 14, 1.2, 46, 7.6, 10);
  addBounds(wd);
  return wd;
}

export function buildLevel5() {
  // Full Lot: crowded lot with a chicane barrier and a reverse corner side bay.
  const wd = makeWorld(84, 58);
  wd.kind = "challenge";
  wd.start = { x: 18, z: 46, h: Math.PI / 2 };
  wd.lots.push({ x: 12, z: 8, w: 60, d: 42 });
  wd.target = { x: 64.5, z: 10.5, w: 4.1, d: 6.0, open: "south" };
  const cols = ["#7dffb2", "#ff5f7e", "#b388ff", "#ffb84d", "#4fc3ff", "#ff8a4c", "#e6e9f5"];
  const topCenters = [];
  for (let i = 0; i < 8; i++) topCenters.push(35 + i * 4.5);
  bayRow(wd, topCenters, 13.5, 4.1, 6.0, "south", 7, cols, false);
  // Lower occupied bays leaving a narrow aisle
  const botCenters = [];
  for (let i = 0; i < 7; i++) botCenters.push(30 + i * 4.5);
  bayRow(wd, botCenters, 41, 4.0, 5.8, "north", 2, cols.slice(1).concat(cols), false);
  // Chicane barriers inside the lot
  barrier(wd, 22, 24.5, 16, 1.0, 1.1);
  barrier(wd, 46, 29.5, 18, 1.0, 1.1);
  barrier(wd, 14, 8.6, 56, 0.8, 1.1);
  building(wd, 1, 4, 10, 50, 15);
  building(wd, 73, 4, 10, 50, 13);
  building(wd, 16, 1.0, 52, 6.4, 11);
  addBounds(wd);
  return wd;
}

export const CHALLENGES = [
  { name: "First Bay", tag: "Forward parking", par: 12, build: buildLevel1, ready: true },
  { name: "Back It In", tag: "Reverse parking", par: 15, build: buildLevel2, ready: true },
  { name: "Tight Turn", tag: "Forward side bay", par: 20, build: buildLevel3, ready: true },
  { name: "Parallel Park", tag: "Parallel parking", par: 35, build: buildLevel4, ready: true },
  { name: "Full Lot", tag: "Reverse side bay", par: 30, build: buildLevel5, ready: true },
];
