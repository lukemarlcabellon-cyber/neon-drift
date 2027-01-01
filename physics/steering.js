// Bicycle steering model, speed-dependent understeer, RWD oversteer, and position integration.
// Belongs here: lateral dynamics & yaw. Does NOT belong here: map coordinates or Three.js.

const PARK_SPEED = 20 / 3.6;    // m/s below which steering is full-lock sharp
const UNDERSTEER_SPEED = 23;    // m/s characteristic understeer speed
const STEER_RATE = 3.2;         // rad/s base steering speed

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const moveToward = (v, t, step) => (v < t ? Math.min(t, v + step) : Math.max(t, v - step));

export function stepSteering(car, input, spec, gearState, dt) {
  const { throttle } = gearState;
  const drv = car.drivetrain || spec.drivetrain || "fwd";

  const keys = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const sIn = clamp(keys || input.axis || 0, -1, 1);
  const over = Math.max(0, Math.abs(car.v) - PARK_SPEED);
  const target = sIn * spec.maxSteer * (1 - 0.22 * Math.min(1, over / 30));
  const unwinding = sIn === 0 || target * car.steer < 0;
  const calm = 1 / (1 + over / 8);
  const sr = STEER_RATE * (unwinding ? Math.max(0.75, calm) : calm) * dt;
  car.steer += clamp(target - car.steer, -sr, sr);

  if (Math.abs(car.v) > 1e-4) {
    const fast = Math.max(0, Math.abs(car.v) - PARK_SPEED);
    const massFactor = clamp(spec.weightKg / 1200, 0.85, 1.35);
    const pwrFactor = clamp(((spec.hp || 140) * 0.5 + (spec.torqueNm || 180) * 0.5) / spec.weightKg / 0.16, 0.75, 1.25);
    const baseUnder = drv === "fwd" ? (0.42 + throttle * 0.36 * pwrFactor) : drv === "awd" ? (0.34 + throttle * 0.16 * pwrFactor) : 0.30;
    const underMult = baseUnder * massFactor * (car.loose ? 1.5 : 0.85);
    const reach = spec.wheelbase * (1 + underMult * (fast / UNDERSTEER_SPEED) ** 2);
    const wanted = (car.v / reach) * Math.tan(car.steer);
    const most = car.grip / Math.abs(car.v);

    let yawRate = clamp(wanted, -most, most);
    const handSlide = !!input.hand && Math.abs(car.v) > 2.0 && Math.abs(car.steer) > 0.04;
    if (handSlide) {
      // Rear-tyre handbrake lock: induces sharp tail oversteer on any drivetrain
      const hbTarget = Math.sign(car.steer) * clamp01(Math.abs(car.v) / 14) * 1.15;
      car.oversteer = moveToward(car.oversteer || 0, hbTarget, 3.6 * dt);
      yawRate += car.oversteer * 1.1;
    } else if (drv === "rwd" && fast > 1.2 && throttle > 0.35 && car.v > 0) {
      const slideBuild = throttle * Math.abs(car.steer) * clamp01(fast / 12) * 0.72;
      const counter = Math.sign(car.oversteer || 0) !== 0 && Math.sign(car.steer) === -Math.sign(car.oversteer) ? 2.4 : 0;
      const targetOver = Math.sign(car.steer || car.oversteer || 0) * slideBuild;
      if (counter > 0) car.oversteer = moveToward(car.oversteer || 0, 0, counter * dt);
      else car.oversteer = moveToward(car.oversteer || 0, targetOver, 1.9 * dt);
      yawRate += car.oversteer * 0.95;
    } else {
      car.oversteer = moveToward(car.oversteer || 0, 0, (drv === "rwd" ? 2.2 : 4.5) * dt);
    }
    // Full throttle on loose ground: the driven rear steps out, more with more torque per kg
    if (car.loose && drv !== "fwd" && throttle > 0.8 && fast > 0) yawRate += Math.sign(car.steer) * Math.min(0.3, ((spec.torqueNm || 180) / spec.weightKg) * 0.9) * Math.abs(car.steer) * (drv === "rwd" ? 1 : 0.5);
    car.h -= yawRate * dt;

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
