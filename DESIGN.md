# NEON DRIFT — Technical & Game Design Specification

Plain static Three.js (r160) 3D car parking and free-roam driving simulator for PC and mobile. This document captures every feature, control, level, vehicle spec, physics formula, map coordinate, and rendering rule so the game can be rebuilt cleanly in Unity or another engine.

---

## 1. Architecture & Module Boundaries
- **`vehicles.js`**: Pure vehicle data (`VEHICLES`, `VEHICLE_ORDER`, `getVehicle(id)`). No physics or rendering logic.
- **`physics/`**: Pure simulation with zero dependency on `map.js` or `three`:
  - `car.js`: `makeCar()`, `placeCar(car, p)`, `stepCar(car, input, dt, worldApi)`
  - `engine.js`: ignition crank/flare, torque curve, RPM response, clutch stall & shudder
  - `gearbox.js`: `P/R/N/D/M` selector, 6-speed auto, CVT, sequential manual, H-pattern clutch, launch control
  - `forces.js`: `GRAVITY = 9.81 m/s²`, `a = F / weightKg`, slope grade pull, idle creep, braking, drag, engine braking, weight shift, wheelspin
  - `steering.js`: speed-sensitive steering, bicycle model, FWD understeer / RWD oversteer / AWD balance, slip
  - `airtime.js`: crest takeoff, ballistic flight, landing impact & suspension tilt
  - `collision.js`: SAT oriented bounding box (`satCarRect`) vs axis-aligned and rotated obstacles, `carInsideBay`
- **`map.js`**: Single source of truth for terrain (`heightAt`, `slopeAt`), 3-level car park (`G`), shared materials, `makeRoamWorld()`, 5 `CHALLENGES`, `buildMapScene()`, `makeChunkStreamer()`, `drawMinimap()`, and `createMapApi(world)` (`surfaceAt`, `obstaclesNear`, `heightAhead`).
- **`car-visuals.js` & `gfx.js`**: GLB loading (`*_v2.glb`), material/wheel batching, procedural fallback cars, car picker, player/parked light updates.
- **`cockpit.js`**: Per-car LHD procedural interiors, animated pedals/shifter, live wing mirrors, reverse camera, infotainment canvas, batched via `mergeGeometries`.
  - `interior_vios_v3.glb` (edited): no hanging sun visors; `MIRROR_GLASS_C` follows the rear-view housing outline (UVs cropped to `v 0.38..0.72`); `MIRROR_CAP_L/R` include a rim, back plate and door stalk.
- **`effects.js`**: Skid mark ring buffer (640 quads), tyre smoke & exhaust puff pool (72 sprites), collision spark pool (64 sprites), wet-road planar reflection.
- **`sound.js`**: Real multi-RPM `.wav` crossfading + starter/shutdown one-shots + Web Audio synth fallback.
- **`controls.js`, `lights.js`, `mobile.js`, `game.js`**: Input mapping, touch layout editor, tilt steering, camera, HUD/gauges, and game loop (`60 Hz` fixed physics timestep `FIXED_DT = 1/60`).

---

## 2. Vehicles (`vehicles.js`)
| ID | Name | Fuel | Drivetrain | Mass (`weightKg`) | Power / Torque | Idle / Redline / DialMax | `driveForceN` | `reverseForceN` | `brakeForceN` | `gripScale` | Gear Tops (km/h, 1..6) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `civic` | Honda Civic EG6 | Gas (VTEC) | FWD | `1060` | `168 hp` / `157 Nm` | `800` / `8000` / `9000` | `8480` | `4452` | `10574` | `1.04` | `42, 74, 108, 142, 175, 205` |
| `vios` | Toyota Vios 1.5 | Gas | FWD | `1090` | `107 hp` / `140 Nm` | `750` / `6200` / `8000` | `5930` | `3113` | `10148` | `0.96` | `34, 62, 92, 120, 148, 172` |
| `innova` | Toyota Innova 2.8D | Diesel | RWD | `1600` | `174 hp` / `360 Nm` | `750` / `4400` / `6000` | `9984` | `5242` | `13680` | `0.88` | `30, 56, 84, 114, 142, 168` |
| `hilux` | Toyota Hilux 2.8D | Diesel | RWD | `2150` | `204 hp` / `500 Nm` | `700` / `4200` / `6000` | `13072` | `6863` | `17566` | `0.84` | `30, 58, 88, 120, 150, 175` |

- Dimensions (standardized `.glb`): `hw = 0.95 m`, `hl = 2.15 m`, `maxSteer = 0.6 rad`.
- Wheelbases: `2.7 m` (Civic/Vios), `2.75 m` (Innova), `2.85 m` (Hilux).
- Suspension (`sus: { k, damp, pitchMul, rollMul, rideH }`):
  - Civic: `135 / 9.8 / 0.0046 / 0.0048 / 0`
  - Vios: `105 / 8.4 / 0.006 / 0.0064 / 0.02`
  - Innova: `76 / 6.1 / 0.008 / 0.0088 / 0.09`
  - Hilux: `66 / 5.4 / 0.0094 / 0.0104 / 0.14`

---

### Gearing (real ratios, `manualBox` / `autoBox` in `vehicles.js`)
Gear top speed = `redline / (ratio * final) * tyreM * 60 / 1000`; pull per gear stays `torqueMult` (game tuning). This replaces the Gear Tops column above (`gearTopsKmh`). Clutch mode uses `manualBox`, `D`/`M` use `autoBox`. CVT and reverse are unchanged.

| Car | Manual | Final | Auto | Final | Source status |
|---|---|---|---|---|---|
| Civic EG6 | 3.230 2.105 1.458 1.107 0.848 | 4.400 | 2.600 1.516 1.078 0.772 | 4.333 | published references |
| Vios 1.5 (2007) | 3.545 1.904 1.310 0.969 0.815 | 3.722 | 2.847 1.552 1.000 0.700 | 4.237 | auto sourced; manual final unconfirmed |
| Innova 2.8 | 4.313 2.330 1.436 1.000 0.838 | 3.583 | 3.600 2.090 1.488 1.000 0.687 0.580 | 3.909 | unconfirmed |
| Hilux 2.8 | 4.784 2.423 1.443 1.000 0.777 0.643 | 3.583 | 3.600 2.090 1.488 1.000 0.687 0.580 | 3.909 | Toyota UK spec sheet |

---

## 3. Physics Equations (`physics/`)
- **Surface contract**: `mapApi.surfaceAt(x, z, currentHeight)` returns `{ y, slopeX, slopeZ, canJump }`.
  - Slope along heading: `grade = slopeX * sin(h) + slopeZ * cos(h)`.
  - Gravity deceleration: `GRAVITY * grade / hypot(1, grade)` (`GRAVITY = 9.81 m/s²`).
- **Throttle & Drive Force (`forces.js`)**:
  - Pedal ramp: `moveToward(car.gas, throttle, (throttle ? (freeRev ? 8 : 3.6) : 6) * dt)`.
  - Cruising curve: `thrCurve = min(1, 0.06 + 0.94 * pow(throttle, 1.05))`.
  - Torque curve (`engine.js`, normalized `t = (rpm - idle) / (redline - idle)`):
    - Diesel: `0.72 + 0.42 * sin(PI * pow(t, 0.58))`
    - VTEC: `0.62 + 0.38 * sin(PI * t) + (t > 0.68 ? (t - 0.68) * 0.42 : 0)`
    - Standard gas: `0.64 + 0.36 * sin(PI * t)`
  - Longitudinal acceleration: `a = (driveForce / weightKg)` where `driveForce = dir * thrCurve * driveForceN * launchBoost * engage * torqueCurve * (1 - 0.5 * ratio^3) * torqueMult[gearIdx - 1]`.
  - Braking: `maxBrakeDec = brakeForceN / weightKg`, `dec = maxBrakeDec * (0.16 + 0.84 * brakeAmt)`.
  - Handbrake decel: `13 m/s²`; Park decel: `20 m/s²`; Rolling drag: `0.35 + 0.0006 * v²`.
  - Idle creep: in `D` or `R` with no brake/handbrake and clutch engaged (`> 0.12`), accelerates at `1.2 m/s²` up to `1.7 m/s` (`~6.1 km/h`). Off in clutch mode while `car.bog` is set.
- **Gearbox & Clutch (`gearbox.js`)**:
  - Modes: `auto` (6-speed with `0.65 s` lift-off upshift hold, `upMin = downAt + 0.10` anti-hunting hysteresis, and smooth shift RPM glide), `cvt` (`cvtRatio` `0.58..3.4`), `clutch` (H-pattern + sequential + analog clutch `0..1`), plus temporary `M` sequential shift mode.
  - Shift lock: cannot leave `P` without brake; `P` and `R` require `|v| <= 1.5/3.6 m/s`.
  - Clutch bite: `engage = clamp01((0.65 - clutch) / 0.30)`. The pedal springs back at most `0.9 /s` below `2 m/s` (smooth pull-away) and follows at once when rolling; manual shifts have no drive cut.
  - Quick release: the raw pedal goes from `> 0.6` to `< 0.15` within `0.8 s` (a clutch key always counts as quick).
  - Stall rule (`PULL_GAS` in `engine.js`), applies while road speed is below 60% of the gear's idle speed: 1st/2nd/R stall on a quick release with gas `< 0.08`; 3rd needs a slow release and gas `>= 0.45`; 4th a slow release and gas `>= 0.8`; 5th/6th cannot pull away. A gear that cannot pull (`car.bog`) gets no drive force, creep or idle governor.
  - Stall trigger: RPM `< 500` with engage `> 0.5` for `0.25 s`, also when braked to a stop in gear. Anti-stall ON disables `car.bog` and the stall. Restart with ENG while holding the clutch or in neutral.
  - Launch control (`Free Roam`): `D` + stopped + armed + brake + gas holds `launchRpm`; releasing brake launches with `1.15x` boost until `100 km/h` (`LAUNCH_TOP = 27.78 m/s`).
- **Steering (`steering.js`)**:
  - `PARK_SPEED = 20/3.6 m/s`, `UNDERSTEER_SPEED = 20 m/s`, `STEER_RATE = 3.2 rad/s`.
  - Spec-driven understeer: `massFactor = clamp(weightKg / 1200, 0.85, 1.35)`, `pwrFactor = clamp((hp*0.5 + torqueNm*0.5) / weightKg / 0.16, 0.75, 1.25)`, `underMult = baseUnder * massFactor`, `reach = wheelbase * (1 + underMult * ((|v| - PARK_SPEED) / UNDERSTEER_SPEED)^2)`.
  - `wanted = (v / reach) * tan(steer)`, clamped by `grip / |v|` (`TYRE_GRIP = 9.2`, `GRIP_ON_GAS = 7.4`, `GRIP_BRAKING = 10.2`).
  - RWD adds controllable `oversteer` slip angle under throttle above `PARK_SPEED`.
- **Rough-Road Suspension (`game.js`)**:
  - Body-only pitch, roll, and heave scaled by `sqrt(1100 / weightKg)` and `100 / sus.k`, smoothed via `1 - exp(-dt * 12)` (no sudden entry/exit jumps), full below `20 km/h`, fading smoothly `20..60 km/h`, steady above `60 km/h`, with zero camera shake.
  - Per-wheel unsprung spring-damper (`FL`, `FR`, `RL`, `RR`; `k = 240`, `damp = 16`, clamped `-0.08..0.14 m`) tracks `roughAt` at all speeds with realistic rebound.
- **Engine Start Vibration (`physics/engine.js`, `game.js`, `cockpit.js`)**:
  - `car.flareTimer` (`0.38 s`) counts down only after `car.cranking` (`0.65 s`) finishes.
  - Cranking produces a small, quick, uneven shake; engine catch (`flareTimer`) produces a stronger jolt fading smoothly to idle; shutoff produces none.
  - Applied to car body, cabin, steering wheel, and shifter (scaled `civic 0.35`, `vios 0.50`, `innova 0.80`, `hilux 1.00`) while keeping the first-person camera steady.
- **Airtime (`airtime.js`)**:
  - Only when `surface.canJump` is true (disabled inside car park), `|v| > 12 m/s`, and road drops `> 0.08 m` below ballistic trajectory in `0.25 s`.
  - Ballistic integration uses `GRAVITY = 9.81 m/s²`.
- **Collision (`collision.js`)**:
  - 4-iteration SAT OBB vs rect (`{ x, z, w, d, angle }`), `y0..y1` height filtering for multi-storey car park walls.

---

## 4. Controls & UI
- **Desktop**: `W/S` or `Up/Down` (gas/brake), `A/D` or `Left/Right` (steer), `Space` (handbrake), `P/R/N/D/M` or `E/Q` (gears), `1-6` (H-pattern slots), `C` (camera), `V` (vehicle), `T` (transmission), `I` (ignition tap = start/stop, hold 2s = emergency kill), `L` (launch control), `Z/X` (turn signals), `H` (headlights), `F3` (perf HUD). All keys rebindable in Controls modal.
- **Mobile**: Touch buttons, analog steer slider/wheel/tilt, gradual gas/brake/clutch sliders, drag-and-drop layout editor (`portrait` & `landscape` saved separately), chase drag-orbit + pinch zoom.

---

## 5. Map & Levels (`map.js`)
- **Free Roam (`1400 m × 900 m`)**:
  - North straight highway (`z = 30`, `22m` wide, `1360m` long) & South boulevard (`z = 780`, `22m` wide).
  - City grid (`x: 40..540, z: 30..230`, `18m` avenues, `x=40` and `x=140` terminate at residential street `z=260`, `16m` wide), Central Parking Lot, East Drift Plaza, 3-level Car Park (`G: x 124..180, z 270..306, h 3.2m`).
  - Winding mountain road (`WIND: x 265..620, z ~380, hw 8m`), `9%` & `14%` climbs to summit viewpoint (`x 438..526`), `-10%` descent into rural valley (`z = 480`, rural houses & rest stop lot).
  - `160 m × 160 m` spatial chunks (`makeChunkStreamer`) + `220m` North-up minimap.
- **Coastal town** (`x 831..1349`): beach road `z 806..820`, 11 houses, sand `z 822..856`, sea from `z 856`, drivable pier `x 1000..1010` to `z 890`.
- **Port drift yard** (`x 40..229, z 630..769`): 9 containers, water south of the boulevard.
- **Night market** (`x 850..980, z 620..700`): 18 stalls, 8 parking bays.
- **Scenery**: grass ground, dirt shoulders, grass tufts and rocks (no collision), plaster/glass/brick building facades, neon shop signs.
- **Tunnel** (`x 1140..1300`, rural road `z 480`) and **sea bridge** (`x 1060..1314, z 872..884`). Trees are decoration only.
- **Touge** (`x 249..531, z 600..720`): three legs and two hairpins on the west-east hill slope. West ring road at `x 11..29`.
- **Offroad and sugarcane** (`x 849..1111, z 250..446`): dirt trails, cane fields, bumpy mud from `z 345`. Automatic only downshifts for engine braking when off the gas.
- **Offroad**: winding trails; `roughAt` bumps move each wheel from `z 345`. **Automatic**: revs and shift points follow the gas pedal on all roads, with part-throttle kickdown.
- **Relief**: `reliefAt(x, z)` adds north-south climbs to the touge (5m) and offroad (3m); `applyRelief` bends scenery to match. Wheel bumps are relative to the car centre.
- **Loose ground** (`looseAt`): grass, sand and offroad give suspension chatter, wheelspin and more understeer. **Road handling**: less understeer, scaled by weight, power and torque. **Handbrake**: double tap below 7 km/h locks it; one tap releases.
- **Graphics tiers** thin grass, rocks and cane (LOW 25%, MEDIUM 60%, HIGH 100%); resolution is unchanged. **Sound**: Civic/Vios layers are pitch-matched; diesel idle matches the starter.
- **5 Parking Challenges (`CHALLENGES`)**:
  1. `First Bay` (`70×46m`, forward parking, par `12s`)
  2. `Back It In` (`72×50m`, reverse parking, par `15s`)
  3. `Tight Turn` (`78×52m`, forward side bay around divider, par `20s`)
  4. `Parallel Park` (`74×44m`, curb-side parallel bay, par `35s`)
  5. `Full Lot` (`84×58m`, chicane reverse side bay, par `30s`)
- **Win condition**: All 4 car corners inside `world.target` and `|v| < 0.15 m/s` for `0.4 s`.
- **Stars**: `3★` if `hits === 0 && time <= par`; `2★` if `hits <= 2 && time <= par * 1.6`; else `1★`.
