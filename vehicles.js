// Real-world vehicle specs for NEON DRIFT (RPM, power, diesel/gas sound, suspension).
export const VEHICLES = {
  civic: {
    id: "civic",
    name: "Honda Civic EG6",
    short: "EG6",
    fuel: "gas",
    vtec: true,
    idleRpm: 800,
    redline: 6500,
    dialMax: 8000,
    launchRpm: 4000,
    power: 1.0,
    gearTopsKmh: [34, 62, 92, 122, 150, 178],
    torqueMult: [1.0, 0.76, 0.58, 0.47, 0.4, 0.34],
    defaultColor: 0x5ef2ff,
    // Stiff, planted hot-hatch suspension
    sus: { k: 135, damp: 9.8, pitchMul: 0.0046, rollMul: 0.0048, rideH: 0 },
    gripScale: 1.04,
    brakeScale: 1.05,
    bodyScale: [1, 1, 1],
  },
  vios: {
    id: "vios",
    name: "Toyota Vios 1.5",
    short: "VIOS",
    fuel: "gas",
    vtec: false,
    idleRpm: 750,
    redline: 6200,
    dialMax: 8000,
    launchRpm: 3200,
    power: 0.78, // ~107 hp commuter sedan
    gearTopsKmh: [32, 58, 86, 114, 140, 165],
    torqueMult: [1.0, 0.76, 0.58, 0.47, 0.4, 0.33],
    defaultColor: 0xd0d8e8,
    // Soft-balanced compact sedan suspension
    sus: { k: 105, damp: 8.4, pitchMul: 0.006, rollMul: 0.0064, rideH: 0.02 },
    gripScale: 0.96,
    brakeScale: 0.98,
    bodyScale: [1, 1.01, 1.04],
  },
  innova: {
    id: "innova",
    name: "Toyota Innova 2.8D",
    short: "INNOVA",
    fuel: "diesel",
    vtec: false,
    idleRpm: 750,
    redline: 4400,
    dialMax: 6000,
    launchRpm: 2300,
    power: 0.88, // ~170 hp turbodiesel MPV, heavy (~1,850 kg)
    gearTopsKmh: [28, 52, 78, 106, 134, 162],
    torqueMult: [1.08, 0.8, 0.6, 0.48, 0.42, 0.35],
    defaultColor: 0x7b859a,
    // Heavy MPV suspension: taller, softer rebound, more body roll & dive
    sus: { k: 76, damp: 6.1, pitchMul: 0.008, rollMul: 0.0088, rideH: 0.09 },
    gripScale: 0.88,
    brakeScale: 0.9,
    bodyScale: [1.04, 1.18, 1.08],
  },
  hilux: {
    id: "hilux",
    name: "Toyota Hilux 2.8D",
    short: "HILUX",
    fuel: "diesel",
    vtec: false,
    idleRpm: 700,
    redline: 4200,
    dialMax: 6000,
    launchRpm: 2200,
    power: 0.96, // ~201 hp turbodiesel pickup, very heavy (~2,100 kg)
    gearTopsKmh: [28, 54, 82, 112, 142, 172],
    torqueMult: [1.14, 0.84, 0.62, 0.5, 0.44, 0.36],
    defaultColor: 0xe6ecf5,
    // Heavy truck suspension: soft long-travel springs, pronounced dive/squat/roll
    sus: { k: 66, damp: 5.4, pitchMul: 0.0094, rollMul: 0.0104, rideH: 0.14 },
    gripScale: 0.84,
    brakeScale: 0.86,
    bodyScale: [1.06, 1.24, 1.14],
  },
};

export const VEHICLE_ORDER = ["civic", "vios", "innova", "hilux"];
export const getVehicle = (id) => VEHICLES[id] || VEHICLES.civic;
