// Car state container and stepCar orchestrator.
// Belongs here: makeCar, placeCar, and calling physics sub-steps in order. Does NOT import map.js or Three.js.

import { getVehicle } from "../vehicles.js";
import { IDLE_RPM, REDLINE, ALMOST_STOP, startEngine, stopEngine, restartEngine, stepEngine } from "./engine.js";
import { GEAR_TOPS_KMH, REV_TOP_KMH, REV_TOP, LAUNCH_RPM, LAUNCH_TOP, setGearboxType, selectHPattern, setGear, gearLabel, shiftUp, shiftDown, stepGearbox } from "./gearbox.js";
import { stepForces } from "./forces.js";
import { stepSteering } from "./steering.js";
import { stepAirtime } from "./airtime.js";
import { resolveCollisions, penetration, carInsideBay } from "./collision.js";

export const CAR = { hw: 0.95, hl: 2.15, wheelbase: 2.7, maxSteer: 0.6 };
export {
  IDLE_RPM, REDLINE, ALMOST_STOP, GEAR_TOPS_KMH, REV_TOP_KMH, REV_TOP, LAUNCH_RPM, LAUNCH_TOP,
  startEngine, stopEngine, restartEngine,
  setGearboxType, selectHPattern, setGear, gearLabel, shiftUp, shiftDown,
  resolveCollisions, penetration, carInsideBay,
};

const FLAT_SURFACE = { y: 0, slopeX: 0, slopeZ: 0, canJump: false };
const ZERO_AHEAD = () => 0;

export function makeCar() {
  return {
    x: 0, z: 0, y: 0, h: 0, v: 0, steer: 0,
    gear: "D", gearIdx: 1, rpm: IDLE_RPM, revRate: 0, auto: true, trans: "auto", baseTrans: "auto", cvtRatio: 2.6, vehicleId: "civic",
    drivetrain: "fwd", weightShift: 0, wheelSpin: 0, oversteer: 0,
    engineOn: true, cranking: 0, flareTimer: 0, ignEvent: "",
    clutch: 0, shudder: 0, stalled: false, antiStall: false, grindEvent: 0, jerkEvent: 0,
    shiftCooldown: 0, throttle: 0, shiftBlip: 0, gas: 0, brakeAmt: 0, grip: 9.2, slip: 0,
    t: 0, launchRun: false, launchHold: false, launchEnd: "", launchSlip: 0,
    grade: 0, speedKmh: 0, air: null, climb: 0, tilt: undefined, wait: 0,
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
  car.grip = 9.2;
  car.slip = 0;
  car.t = 0;
  car.launchRun = false;
  car.launchHold = false;
  car.launchEnd = "";
  car.launchSlip = 0;
  car.grade = 0;
  car.speedKmh = 0;
}

export function stepCar(car, input, dt, worldApi = null) {
  const spec = getVehicle(car.vehicleId);
  car.brakePedal = !!input.down;
  car.shiftCooldown = Math.max(0, car.shiftCooldown - dt);
  car.shiftBlip = Math.max(0, car.shiftBlip - dt);
  car.grindEvent = Math.max(0, (car.grindEvent || 0) - dt);
  car.jerkEvent = Math.max(0, (car.jerkEvent || 0) - dt);

  const surface = worldApi?.surfaceAt ? worldApi.surfaceAt(car.x, car.z, car.y || 0) : FLAT_SURFACE;
  const heightAheadFn = worldApi?.heightAhead || ZERO_AHEAD;

  if (car.air) {
    const gearState = stepGearbox(car, input, spec, dt);
    stepEngine(car, input, spec, gearState, dt);
    car.x += Math.sin(car.h) * car.v * dt;
    car.z += Math.cos(car.h) * car.v * dt;
    const landed = stepAirtime(car, surface, heightAheadFn, dt);
    car.y = car.air ? car.air.y : surface.y;
    return { surface, landed };
  }

  const gearState = stepGearbox(car, input, spec, dt);
  stepEngine(car, input, spec, gearState, dt);
  stepForces(car, input, spec, gearState, surface, dt);
  stepSteering(car, input, spec, gearState, dt);

  const nextSurface = worldApi?.surfaceAt ? worldApi.surfaceAt(car.x, car.z, car.y || 0) : FLAT_SURFACE;
  const landed = stepAirtime(car, nextSurface, heightAheadFn, dt);
  car.y = car.air ? car.air.y : nextSurface.y;
  return { surface: nextSurface, landed };
}
