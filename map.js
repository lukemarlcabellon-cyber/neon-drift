// NEON DRIFT — Single source of truth for map layout, terrain, car park, scenery, chunking, and minimap.
// Belongs here: all world geometry, materials, terrain heights, obstacles, CHALLENGES, and minimap.
// Does NOT belong here: car physics, audio, or DOM/UI.

import * as THREE from "./vendor/three.module.min.js";
import { mergeStatic } from "./mobile.js";

// ========== 1. TERRAIN & CAR PARK ==========
const TERRAIN_STEP = 2;     // m per height sample along X
const TERRAIN_HALF = 700;   // m half-width (1400 m total)
const MOUNTAIN_PROFILE = [
  [270, 0], [278, .09], [336, .09], [344, 0],
  [362, 0], [370, .14], [430, .14], [438, 0],
  [526, 0], [536, -.10], [642, -.10], [652, 0],
  [668, 0], [676, .04], [708, .04], [716, 0],
  [724, 0], [732, -.04], [764, -.04], [772, 0],
];
const gradeAt = (x) => {
  for (let i = 1; i < MOUNTAIN_PROFILE.length; i++) {
    if (x >= MOUNTAIN_PROFILE[i - 1][0] && x < MOUNTAIN_PROFILE[i][0]) {
      const a = MOUNTAIN_PROFILE[i - 1], b = MOUNTAIN_PROFILE[i];
      return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
    }
  }
  return 0;
};
const H = [0];
for (let x = 0; x < 1400; x += TERRAIN_STEP) H.push(H[H.length - 1] + (gradeAt(x + .5) + gradeAt(x + 1.5)));

let hillsOn = false;
let carLevelY = 0;
export const enableHills = (v) => { hillsOn = v; };
export const setCarLevel = (y) => { carLevelY = y; };

export function heightAt(wx) {
  if (!hillsOn) return 0;
  const t = Math.max(0, Math.min(H.length - 1, (wx + TERRAIN_HALF) / TERRAIN_STEP));
  const i = Math.min(H.length - 2, Math.floor(t));
  return H[i] + (H[i + 1] - H[i]) * (t - i);
}
export const slopeAt = (wx) => (heightAt(wx + 1) - heightAt(wx - 1)) / 2;
export const fxHeight = (wx) => (carLevelY > 0.05 ? carLevelY : heightAt(wx));

// Three-level car park (map coordinates)
export const G = { x0: 124, x1: 180, z0: 270, z1: 306, h: 3.2, a: 138, b: 166 };
const lane1 = (x, z) => z >= 298 && x > G.a && x < G.b;
const lane2 = (x, z) => z <= 278 && x > G.a && x < G.b;
export const inGarage = (x, z) => x >= G.x0 && x <= G.x1 && z >= G.z0 && z <= G.z1;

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

export function garageWalls() {
  const w = (x, z, wx, wz, y0, y1) => ({ x, z, w: wx, d: wz, y0, y1, kind: "gwall", angle: 0 });
  const { x0, x1, z0, z1, a, b } = G;
  return [
    w(x0 - 0.4, z0, 0.4, z1 - z0, -1, 9), w(x1, z0, 0.4, z1 - z0, -1, 9), w(x0, z1, x1 - x0, 0.4, -1, 9),
    w(x0, z0 - 0.4, 2, 0.4, -1, 9), w(136, z0 - 0.4, x1 - 136, 0.4, -1, 9), w(126, z0 - 0.4, 10, 0.4, 2, 9),
    w(a, 297.7, b - a, 0.3, -1, 4.2), w(a, 278, b - a, 0.3, 2.6, 8),
    w(a - 0.3, 298, 0.3, 8, 2, 4.5), w(b, 298, 0.3, 8, -1, 2),
    w(b, 270, 0.3, 8, 5, 8), w(a - 0.3, 270, 0.3, 8, 2, 4.5),
    ...[[a, 288], [152, 288], [b, 288]].map(([x, z]) => w(x - 0.3, z - 0.3, 0.6, 0.6, -1, 5)),
  ];
}

function drape(geo, matrix) {
  const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(matrix);
  const names = ["position", "normal", "uv"].filter((n) => g.attributes[n]);
  const out = names.map(() => []);
  const count = g.attributes.position.count;
  const clip = (poly, limit, sign) => poly.flatMap((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const da = sign * (a[0][0] - limit), db = sign * (b[0][0] - limit);
    const res = da >= 0 ? [a] : [];
    if (da * db < 0) {
      const t = da / (da - db);
      res.push(a.map((v, k) => v.map((c, j) => c + (b[k][j] - c) * t)));
    }
    return res;
  });
  for (let i = 0; i < count; i += 3) {
    const tri = [0, 1, 2].map((k) => names.map((n) => {
      const a = g.attributes[n];
      return [a.getX(i + k), a.getY(i + k), a.getZ(i + k)].slice(0, a.itemSize);
    }));
    const xs = tri.map((v) => v[0][0]);
    for (let x = Math.floor(Math.min(...xs) / TERRAIN_STEP) * TERRAIN_STEP; x < Math.max(...xs); x += TERRAIN_STEP) {
      const poly = clip(clip(tri, x, 1), x + TERRAIN_STEP, -1);
      for (let k = 1; k + 1 < poly.length; k++) {
        for (const v of [poly[0], poly[k], poly[k + 1]]) {
          names.forEach((n, j) => out[j].push(...(n === "position" ? [v[j][0], v[j][1] + heightAt(v[j][0]), v[j][2]] : v[j])));
        }
      }
    }
  }
  const res = new THREE.BufferGeometry();
  names.forEach((n, j) => res.setAttribute(n, new THREE.Float32BufferAttribute(out[j], g.attributes[n].itemSize)));
  return res;
}

export function applyHills(root) {
  if (!hillsOn) return;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3(), m = new THREE.Matrix4(), c = new THREE.Vector3();
  const lift = () => heightAt(box.max.x - box.min.x > 8 ? box.max.x : box.getCenter(c).x);
  for (const o of [...root.children]) {
    if (o.isInstancedMesh) {
      o.geometry.computeBoundingBox();
      const flat = [];
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        box.copy(o.geometry.boundingBox).applyMatrix4(m);
        if (box.max.y < 0.6) flat.push(m.clone());
        else { m.elements[13] += lift(); o.setMatrixAt(i, m); }
      }
      if (flat.length) {
        const keepFlat = [];
        for (const mat of flat) {
          box.copy(o.geometry.boundingBox).applyMatrix4(mat);
          let flatSpan = true;
          for (let x = Math.floor(box.min.x / TERRAIN_STEP) * TERRAIN_STEP; x <= box.max.x + TERRAIN_STEP; x += TERRAIN_STEP) {
            if (heightAt(x) !== 0) { flatSpan = false; break; }
          }
          if (flatSpan) keepFlat.push(mat);
          else {
            const mesh = new THREE.Mesh(drape(o.geometry, mat), o.material);
            mesh.receiveShadow = o.receiveShadow;
            mesh.userData = { ...o.userData };
            root.add(mesh);
          }
        }
        if (keepFlat.length !== flat.length) {
          keepFlat.forEach((mat, idx) => o.setMatrixAt(idx, mat));
          o.count = keepFlat.length;
          o.instanceMatrix.needsUpdate = true;
          o.boundingSphere = null;
          if (!keepFlat.length) root.remove(o);
        }
      } else {
        o.instanceMatrix.needsUpdate = true;
        o.boundingSphere = null;
      }
      continue;
    }
    if (o.userData.lift !== undefined) { o.position.y += o.userData.lift; continue; }
    box.setFromObject(o);
    if (o.isMesh && box.max.y < 0.6) {
      const h0 = heightAt(box.min.x);
      let flatSpan = true;
      for (let x = Math.floor(box.min.x / TERRAIN_STEP) * TERRAIN_STEP; x <= box.max.x + TERRAIN_STEP; x += TERRAIN_STEP) {
        if (Math.abs(heightAt(x) - h0) > 1e-4) { flatSpan = false; break; }
      }
      if (!flatSpan) {
        o.geometry = drape(o.geometry, o.matrixWorld);
        o.position.set(0, 0, 0);
        o.rotation.set(0, 0, 0);
        o.scale.set(1, 1, 1);
      } else if (h0 !== 0) {
        o.position.y += h0;
      }
    } else if (o.isLineSegments && box.max.y < 0.6) o.visible = false;
    else o.position.y += box.isEmpty() ? heightAt(o.position.x) : lift();
  }
}

// ========== 2. SHARED MAP MATERIALS & TEXTURES ==========
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_PLANE = new THREE.PlaneGeometry(1, 1);

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeAsphaltTextures() {
  const S = 512;
  const diffC = document.createElement("canvas"), bumpC = document.createElement("canvas"), roughC = document.createElement("canvas");
  diffC.width = diffC.height = bumpC.width = bumpC.height = roughC.width = roughC.height = S;
  const dx = diffC.getContext("2d"), bx = bumpC.getContext("2d"), rx = roughC.getContext("2d");
  const dImg = dx.createImageData(S, S), bImg = bx.createImageData(S, S), rImg = rx.createImageData(S, S);
  const rng = mulberry32(1337);
  for (let y = 0; y < S; y++) {
    const ty = (y / S) * Math.PI * 2;
    for (let x = 0; x < S; x++) {
      const tx = (x / S) * Math.PI * 2;
      const i = (y * S + x) * 4;
      // Seamless multi-frequency mineral variation + subtle longitudinal wear
      const macro = Math.sin(tx * 2 + ty) * 3.5 + Math.cos(tx - ty * 3 + 0.6) * 2.5;
      const wear = Math.sin(tx * 4) * 2.2;
      const grain = (rng() - 0.5) * 26;
      const speck = rng() > 0.90 ? 18 : rng() < 0.08 ? -12 : 0;
      const base = Math.max(22, Math.min(78, Math.round(38 + macro + wear + grain * 0.45 + speck * 0.55)));
      dImg.data[i] = base;
      dImg.data[i + 1] = Math.min(82, base + 1);
      dImg.data[i + 2] = Math.min(90, base + 6);
      dImg.data[i + 3] = 255;
      const bVal = Math.max(0, Math.min(255, Math.round(128 + grain * 2.4 + speck * 1.9)));
      bImg.data[i] = bImg.data[i + 1] = bImg.data[i + 2] = bVal; bImg.data[i + 3] = 255;
      const rVal = Math.max(175, Math.min(242, Math.round(212 - wear * 2.0 + grain * 0.55)));
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = rVal; rImg.data[i + 3] = 255;
    }
  }
  dx.putImageData(dImg, 0, 0); bx.putImageData(bImg, 0, 0); rx.putImageData(rImg, 0, 0);
  // Crushed granite & quartz aggregate chips
  for (let i = 0; i < 4200; i++) {
    const px = rng() * (S - 4), py = rng() * (S - 4), r = 0.5 + rng() * 1.35;
    const v = rng() > 0.72 ? 64 + Math.floor(rng() * 44) : 34 + Math.floor(rng() * 30);
    dx.fillStyle = `rgb(${v},${v + 1},${v + 6})`; dx.beginPath(); dx.arc(px + 2, py + 2, r, 0, Math.PI * 2); dx.fill();
    bx.fillStyle = rng() > 0.5 ? "rgb(190,190,190)" : "rgb(95,95,95)"; bx.fillRect(px + 1, py + 1, r * 1.5, r * 1.5);
  }
  // Fine weathered hairline cracks (kept inside tile)
  dx.strokeStyle = "rgba(8,9,14,0.48)"; dx.lineWidth = 1.1;
  for (let i = 0; i < 6; i++) {
    let px = 80 + rng() * 352, py = 80 + rng() * 352;
    dx.beginPath(); dx.moveTo(px, py);
    for (let j = 0; j < 7; j++) { px += (rng() - 0.5) * 22; py += rng() * 13; dx.lineTo(px, py); }
    dx.stroke();
  }
  const wrap = (c, srgb) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 8;
    return t;
  };
  return { map: wrap(diffC, true), bumpMap: wrap(bumpC, false), roughnessMap: wrap(roughC, false) };
}

function makeGroundTexture() {
  const S = 512, c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d"), img = x.createImageData(S, S), rng = mulberry32(2048);
  for (let py = 0; py < S; py++) {
    const uy = (py / S) * Math.PI * 2;
    for (let px = 0; px < S; px++) {
      const ux = (px / S) * Math.PI * 2, i = (py * S + px) * 4;
      const patch = 0.5 + 0.28 * Math.sin(ux * 2 + uy) + 0.22 * Math.cos(ux - uy * 2 + 0.8);
      const n = (rng() - 0.5) * 16;
      const r = Math.max(20, Math.min(130, Math.round(62 + patch * 26 + n)));
      const g = Math.max(24, Math.min(165, Math.round(94 + patch * 34 + n)));
      const b = Math.max(20, Math.min(82, Math.round(42 + patch * 14 + n * 0.8)));
      img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
  for (let i = 0; i < 5000; i++) { // grass blades
    const v = Math.floor(rng() * 40);
    x.fillStyle = `rgb(${66 + v},${108 + v},${40 + Math.floor(v / 2)})`;
    x.fillRect(rng() * (S - 2), rng() * (S - 6), 1.5, 3 + rng() * 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 8;
  return t;
}

function makeBarkTexture() {
  const S = 128, c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d"), rng = mulberry32(712);
  x.fillStyle = "#4a372d"; x.fillRect(0, 0, S, S);
  for (let i = 0; i < 180; i++) {
    const px = rng() * S, py = rng() * S, h = 14 + rng() * 32;
    const v = rng() > 0.5 ? 24 : -18;
    x.fillStyle = `rgb(${74 + v},${55 + v},${45 + Math.round(v * 0.7)})`;
    x.fillRect(px, py, 2 + rng() * 2, h);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function makeFoliageTexture() {
  const S = 128, c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d"), rng = mulberry32(919);
  x.fillStyle = "#2d5c46"; x.fillRect(0, 0, S, S);
  for (let i = 0; i < 650; i++) {
    const d = Math.round((rng() - 0.5) * 34);
    x.fillStyle = `rgb(${40 + d},${86 + d},${64 + Math.round(d * 0.7)})`;
    x.fillRect(rng() * S, rng() * S, 3 + rng() * 3, 2 + rng() * 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function makeConcreteTexture() {
  const S = 256, c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d"), rng = mulberry32(404);
  x.fillStyle = "#3c3e4d"; x.fillRect(0, 0, S, S);
  for (let i = 0; i < 3600; i++) { const v = 46 + Math.floor(rng() * 34); x.fillStyle = `rgb(${v},${v + 2},${v + 8})`; x.fillRect(rng() * S, rng() * S, 2, 2); }
  for (let i = 0; i < 40; i++) { x.fillStyle = "rgba(20,20,30,0.10)"; x.beginPath(); x.arc(20 + rng() * 216, 20 + rng() * 216, 4 + rng() * 14, 0, Math.PI * 2); x.fill(); }
  x.strokeStyle = "rgba(14,14,22,0.52)"; x.lineWidth = 2;
  for (let y = 0; y < S; y += 64) { x.beginPath(); x.moveTo(0, y); x.lineTo(S, y); x.stroke(); }
  for (let xp = 0; xp < S; xp += 128) { x.beginPath(); x.moveTo(xp, 0); x.lineTo(xp, S); x.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 8;
  return t;
}

function makeBuildingTextures(variant) {
  const W = 256, H = 512, diff = document.createElement("canvas"), emis = document.createElement("canvas");
  diff.width = emis.width = W; diff.height = emis.height = H;
  const dx = diff.getContext("2d"), ex = emis.getContext("2d"), rng = mulberry32(900 + variant * 77);
  const v = variant % 3; // 0 plaster apartments, 1 glass office, 2 brick
  dx.fillStyle = ["#b9ad99", "#5d7180", "#8c4f3d"][v]; dx.fillRect(0, 0, W, H);
  ex.fillStyle = "#000"; ex.fillRect(0, 0, W, H);
  for (let i = 0; i < 4000; i++) { dx.fillStyle = rng() > 0.5 ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.09)"; dx.fillRect(rng() * W, rng() * H, 2, 2); }
  if (v === 2) { dx.fillStyle = "rgba(220,205,190,0.35)"; for (let y = 0, n = 0; y < H; y += 8, n++) { dx.fillRect(0, y, W, 1); for (let x = (n % 2) * 8; x < W; x += 16) dx.fillRect(x, y, 1, 8); } }
  const cols = v === 1 ? 6 : 5, rows = 12, cw = W / cols, rh = H / rows;
  const px = v === 1 ? 2 : 11, top = v === 1 ? 4 : 9;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw + px, y = r * rh + top, w = cw - px * 2, h = rh - top - (v === 1 ? 4 : 9);
      if (v !== 1) { dx.fillStyle = "#e4ded2"; dx.fillRect(x - 2, y - 2, w + 4, h + 4); }
      const g = dx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, "#9fc0d4"); g.addColorStop(0.45, "#3d5568"); g.addColorStop(1, "#1f2d3a");
      dx.fillStyle = g; dx.fillRect(x, y, w, h);
      dx.fillStyle = v === 1 ? "#aab6bf" : "#d8d2c6"; dx.fillRect(x + w / 2 - 1, y, 2, h);
      if (rng() < 0.35) { dx.fillStyle = ["#d9c9a3", "#a8553f", "#6f8f7a", "#cfd3d6"][Math.floor(rng() * 4)]; dx.fillRect(x, y, w, h * (0.25 + rng() * 0.55)); }
      if (v !== 1 && rng() < 0.18) { dx.fillStyle = "#c4c7c8"; dx.fillRect(x + 3, y + h - 7, w - 6, 9); }
      if (v !== 1) { dx.fillStyle = "rgba(0,0,0,0.3)"; dx.fillRect(x - 3, y + h + 2, w + 6, 3); }
      if (rng() < 0.4) { ex.fillStyle = rng() < 0.8 ? "#ffd79a" : "#cfe6ff"; ex.globalAlpha = 0.5 + rng() * 0.5; ex.fillRect(x + 1, y + 1, w - 2, h - 2); ex.globalAlpha = 1; }
    }
    dx.fillStyle = "rgba(0,0,0,0.25)"; dx.fillRect(0, r * rh, W, 3);
  }
  const wrap = (c) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  return { map: wrap(diff), emissiveMap: wrap(emis) };
}

function makeRadialSpriteTexture(stops) {
  const S = 128, c = document.createElement("canvas"); c.width = c.height = S;
  const x = c.getContext("2d"), g = x.createRadialGradient(64, 64, 2, 64, 64, 64);
  for (const [p, col] of stops) g.addColorStop(p, col);
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function makeStripeTexture() {
  const c = document.createElement("canvas"); c.width = 64; c.height = 32;
  const x = c.getContext("2d");
  x.fillStyle = "#4b4f78"; x.fillRect(0, 0, 64, 32);
  x.fillStyle = "#ffb84d";
  for (let i = -32; i < 96; i += 24) {
    x.beginPath(); x.moveTo(i, 32); x.lineTo(i + 12, 32); x.lineTo(i + 28, 0); x.lineTo(i + 16, 0); x.closePath(); x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 1); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makePMarkerTexture() {
  const c = document.createElement("canvas"); c.width = 128; c.height = 128;
  const x = c.getContext("2d");
  x.strokeStyle = "#5ef2ff"; x.lineWidth = 6; x.strokeRect(10, 10, 108, 108);
  x.fillStyle = "#5ef2ff"; x.font = "700 84px system-ui,sans-serif"; x.textAlign = "center"; x.textBaseline = "middle";
  x.fillText("P", 64, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function makeWaterShaderMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.45, 0.82, 0.31) },
      uSunCol: { value: new THREE.Color(0xe4ecff) },
      uZenith: { value: new THREE.Color(0x03040b) },
      uHorizon: { value: new THREE.Color(0x0c1026) },
      uFogDensity: { value: 0.0042 },
      uSpecAmt: { value: 1.0 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunCol;
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform float uFogDensity;
      uniform float uSpecAmt;
      varying vec3 vWorldPos;

      void main() {
        vec2 p = vWorldPos.xz;
        float t = uTime;
        float w1 = sin(p.x * 0.28 + p.y * 0.19 + t * 1.45) * 0.035;
        float w2 = cos(p.x * 0.17 - p.y * 0.33 + t * 1.15) * 0.030;
        float w3 = sin((p.x + p.y) * 0.55 - t * 2.1) * 0.015;
        vec3 n = normalize(vec3(-(w1 + w3), 1.0, -(w2 - w3)));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndv = max(dot(viewDir, n), 0.0);
        float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 4.0);

        vec3 reflDir = reflect(-viewDir, n);
        float rh = clamp(reflDir.y, 0.0, 1.0);
        vec3 skyRefl = mix(uHorizon, uZenith, smoothstep(0.0, 0.65, rh));
        vec3 deepCol = mix(vec3(0.015, 0.06, 0.11), uHorizon * 0.38, 0.45);
        vec3 col = mix(deepCol, skyRefl, fresnel * 0.88);

        if (uSpecAmt > 0.01) {
          vec3 sDir = normalize(uSunDir);
          vec3 hVec = normalize(sDir + viewDir);
          float spec = pow(max(dot(n, hVec), 0.0), 110.0) * 1.15 * uSpecAmt;
          col += uSunCol * spec * smoothstep(-0.02, 0.15, sDir.y);
        }

        float dist = length(cameraPosition - vWorldPos);
        float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        col = mix(col, uHorizon, clamp(fogF, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
    toneMapped: false,
    fog: false,
  });
}

export function createMapMaterials() {
  const asphalt = makeAsphaltTextures();
  const groundTex = makeGroundTexture();
  const barkTex = makeBarkTexture();
  const foliageTex = makeFoliageTexture();
  const concreteTex = makeConcreteTexture();
  const lampPoolTex = makeRadialSpriteTexture([[0, "rgba(255,226,175,0.62)"], [0.45, "rgba(255,195,120,0.22)"], [1, "rgba(0,0,0,0)"]]);
  const lampHaloTex = makeRadialSpriteTexture([[0, "rgba(255,244,214,0.95)"], [0.3, "rgba(255,205,130,0.42)"], [1, "rgba(0,0,0,0)"]]);
  const bldgVariants = [0, 1, 2].map((v) => {
    const bt = makeBuildingTextures(v);
    return new THREE.MeshStandardMaterial({ map: bt.map, emissive: new THREE.Color(0xffffff), emissiveMap: bt.emissiveMap, emissiveIntensity: 1.25, roughness: 0.72, metalness: 0.06 });
  });
  return {
    ground: new THREE.MeshStandardMaterial({ map: groundTex, bumpMap: asphalt.bumpMap, bumpScale: 0.015, color: 0xaab49a, roughness: 0.96, metalness: 0.02 }),
    road: new THREE.MeshStandardMaterial({ map: asphalt.map, bumpMap: asphalt.bumpMap, bumpScale: 0.020, roughnessMap: asphalt.roughnessMap, color: 0x76788e, roughness: 0.84, metalness: 0.12 }),
    lot: new THREE.MeshStandardMaterial({ map: asphalt.map, bumpMap: asphalt.bumpMap, bumpScale: 0.018, roughnessMap: asphalt.roughnessMap, color: 0x666882, roughness: 0.86, metalness: 0.12 }),
    curb: new THREE.MeshStandardMaterial({ map: concreteTex, bumpMap: concreteTex, bumpScale: 0.015, color: 0xa2a7be, roughness: 0.86, metalness: 0.05 }),
    sidewalk: new THREE.MeshStandardMaterial({ map: concreteTex, bumpMap: concreteTex, bumpScale: 0.01, color: 0x767b92, roughness: 0.90, metalness: 0.04 }),
    crosswalk: new THREE.MeshStandardMaterial({ color: 0xd9e0f7, emissive: 0x1a2238, roughness: 0.65 }),
    bldgVariants,
    bldgRoof: new THREE.MeshStandardMaterial({ map: asphalt.map, color: 0x1e2030, roughness: 0.92, metalness: 0.06 }),
    lampPole: new THREE.MeshStandardMaterial({ color: 0x2b3144, roughness: 0.48, metalness: 0.68 }),
    lampHead: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 2.2, 2.5), toneMapped: true }),
    lampPool: new THREE.MeshBasicMaterial({ map: lampPoolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    lampHalo: new THREE.SpriteMaterial({ map: lampHaloTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55, fog: true }),
    trunk: new THREE.MeshStandardMaterial({ map: barkTex, bumpMap: barkTex, bumpScale: 0.025, color: 0x7b6356, roughness: 0.94, metalness: 0.0 }),
    foliage1: new THREE.MeshStandardMaterial({ map: foliageTex, color: 0x528068, emissive: 0x030c08, roughness: 0.84, metalness: 0.0 }),
    foliage2: new THREE.MeshStandardMaterial({ map: foliageTex, color: 0x679976, emissive: 0x04100a, roughness: 0.82, metalness: 0.0 }),
    barrier: new THREE.MeshStandardMaterial({ map: makeStripeTexture(), roughness: 0.74, metalness: 0.05 }),
    darkTrim: new THREE.MeshStandardMaterial({ color: 0x2e324a, roughness: 0.50, metalness: 0.45 }),
    water: makeWaterShaderMaterial(),
    edgeCyan: new THREE.MeshLambertMaterial({ color: 0xc8ccd8, emissive: 0x0a0c12 }),
    edgePurple: new THREE.MeshLambertMaterial({ color: 0xc8ccd8, emissive: 0x0a0c12 }),
    dash: new THREE.MeshLambertMaterial({ color: 0xb7bce6, emissive: 0x080a10 }),
    bay: new THREE.MeshLambertMaterial({ color: 0xd4d8ea, emissive: 0x0a0c12 }),
    targetFill: new THREE.MeshBasicMaterial({ color: 0x5ef2ff, transparent: true, opacity: 0.14 }),
    targetLine: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 2.0, 2.4), toneMapped: false }),
    pmark: new THREE.MeshBasicMaterial({ map: makePMarkerTexture(), transparent: true, opacity: 0.95 }),
    lineCyan: new THREE.LineBasicMaterial({ color: 0x5ef2ff, transparent: true, opacity: 0.48 }),
    trimCyan: new THREE.MeshLambertMaterial({ color: 0x8e929e, emissive: 0x06080c }),
    trimPurple: new THREE.MeshLambertMaterial({ color: 0x8e929e, emissive: 0x06080c }),
    haloMats: [
      new THREE.MeshBasicMaterial({ color: 0x5ef2ff, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false }),
      new THREE.MeshBasicMaterial({ color: 0xb388ff, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false }),
    ],
  };
}

// ========== 3. WORLD LAYOUTS & CHALLENGES ==========
export const CAR_COLORS = ["#ff5f7e", "#ffb84d", "#7dffb2", "#b388ff", "#ff8a4c", "#4fc3ff", "#e6e9f5"];
export const WIND = { x0: 265, x1: 620, z: 380, amp: 22, wave: 118, hw: 8 };
export const windZ = (x) => WIND.z + WIND.amp * (1 - Math.cos((x - WIND.x0) * 2 * Math.PI / WIND.wave));
export const windHW = (x) => WIND.hw * Math.hypot(1, (windZ(x + 0.5) - windZ(x - 0.5)));
const WIND_AVENUE_GAP = [531, 549]; // keeps x=540 avenue & traffic lane at x=543.5 unobstructed

function makeWorld(w, d) {
  return { w, d, start: { x: w / 2, z: d / 2, h: Math.PI }, target: null, obstacles: [], roads: [], lots: [], bays: [] };
}
const building = (wd, x, z, w, d, height = 10) => { const o = { x, z, w, d, kind: "building", height, angle: 0 }; wd.obstacles.push(o); return o; };
const barrier = (wd, x, z, w, d, height = 1.1) => { const o = { x, z, w, d, kind: "barrier", height, angle: 0 }; wd.obstacles.push(o); return o; };
function parked(wd, cx, cz, horiz, dir, color) {
  const w = horiz ? 4.3 : 1.9, d = horiz ? 1.9 : 4.3;
  const o = { x: cx - w / 2, z: cz - d / 2, w, d, kind: "car", color, height: 1.45, angle: 0, rotY: horiz ? (dir < 0 ? -Math.PI / 2 : Math.PI / 2) : (dir < 0 ? Math.PI : 0) };
  wd.obstacles.push(o);
  return o;
}
function addBounds(wd) {
  const T = 30;
  wd.obstacles.push(
    { x: -T, z: -T, w: wd.w + 2 * T, d: T, kind: "bound", angle: 0 },
    { x: -T, z: wd.d, w: wd.w + 2 * T, d: T, kind: "bound", angle: 0 },
    { x: -T, z: 0, w: T, d: wd.d, kind: "bound", angle: 0 },
    { x: wd.w, z: 0, w: T, d: wd.d, kind: "bound", angle: 0 },
  );
}

// Close every dead end: highways stop at a junction and a west ring road links them
function connectRoads(wd) {
  for (const r of wd.roads) {
    if (r.dir === "h" && r.w === 1400) { r.x = 11; r.w = 1338; }
    if (r.dir === "h" && r.x === 0) { r.x = 11; r.w -= 11; }
    if (r.dir === "h" && r.x === 540) r.w = 809;
    if (r.dir === "v" && [847, 1127, 1347].includes(r.x + 16)) r.d = 800;
  }
  wd.roads.push({ x: 11, z: 19, w: 18, d: 772, dir: "v" });
}

// Touge: three legs over the existing hill slope, joined by hairpins
const TOUGE = { hw: 8, r: 30, arcs: [{ cx: 490, cz: 630, side: 1 }, { cx: 290, cz: 690, side: -1 }] };
const onArc = (x, z, pad) => TOUGE.arcs.some((a) => (x - a.cx) * a.side >= 0 && Math.abs(Math.hypot(x - a.cx, z - a.cz) - TOUGE.r) < TOUGE.hw + pad);
function addTouge(wd) {
  wd.obstacles = wd.obstacles.filter((o) => !(o.kind === "building" && o.x === 280 && o.z === 620));
  for (const [x0, x1, z] of [[249, 490, 600], [290, 490, 660], [290, 531, 720]]) wd.roads.push({ x: x0, z: z - TOUGE.hw, w: x1 - x0, d: TOUGE.hw * 2, dir: "h" });
  wd.arcs = TOUGE.arcs;
  for (const a of TOUGE.arcs) { // outer guardrail
    const R = TOUGE.r + TOUGE.hw + 0.4, n = 16;
    for (let i = 0; i < n; i++) {
      const p = [i, i + 1].map((k) => { const t = -Math.PI / 2 + Math.PI * k / n; return [a.cx + a.side * Math.cos(t) * R, a.cz + Math.sin(t) * R]; });
      const dx = p[1][0] - p[0][0], dz = p[1][1] - p[0][1], len = Math.hypot(dx, dz);
      wd.obstacles.push({ x: (p[0][0] + p[1][0]) / 2 - len / 2, z: (p[0][1] + p[1][1]) / 2 - 0.15, w: len, d: 0.3, height: 0.85, kind: "barrier", angle: Math.atan2(dz, dx), _visualSkip: true });
    }
  }
}
function addTougeScene(g, wd, ox, oz, mats) {
  const mesh = (verts, mat) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3)); geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat); m.userData.isGround = true; g.add(m);
  };
  const road = new THREE.MeshStandardMaterial({ color: 0x2a2b33, roughness: 0.9, side: THREE.DoubleSide });
  const rail = new THREE.MeshStandardMaterial({ color: 0xaab4c8, side: THREE.DoubleSide });
  for (const a of wd.arcs) {
    const band = (r0, y0, r1, y1, mat) => {
      const v = [], n = 48;
      for (let i = 0; i < n; i++) {
        const pt = (k, r, y) => { const t = -Math.PI / 2 + Math.PI * k / n, x = a.cx + a.side * Math.cos(t) * r + ox; return [x, heightAt(x) + y, a.cz + Math.sin(t) * r + oz]; };
        const A = pt(i, r0, y0), B = pt(i + 1, r0, y0), C = pt(i + 1, r1, y1), D = pt(i, r1, y1);
        v.push(...A, ...B, ...C, ...A, ...C, ...D);
      }
      mesh(v, mat);
    };
    const { r, hw } = TOUGE;
    band(r - hw, 0.025, r + hw, 0.025, road);
    band(r - 0.1, 0.045, r + 0.1, 0.045, mats.dash);
    band(r + hw + 0.4, 0.45, r + hw + 0.4, 0.8, rail);
  }
}

// Offroad and sugarcane: winding dirt trails and uneven ground between avenues x=840 and x=1120
const OFF = { x0: 849, x1: 1111, z0: 250, z1: 446, rough: 345 };
const inOff = (x, z) => x > OFF.x0 && x < OFF.x1 && z > OFF.z0 && z < OFF.z1;
// North-south relief on top of the west-east hills (map coordinates)
const RELIEF = [{ x0: 249, x1: 531, z0: 608, z1: 766 }, { x0: 849, x1: 1111, z0: 258, z1: 440 }];
const ease = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
export function reliefAt(x, z) {
  if (!hillsOn) return 0;
  const touge = 5 * ease(249, 310, x) * (1 - ease(470, 531, x)) * ease(608, 665, z) * (1 - ease(728, 766, z));
  const off = 3 * ease(849, 900, x) * (1 - ease(1060, 1111, x)) * ease(258, 300, z) * (1 - ease(400, 440, z)) * (0.65 + 0.35 * Math.sin(x / 23) * Math.cos(z / 19));
  return touge + off;
}
// Bend the finished scenery over the relief, cutting large triangles into 4 m pieces
function applyRelief(root, wd) {
  const ox = -wd.w / 2, oz = -wd.d / 2, M = new THREE.Matrix4(), v = new THREE.Vector3(), box = new THREE.Box3();
  const lift = (x, z) => reliefAt(x - ox, z - oz);
  const hit = (a, b) => RELIEF.some((r) => b.x > r.x0 + ox && a.x < r.x1 + ox && b.z > r.z0 + oz && a.z < r.z1 + oz);
  const cut = (poly, i, lim, s) => poly.flatMap((a, n) => {
    const b = poly[(n + 1) % poly.length], da = s * (a[i] - lim), db = s * (b[i] - lim), out = da >= 0 ? [a] : [];
    if (da * db < 0) out.push(a.map((c, j) => c + (b[j] - c) * da / (da - db)));
    return out;
  });
  const slice = (polys, i) => polys.flatMap((p) => {
    const lo = Math.min(...p.map((q) => q[i])), hi = Math.max(...p.map((q) => q[i])), parts = [];
    let rest = p;
    for (let c = Math.floor(lo / 4) * 4 + 4; c < hi; c += 4) { parts.push(cut(rest, i, c, -1)); rest = cut(rest, i, c, 1); }
    parts.push(rest);
    return parts.filter((q) => q.length > 2);
  });
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse((o) => { if (o.isMesh || o.isLineSegments) meshes.push(o); });
  for (const o of meshes) {
    if (o.isInstancedMesh) {
      for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, M); const e = M.elements; e[13] += lift(e[12], e[14]); o.setMatrixAt(i, M); }
      continue;
    }
    box.setFromObject(o);
    if (!hit(box.min, box.max)) continue;
    if (!o.isMesh || Array.isArray(o.material) || (box.max.x - box.min.x < 6 && box.max.z - box.min.z < 6)) {
      o.position.y += lift((box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2);
      continue;
    }
    const geo = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld);
    const p = geo.attributes.position, uv = geo.attributes.uv, pos = [], tex = [];
    for (let i = 0; i < p.count; i += 3) {
      const tri = [0, 1, 2].map((k) => [p.getX(i + k), p.getY(i + k), p.getZ(i + k), uv ? uv.getX(i + k) : 0, uv ? uv.getY(i + k) : 0]);
      v.set(Math.min(tri[0][0], tri[1][0], tri[2][0]), 0, Math.min(tri[0][2], tri[1][2], tri[2][2]));
      const max = { x: Math.max(tri[0][0], tri[1][0], tri[2][0]), z: Math.max(tri[0][2], tri[1][2], tri[2][2]) };
      for (const poly of hit(v, max) ? slice(slice([tri], 0), 2) : [tri]) {
        for (let k = 1; k + 1 < poly.length; k++) for (const q of [poly[0], poly[k], poly[k + 1]]) { pos.push(q[0], q[1] + lift(q[0], q[2]), q[2]); tex.push(q[3], q[4]); }
      }
    }
    const res = new THREE.BufferGeometry();
    res.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    res.setAttribute("uv", new THREE.Float32BufferAttribute(tex, 2));
    res.computeVertexNormals();
    root.attach(o);
    o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1); o.geometry = res;
  }
}

// Loose ground: grass, sand and the offroad area. Roads, lots, pier and bridge are paved
export function looseAt(wd, x, z) {
  if (!wd || wd.kind !== "roam" || inGarage(x, z)) return false;
  if (inOff(x, z)) return true;
  if (isOnAnyRoad(wd, x, z, 0.3) || wd.lots.some((l) => x >= l.x && x <= l.x + l.w && z >= l.z && z <= l.z + l.d)) return false;
  const pier = x >= 1000 && x <= 1010 && z >= 854 && z <= 890;
  const bridge = x >= 1060 && x <= 1314 && z >= 872 && z <= 884, ramp = z >= 820 && z < 872 && ((x >= 1060 && x <= 1074) || (x >= 1300 && x <= 1314));
  return !(pier || bridge || ramp);
}
// What the suspension feels: offroad bumps plus a finer chatter on grass and sand
export function feelAt(wd, x, z) {
  const chatter = looseAt(wd, x, z) ? 0.035 * (1 + Math.sin(x * 2.3 + Math.sin(z * 0.9)) * Math.sin(z * 2.1 + Math.sin(x * 0.7))) : 0;
  return roughAt(x, z) + chatter;
}

export function roughAt(x, z) {
  if (!inOff(x, z) || z < OFF.rough) return 0;
  const fade = Math.min(1, (z - OFF.rough) / 5, (OFF.z1 - z) / 5, (x - OFF.x0) / 5, (OFF.x1 - x) / 5);
  return fade * (0.13 * (1 + Math.sin(x * 1.25 + Math.sin(z * 0.4) * 2) * Math.sin(z * 1.05 + Math.sin(x * 0.31) * 2)) + 0.05 * (1 + Math.sin(x * 0.23 + z * 0.37)));
}
function addOffroad(wd) {
  wd.obstacles = wd.obstacles.filter((o) => !(o.kind === "building" && o.x === 940 && o.z === 330));
  const line = (n, at) => Array.from({ length: n + 1 }, (_, i) => at(i / n));
  const across = (base, k) => (x) => base + 9 * Math.sin(Math.PI * (x - OFF.x0) / 65) * Math.cos(k);
  const rows = [[263, 0], [332, 3], [394, 0.5], [432, 2.6]].map(([b, k]) => across(b, k));
  wd.trails = rows.map((f) => line(60, (t) => { const x = OFF.x0 + t * (OFF.x1 - OFF.x0); return [x, f(x)]; }));
  for (const [x, dir] of [[940, 1], [1030, -1]]) {
    const a = rows[0](x), b = rows[3](x);
    wd.trails.push(line(50, (t) => [x + dir * 16 * Math.sin(t * Math.PI * 2), a + (b - a) * t]));
  }
}
const nearTrail = (wd, x, z, r) => wd.trails.some((t) => t.some((p) => Math.hypot(p[0] - x, p[1] - z) < r));
function addOffroadScene(g, wd, ox, oz) {
  const rng = mulberry32(77), dummy = new THREE.Object3D(), y = heightAt(980 + ox);
  const ground = (geo, color) => {
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 1, side: THREE.DoubleSide, flatShading: true }));
    m.userData.isGround = true; g.add(m);
  };
  const w = OFF.x1 - OFF.x0, d = OFF.z1 - OFF.rough, mud = new THREE.PlaneGeometry(w, d, 210, 84);
  mud.rotateX(-Math.PI / 2);
  const p = mud.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) + OFF.x0 + w / 2, z = p.getZ(i) + OFF.rough + d / 2;
    p.setXYZ(i, x + ox, y + roughAt(x, z) + 0.015, z + oz);
  }
  ground(mud, 0x5e4a30);
  for (const t of wd.trails) {
    const pts = [];
    for (let i = 1; i < t.length; i++) for (let k = 0; k < 4; k++) pts.push([0, 1].map((a) => t[i - 1][a] + (t[i][a] - t[i - 1][a]) * k / 4));
    pts.push(t[t.length - 1]);
    const v = [];
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i], len = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / len * 4, nz = (bx - ax) / len * 4;
      for (let s = -1; s < 1; s += 0.25) {
        const q = [[ax, az, s], [bx, bz, s], [bx, bz, s + 0.25], [ax, az, s], [bx, bz, s + 0.25], [ax, az, s + 0.25]];
        for (const [x, z, o] of q) { const px = x + nx * o, pz = z + nz * o; v.push(px + ox, y + roughAt(px, pz) + 0.05, pz + oz); }
      }
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    ground(geo, 0x8a6b45);
  }
  const cane = new THREE.ConeGeometry(0.45, 2.4, 5, 1, true); cane.translate(0, 1.2, 0);
  const mat = new THREE.MeshStandardMaterial({ color: 0x7d9c35, roughness: 1, side: THREE.DoubleSide, flatShading: true });
  for (let bx = OFF.x0 + 2; bx < OFF.x1 - 2; bx += 65) {
    const pts = [];
    for (let x = bx; x < Math.min(bx + 65, OFF.x1 - 2); x += 2.6) for (let z = OFF.z0 + 4; z < 378; z += 2.6) {
      const px = x + rng(), pz = z + rng();
      if (!nearTrail(wd, px, pz, 7)) pts.push([px, pz]);
    }
    pts.sort(() => rng() - 0.5);
    const im = new THREE.InstancedMesh(cane, mat, pts.length);
    im.userData.detail = pts.length;
    pts.forEach(([x, z], i) => { dummy.position.set(x + ox, y + roughAt(x, z), z + oz); dummy.scale.setScalar(0.75 + rng() * 0.5); dummy.rotation.set((rng() - 0.5) * 0.2, x, 0); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    g.add(im);
  }
}

function addWindGuardrails(wd) {
  for (let x = WIND.x0 + 6; x < WIND.x1; x += 4) {
    const x2 = Math.min(WIND.x1, x + 4);
    if (x2 > WIND_AVENUE_GAP[0] && x < WIND_AVENUE_GAP[1]) continue;
    for (const s of [-1, 1]) {
      if (s === -1 && x2 > 486 && x < 516) continue; // open entrance to Summit Viewpoint
      const z1 = windZ(x) + s * windHW(x), z2 = windZ(x2) + s * windHW(x2);
      const len = Math.hypot(x2 - x, z2 - z1);
      wd.obstacles.push({ x: (x + x2) / 2 - len / 2, z: (z1 + z2) / 2 - 0.15, w: len, d: 0.3, height: 0.85, kind: "barrier", angle: Math.atan2(z2 - z1, x2 - x), _visualSkip: true });
    }
  }
}

export function isOnAnyRoad(wd, x, z, pad = 1.4) {
  if (wd.arcs && onArc(x, z, pad)) return true;
  if (wd.trails && inOff(x, z)) return true;
  for (const r of wd.roads) {
    if (x >= r.x - pad && x <= r.x + r.w + pad && z >= r.z - pad && z <= r.z + r.d + pad) return true;
  }
  for (const l of wd.lots) {
    if (x >= l.x - pad && x <= l.x + l.w + pad && z >= l.z - pad && z <= l.z + l.d + pad) return true;
  }
  if (x >= G.x0 - pad && x <= G.x1 + pad && z >= G.z0 - pad && z <= G.z1 + pad) return true;
  if (wd.kind === "roam" && x >= WIND.x0 - pad && x <= WIND.x1 + pad) {
    if (Math.abs(z - windZ(x)) < windHW(x) + pad) return true;
  }
  return false;
}

export function makeRoamWorld() {
  const wd = makeWorld(1400, 900);
  wd.kind = "roam";
  const HR = 9, HW = 11;
  wd.roads.push({ x: 0, z: 30 - HW, w: 1400, d: HW * 2, dir: "h" });
  for (const c of [130, 230]) wd.roads.push({ x: 0, z: c - HR, w: 1400, d: HR * 2, dir: "h" });
  // Avenues x=40 and x=140 end cleanly at the residential street (z=260)
  const vSpecs = [
    [40, 240], [140, 240], [240, 771], [340, 219], [440, 219],
    [540, 771], [840, 790], [1120, 790], [1340, 790],
  ];
  for (const [c, len] of vSpecs) wd.roads.push({ x: c - HR, z: 20, w: HR * 2, d: len, dir: "v" });
  wd.roads.push({ x: 0, z: 252, w: 245, d: 16, dir: "h" });
  wd.roads.push({ x: 245, z: WIND.z - WIND.hw, w: 24, d: WIND.hw * 2, dir: "h" }); // connects x=240 avenue to WIND start
  wd.roads.push({ x: 618, z: WIND.z - WIND.hw, w: 225, d: WIND.hw * 2, dir: "h" }); // connects WIND east end to x=840 avenue
  wd.roads.push({ x: 540, z: 480 - HR, w: 800, d: HR * 2, dir: "h" });
  wd.roads.push({ x: 0, z: 780 - HW, w: 1400, d: HW * 2, dir: "h" });

  wd.lots.push({ x: 1265, z: 145, w: 64, d: 72 });
  wd.lots.push({ x: 860, z: 492, w: 68, d: 44 });
  for (let i = 0; i < 12; i++) {
    const bay = { x: 866 + i * 4.8, z: 496, w: 4.2, d: 6.2, open: "south" };
    wd.bays.push(bay);
    if (i % 3 === 1) parked(wd, bay.x + 2.1, bay.z + 3.1, false, 1, CAR_COLORS[i % CAR_COLORS.length]);
  }

  wd.trafficLanes = [
    { axis: "x", fixed: 35, min: 20, max: 1330, dir: 1, speed: 19 },
    { axis: "x", fixed: 25, min: 20, max: 1330, dir: -1, speed: 18 },
    { axis: "x", fixed: 134.5, min: 20, max: 1330, dir: 1, speed: 14 },
    { axis: "x", fixed: 125.5, min: 20, max: 1330, dir: -1, speed: 14 },
    { axis: "x", fixed: 234.5, min: 20, max: 1330, dir: 1, speed: 12 },
    { axis: "x", fixed: 484.5, min: 550, max: 1330, dir: 1, speed: 15 },
    { axis: "x", fixed: 785, min: 20, max: 1330, dir: -1, speed: 20 },
    { axis: "z", fixed: 244.5, min: 30, max: 770, dir: 1, speed: 12 },
    { axis: "z", fixed: 544.5, min: 30, max: 770, dir: 1, speed: 13 },
    { axis: "z", fixed: 844.5, min: 30, max: 770, dir: -1, speed: 15 },
  ];

  // Residential houses placed strictly in blocks between x=40 and x=140 avenues
  const tints = [0x6b7299, 0x8a6a7d, 0x5f8088];
  [52, 70, 88, 106, 152, 170, 188, 206].forEach((x, i) => {
    wd.obstacles.push({ x, z: 240, w: 10, d: 9, height: 3.6, kind: "house", color: tints[i % 3], angle: 0 });
  });
  [700, 745, 790, 960, 1015, 1065].forEach((x, i) => {
    wd.obstacles.push({ x, z: 454, w: 12, d: 10, height: 4.0, kind: "house", color: tints[(i + 1) % 3], angle: 0 });
    if (i % 2 === 0) wd.obstacles.push({ x: x + 6, z: 502, w: 11, d: 9, height: 3.8, kind: "house", color: tints[(i + 2) % 3], angle: 0 });
  });

  wd.lots.push({ x: 40, z: 268, w: 62, d: 30 });
  for (let i = 0; i < 13; i++) {
    const bay = { x: 43 + i * 4.4, z: 278, w: 4, d: 6, open: "north" };
    wd.bays.push(bay);
    if (i % 3 === 0) parked(wd, bay.x + 2, bay.z + 3, false, 1, CAR_COLORS[i % CAR_COLORS.length]);
  }
  wd.obstacles.push(...garageWalls());
  for (let i = 0; i < 5; i++) if (i % 2 === 0) Object.assign(parked(wd, 144 + i * 4.4, 293, false, 1, CAR_COLORS[i]), { y0: -1, y1: 2 });

  wd.lots.push({ x: 486, z: 338, w: 30, d: 35 });
  for (const [x, z, w, d] of [[486, 337.4, 30, 0.6], [485.4, 338, 0.6, 35], [516, 338, 0.6, 35]]) {
    wd.obstacles.push({ x, z, w, d, height: 0.9, kind: "rail", angle: 0 });
  }

  const cols = [[49, 131], [149, 231], [249, 331], [349, 431], [449, 531]];
  const rows = [[41, 121], [139, 221]];
  wd.blockCols = cols; wd.blockRows = rows;
  const heights = [10, 15, 20, 24, 12, 18, 22, 14, 17, 21];
  let hi = 0;
  cols.forEach(([x0, x1], ci) => {
    rows.forEach(([z0, z1], ri) => {
      if ((ci === 1 && ri === 1) || (ci === 4 && ri === 1)) return;
      const bw = (x1 - x0 - 10) / 2, bd = z1 - z0 - 10;
      building(wd, x0 + 3, z0 + 5, bw, bd, heights[hi++ % heights.length]);
      building(wd, x1 - 3 - bw, z0 + 5, bw, bd, heights[hi++ % heights.length]);
    });
  });

  wd.lots.push({ x: 451, z: 141, w: 78, d: 78 });
  for (let i = 0; i < 7; i++) wd.bays.push({ x: 456 + i * 10.5, z: 146, w: 4.2, d: 6.2, open: "south" });

  for (const [wx, wz, ww, wdLen, wh] of [
    [60, 340, 52, 26, 8], [160, 560, 60, 32, 10], [280, 620, 58, 30, 9],
    [560, 300, 56, 36, 11], [940, 330, 46, 28, 7], [1145, 260, 52, 34, 9], [1145, 560, 60, 36, 10],
  ]) building(wd, wx, wz, ww, wdLen, wh);
  wd.lots.push({ x: 620, z: 792, w: 140, d: 18 });

  wd.lots.push({ x: 151, z: 141, w: 78, d: 78 });
  [{ z: 146, open: "south", skip: (i) => i % 4 === 2 }, { z: 204, open: "north", skip: (i) => i % 5 === 3 }].forEach((row, ri) => {
    for (let i = 0; i < 15; i++) {
      const bay = { x: 155 + i * 4.6, z: row.z, w: 4.1, d: 6.2, open: row.open };
      wd.bays.push(bay);
      if (!row.skip(i)) parked(wd, bay.x + bay.w / 2, bay.z + bay.d / 2, false, i % 2 ? 1 : -1, CAR_COLORS[(ri * 4 + i) % CAR_COLORS.length]);
    }
  });

  // Coastal town: beach road, houses, beach, sea and a drivable pier
  wd.roads.push({ x: 831, z: 806, w: 518, d: 14, dir: "h" });
  wd.coast = { x0: 831, x1: 1450, sand: 822, sea: 856, pier: { x0: 1000, x1: 1010, z1: 890 } };
  [870, 900, 930, 960, 1000, 1040, 1080, 1150, 1190, 1230, 1270].forEach((x, i) => {
    wd.obstacles.push({ x, z: 794, w: 12, d: 9, height: 3.6 + (i % 3) * 0.4, kind: "house", color: tints[i % 3], angle: 0 });
  });
  {
    const { x0, x1, sea, pier: p } = wd.coast;
    for (const [x, z, w, d] of [[x0, sea, p.x0 - x0, 0.4], [p.x1, sea, 1060 - p.x1, 0.4], [1074, sea, 226, 0.4], [1314, sea, x1 - 1314, 0.4],
      ...[1059.6, 1074, 1299.6, 1314].map((x) => [x, sea, 0.4, 16]), [1059.6, 872, 0.4, 12], [1314, 872, 0.4, 12], [1074, 871.6, 226, 0.4], [1060, 884, 254, 0.4], [p.x0 - 0.4, sea, 0.4, p.z1 - sea], [p.x1, sea, 0.4, p.z1 - sea], [p.x0, p.z1, p.x1 - p.x0, 0.4]]) {
      barrier(wd, x, z, w, d, 0.8)._visualSkip = true;
    }
  }
  // Port drift yard: containers to slide around, water behind the south boulevard
  wd.lots.push({ x: 40, z: 630, w: 189, d: 139 });
  [[70, 660, 12, 2.6], [70, 662.6, 12, 2.6], [120, 650, 2.6, 12], [175, 668, 12, 2.6], [100, 700, 2.6, 12], [145, 705, 12, 2.6], [147, 707.6, 12, 2.6], [195, 720, 2.6, 12], [65, 735, 12, 2.6]].forEach(([x, z, w, d], i) => {
    wd.obstacles.push({ x, z, w, d, height: 2.6, kind: "container", color: CAR_COLORS[i % CAR_COLORS.length], angle: 0 });
  });
  barrier(wd, 0, 795, 231, 0.4, 0.9); barrier(wd, 230.5, 795, 0.4, 105, 0.9); barrier(wd, 830.6, 856, 0.4, 44, 0.9); // fences around both water areas
  // Night market: two rows of stalls with parking bays between them
  wd.lots.push({ x: 850.5, z: 620, w: 130, d: 80 });
  for (let i = 0; i < 9; i++) for (const z of [634, 682]) {
    wd.obstacles.push({ x: 866 + i * 12, z, w: 5, d: 3.5, height: 2.6, kind: "stall", color: CAR_COLORS[(i + (z > 650 ? 2 : 0)) % CAR_COLORS.length], angle: 0 });
  }
  for (let i = 0; i < 8; i++) wd.bays.push({ x: 872 + i * 12, z: 657, w: 4.2, d: 6.2, open: "south" });
  for (const z of [470.2, 489.4]) barrier(wd, 1140, z, 160, 0.4, 1)._visualSkip = true; // tunnel walls
  connectRoads(wd);
  addOffroad(wd);
  addTouge(wd);
  addWindGuardrails(wd);
  addBounds(wd);
  wd.start = { x: 62, z: 126.5, h: Math.PI / 2 };
  return wd;
}

function bayRow(wd, centers, cz, w, d, open, skip, colors, horiz) {
  centers.forEach((c, i) => {
    const bay = horiz ? { x: c - d / 2, z: cz - w / 2, w: d, d: w, open } : { x: c - w / 2, z: cz - d / 2, w, d, open };
    wd.bays.push(bay);
    if (skip != null && i === skip) return;
    parked(wd, c, cz, !!horiz, i % 2 ? 1 : -1, colors[i % colors.length]);
  });
}

export const CHALLENGES = [
  { name: "First Bay", tag: "Forward parking", par: 12, ready: true, build() {
    const wd = makeWorld(70, 46); wd.kind = "challenge"; wd.start = { x: 35, z: 36.5, h: Math.PI };
    wd.lots.push({ x: 18, z: 8.2, w: 34, d: 34 }); wd.target = { x: 33, z: 9.5, w: 4.0, d: 5.8, open: "south" };
    bayRow(wd, Array.from({ length: 7 }, (_, i) => 35 + (i - 3) * 4.4), 12.4, 4.0, 5.8, "south", 3, ["#ff5f7e", "#ffb84d", "#4fc3ff", "#b388ff", "#7dffb2", "#ff8a4c"], false);
    barrier(wd, 20, 7.8, 30, 0.8, 1.1); building(wd, 2, 4, 14.5, 38, 12); building(wd, 53.5, 4, 14.5, 38, 13); building(wd, 21, 1.0, 28, 6.2, 9);
    addBounds(wd); return wd;
  } },
  { name: "Back It In", tag: "Reverse parking", par: 15, ready: true, build() {
    const wd = makeWorld(72, 50); wd.kind = "challenge"; wd.start = { x: 43, z: 28, h: Math.PI / 2 };
    wd.lots.push({ x: 16, z: 8.5, w: 40, d: 34 }); wd.target = { x: 34, z: 10, w: 4.0, d: 5.8, open: "south" };
    bayRow(wd, Array.from({ length: 7 }, (_, i) => 36 + (i - 3) * 4.4), 12.9, 4.0, 5.8, "south", 3, ["#ffb84d", "#ff5f7e", "#7dffb2", "#4fc3ff", "#b388ff", "#ff8a4c", "#e6e9f5"], false);
    barrier(wd, 20, 8.2, 32, 0.8, 1.1); barrier(wd, 18, 35.5, 36, 0.8, 1.0);
    building(wd, 2, 4, 12.5, 42, 13); building(wd, 57.5, 4, 12.5, 42, 12); building(wd, 20, 1.0, 32, 6.2, 10);
    addBounds(wd); return wd;
  } },
  { name: "Tight Turn", tag: "Forward side bay", par: 20, ready: true, build() {
    const wd = makeWorld(78, 52); wd.kind = "challenge"; wd.start = { x: 19, z: 40, h: Math.PI / 2 };
    wd.lots.push({ x: 12, z: 7, w: 54, d: 38 }); wd.target = { x: 54, z: 9.5, w: 4.2, d: 6.0, open: "south" };
    const cols = ["#4fc3ff", "#ff8a4c", "#b388ff", "#7dffb2", "#ff5f7e", "#ffb84d"];
    bayRow(wd, Array.from({ length: 6 }, (_, i) => 38 + i * 4.5), 12.5, 4.2, 6.0, "south", 4, cols, false);
    bayRow(wd, [24, 28.5, 33], 37, 4.0, 5.8, "north", null, cols.slice(1), false);
    barrier(wd, 34, 24, 16, 1.2, 1.1); barrier(wd, 14, 7.6, 50, 0.8, 1.1);
    building(wd, 1, 4, 10, 44, 14); building(wd, 67, 4, 10, 44, 11); building(wd, 16, 1.0, 46, 5.5, 9);
    addBounds(wd); return wd;
  } },
  { name: "Parallel Park", tag: "Parallel parking", par: 35, ready: true, build() {
    const wd = makeWorld(74, 44); wd.kind = "challenge"; wd.start = { x: 24, z: 22, h: Math.PI / 2 };
    wd.lots.push({ x: 12, z: 10, w: 50, d: 26 }); wd.target = { x: 38.2, z: 11.4, w: 6.4, d: 3.1, open: "south" };
    const cols = ["#ff5f7e", "#4fc3ff", "#ffb84d", "#7dffb2", "#b388ff"];
    bayRow(wd, [22, 31.2, 41.4, 51.6], 12.95, 3.1, 6.4, "south", 2, cols, true);
    bayRow(wd, [25, 35, 45, 55], 31, 3.1, 6.2, "north", null, cols.slice(2).concat(cols), true);
    barrier(wd, 14, 10.1, 46, 0.7, 1.0); building(wd, 1, 4, 10, 36, 12); building(wd, 63, 4, 10, 36, 14); building(wd, 14, 1.2, 46, 7.6, 10);
    addBounds(wd); return wd;
  } },
  { name: "Full Lot", tag: "Reverse side bay", par: 30, ready: true, build() {
    const wd = makeWorld(84, 58); wd.kind = "challenge"; wd.start = { x: 18, z: 46, h: Math.PI / 2 };
    wd.lots.push({ x: 12, z: 8, w: 60, d: 42 }); wd.target = { x: 64.5, z: 10.5, w: 4.1, d: 6.0, open: "south" };
    const cols = ["#7dffb2", "#ff5f7e", "#b388ff", "#ffb84d", "#4fc3ff", "#ff8a4c", "#e6e9f5"];
    bayRow(wd, Array.from({ length: 8 }, (_, i) => 35 + i * 4.5), 13.5, 4.1, 6.0, "south", 7, cols, false);
    bayRow(wd, Array.from({ length: 7 }, (_, i) => 30 + i * 4.5), 41, 4.0, 5.8, "north", 2, cols.slice(1).concat(cols), false);
    barrier(wd, 22, 24.5, 16, 1.0, 1.1); barrier(wd, 46, 29.5, 18, 1.0, 1.1); barrier(wd, 14, 8.6, 56, 0.8, 1.1);
    building(wd, 1, 4, 10, 50, 15); building(wd, 73, 4, 10, 50, 13); building(wd, 16, 1.0, 52, 6.4, 11);
    addBounds(wd); return wd;
  } },
];

// ========== 4. SCENE BUILDER, CHUNK STREAMER & MINIMAP ==========
const tiledMats = new Map();
function getTiledMat(baseMat, rx, rz) {
  const key = `${baseMat.uuid}:${rx.toFixed(1)}:${rz.toFixed(1)}`;
  if (!tiledMats.has(key)) {
    const m = baseMat.clone();
    if (baseMat.map) { m.map = baseMat.map.clone(); m.map.repeat.set(rx, rz); m.map.needsUpdate = true; }
    if (baseMat.bumpMap) { m.bumpMap = baseMat.bumpMap.clone(); m.bumpMap.repeat.set(rx, rz); m.bumpMap.needsUpdate = true; }
    if (baseMat.roughnessMap) { m.roughnessMap = baseMat.roughnessMap.clone(); m.roughnessMap.repeat.set(rx, rz); m.roughnessMap.needsUpdate = true; }
    tiledMats.set(key, m);
  }
  return tiledMats.get(key);
}

function groundRect(parent, cx, cz, w, d, y, mat) {
  const m = new THREE.Mesh(UNIT_PLANE, mat);
  m.rotation.x = -Math.PI / 2; m.scale.set(w, d, 1); m.position.set(cx, y, cz);
  m.userData.isGround = true; parent.add(m); return m;
}
function tiledGroundRect(parent, cx, cz, w, d, y, mat, tile = 8, receiveShadow = true) {
  const m = new THREE.Mesh(UNIT_PLANE, getTiledMat(mat, Math.max(1, w / tile), Math.max(1, d / tile)));
  m.rotation.x = -Math.PI / 2; m.scale.set(w, d, 1); m.position.set(cx, y, cz);
  m.receiveShadow = receiveShadow; m.userData.isGround = true; parent.add(m); return m;
}
function box(parent, w, h, d, x, y, z, mat, rotX) {
  const m = new THREE.Mesh(UNIT_BOX, mat);
  m.scale.set(w, h, d); m.position.set(x, y, z); if (rotX) m.rotation.x = rotX;
  parent.add(m); return m;
}
function bayLines(parent, bay, ox, oz, mat, y) {
  const x = bay.x + ox, z = bay.z + oz, w = bay.w, d = bay.d, t = 0.14;
  const seg = (cx, cz, sw, sd) => groundRect(parent, cx, cz, sw, sd, y, mat);
  if (bay.open !== "west") seg(x, z + d / 2, t, d);
  if (bay.open !== "east") seg(x + w, z + d / 2, t, d);
  if (bay.open !== "north") seg(x + w / 2, z, w + t, t);
  if (bay.open !== "south") seg(x + w / 2, z + d, w + t, t);
}

function makeTexturedBuildingMesh(w, h, d, wallMat, roofMat) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv, norm = geo.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(norm.getX(i)), nz = Math.abs(norm.getZ(i)), ny = Math.abs(norm.getY(i));
    if (ny > 0.5) continue;
    const faceW = nx > nz ? d : w;
    uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(faceW / 12)) + (Math.round(w * 3 + h) % 5) / 5, uv.getY(i) * Math.max(1, Math.round(h / 16)));
  }
  uv.needsUpdate = true;
  const g = new THREE.Group();
  const walls = new THREE.Mesh(geo, wallMat);
  walls.userData.castShadow = true; walls.receiveShadow = true;
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(w, d), roofMat);
  roof.rotation.x = -Math.PI / 2; roof.position.y = h / 2 + 0.01; roof.receiveShadow = true;
  g.add(walls, roof);
  return g;
}

export function buildMapScene(wd, mats, makeParkedCarMesh) {
  const g = new THREE.Group();
  const ox = -wd.w / 2, oz = -wd.d / 2;
  let targetFx = null;

  const span = Math.max(wd.w, wd.d) + 90;
  tiledGroundRect(g, 0, 0, span, span, 0, mats.ground, 10, true);
  const grid = new THREE.GridHelper(span, Math.round(span / 4), 0x1e1d3f, 0x131228);
  grid.position.y = 0.008; grid.userData.isGround = true; if (wd.kind !== "roam") g.add(grid);

  const hRoads = wd.roads.filter((r) => r.dir === "h"), vRoads = wd.roads.filter((r) => r.dir === "v");
  const inVIntersection = (x, z) => vRoads.some((vr) => x > vr.x - 1.5 && x < vr.x + vr.w + 1.5 && z >= vr.z - 1.5 && z <= vr.z + vr.d + 1.5);
  const inHIntersection = (x, z) => hRoads.some((hr) => z > hr.z - 1.5 && z < hr.z + hr.d + 1.5 && x >= hr.x - 1.5 && x <= hr.x + hr.w + 1.5);

  const dashRects = [];
  for (const r of wd.roads) {
    const cx = r.x + r.w / 2 + ox, cz = r.z + r.d / 2 + oz;
    tiledGroundRect(g, cx, cz, r.w, r.d, 0.02, mats.road, 8, true);
    if (r.dir === "h") {
      let segStart = r.x;
      const cuts = vRoads.filter((vr) => cz + wd.d / 2 >= vr.z && cz + wd.d / 2 <= vr.z + vr.d).map((vr) => [vr.x, vr.x + vr.w]).sort((a, b) => a[0] - b[0]);
      for (const [c0, c1] of [...cuts, [r.x + r.w, r.x + r.w]]) {
        if (c0 > segStart + 0.5) {
          const sw = c0 - segStart, scx = segStart + sw / 2 + ox;
          groundRect(g, scx, r.z + 0.14 + oz, sw, 0.22, 0.035, mats.edgeCyan);
          groundRect(g, scx, r.z + r.d - 0.14 + oz, sw, 0.22, 0.035, mats.edgePurple);
        }
        segStart = Math.max(segStart, c1);
      }
      for (let x = r.x + 1.5; x < r.x + r.w - 2.5; x += 4.5) {
        if (!inVIntersection(x + 0.8, r.z + r.d / 2)) dashRects.push({ x: x + 0.8 + ox, z: cz, w: 2.2, d: 0.16 });
      }
    } else {
      let segStart = r.z;
      const cuts = hRoads.filter((hr) => cx + wd.w / 2 >= hr.x && cx + wd.w / 2 <= hr.x + hr.w).map((hr) => [hr.z, hr.z + hr.d]).sort((a, b) => a[0] - b[0]);
      for (const [c0, c1] of [...cuts, [r.z + r.d, r.z + r.d]]) {
        if (c0 > segStart + 0.5) {
          const sd = c0 - segStart, scz = segStart + sd / 2 + oz;
          groundRect(g, r.x + 0.14 + ox, scz, 0.22, sd, 0.035, mats.edgeCyan);
          groundRect(g, r.x + r.w - 0.14 + ox, scz, 0.22, sd, 0.035, mats.edgePurple);
        }
        segStart = Math.max(segStart, c1);
      }
      for (let z = r.z + 1.5; z < r.z + r.d - 2.5; z += 4.5) {
        if (!inHIntersection(r.x + r.w / 2, z + 0.8)) dashRects.push({ x: cx, z: z + 0.8 + oz, w: 0.16, d: 2.2 });
      }
    }
  }
  if (dashRects.length) {
    const im = new THREE.InstancedMesh(UNIT_PLANE, mats.dash, dashRects.length);
    im.userData.isGround = true;
    const dummy = new THREE.Object3D();
    dashRects.forEach((q, i) => {
      dummy.position.set(q.x, 0.04, q.z); dummy.rotation.set(-Math.PI / 2, 0, 0); dummy.scale.set(q.w, q.d, 1); dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true; g.add(im);
  }

  for (const l of wd.lots) tiledGroundRect(g, l.x + l.w / 2 + ox, l.z + l.d / 2 + oz, l.w, l.d, 0.022, mats.lot, 8, true);
  for (const b of wd.bays) {
    if (wd.target && b.x === wd.target.x && b.z === wd.target.z && b.w === wd.target.w) continue;
    bayLines(g, b, ox, oz, mats.bay, 0.045);
  }

  const lamps = addWorldDetails(g, wd, ox, oz, mats);

  if (wd.target) {
    const t = wd.target, tx = t.x + ox, tz = t.z + oz;
    const fill = groundRect(g, tx + t.w / 2, tz + t.d / 2, t.w - 0.12, t.d - 0.12, 0.05, mats.targetFill);
    const lines = new THREE.Group(); bayLines(lines, t, ox, oz, mats.targetLine, 0.06); g.add(lines);
    const cornersFor = t.open === "south" ? [0, 1] : t.open === "north" ? [2, 3] : t.open === "west" ? [1, 2] : [0, 3];
    const cs = [[tx, tz], [tx + t.w, tz], [tx + t.w, tz + t.d], [tx, tz + t.d]];
    for (const ci of cornersFor) {
      const post = new THREE.Mesh(UNIT_BOX, mats.targetLine);
      post.scale.set(0.1, 0.55, 0.1); post.position.set(cs[ci][0], 0.28, cs[ci][1]); g.add(post);
    }
    const pm = new THREE.Mesh(UNIT_PLANE, mats.pmark);
    pm.rotation.x = -Math.PI / 2; pm.scale.set(2.2, 2.2, 1); pm.position.set(tx + t.w / 2, 0.07, tz + t.d / 2);
    pm.userData.isGround = true; g.add(pm);
    targetFx = { fill, lineMat: mats.targetLine, pm, baseColor: new THREE.Color(0.4, 2.0, 2.4), onColor: new THREE.Color(0.5, 2.3, 1.4) };
  }

  let bldgIdx = 0;
  for (const o of wd.obstacles) {
    if (o.kind === "bound" || o._visualSkip) continue;
    const cx = o.x + o.w / 2 + ox, cz = o.z + o.d / 2 + oz;
    const first = g.children.length;
    if (o.kind === "building") {
      const h = o.height || 10;
      const wallMat = mats.bldgVariants[bldgIdx++ % mats.bldgVariants.length];
      const bm = makeTexturedBuildingMesh(o.w, h, o.d, wallMat, mats.bldgRoof);
      bm.position.set(cx, h / 2, cz); g.add(bm);
      box(g, o.w + 0.5, 0.35, o.d + 0.5, cx, h, cz, mats.curb);
      box(g, o.w + 0.2, 0.25, o.d + 0.2, cx, 3.2, cz, mats.darkTrim);
      box(g, o.w * 0.28, 0.55, o.d * 0.28, cx, h + 0.275, cz, mats.darkTrim).userData.castShadow = true;
      box(g, o.w * 0.14, 0.38, o.d * 0.16, cx + o.w * 0.22, h + 0.19, cz - o.d * 0.18, mats.darkTrim);
      for (const side of [-1, 1]) { // doors, awnings and balconies
        const fz = cz + side * (o.d / 2 + 0.06);
        for (let dx = -o.w / 2 + 3; dx <= o.w / 2 - 3; dx += 7) {
          box(g, 1.5, 2.5, 0.12, cx + dx, 1.25, fz, mats.darkTrim);
          box(g, 2.6, 0.18, 0.9, cx + dx, 2.75, fz + side * 0.4, bldgIdx % 2 ? mats.barrier : mats.curb);
        }
        for (let y = 7.5; y < h - 2; y += 4) {
          const dx = ((Math.round(y + o.x) % 3) - 1) * o.w * 0.28;
          box(g, 3, 0.2, 1, cx + dx, y, fz + side * 0.45, mats.curb);
          box(g, 3, 0.7, 0.08, cx + dx, y + 0.45, fz + side * 0.92, mats.darkTrim);
        }
      }
      const a = heightAt(o.x + ox), b = heightAt(o.x + o.w + ox), lift = Math.max(a, b);
      if (Math.abs(a - b) > 0.05) box(g, o.w, Math.abs(a - b) + 0.6, o.d, cx, -(Math.abs(a - b) + 0.6) / 2, cz, mats.curb);
      for (const part of g.children.slice(first)) part.userData.lift = lift;
    } else if (o.kind === "barrier") {
      const h = o.height || 0.8, br = box(g, o.w, h, o.d, cx, h / 2, cz, mats.barrier);
      br.userData.castShadow = true; br.receiveShadow = true;
    } else if (o.kind === "car" && makeParkedCarMesh) {
      const cg = makeParkedCarMesh(new THREE.Color(o.color || "#4fc3ff").getHex());
      cg.group.position.set(cx, 0, cz); cg.group.rotation.y = o.rotY || 0; g.add(cg.group);
    }
  }

  applyHills(g);
  if (wd.kind === "roam") addDistrictScenery(g, wd, mats);
  if (wd.coast) { addCoast(g, wd, ox, oz, mats); addYards(g, wd, ox, oz, mats); }
  if (wd.kind === "roam") { addOffroadScene(g, wd, ox, oz); addTougeScene(g, wd, ox, oz, mats); addVerges(g, wd, ox, oz); addNeon(g, wd, ox, oz); applyRelief(g, wd); }
  return { group: g, targetFx, lamps };
}

function addWorldDetails(g, wd, ox, oz, mats) {
  const dummy = new THREE.Object3D();
  const curbBoxes = [], lampList = [], treeList = [], crossRects = [];
  const pushCurb = (cx, cz, w, d, h = 0.13) => { if (w > 0.05 && d > 0.05) curbBoxes.push({ cx, y: h / 2, cz, w, h, d }); };

  if (wd.kind === "roam") {
    const hRoads = wd.roads.filter((r) => r.dir === "h"), vRoads = wd.roads.filter((r) => r.dir === "v");
    for (const hr of hRoads) {
      const hcz = hr.z + hr.d / 2, hw = hr.d / 2;
      for (const vr of vRoads) {
        const vcx = vr.x + vr.w / 2;
        if (vcx < hr.x || vcx > hr.x + hr.w || hcz < vr.z || hcz > vr.z + vr.d) continue;
        const vw = vr.w / 2;
        for (const s of [-1, 1]) {
          for (let off = -(hw - 1.4); off <= hw - 1.39; off += 1.25) crossRects.push({ cx: vcx + s * (vw + 1.4) + ox, cz: hcz + off + oz, w: 2.2, d: 0.48 });
          for (let off = -(vw - 1.4); off <= vw - 1.39; off += 1.25) crossRects.push({ cx: vcx + off + ox, cz: hcz + s * (hw + 1.4) + oz, w: 0.48, d: 2.2 });
          crossRects.push({ cx: vcx + s * (vw + 3.1) + ox, cz: hcz + oz, w: 0.28, d: hr.d - 0.8 });
          crossRects.push({ cx: vcx + ox, cz: hcz + s * (hw + 3.1) + oz, w: vr.w - 0.8, d: 0.28 });
        }
      }
    }
    const cols = wd.blockCols || [], rows = wd.blockRows || [], rng = mulberry32(5150);
    cols.forEach(([x0, x1], ci) => {
      rows.forEach(([z0, z1], ri) => {
        const isLot = (ci === 1 && ri === 1) || (ci === 4 && ri === 1);
        const bw = x1 - x0, bd = z1 - z0, bcx = (x0 + x1) / 2 + ox, bcz = (z0 + z1) / 2 + oz;
        if (!isLot) {
          tiledGroundRect(g, bcx, bcz, bw - 0.6, bd - 0.6, 0.115, mats.sidewalk, 6, true);
          pushCurb(bcx, z0 + 0.2 + oz, bw, 0.4, 0.13); pushCurb(bcx, z1 - 0.2 + oz, bw, 0.4, 0.13);
          pushCurb(x0 + 0.2 + ox, bcz, 0.4, bd - 0.8, 0.13); pushCurb(x1 - 0.2 + ox, bcz, 0.4, bd - 0.8, 0.13);
          lampList.push(
            { x: x0 + 1.1 + ox, z: z0 + 1.4 + oz, rotY: Math.PI }, { x: x1 - 1.1 + ox, z: z0 + 1.4 + oz, rotY: Math.PI },
            { x: (x0 + x1) / 2 + ox, z: z0 + 1.1 + oz, rotY: Math.PI }, { x: x0 + 1.1 + ox, z: z1 - 1.4 + oz, rotY: 0 },
            { x: x1 - 1.1 + ox, z: z1 - 1.4 + oz, rotY: 0 }, { x: (x0 + x1) / 2 + ox, z: z1 - 1.1 + oz, rotY: 0 },
          );
          for (const tx of [x0 + bw * 0.26, x0 + bw * 0.74]) {
            treeList.push({ x: tx + ox, z: z0 + 1.85 + oz, scale: 0.9 + rng() * 0.25, rot: rng() * 6.28 });
            treeList.push({ x: tx + ox, z: z1 - 1.85 + oz, scale: 0.9 + rng() * 0.25, rot: rng() * 6.28 });
          }
          for (const tz of [z0 + bd * 0.28, z0 + bd * 0.72]) {
            treeList.push({ x: x0 + 1.65 + ox, z: tz + oz, scale: 0.85 + rng() * 0.25, rot: rng() * 6.28 });
            treeList.push({ x: x1 - 1.65 + ox, z: tz + oz, scale: 0.85 + rng() * 0.25, rot: rng() * 6.28 });
          }
        } else {
          const gap = 18, segX = (bw - gap) / 2, segZ = (bd - gap) / 2;
          pushCurb(x0 + segX / 2 + ox, z0 + 0.35 + oz, segX, 0.55, 0.13); pushCurb(x1 - segX / 2 + ox, z0 + 0.35 + oz, segX, 0.55, 0.13);
          pushCurb(x0 + segX / 2 + ox, z1 - 0.35 + oz, segX, 0.55, 0.13); pushCurb(x1 - segX / 2 + ox, z1 - 0.35 + oz, segX, 0.55, 0.13);
          pushCurb(x0 + 0.35 + ox, z0 + segZ / 2 + oz, 0.55, segZ, 0.13); pushCurb(x0 + 0.35 + ox, z1 - segZ / 2 + oz, 0.55, segZ, 0.13);
          pushCurb(x1 - 0.35 + ox, z0 + segZ / 2 + oz, 0.55, segZ, 0.13); pushCurb(x1 - 0.35 + ox, z1 - segZ / 2 + oz, 0.55, segZ, 0.13);
          lampList.push(
            { x: x0 + 2 + ox, z: z0 + 2 + oz, rotY: Math.PI * 0.25 }, { x: x1 - 2 + ox, z: z0 + 2 + oz, rotY: -Math.PI * 0.25 },
            { x: x0 + 2 + ox, z: z1 - 2 + oz, rotY: Math.PI * 0.75 }, { x: x1 - 2 + ox, z: z1 - 2 + oz, rotY: -Math.PI * 0.75 },
          );
          for (const [tx, tz] of [[x0 + 4.5, z0 + 2.2], [x1 - 4.5, z0 + 2.2], [x0 + 4.5, z1 - 2.2], [x1 - 4.5, z1 - 2.2]]) {
            treeList.push({ x: tx + ox, z: tz + oz, scale: 0.92, rot: rng() * 6.28 });
          }
        }
      });
    });
    // Outer roads (highways, coastal, port/market, east loop): street lights on alternating sides
    const addOuterLamp = (mx, mz, rotY) => {
      if (mx < 555 && mz > 20 && mz < 500) return;
      if (mx > 1135 && mx < 1305 && Math.abs(mz - 480) < 16) return;
      if (wd.coast && mz > wd.coast.sea - 2) return;
      if (isOnAnyRoad(wd, mx, mz, 0.9)) return;
      const lx = mx + ox, lz = mz + oz;
      for (const l of lampList) {
        const dx = l.x - lx, dz = l.z - lz;
        if (dx * dx + dz * dz < 16 * 16) return;
      }
      lampList.push({ x: lx, z: lz, rotY });
    };
    for (const r of wd.roads) {
      if (r.w >= r.d && r.w >= 40) {
        for (let mx = r.x + 18, i = 0; mx <= r.x + r.w - 18; mx += 36, i++) {
          addOuterLamp(mx, i % 2 === 0 ? r.z - 1.1 : r.z + r.d + 1.1, i % 2 === 0 ? 0 : Math.PI);
        }
      } else if (r.d > r.w && r.d >= 40) {
        for (let mz = r.z + 18, i = 0; mz <= r.z + r.d - 18; mz += 36, i++) {
          addOuterLamp(i % 2 === 0 ? r.x - 1.1 : r.x + r.w + 1.1, mz, i % 2 === 0 ? Math.PI / 2 : -Math.PI / 2);
        }
      }
    }
  } else {
    const rng = mulberry32(808);
    for (const o of wd.obstacles) {
      if (o.kind !== "building") continue;
      const m = 0.85, cx = o.x + o.w / 2 + ox, cz = o.z + o.d / 2 + oz;
      pushCurb(cx, o.z - m / 2 + oz, o.w + m * 2, m, 0.13); pushCurb(cx, o.z + o.d + m / 2 + oz, o.w + m * 2, m, 0.13);
      pushCurb(o.x - m / 2 + ox, cz, m, o.d, 0.13); pushCurb(o.x + o.w + m / 2 + ox, cz, m, o.d, 0.13);
    }
    for (const l of wd.lots) {
      pushCurb(l.x - 0.3 + ox, l.z + l.d / 2 + oz, 0.5, l.d, 0.12); pushCurb(l.x + l.w + 0.3 + ox, l.z + l.d / 2 + oz, 0.5, l.d, 0.12);
      pushCurb(l.x + l.w / 2 + ox, l.z - 0.3 + oz, l.w + 1.1, 0.5, 0.12);
      lampList.push(
        { x: l.x - 0.8 + ox, z: l.z + 4 + oz, rotY: Math.PI / 2 }, { x: l.x + l.w + 0.8 + ox, z: l.z + 4 + oz, rotY: -Math.PI / 2 },
        { x: l.x - 0.8 + ox, z: l.z + l.d - 5 + oz, rotY: Math.PI / 2 }, { x: l.x + l.w + 0.8 + ox, z: l.z + l.d - 5 + oz, rotY: -Math.PI / 2 },
      );
      for (const [tx, tz] of [[l.x - 1, l.z + 15], [l.x + l.w + 1, l.z + 15], [l.x - 1, l.z + 25], [l.x + l.w + 1, l.z + 25]]) {
        treeList.push({ x: tx + ox, z: tz + oz, scale: 0.88 + rng() * 0.18, rot: rng() * 6.28 });
      }
    }
  }

  for (const b of wd.bays) {
    const bx = b.x + b.w / 2 + ox, bz = b.z + b.d / 2 + oz;
    if (b.open === "south") pushCurb(bx, b.z + 0.55 + oz, b.w * 0.62, 0.18, 0.08);
    else if (b.open === "north") pushCurb(bx, b.z + b.d - 0.55 + oz, b.w * 0.62, 0.18, 0.08);
    else if (b.open === "east") pushCurb(b.x + 0.55 + ox, bz, 0.18, b.d * 0.62, 0.08);
    else if (b.open === "west") pushCurb(b.x + b.w - 0.55 + ox, bz, 0.18, b.d * 0.62, 0.08);
  }

  if (crossRects.length) {
    const im = new THREE.InstancedMesh(UNIT_PLANE, mats.crosswalk, crossRects.length);
    im.receiveShadow = true; im.userData.isGround = true;
    crossRects.forEach((c, i) => { dummy.position.set(c.cx, 0.041, c.cz); dummy.rotation.set(-Math.PI / 2, 0, 0); dummy.scale.set(c.w, c.d, 1); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    im.instanceMatrix.needsUpdate = true; g.add(im);
  }
  if (curbBoxes.length) {
    const im = new THREE.InstancedMesh(UNIT_BOX, mats.curb, curbBoxes.length);
    im.receiveShadow = true; im.userData.castShadow = true;
    curbBoxes.forEach((c, i) => { dummy.position.set(c.cx, c.y, c.cz); dummy.rotation.set(0, 0, 0); dummy.scale.set(c.w, c.h, c.d); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    im.instanceMatrix.needsUpdate = true; g.add(im);
  }
  if (lampList.length) {
    const n = lampList.length;
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.055, 0.095, 5.8, 8), mats.lampPole, n);
    const arms = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, 0.08, 1.55), mats.lampPole, n);
    const fixtures = new THREE.InstancedMesh(new THREE.BoxGeometry(0.28, 0.09, 0.58), mats.lampPole, n);
    const leds = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.22, 0.48), mats.lampHead, n);
    const pools = new THREE.InstancedMesh(UNIT_PLANE, mats.lampPool, n);
    poles.userData.castShadow = true; arms.userData.castShadow = true; pools.userData.isGround = true;
    lampList.forEach((l, i) => {
      const fx = Math.sin(l.rotY), fz = Math.cos(l.rotY);
      dummy.position.set(l.x, 2.9, l.z); dummy.rotation.set(0, l.rotY, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); poles.setMatrixAt(i, dummy.matrix);
      dummy.position.set(l.x + fx * 0.68, 5.86, l.z + fz * 0.68); dummy.rotation.set(-0.18, l.rotY, 0); dummy.updateMatrix(); arms.setMatrixAt(i, dummy.matrix);
      const lx = l.x + fx * 1.42, lz = l.z + fz * 1.42;
      dummy.position.set(lx, 5.98, lz); dummy.rotation.set(0, l.rotY, 0); dummy.updateMatrix(); fixtures.setMatrixAt(i, dummy.matrix);
      dummy.position.set(lx, 5.93, lz); dummy.rotation.set(Math.PI / 2, l.rotY, 0); dummy.updateMatrix(); leds.setMatrixAt(i, dummy.matrix);
      dummy.position.set(lx + fx * 0.8, 0.044, lz + fz * 0.8); dummy.rotation.set(-Math.PI / 2, 0, 0); dummy.scale.set(13.5, 13.5, 1); dummy.updateMatrix(); pools.setMatrixAt(i, dummy.matrix);
      const sp = new THREE.Sprite(mats.lampHalo); sp.position.set(lx, 5.90, lz); sp.scale.set(1.15, 1.15, 1); sp.userData.halo = true; g.add(sp);
    });
    for (const im of [poles, arms, fixtures, leds, pools]) { im.instanceMatrix.needsUpdate = true; g.add(im); }
  }
  if (treeList.length) {
    const n = treeList.length;
    const rings = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.55, 0.6, 0.16, 10), mats.curb, n);
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.11, 0.18, 2.1, 8), mats.trunk, n);
    const crownGeo = new THREE.IcosahedronGeometry(1.18, 1);
    const mainCrowns = new THREE.InstancedMesh(crownGeo, mats.foliage1, n);
    const sideCrowns = new THREE.InstancedMesh(crownGeo, mats.foliage2, n * 2);
    trunks.userData.castShadow = true; mainCrowns.userData.castShadow = true; sideCrowns.userData.castShadow = true;
    treeList.forEach((t, i) => {
      const s = t.scale;
      dummy.position.set(t.x, 0.16, t.z); dummy.rotation.set(0, t.rot, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); rings.setMatrixAt(i, dummy.matrix);
      dummy.position.set(t.x, 1.15 * s, t.z); dummy.scale.set(s, s, s); dummy.updateMatrix(); trunks.setMatrixAt(i, dummy.matrix);
      dummy.position.set(t.x, 2.85 * s, t.z); dummy.rotation.set(0.2, t.rot, 0.1); dummy.scale.set(1.08 * s, 0.96 * s, 1.08 * s); dummy.updateMatrix(); mainCrowns.setMatrixAt(i, dummy.matrix);
      dummy.position.set(t.x + Math.cos(t.rot) * 0.52 * s, 2.45 * s, t.z + Math.sin(t.rot) * 0.52 * s); dummy.scale.set(0.76 * s, 0.72 * s, 0.76 * s); dummy.updateMatrix(); sideCrowns.setMatrixAt(i * 2, dummy.matrix);
      dummy.position.set(t.x - Math.cos(t.rot) * 0.44 * s, 3.35 * s, t.z - Math.sin(t.rot) * 0.44 * s); dummy.scale.set(0.68 * s, 0.65 * s, 0.68 * s); dummy.updateMatrix(); sideCrowns.setMatrixAt(i * 2 + 1, dummy.matrix);
    });
    for (const im of [rings, trunks, mainCrowns, sideCrowns]) { im.instanceMatrix.needsUpdate = true; g.add(im); }
  }
  return lampList.map((l) => ({
    x: l.x + Math.sin(l.rotY) * 1.42,
    y: 5.75 + heightAt(l.x),
    z: l.z + Math.cos(l.rotY) * 1.42,
  }));
}

function addVerges(g, wd, ox, oz) {
  const rng = mulberry32(3131), dummy = new THREE.Object3D();
  const blocked = (x, z) => x < 0 || x > wd.w || z < 0 || z > wd.d || (x > 828 && z > 820) || (x < 233 && z > 793) ||
    isOnAnyRoad(wd, x, z, 0.5) || wd.obstacles.some((o) => o.kind !== "bound" && !o.angle && x > o.x - 1.5 && x < o.x + o.w + 1.5 && z > o.z - 1.5 && z < o.z + o.d + 1.5) ||
    wd.blockCols.some(([a, b]) => x > a && x < b && wd.blockRows.some(([c, d]) => z > c && z < d));
  const cells = [new Map(), new Map()], mud = [];
  const put = (kind, x, z, s) => {
    if (blocked(x, z)) return;
    const key = `${Math.floor(x / 160)},${Math.floor(z / 160)}`;
    if (!cells[kind].has(key)) cells[kind].set(key, []);
    cells[kind].get(key).push([x, z, s]);
  };
  const edge = (x, z, nx, nz) => {
    const a = [x - nz * 1.6, z + nx * 1.6], b = [x + nz * 1.6, z - nx * 1.6];
    if (!blocked(x + nx, z + nz)) {
      const q = [a, b, [b[0] + nx * 2, b[1] + nz * 2], a, [b[0] + nx * 2, b[1] + nz * 2], [a[0] + nx * 2, a[1] + nz * 2]];
      for (const [px, pz] of q) mud.push(px + ox, heightAt(px + ox) + 0.014, pz + oz);
    }
    for (let i = 0; i < 3; i++) put(0, x + nx * (1.8 + rng() * 2.5) + (rng() - 0.5) * 3, z + nz * (1.8 + rng() * 2.5) + (rng() - 0.5) * 3, 0.6 + rng() * 0.8);
    if (rng() < 0.4) put(1, x + nx * (1.2 + rng() * 2), z + nz * (1.2 + rng() * 2), 0.15 + rng() * 0.3);
  };
  for (const r of wd.roads) {
    const h = r.dir === "h";
    for (let t = 1.6; t < (h ? r.w : r.d); t += 3.2) {
      if (h) { edge(r.x + t, r.z, 0, -1); edge(r.x + t, r.z + r.d, 0, 1); }
      else { edge(r.x, r.z + t, -1, 0); edge(r.x + r.w, r.z + t, 1, 0); }
    }
  }
  for (let x = WIND.x0 + 2; x < WIND.x1; x += 3.2) for (const s of [-1, 1]) edge(x, windZ(x) + s * (windHW(x) + 0.6), 0, s);
  for (let i = 0; i < 5000; i++) put(0, rng() * wd.w, rng() * wd.d, 0.8 + rng() * 1.4);
  const dirt = new THREE.BufferGeometry();
  dirt.setAttribute("position", new THREE.Float32BufferAttribute(mud, 3));
  dirt.computeVertexNormals();
  const strip = new THREE.Mesh(dirt, new THREE.MeshStandardMaterial({ color: 0x6b5338, roughness: 1, side: THREE.DoubleSide }));
  strip.userData.isGround = true; g.add(strip);
  const trees = new Map();
  for (let i = 0; i < 1400; i++) {
    const x = rng() * wd.w, z = rng() * wd.d;
    if (blocked(x, z) || isOnAnyRoad(wd, x, z, 5)) continue;
    const key = `${Math.floor(x / 160)},${Math.floor(z / 160)}`;
    if (!trees.has(key)) trees.set(key, []);
    trees.get(key).push([x, z, 0.75 + rng() * 0.6]);
  }
  const trunkG = new THREE.CylinderGeometry(0.18, 0.26, 2, 5); trunkG.translate(0, 1, 0);
  const crownG = new THREE.IcosahedronGeometry(1.7, 0); crownG.scale(1, 1.25, 1); crownG.translate(0, 3.5, 0);
  const parts = [[trunkG, new THREE.MeshStandardMaterial({ color: 0x5b4030, roughness: 1 })], [crownG, new THREE.MeshStandardMaterial({ color: 0x2f5a28, roughness: 0.9, flatShading: true })]];
  for (const list of trees.values()) for (const [geo, m] of parts) {
    const im = new THREE.InstancedMesh(geo, m, list.length);
    list.forEach(([x, z, s], i) => { dummy.position.set(x + ox, heightAt(x + ox), z + oz); dummy.scale.setScalar(s); dummy.rotation.y = x; dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    g.add(im);
  }
  const tuft = new THREE.ConeGeometry(0.28, 0.55, 4); tuft.translate(0, 0.27, 0);
  const geos = [tuft, new THREE.DodecahedronGeometry(1, 0)];
  const looks = [0x416a2a, 0x7c786f].map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.95, flatShading: true }));
  cells.forEach((map, kind) => {
    for (const list of map.values()) {
      list.sort(() => rng() - 0.5); // mixed order, so lower graphics can thin evenly
      const im = new THREE.InstancedMesh(geos[kind], looks[kind], list.length);
      im.userData.detail = list.length;
      list.forEach(([x, z, s], i) => {
        dummy.position.set(x + ox, heightAt(x + ox), z + oz); dummy.scale.setScalar(s); dummy.rotation.y = x + z; dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      g.add(im);
    }
  });
}

function addNeon(g, wd, ox, oz) {
  const signs = [["RAMEN", "#ff4fa0"], ["HOTEL", "#5ef2ff"], ["ARCADE", "#c49bff"], ["KARAOKE", "#ffd25e"], ["DRIFT", "#7dffb2"]].map(([text, color]) => {
    const c = document.createElement("canvas"); c.width = 256; c.height = 80;
    const k = c.getContext("2d"); k.fillStyle = "#11101f"; k.fillRect(0, 0, 256, 80);
    k.strokeStyle = color; k.lineWidth = 5; k.strokeRect(5, 5, 246, 70);
    k.fillStyle = color; k.font = "700 44px sans-serif"; k.textAlign = "center"; k.textBaseline = "middle"; k.fillText(text, 128, 42);
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshBasicMaterial({ map, toneMapped: false });
  });
  const geo = new THREE.PlaneGeometry(8, 2.5);
  wd.obstacles.filter((o) => o.kind === "building").forEach((o, i) => {
    const cx = o.x + o.w / 2 + ox, y = Math.max(heightAt(o.x + ox), heightAt(o.x + o.w + ox));
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(geo, signs[(i + (s > 0 ? 2 : 0)) % signs.length]);
      m.position.set(cx, y + 4.8, o.z + oz + (s > 0 ? o.d + 0.18 : -0.18)); m.rotation.y = s > 0 ? 0 : Math.PI; g.add(m);
    }
  });
}

function makeWaterMaterial(w, d) {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const k = c.getContext("2d"), rng = mulberry32(88);
  k.fillStyle = "#1b6f99"; k.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 220; i++) { k.fillStyle = rng() > 0.5 ? "#2f92bd" : "#155a80"; k.fillRect(rng() * 120, rng() * 128, 5 + rng() * 10, 1.5); }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.repeat.set(w / 12, d / 12);
  return new THREE.MeshBasicMaterial({ map, color: 0x8c96a0 });
}

function addYards(g, wd, ox, oz, mapM) {
  const add = (w, h, d, x, y, z, mat) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x + ox, heightAt(x + ox) + y, z + oz); g.add(m); return m; };
  const mats = new Map();
  const mat = (c) => { if (!mats.has(c)) mats.set(c, new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, emissive: c, emissiveIntensity: 0.18 })); return mats.get(c); };
  const dark = new THREE.MeshStandardMaterial({ color: 0x2e324a }), lantern = new THREE.MeshBasicMaterial({ color: 0xffd58a });
  for (const o of wd.obstacles) {
    const cx = o.x + o.w / 2, cz = o.z + o.d / 2;
    if (o.kind === "container") {
      add(o.w, o.height, o.d, cx, o.height / 2, cz, mat(o.color));
      add(o.w + 0.05, 0.15, o.d + 0.05, cx, o.height, cz, dark);
    } else if (o.kind === "stall") {
      add(o.w, 1, o.d, cx, 0.5, cz, dark);
      for (const sx of [-1, 1]) add(0.12, 2.4, 0.12, cx + sx * (o.w / 2 - 0.1), 1.2, cz, dark);
      add(o.w + 0.6, 0.25, o.d + 0.6, cx, 2.5, cz, mat(o.color));
      for (const sx of [-1.5, 0, 1.5]) add(0.28, 0.36, 0.28, cx + sx, 2.15, cz + (cz < 660 ? 1 : -1) * o.d / 2, lantern);
    }
  }
  // Port water and the visible edge of the world
  const water = new THREE.Mesh(new THREE.PlaneGeometry(232, 205), mapM.water);
  water.rotation.x = -Math.PI / 2; water.position.set(116 + ox, 0.04, 897.5 + oz); water.userData.isGround = true; g.add(water);
  const wall = new THREE.MeshStandardMaterial({ color: 0x2e324a }), glow = new THREE.MeshBasicMaterial({ color: 0x8a8a84 });
  const edge = (w, d, x, z) => { add(w, 1.1, d, x, 0.55, z, wall); add(w, 0.12, d, x, 1.16, z, glow); };
  for (let x = 0; x < wd.w; x += 20) { edge(20, 0.5, x + 10, -0.25); if (x >= 240 && x < 831) { const len = Math.min(20, 831 - x); edge(len, 0.5, x + len / 2, wd.d + 0.25); } }
  for (let z = 0; z < wd.d; z += 20) { edge(0.5, 20, -0.25, z + 10); edge(0.5, 20, wd.w + 0.25, z + 10); }
}

function addCoast(g, wd, ox, oz, mats) {
  const { x0, x1, sand, sea, pier: p } = wd.coast;
  const y = heightAt((x0 + x1) / 2 + ox);
  const std = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...extra });
  const add = (geo, mat, x, h, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x + ox, y + h, z + oz); g.add(m); return m; };
  const flat = (a, b, z0, z1, h, mat) => {
    const m = add(new THREE.PlaneGeometry(b - a, z1 - z0), mat, (a + b) / 2, h, (z0 + z1) / 2);
    m.rotation.x = -Math.PI / 2; m.userData.isGround = true; m.receiveShadow = true;
  };
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const k = c.getContext("2d"), rng = mulberry32(55);
  k.fillStyle = "#b59a72"; k.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5000; i++) { k.fillStyle = rng() > 0.5 ? "#c9b08a" : "#9d8461"; k.fillRect(rng() * 256, rng() * 256, 2, 2); }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.repeat.set((x1 - x0) / 10, (sea - sand) / 10);
  flat(x0, x1, sand, sea, 0.03, std(0xffffff, { map }));
  flat(x0, x1, sea, wd.d + 320, 0.04, mats.water);
  flat(x0, x1, sea, sea + 1.2, 0.05, new THREE.MeshBasicMaterial({ color: 0x8fe9ff, transparent: true, opacity: 0.55 }));
  const wood = std(0x6e4f38), rail = std(0x8a6a4a);
  flat(p.x0, p.x1, sea - 2, p.z1, 0.07, wood);
  for (const o of wd.obstacles) {
    if (o.kind === "barrier" && o._visualSkip && o.z >= sea) add(new THREE.BoxGeometry(o.w, 0.18, o.d), rail, o.x + o.w / 2, 0.7, o.z + o.d / 2);
  }
  const deck = std(0x55565c), steel = std(0xb9452f);
  flat(1060, 1314, 872, 884, 0.08, deck);
  for (const bx of [1060, 1300]) flat(bx, bx + 14, sand, 872, 0.075, deck);
  flat(1060, 1314, 877.9, 878.1, 0.09, new THREE.MeshLambertMaterial({ color: 0xd0d4e2, emissive: 0x0a0c12 }));
  for (let x = 1090; x <= 1290; x += 40) for (const z of [871.4, 884.4]) add(new THREE.BoxGeometry(0.8, 9, 0.5), steel, x, 4.5, z);
  for (const z of [871.4, 884.4]) add(new THREE.BoxGeometry(201, 0.35, 0.35), steel, 1190, 9, z);
  const ty = heightAt(1220 + ox) - y; // tunnel on the rural road
  const rock = std(0x6d6a63), lamp = new THREE.MeshBasicMaterial({ color: 0xffe2a8 });
  for (const z of [470, 490]) add(new THREE.BoxGeometry(160, 6.5, 0.8), rock, 1220, ty + 3.25, z);
  add(new THREE.BoxGeometry(160, 0.8, 20.8), rock, 1220, ty + 6.9, 480);
  for (let x = 1150; x < 1300; x += 14) add(new THREE.BoxGeometry(2, 0.12, 0.5), lamp, x, ty + 6.4, 480);
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.28, 5, 6), leafGeo = new THREE.ConeGeometry(0.5, 2.6, 4);
  leafGeo.rotateZ(-Math.PI / 2); leafGeo.translate(1.2, 0, 0); leafGeo.scale(1, 0.25, 1);
  const trunk = std(0x7a5a40), leaf = std(0x2f8a58, { emissive: 0x062014 });
  for (let x = x0 + 24; x < x1 - 8; x += 19) {
    if (x > p.x0 - 5 && x < p.x1 + 5) continue;
    const z = sand + 5 + rng() * 18;
    add(trunkGeo, trunk, x, 2.5, z);
    for (let i = 0; i < 6; i++) { const m = add(leafGeo, leaf, x, 5, z); m.rotation.set(0, i * Math.PI / 3, -0.25, "YXZ"); }
  }
}

function addDistrictScenery(g, wd, mats) {
  const ox = -wd.w / 2, oz = -wd.d / 2;
  const stdCache = new Map(), basicCache = new Map();
  const std = (color) => {
    let m = stdCache.get(color);
    if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, side: THREE.DoubleSide }); stdCache.set(color, m); }
    return m;
  };
  const basic = (color) => {
    let m = basicCache.get(color);
    if (!m) { m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }); basicCache.set(color, m); }
    return m;
  };
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  const ribbon = (a, b, mat, x0 = WIND.x0, x1 = WIND.x1, step = 2, skipGap = false, skipView = false) => {
    const verts = [];
    for (let x = x0; x < x1; x += step) {
      if (skipGap && x >= WIND_AVENUE_GAP[0] && x <= WIND_AVENUE_GAP[1]) continue;
      if (skipView && x >= 486 && x <= 516) continue;
      const end = step > 2 ? x + 2 : Math.min(x1, x + 2);
      for (const [px, [off, y]] of [[x, a], [end, a], [end, b], [x, a], [end, b], [x, b]]) {
        verts.push(px + ox, heightAt(px + ox) + y, windZ(px) + off * windHW(px) / WIND.hw + oz);
      }
    }
    if (!verts.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    geo.computeVertexNormals();
    add(geo, mat, 0, 0, 0).receiveShadow = true;
  };
  const roadMat = std(0x15161f), railMat = std(0xaab4c8);
  const cyan = new THREE.MeshLambertMaterial({ color: 0xc8ccd8, emissive: 0x0a0c12, side: THREE.DoubleSide });
  const white = new THREE.MeshLambertMaterial({ color: 0xd2d6e4, emissive: 0x0a0c12, side: THREE.DoubleSide });
  const poleMat = std(0x2a2d40), lampMat = basic(0xfff0c0), leafMat = std(0x1f4d46);
  const postGeo = new THREE.BoxGeometry(0.14, 0.8, 0.14), poleGeo = new THREE.CylinderGeometry(0.08, 0.1, 4.5, 6);
  const lampGeo = new THREE.SphereGeometry(0.24, 6, 5), leafGeo = new THREE.ConeGeometry(1.6, 4.5, 6), trunkGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.8, 5);
  const dummy = new THREE.Object3D();
  const makeIM = (geo, mat, pts) => {
    if (!pts.length) return;
    const im = new THREE.InstancedMesh(geo, mat, pts.length);
    pts.forEach(([x, y, z], i) => { dummy.position.set(x, y, z); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    im.instanceMatrix.needsUpdate = true; g.add(im);
  };
  ribbon([-WIND.hw, 0.03], [WIND.hw, 0.03], roadMat);
  ribbon([-0.09, 0.045], [0.09, 0.045], white, WIND.x0, WIND.x1, 4);
  const postPts = [];
  for (const s of [-1, 1]) {
    ribbon([s * (WIND.hw - 0.35), 0.045], [s * (WIND.hw - 0.15), 0.045], cyan, WIND.x0, WIND.x1, 2, true, s === -1);
    ribbon([s * WIND.hw, 0.45], [s * WIND.hw, 0.8], railMat, WIND.x0 + 6, WIND.x1, 2, true, s === -1);
    for (let x = WIND.x0 + 6; x < WIND.x1; x += 6) {
      if (x >= WIND_AVENUE_GAP[0] && x <= WIND_AVENUE_GAP[1]) continue;
      if (s === -1 && x >= 486 && x <= 516) continue;
      postPts.push([x + ox, heightAt(x + ox) + 0.4, windZ(x) + s * windHW(x) + oz]);
    }
  }
  makeIM(postGeo, railMat, postPts);

  const ground = (x, z) => [x + ox, heightAt(x + ox), z + oz];
  const polePts = [], lampPts = [], poolPts = [], leafPts = [], trunkPts = [];
  const tryPole = (mx, mz) => {
    if (isOnAnyRoad(wd, mx, mz, 1.8)) return;
    const [px, y, pz] = ground(mx, mz);
    polePts.push([px, y + 2.25, pz]); lampPts.push([px, y + 4.6, pz]); poolPts.push([px, y + 0.05, pz]);
  };
  const tryTree = (mx, mz) => {
    if (isOnAnyRoad(wd, mx, mz, 2.2)) return;
    const [tx, y, tz] = ground(mx, mz);
    leafPts.push([tx, y + 2.6, tz]); trunkPts.push([tx, y + 0.4, tz]);
  };

  for (let i = 0, x = WIND.x0 + 10; x < WIND.x1 - 5; x += 18, i++) {
    tryPole(x, windZ(x) + (i % 2 ? 1 : -1) * (WIND.hw + 1.8));
    tryTree(x + 9, windZ(x + 9) + (i % 2 ? -1 : 1) * (WIND.hw + 6.0));
  }
  for (let i = 0, x = 570; x < 1320; x += 38, i++) {
    tryPole(x, 480 + (i % 2 ? 1 : -1) * 12.2);
    tryTree(x + 16, 480 + (i % 2 ? -1 : 1) * 14.5);
    tryPole(x + 10, 30 + (i % 2 ? 1 : -1) * 14.2);
  }
  makeIM(poleGeo, poleMat, polePts); makeIM(lampGeo, mats.lampHead || lampMat, lampPts);
  if (poolPts.length && mats.lampPool) {
    const dPools = new THREE.InstancedMesh(UNIT_PLANE, mats.lampPool, poolPts.length);
    const dm = new THREE.Object3D();
    poolPts.forEach(([x, y, z], i) => {
      dm.position.set(x, y, z); dm.rotation.set(-Math.PI / 2, 0, 0); dm.scale.set(12, 12, 1); dm.updateMatrix();
      dPools.setMatrixAt(i, dm.matrix);
    });
    dPools.instanceMatrix.needsUpdate = true; dPools.userData.isGround = true; g.add(dPools);
  }
  makeIM(leafGeo, leafMat, leafPts); makeIM(trunkGeo, poleMat, trunkPts);

  const sign = (x, z, text, color) => {
    const c = document.createElement("canvas"); c.width = 256; c.height = 96;
    const k = c.getContext("2d"); k.fillStyle = color; k.fillRect(0, 0, 256, 96);
    k.fillStyle = "#fff"; k.font = "700 34px sans-serif"; k.textAlign = "center"; k.fillText(text, 128, 60);
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
    const [px, y, pz] = ground(x, z);
    add(new THREE.BoxGeometry(0.12, 2, 0.12), poleMat, px, y + 1, pz);
    for (const s of [-1, 1]) add(new THREE.PlaneGeometry(2.4, 0.9), new THREE.MeshBasicMaterial({ map }), px + s * 0.07, y + 2.3, pz).rotation.y = s * Math.PI / 2;
  };
  sign(258, 392, "MOUNTAIN 14%", "#a86a10");
  sign(482, 370, "SUMMIT VIEW", "#14663f");
  sign(36, 270, "PARKING", "#1b4fa8");
  sign(448, 219, "DRIFT PLAZA", "#7a2a8f");
  sign(560, 466, "RURAL VALLEY", "#14663f");
  sign(560, 44, "HIGHWAY 1.3KM", "#14663f");
  sign(1322, 141, "EAST LOOP", "#1b4fa8");
  sign(122, 269, "CAR PARK", "#1b4fa8");

  const concrete = std(0x3a3d52), edge = basic(0xb388ff);
  const slab = (x0, x1, z0, z1, y, mat = concrete, t = 0.2) => add(new THREE.BoxGeometry(x1 - x0, t, z1 - z0), mat, (x0 + x1) / 2 + ox, y - t / 2, (z0 + z1) / 2 + oz);
  const run = G.b - G.a, tilt = Math.atan2(G.h, run), len = Math.hypot(run, G.h);
  slab(G.x0, G.x1, G.z0, G.z1, 0.03);
  for (const [n, z0, z1] of [[1, 298, G.z1], [2, G.z0, 278]]) {
    const y = n * G.h, rest = n === 1 ? [G.z0, 298] : [278, G.z1];
    slab(G.x0, G.x1, rest[0], rest[1], y); slab(G.x0, G.a, z0, z1, y); slab(G.b, G.x1, z0, z1, y);
    const ramp = add(new THREE.BoxGeometry(len, 0.2, z1 - z0), concrete, (G.a + G.b) / 2 + ox, y - G.h / 2 - 0.1, (z0 + z1) / 2 + oz);
    ramp.rotation.z = n === 1 ? tilt : -tilt;
  }
  for (const y of [0, G.h, 2 * G.h]) {
    for (let i = 0; i < 6; i++) slab(141.6 + i * 4.4, 141.75 + i * 4.4, 290, 296, y + 0.05, basic(0xdfe6ff), 0.02);
    for (const o of garageWalls()) {
      if (o.y0 > y + 0.1 || o.y1 < y || (o.w * o.d < 0.5 && o.w === o.d)) continue;
      slab(o.x, o.x + o.w, o.z, o.z + o.d, y + 0.9, edge, 0.14);
    }
  }
  for (const x of [G.x0, 138, 152, 166, G.x1]) for (const z of [G.z0, 288, G.z1]) slab(x - 0.2, x + 0.2, z - 0.2, z + 0.2, 2 * G.h, concrete, 2 * G.h);

  for (const o of wd.obstacles) {
    const cx = o.x + o.w / 2 + ox, cz = o.z + o.d / 2 + oz, y = heightAt(cx);
    if (o.kind === "house") {
      add(new THREE.BoxGeometry(o.w, 3, o.d), std(0x77736a), o.x + o.w / 2 + ox, heightAt(o.x + o.w / 2 + ox) - 1.5, o.z + o.d / 2 + oz);
      for (const s of [-1, 1]) add(new THREE.BoxGeometry(1.3, 2.3, 0.1), std(0x4a2f22), o.x + o.w / 2 + ox, heightAt(o.x + o.w / 2 + ox) + 1.15, o.z + o.d / 2 + oz + s * (o.d / 2 + 0.05));
      add(new THREE.BoxGeometry(o.w, o.height, o.d), std(o.color), cx, y + o.height / 2, cz).castShadow = true;
      add(new THREE.ConeGeometry(Math.hypot(o.w, o.d) / 2, 2.4, 4, 1, false, Math.PI / 4), std(0x5a2f45), cx, y + o.height + 1.2, cz);
      for (const s of [-1, 1]) for (const dx of [-2.6, 2.6]) add(new THREE.PlaneGeometry(1.6, 1.2), basic(0xffd58a), cx + dx, y + 2, cz + s * (o.d / 2 + 0.03));
    } else if (o.kind === "rail") {
      add(new THREE.BoxGeometry(o.w, 0.9, o.d), railMat, cx, heightAt(o.x + o.w + ox) + 0.35, cz);
    }
  }
}

export function makeChunkStreamer(group, wd, excludeSet = new Set()) {
  const CHUNK = 160;
  const box3 = new THREE.Box3(), size = new THREE.Vector3(), center = new THREE.Vector3();
  const chunks = new Map();
  for (const o of [...group.children]) {
    if (!o.visible || excludeSet.has(o) || o.userData?.isGround) continue;
    box3.setFromObject(o);
    if (box3.isEmpty()) continue;
    box3.getSize(size);
    if (size.x > 165 || size.z > 165) continue;
    box3.getCenter(center);
    const cx = Math.floor(center.x / CHUNK), cz = Math.floor(center.z / CHUNK), key = `${cx},${cz}`;
    if (!chunks.has(key)) {
      const cg = new THREE.Group();
      cg.userData.chunkCenter = { x: (cx + 0.5) * CHUNK, z: (cz + 0.5) * CHUNK };
      chunks.set(key, cg); group.add(cg);
    }
    chunks.get(key).add(o);
  }
  for (const cg of chunks.values()) {
    mergeStatic(cg, excludeSet, 0);
    cg.updateMatrixWorld(true);
    cg.traverse((o) => { if (o !== cg && !excludeSet.has(o)) { o.matrixAutoUpdate = false; o.updateMatrix(); } });
  }
  const list = [...chunks.values()];
  const pad = CHUNK * 0.72, halfW = wd ? wd.w * 0.5 : 0, halfD = wd ? wd.d * 0.5 : 0;
  const roam = wd && wd.kind === "roam";
  return (p, far, opts) => {
    let effFar = far;
    if (roam && far < 1000) {
      const mx = p.x + halfW, mz = p.z + halfD;
      if (mx > 1140 && mx < 1300 && Math.abs(mz - 480) < 10) effFar = Math.min(effFar, 155);
      else if (inGarage(mx, mz) && p.y < 2 * G.h - 0.5) effFar = Math.min(effFar, 165);
    }
    const limit2 = (effFar + pad) * (effFar + pad);
    const useCone = !!(opts && opts.useCone);
    const fx = useCone ? opts.camFx : 0, fz = useCone ? opts.camFz : 0;
    const coneBack = -(pad + 28);
    for (const cg of list) {
      const c = cg.userData.chunkCenter, dx = c.x - p.x, dz = c.z - p.z;
      const d2 = dx * dx + dz * dz;
      let vis = d2 < limit2;
      if (vis && useCone && d2 > 130 * 130 && dx * fx + dz * fz < coneBack) vis = false;
      if (cg.visible !== vis) cg.visible = vis;
    }
  };
}

export function drawMinimap(ctx, wd, car) {
  const S = ctx.canvas.width, k = S / 220;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#0a0b16"; ctx.fillRect(0, 0, S, S);
  ctx.setTransform(k, 0, 0, k, S / 2 - car.x * k, S / 2 - car.z * k);
  if (wd.coast) {
    const c = wd.coast;
    ctx.fillStyle = "#8a7656"; ctx.fillRect(c.x0, c.sand, c.x1 - c.x0, c.sea - c.sand);
    ctx.fillStyle = "#0d4a6b"; ctx.fillRect(c.x0, c.sea, c.x1 - c.x0, wd.d - c.sea);
  }
  ctx.fillStyle = "#414663";
  for (const r of [...wd.roads, ...wd.lots, { x: G.x0, z: G.z0, w: G.x1 - G.x0, d: G.z1 - G.z0 }]) ctx.fillRect(r.x, r.z, r.w, r.d);
  ctx.strokeStyle = "#6b5338"; ctx.lineWidth = 8; for (const t of wd.trails || []) { ctx.beginPath(); for (const [x, z] of t) ctx.lineTo(x, z); ctx.stroke(); }
  ctx.strokeStyle = "#414663"; ctx.lineWidth = TOUGE.hw * 2;
  for (const a of wd.arcs || []) { ctx.beginPath(); ctx.arc(a.cx, a.cz, TOUGE.r, -Math.PI / 2, Math.PI / 2, a.side < 0); ctx.stroke(); }
  ctx.strokeStyle = "#414663"; ctx.lineWidth = WIND.hw * 2;
  ctx.beginPath(); for (let x = WIND.x0; x <= WIND.x1; x += 4) ctx.lineTo(x, windZ(x)); ctx.stroke();
  const minX = car.x - 125, maxX = car.x + 125, minZ = car.z - 125, maxZ = car.z + 125;
  for (const o of wd.obstacles) {
    if (!["building", "house", "container", "stall"].includes(o.kind)) continue;
    if (o.x + o.w < minX || o.x > maxX || o.z + o.d < minZ || o.z > maxZ) continue;
    ctx.fillStyle = o.kind === "house" ? "#8a5a70" : "#23264a";
    ctx.fillRect(o.x, o.z, o.w, o.d);
  }
  ctx.translate(car.x, car.z); ctx.rotate(-car.h); ctx.fillStyle = "#5ef2ff";
  ctx.beginPath(); ctx.moveTo(0, 7); ctx.lineTo(4.5, -5.5); ctx.lineTo(-4.5, -5.5); ctx.fill();
}

// ========== 5. MAP QUERY API (passed to physics/ by game.js) ==========
const GRID_CELL = 24;
function getSpatialGrid(world) {
  if (world._grid) return world._grid;
  const map = new Map(), large = [];
  for (const o of world.obstacles) {
    if (o.kind === "bound") { large.push(o); continue; }
    const x0 = Math.floor(o.x / GRID_CELL), x1 = Math.floor((o.x + o.w) / GRID_CELL);
    const z0 = Math.floor(o.z / GRID_CELL), z1 = Math.floor((o.z + o.d) / GRID_CELL);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 16) { large.push(o); continue; }
    for (let gx = x0; gx <= x1; gx++) {
      for (let gz = z0; gz <= z1; gz++) {
        const key = `${gx},${gz}`; let list = map.get(key);
        if (!list) { list = []; map.set(key, list); }
        list.push(o);
      }
    }
  }
  return (world._grid = { map, large });
}

export function obstaclesNear(world, x, z, pad = 4) {
  const { map, large } = getSpatialGrid(world);
  const out = [...large], seen = new Set();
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

export function createMapApi(world) {
  const halfW = world ? world.w / 2 : 0;
  return {
    surfaceAt(x, z, currentHeight = 0) {
      if (world && world.kind === "roam" && inGarage(x, z)) {
        const g = garageSurface(x, z, currentHeight);
        return { y: g.y, slopeX: g.sx, slopeZ: 0, canJump: false };
      }
      const wx = x - halfW;
      const bump = world && world.kind === "roam" ? roughAt(x, z) : 0; // uneven offroad ground
      const roam = world && world.kind === "roam", r = (dx, dz) => (roam ? reliefAt(x + dx, z + dz) : 0);
      return { y: heightAt(wx) + r(0, 0) + bump, slopeX: slopeAt(wx) + r(0.5, 0) - r(-0.5, 0), slopeZ: r(0, 0.5) - r(0, -0.5), canJump: hillsOn && !bump, loose: looseAt(world, x, z) };
    },
    obstaclesNear(x, z, pad = 4) {
      return world ? obstaclesNear(world, x, z, pad) : [];
    },
    heightAhead(x, z, currentHeight = 0) {
      if (world && world.kind === "roam" && inGarage(x, z)) return garageSurface(x, z, currentHeight).y;
      return heightAt(x - halfW) + (world && world.kind === "roam" ? reliefAt(x, z) : 0);
    },
  };
}
