// Driving forces, mass/weight (weightKg), gravity, slope pull, brakes, drag, grip, and wheelspin.
// Belongs here: longitudinal force balance. Does NOT belong here: map coordinates or Three.js.

import { torqueCurve } from "./engine.js";

export const GRAVITY = 9.81;        // m/s^2
export const TYRE_GRIP = 9.2;       // m/s^2 lateral grip coasting
export const GRIP_ON_GAS = 7.4;     // m/s^2 lateral grip under throttle
export const GRIP_BRAKING = 10.2;   // m/s^2 lateral grip under braking
const CREEP_SPEED = 1.7;            // m/s (~6 km/h) idle creep
const CREEP_ACCEL = 1.2;            // m/s^2
const HANDBRAKE_DEC = 13;           // m/s^2
const PARK_DEC = 20;                // m/s^2
const ROLL_DRAG = 0.35;             // m/s^2
const AERO_DRAG = 0.0006;           // 1/m

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const moveToward = (v, t, step) => (v < t ? Math.min(t, v + step) : Math.max(t, v - step));

export function stepForces(car, input, spec, gearState, surface, dt) {
  const { fwd, rev, neutral, park, top, ratio, isCvt, isClutchMode, engage, hold, throttle, brake } = gearState;
  const engineDead = car.engineOn === false || car.stalled;
  const mass = spec.weightKg;
  const vIdle = spec.idleRpm;
  const vSpan = spec.redline - vIdle;
  // Manual gears run past the redline up to the limiter (each gear top is its speed at redline)
  const reach = isClutchMode && fwd ? (spec.limiterRpm || spec.redline) / spec.redline : 1;

  // Grade along heading: positive = uphill
  car.grade = surface.slopeX * Math.sin(car.h) + surface.slopeZ * Math.cos(car.h);

  // Longitudinal drive force F (N) -> acceleration a = F / weightKg
  car.loose = !!surface.loose;
  let driveForce = 0;
  const bog = isClutchMode && !!car.bog; // engine.js: this gear cannot pull, so no drive, creep or governor
  if (!engineDead && !bog && throttle > 0 && top > 0 && ratio < reach - 0.001 && !hold && engage > 0.02) {
    const baseForce = fwd ? spec.driveForceN : spec.reverseForceN;
    const boost = car.launchRun ? 1.15 : 1;
    const thrCurve = Math.min(1, 0.06 + 0.94 * Math.pow(throttle, 1.05));
    driveForce = (fwd ? 1 : -1) * thrCurve * baseForce * boost * engage * torqueCurve(car.rpm, spec) * (1 - 0.5 * Math.pow(ratio / reach, 3));
    if (fwd && isCvt) {
      driveForce *= clamp(0.32 + ((car.cvtRatio || 2.6) - 0.58) * 0.15, 0.34, 0.68) * (1 - 0.35 * ratio);
    } else if (fwd) {
      driveForce *= spec.torqueMult[car.gearIdx - 1];
      if (car.gearIdx > 2) driveForce *= car.launchRun ? 1 : 0.72 + 0.28 * clamp01((car.rpm - vIdle) / (vSpan * 0.45));
    }
  }
  if (car.shiftBlip > 0 && !car.launchRun && !isCvt && !isClutchMode) driveForce *= 0.6;

  let a = (driveForce * (1 - 0.65 * (car.labour || 0))) / mass; // a labouring engine pulls weakly
  const maxBrakeDec = spec.brakeForceN / mass;
  const brakeDec = brake ? maxBrakeDec * car.brakeAmt : 0;

  // Longitudinal weight shift & tyre traction limit
  const drv = car.drivetrain || spec.drivetrain || "fwd";
  const targetShift = clamp((a - brakeDec) / 9.5, -1, 1);
  car.weightShift = (car.weightShift || 0) + (targetShift - (car.weightShift || 0)) * (1 - Math.exp(-dt * 5.2));
  const frontLoad = clamp(0.5 - car.weightShift * 0.22, 0.28, 0.72);
  const rearLoad = 1 - frontLoad;

  const maxDriveGrip = (drv === "awd" ? 1.18 : drv === "rwd" ? (0.62 + rearLoad * 0.72) : (0.58 + frontLoad * 0.62)) * spec.gripScale * (car.loose ? 4.6 : 8.4); // loose ground spins the wheels sooner
  const absA = Math.abs(a);
  if (!engineDead && absA > maxDriveGrip * 0.86) {
    const excessSpin = clamp01((absA - maxDriveGrip * 0.86) / (maxDriveGrip * 0.58));
    car.wheelSpin = moveToward(car.wheelSpin || 0, excessSpin * (drv === "awd" ? 0.3 : 1.0), 8 * dt);
    a = Math.sign(a) * (maxDriveGrip * 0.86 + (absA - maxDriveGrip * 0.86) * (drv === "awd" ? 0.78 : 0.45));
  } else {
    car.wheelSpin = moveToward(car.wheelSpin || 0, 0, 7 * dt);
  }

  car.v += a * dt;
  const grade = car.grade || 0;
  car.v -= GRAVITY * grade / Math.hypot(1, grade) * dt;

  // Idle creep
  const dir = fwd ? 1 : rev ? -1 : 0;
  const creeping = dir !== 0 && !engineDead && !bog && !brake && !input.hand && (!isClutchMode || engage > 0.12);
  if (creeping && car.v * dir < CREEP_SPEED) car.v += dir * CREEP_ACCEL * dt;
  // Idle governor: in gear with no gas the engine holds the car at this gear's idle speed
  const idleV = isClutchMode && top > 0 ? top * spec.idleRpm / spec.redline : 0;
  const idling = creeping && idleV > 0 && engage > 0.3 && throttle < 0.05 && !car.stalled &&
    car.v * dir <= idleV && (car.gearIdx <= 2 || car.v * dir > idleV * 0.5);
  if (idling) car.v += dir * Math.min(idleV - car.v * dir, [1.2, 0.8, 0.55, 0.4, 0.3, 0.25][(car.gearIdx || 1) - 1] * engage * dt);

  // Brakes, handbrake (rear tyres lock), engine-off gear compression lock, rolling/aero drag
  let dec;
  if (input.hand) dec = HANDBRAKE_DEC * 0.72; // rear-only lock: slows less than 4-wheel brakes and induces oversteer
  else if (park) dec = PARK_DEC;
  else if (brake) dec = maxBrakeDec * Math.pow(car.brakeAmt, 0.85);
  else if (idling || (creeping && car.v * dir <= CREEP_SPEED + 0.05)) dec = 0;
  else dec = ROLL_DRAG + AERO_DRAG * car.v * car.v;

  // Engine off + in gear (1..6 or R): compression holds tyres unless clutch is pressed past biting point
  if (engineDead && (fwd || rev) && engage > 0.05) {
    const gearHold = rev ? 14 : [16, 12, 9, 7, 5.5, 4.5][car.gearIdx - 1];
    dec += gearHold * engage;
  }

  if (!engineDead && dir !== 0 && !brake && !input.hand && car.v * dir > Math.max(CREEP_SPEED + 0.05, idleV) && (!isClutchMode || engage > 0.15)) {
    const pull = (rev ? 2.4 : isCvt ? 1.1 : [3.0, 2.2, 1.6, 1.2, 0.95, 0.78][car.gearIdx - 1]) * engage;
    const revs = clamp01((car.rpm - vIdle) / vSpan);
    const fade = clamp01((car.v * dir - (CREEP_SPEED + 0.05)) / 2.5);
    const downhill = grade * dir < -0.04;
    const drag = downhill ? Math.max(0, revs - 0.3) * (isCvt ? 1.6 : 1) : 0.35 + 0.65 * revs;
    dec += pull * drag * fade * clamp01(1 - car.gas / 0.15);
  }
  car.v = moveToward(car.v, 0, dec * dt);

  if (top > 0 && Math.abs(car.v) > top * reach) car.v = moveToward(car.v, Math.sign(car.v) * top * reach, 9 * dt);

  const gripTarget = (brake ? GRIP_BRAKING : throttle > 0 ? GRIP_ON_GAS : TYRE_GRIP) * spec.gripScale * (car.loose ? 0.72 : 1.12 * clamp(Math.pow(1300 / mass, 0.15), 0.92, 1.08));
  car.grip = moveToward(car.grip, gripTarget, 6 * dt);
}
