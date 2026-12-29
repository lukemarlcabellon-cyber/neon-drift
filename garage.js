// Three-level car park (map coordinates). No DOM or 3D code, so the physics can use it.
export const G = { x0: 124, x1: 180, z0: 270, z1: 306, h: 3.2, a: 138, b: 166 };
const lane1 = (x, z) => z >= 298 && x > G.a && x < G.b; // ramp ground -> level 1, climbs east
const lane2 = (x, z) => z <= 278 && x > G.a && x < G.b; // ramp level 1 -> 2, climbs west
export const inGarage = (x, z) => x >= G.x0 && x <= G.x1 && z >= G.z0 && z <= G.z1;

// Highest floor at or just above the car's current height, and its slope along x.
export function garageSurface(x, z, y) {
  const run = G.b - G.a;
  const list = [[0, 0]];
  if (lane1(x, z)) list.push([G.h * (x - G.a) / run, G.h / run]);
  else list.push([G.h, 0]);
  if (lane2(x, z)) list.push([G.h + G.h * (G.b - x) / run, -G.h / run]);
  else list.push([2 * G.h, 0]);
  let best = list[0];
  for (const s of list) if (s[0] <= y + 0.6 && s[0] >= best[0]) best = s;
  return { y: best[0], sx: best[1] };
}

// Walls only block cars whose height is between y0 and y1.
export const garageWalls = () => {
  const w = (x, z, wx, wz, y0, y1) => ({ x, z, w: wx, d: wz, y0, y1, kind: "gwall" });
  const { x0, x1, z0, z1, a, b } = G;
  return [
    w(x0 - 0.4, z0, 0.4, z1 - z0, -1, 9), w(x1, z0, 0.4, z1 - z0, -1, 9), w(x0, z1, x1 - x0, 0.4, -1, 9),
    w(x0, z0 - 0.4, 2, 0.4, -1, 9), w(136, z0 - 0.4, x1 - 136, 0.4, -1, 9), w(126, z0 - 0.4, 10, 0.4, 2, 9), // entrance
    w(a, 297.7, b - a, 0.3, -1, 4.2), w(a, 278, b - a, 0.3, 2.6, 8),
    w(a - 0.3, 298, 0.3, 8, 2, 4.5), w(b, 298, 0.3, 8, -1, 2), // ramp 1 ends
    w(b, 270, 0.3, 8, 5, 8), w(a - 0.3, 270, 0.3, 8, 2, 4.5),  // ramp 2 ends
    ...[[a, 288], [152, 288], [b, 288]].map(([x, z]) => w(x - 0.3, z - 0.3, 0.6, 0.6, -1, 5)), // pillars
  ];
};
