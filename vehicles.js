// Vehicle data only (dimensions, mass, engine, gearing, forces, suspension, models, sounds).
// Only getVehicle() is a function here; no physics or rendering code.

export const VEHICLES = {
  civic: {
    id: "civic",
    name: "Honda Civic EG6",
    short: "EG6",
    fuel: "gas",
    vtec: true,
    drivetrain: "fwd",
    hw: 0.95,
    hl: 2.15,
    wheelbase: 2.7,       // m
    maxSteer: 0.6,        // rad
    weightKg: 1060,       // kg (stock JDM SiR B16A)
    hp: 168,
    torqueNm: 157,
    idleRpm: 800,         // rpm
    redline: 8200,        // rpm
    limiterRpm: 8400,     // fuel cut
    dialMax: 9000,        // rpm
    launchRpm: 4800,      // rpm
    driveForceN: 8480,    // N (8.0 m/s^2 * 1060 kg)
    reverseForceN: 4452,  // N (4.2 m/s^2 * 1060 kg)
    brakeForceN: 10800,   // N (~10.2 m/s^2 sport hatch)
    // EG6 SiR: 5MT Y21/S4C, 4AT. 195/55R15
    tyreM: 1.871,      // rolling circumference (m)
    manualBox: { ratios: [3.230, 2.105, 1.458, 1.107, 0.848], final: 4.400 },
    autoBox: { ratios: [2.600, 1.516, 1.078, 0.772], final: 4.333 },
    cvtTopKmh: 205,
    torqueMult: [1.0, 0.76, 0.58, 0.47, 0.4, 0.34], // pull per gear (game tuning, not a ratio)
    gripScale: 1.04,
    sus: { k: 135, damp: 9.8, pitchMul: 0.0046, rollMul: 0.0048, rideH: 0 },
    bodyScale: [1, 1, 1],
    defaultColor: 0x5ef2ff,
    seatRise: 0,
    interior: {
      file: "interior_civic_v3.glb",
      eye: [0.32, 1.05, -0.22],
      rpmZero: 0.55, rpmSweep: -4.1,
      speedZero: 0.55, speedSweep: -4.1, speedMaxKmh: 200,
    },
    model: {
      file: "honda_civic_eg_1993_v2.glb",
      bytes: 425000,
      length: 4.2,
      halfWidth: 0.88,
      paints: ["Material_25", "Material_25_trim"],
    },
    sounds: {
      layers: [
        { rpm: 800, url: "./sounds/civic/idle.wav", vol: 2.65, raw: true },
        { rpm: 2000, url: "./sounds/vios/rpm_2000.wav", hz: 120 },
        { rpm: 5500, url: "./sounds/vios/rpm_5500.wav", hz: 239 },
      ],
      start: "./sounds/civic/start.wav",
      stop: "./sounds/civic/stop.wav",
      gain: 0.5, startVol: 0.45, startXfade: 0.3,
      pitchMul: 0.95,
      startPitch: 1.0,
    },
  },
  vios: {
    id: "vios",
    name: "Toyota Vios 1.5",
    short: "VIOS",
    fuel: "gas",
    vtec: false,
    drivetrain: "fwd",
    hw: 0.95,
    hl: 2.15,
    wheelbase: 2.7,
    maxSteer: 0.6,
    weightKg: 1090,       // kg (stock 1.5L 2NR-FE)
    hp: 107,
    torqueNm: 140,
    idleRpm: 750,
    redline: 6200,
    limiterRpm: 6400,     // fuel cut
    dialMax: 8000,
    launchRpm: 3200,
    driveForceN: 5930,    // N (5.44 m/s^2 * 1090 kg)
    reverseForceN: 3113,  // N
    brakeForceN: 9600,    // N (~8.8 m/s^2 compact sedan)
    // 2007 Vios 1.5: 4AT U340E sourced; 5MT C50 gears from forum data, its final drive unconfirmed. 185/60R15
    tyreM: 1.894,      // rolling circumference (m)
    manualBox: { ratios: [3.545, 1.904, 1.310, 0.969, 0.815], final: 3.722 },
    autoBox: { ratios: [2.847, 1.552, 1.000, 0.700], final: 4.237 },
    cvtTopKmh: 172,
    torqueMult: [1.02, 0.78, 0.6, 0.48, 0.41, 0.34], // pull per gear (game tuning, not a ratio)
    gripScale: 0.96,
    sus: { k: 105, damp: 8.4, pitchMul: 0.006, rollMul: 0.0064, rideH: 0.02 },
    bodyScale: [1, 1.01, 1.04],
    defaultColor: 0xd0d8e8,
    seatRise: 0,
    interior: {
      file: "interior_vios_v3.glb",
      eye: [0.36, 1.04, -0.12],
      rpmZero: 0.45, rpmSweep: -3.9,
      speedZero: 0.45, speedSweep: -4.0, speedMaxKmh: 200,
    },
    model: {
      file: "toyota_vios_2007_v2.glb",
      bytes: 1850000,
      length: 4.4,
      halfWidth: 0.88,
      paints: ["material_10"],
    },
    sounds: {
      layers: [
        { rpm: 800, url: "./sounds/civic/idle.wav", vol: 2.65, raw: true },
        { rpm: 2000, url: "./sounds/vios/rpm_2000.wav", hz: 120 },
        { rpm: 5500, url: "./sounds/vios/rpm_5500.wav", hz: 239 },
      ],
      start: "./sounds/civic/start.wav",
      gain: 0.5, startVol: 0.45, startXfade: 0.3,
      pitchMul: 0.92,
      startPitch: 1.0,
    },
  },
  innova: {
    id: "innova",
    name: "Toyota Innova 2.8D",
    short: "INNOVA",
    fuel: "diesel",
    vtec: false,
    drivetrain: "rwd",
    hw: 0.95,
    hl: 2.15,
    wheelbase: 2.75,
    maxSteer: 0.6,
    weightKg: 1600,       // kg (stock 2.8L 1GD-FTV)
    hp: 174,
    torqueNm: 360,
    idleRpm: 750,
    redline: 4400,
    limiterRpm: 4600,     // fuel cut
    dialMax: 6000,
    launchRpm: 2300,
    driveForceN: 9984,    // N (6.24 m/s^2 * 1600 kg)
    reverseForceN: 5242,  // N
    brakeForceN: 12640,   // N (~7.9 m/s^2 heavy MPV)
    // UNCONFIRMED for Innova: 5MT from Toyota R-series data, 6AT copied from Hilux. 205/65R16
    tyreM: 2.114,      // rolling circumference (m)
    manualBox: { ratios: [4.313, 2.330, 1.436, 1.000, 0.838], final: 3.583 },
    autoBox: { ratios: [3.600, 2.090, 1.488, 1.000, 0.687, 0.580], final: 3.909 },
    cvtTopKmh: 168,
    torqueMult: [1.1, 0.82, 0.62, 0.5, 0.43, 0.36], // pull per gear (game tuning, not a ratio)
    gripScale: 0.88,
    sus: { k: 76, damp: 6.1, pitchMul: 0.008, rollMul: 0.0088, rideH: 0.09 },
    bodyScale: [1.04, 1.18, 1.08],
    defaultColor: 0x7b859a,
    seatRise: 0.18,
    interior: {
      file: "interior_innova_v3.glb",
      eye: [0.38, 1.59, -0.05],
      rpmZero: 0.40, rpmSweep: -3.8,
      speedZero: 0.40, speedSweep: -4.0, speedMaxKmh: 200,
    },
    model: {
      file: "toyota_innova_2017_v2.glb",
      bytes: 2050000,
      length: 4.75,
      halfWidth: 0.93,
      paints: ["Skin"],
    },
    sounds: {
      layers: [
        { rpm: 800, url: "./sounds/innova/idle.wav", raw: true },
        { rpm: 1600, url: "./sounds/innova/rpm_1600.wav", vol: 2.6 },
        { rpm: 2400, url: "./sounds/innova/rpm_2400.wav", vol: 1.8 },
        { rpm: 3400, url: "./sounds/innova/rpm_3400.wav" },
        { rpm: 4400, url: "./sounds/innova/rpm_4400.wav" },
      ],
      start: "./sounds/innova/start.wav",
      gain: 0.56,
      idleBase: 0.54, startVol: 0.30, startXfade: 0.8, // idle as loud as the starter
      pitchMul: 1.0,
      startPitch: 1.0,
    },
  },
  hilux: {
    id: "hilux",
    name: "Toyota Hilux 2.8D",
    short: "HILUX",
    fuel: "diesel",
    vtec: false,
    drivetrain: "rwd",
    hw: 0.95,
    hl: 2.15,
    wheelbase: 2.85,
    maxSteer: 0.6,
    weightKg: 2150,       // kg (stock 2.8L 1GD-FTV 4x4)
    hp: 204,
    torqueNm: 500,
    idleRpm: 700,
    redline: 4400,
    limiterRpm: 4600,     // fuel cut
    dialMax: 6000,
    launchRpm: 2200,
    driveForceN: 13072,   // N (6.08 m/s^2 * 2150 kg)
    reverseForceN: 6863,  // N
    brakeForceN: 15910,   // N (~7.4 m/s^2 heavy pickup)
    // 2.8 1GD: Toyota UK spec sheet, 6MT / 6AT. 265/65R17
    tyreM: 2.439,      // rolling circumference (m)
    manualBox: { ratios: [4.784, 2.423, 1.443, 1.000, 0.777, 0.643], final: 3.583 },
    autoBox: { ratios: [3.600, 2.090, 1.488, 1.000, 0.687, 0.580], final: 3.909 },
    cvtTopKmh: 175,
    torqueMult: [1.18, 0.86, 0.65, 0.52, 0.45, 0.37], // pull per gear (game tuning, not a ratio)
    gripScale: 0.84,
    sus: { k: 66, damp: 5.4, pitchMul: 0.0094, rollMul: 0.0104, rideH: 0.14 },
    bodyScale: [1.06, 1.24, 1.14],
    defaultColor: 0xe6ecf5,
    seatRise: 0.26,
    interior: {
      file: "interior_hilux_v3.glb",
      eye: [0.42, 1.48, 0.00],
      rpmZero: 0.40, rpmSweep: -3.8,
      speedZero: 0.40, speedSweep: -4.0, speedMaxKmh: 200,
      fuelZero: 0.35, tempZero: 0.05,
    },
    // Credit: "Toyota Hilux 2007" by David_Holiday (Sketchfab), CC-BY-4.0.
    model: {
      file: "toyota_hilux_2007_v2.glb",
      bytes: 1269548,
      length: 5.1,
      halfWidth: 0.95,
      paints: ["vpc_v1_006_carpaint_1"],
    },
    sounds: {
      layers: [
        { rpm: 800, url: "./sounds/hilux/idle.wav", raw: true },
        { rpm: 1500, url: "./sounds/hilux/rpm_1500.wav" },
        { rpm: 2300, url: "./sounds/hilux/rpm_2300.wav" },
        { rpm: 3500, url: "./sounds/hilux/rpm_3500.wav" },
        { rpm: 4100, url: "./sounds/hilux/rpm_4100.wav" },
      ],
      start: "./sounds/hilux/start.wav",
      gain: 0.58,
      idleBase: 0.52, startVol: 0.30, startXfade: 0.8, // idle as loud as the starter
      pitchMul: 1.0,
      startPitch: 1.0,
    },
  },
};

export const VEHICLE_ORDER = ["civic", "vios", "innova", "hilux"];
// The clutch (H-pattern) car uses the manual box; D and M use the automatic box.
const boxes = new Map();
export function getBox(spec, manual) {
  const key = spec.id + (manual ? ":m" : ":a");
  let box = boxes.get(key);
  if (!box) {
    const { ratios, final } = manual ? spec.manualBox : spec.autoBox;
    box = {
      // road speed at redline in each gear
      tops: ratios.map((r) => (spec.redline / (r * final)) * spec.tyreM * 60 / 1000),
    };
    boxes.set(key, box);
  }
  return box;
}
export const boxFor = (spec, car) => getBox(spec, car.trans === "clutch");
export const getVehicle = (id) => VEHICLES[id] || VEHICLES.civic;
