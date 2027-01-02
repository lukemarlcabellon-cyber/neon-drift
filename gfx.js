// NEON DRIFT — Section 1 procedural graphics: rounded cars, world detail, wet reflections & particles.
import * as THREE from "./vendor/three.module.min.js";
import { fxHeight } from "./hills.js";

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_PLANE = new THREE.PlaneGeometry(1, 1);

// Deterministic pseudo-random helper for repeatable procedural textures & tree placement
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Procedural textures ----------
function makeAsphaltTextures() {
  const S = 256;
  const diffC = document.createElement("canvas");
  const bumpC = document.createElement("canvas");
  const roughC = document.createElement("canvas");
  diffC.width = diffC.height = bumpC.width = bumpC.height = roughC.width = roughC.height = S;

  const dx = diffC.getContext("2d");
  const bx = bumpC.getContext("2d");
  const rx = roughC.getContext("2d");

  const dImg = dx.createImageData(S, S);
  const bImg = bx.createImageData(S, S);
  const rImg = rx.createImageData(S, S);
  const rng = mulberry32(1337);

  // Seamless weathered asphalt aggregate with fine crushed-stone grain
  for (let y = 0; y < S; y++) {
    const ty = (y / S) * Math.PI * 2;
    for (let x = 0; x < S; x++) {
      const tx = (x / S) * Math.PI * 2;
      const i = (y * S + x) * 4;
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
      bImg.data[i] = bImg.data[i + 1] = bImg.data[i + 2] = bVal;
      bImg.data[i + 3] = 255;

      const rVal = Math.max(175, Math.min(242, Math.round(212 - wear * 2.0 + grain * 0.55)));
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = rVal;
      rImg.data[i + 3] = 255;
    }
  }
  dx.putImageData(dImg, 0, 0);
  bx.putImageData(bImg, 0, 0);
  rx.putImageData(rImg, 0, 0);

  for (let i = 0; i < 1400; i++) {
    const px = rng() * (S - 4), py = rng() * (S - 4), r = 0.45 + rng() * 1.1;
    const v = rng() > 0.72 ? 64 + Math.floor(rng() * 44) : 34 + Math.floor(rng() * 30);
    dx.fillStyle = `rgb(${v},${v + 1},${v + 6})`;
    dx.beginPath(); dx.arc(px + 2, py + 2, r, 0, Math.PI * 2); dx.fill();
  }

  // Subtle matte tar seams
  dx.strokeStyle = "rgba(8, 8, 14, 0.35)";
  dx.lineWidth = 1.2;
  rx.strokeStyle = "rgba(185, 185, 185, 0.5)";
  rx.lineWidth = 1.4;
  for (let s = 0; s < 3; s++) {
    dx.beginPath();
    rx.beginPath();
    let py = (s * 87 + 31) % S;
    dx.moveTo(0, py);
    rx.moveTo(0, py);
    for (let px = 16; px <= S; px += 16) {
      const ny = px === S ? py : py + (rng() - 0.5) * 10;
      dx.lineTo(px, ny);
      rx.lineTo(px, ny);
    }
    dx.stroke();
    rx.stroke();
  }

  const wrap = (canvas, srgb) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  return {
    map: wrap(diffC, true),
    bumpMap: wrap(bumpC, false),
    roughnessMap: wrap(roughC, false),
  };
}

function makeConcreteTexture() {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d");
  const rng = mulberry32(404);
  x.fillStyle = "#222338";
  x.fillRect(0, 0, S, S);
  for (let i = 0; i < 1400; i++) {
    const v = 26 + Math.floor(rng() * 24);
    x.fillStyle = `rgb(${v},${v},${v + 12})`;
    x.fillRect(rng() * S, rng() * S, 2, 2);
  }
  // Curb / sidewalk slab joints
  x.strokeStyle = "rgba(10, 10, 18, 0.65)";
  x.lineWidth = 2;
  for (let y = 0; y < S; y += 32) {
    x.beginPath(); x.moveTo(0, y); x.lineTo(S, y); x.stroke();
  }
  for (let xp = 0; xp < S; xp += 64) {
    x.beginPath(); x.moveTo(xp, 0); x.lineTo(xp, S); x.stroke();
  }
  x.strokeStyle = "rgba(130, 140, 185, 0.14)";
  x.lineWidth = 1;
  for (let y = 2; y < S; y += 32) {
    x.beginPath(); x.moveTo(0, y); x.lineTo(S, y); x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeBuildingTextures(variant) {
  const W = 256, H = 512;
  const diff = document.createElement("canvas");
  const emis = document.createElement("canvas");
  diff.width = emis.width = W;
  diff.height = emis.height = H;
  const dx = diff.getContext("2d");
  const ex = emis.getContext("2d");
  const rng = mulberry32(900 + variant * 77);

  // Architectural wall cladding
  const wallCols = ["#14132a", "#171830", "#121629"];
  dx.fillStyle = wallCols[variant % wallCols.length];
  dx.fillRect(0, 0, W, H);
  ex.fillStyle = "#000000";
  ex.fillRect(0, 0, W, H);

  const cols = variant === 1 ? 6 : 8;
  const rows = 16;
  const cw = W / cols;
  const rh = H / rows;

  // Spandrel horizontal floor bands
  for (let r = 0; r < rows; r++) {
    dx.fillStyle = "rgba(8, 8, 18, 0.72)";
    dx.fillRect(0, r * rh, W, 5);
    dx.fillStyle = "rgba(95, 108, 165, 0.12)";
    dx.fillRect(0, r * rh + 5, W, 1.5);
  }

  const palettes = [
    ["#ffdca8", "#ffe8c2", "#7ceeff", "#ffc978", "#b99aff"],
    ["#ffe2b0", "#ffb969", "#8bf4ff", "#e5ecff", "#c49bff"],
    ["#6ef2ff", "#ffe3b3", "#a77bff", "#ffcb80", "#9be7ff"],
  ][variant % 3];

  for (let r = 0; r < rows; r++) {
    const floorLitBias = 0.25 + 0.5 * rng();
    const isLobby = r === rows - 1;
    for (let c = 0; c < cols; c++) {
      const padX = variant === 1 ? 5 : 4;
      const padY = isLobby ? 4 : 6;
      const wx = c * cw + padX;
      const wy = r * rh + padY;
      const ww = cw - padX * 2;
      const wh = rh - padY - 3;

      // Dark reflective glass base
      dx.fillStyle = "#0b1022";
      dx.fillRect(wx, wy, ww, wh);

      const lit = isLobby ? rng() < 0.82 : rng() < floorLitBias;
      if (lit) {
        const col = palettes[Math.floor(rng() * palettes.length)];
        const bright = 0.55 + rng() * 0.45;
        const grad = ex.createLinearGradient(wx, wy, wx, wy + wh);
        grad.addColorStop(0, col);
        grad.addColorStop(1, "#221a33");
        ex.save();
        ex.globalAlpha = bright;
        ex.fillStyle = grad;
        ex.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);

        // Subtle interior blinds / desk silhouette
        if (rng() < 0.45) {
          ex.fillStyle = "rgba(10, 10, 22, 0.55)";
          ex.fillRect(wx + 1, wy + wh * 0.62, ww - 2, wh * 0.36);
        }
        if (rng() < 0.3) {
          ex.fillStyle = "rgba(12, 12, 24, 0.35)";
          for (let by = wy + 3; by < wy + wh - 2; by += 4) {
            ex.fillRect(wx + 1, by, ww - 2, 1.4);
          }
        }
        ex.restore();

        dx.save();
        dx.globalAlpha = 0.45 * bright;
        dx.fillStyle = col;
        dx.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
        dx.restore();
      } else {
        // Subtle night sky glint on dark window
        dx.fillStyle = "rgba(94, 150, 220, 0.08)";
        dx.fillRect(wx + 1, wy + 1, ww * 0.4, wh - 2);
      }

      // Window frame mullion
      dx.strokeStyle = "rgba(38, 42, 74, 0.85)";
      dx.lineWidth = 1;
      dx.strokeRect(wx + 0.5, wy + 0.5, ww - 1, wh - 1);
    }
  }

  const wrap = (canvas) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  return { map: wrap(diff), emissiveMap: wrap(emis) };
}

const SKY_ENV_STOPS = {
  night: { top: "#050611", upper: "#0c1028", hUpper: "#1e1a45", horizon: "#27335c", gUpper: "#0d0d1d", gBot: "#040409", glow: "rgba(210, 228, 255, 0.72)", glowMid: "rgba(110, 150, 255, 0.22)", gx: 0.35, gy: 0.16, neon: 0.75 },
  dawn:  { top: "#1b2754", upper: "#463560", hUpper: "#9e5a68", horizon: "#e28c74", gUpper: "#3a2938", gBot: "#18131d", glow: "rgba(255, 205, 160, 0.78)", glowMid: "rgba(255, 145, 110, 0.28)", gx: 0.25, gy: 0.30, neon: 0.22 },
  day:   { top: "#2f6ec4", upper: "#5a97da", hUpper: "#8ec0eb", horizon: "#c2daf2", gUpper: "#59606b", gBot: "#323740", glow: "rgba(255, 250, 235, 0.85)", glowMid: "rgba(200, 228, 255, 0.26)", gx: 0.40, gy: 0.14, neon: 0.0 },
  dusk:  { top: "#161233", upper: "#3a1e4c", hUpper: "#7d385c", horizon: "#c46662", gUpper: "#28192e", gBot: "#110b16", glow: "rgba(255, 175, 120, 0.78)", glowMid: "rgba(210, 105, 130, 0.26)", gx: 0.72, gy: 0.28, neon: 0.38 },
};

function makeSkyEnvTexture(mode = "night") {
  const st = SKY_ENV_STOPS[mode] || SKY_ENV_STOPS.night;
  const W = 512, H = 256;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d");

  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0.0, st.top);
  g.addColorStop(0.36, st.upper);
  g.addColorStop(0.48, st.hUpper);
  g.addColorStop(0.51, st.horizon);
  g.addColorStop(0.55, st.gUpper);
  g.addColorStop(1.0, st.gBot);
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);

  // Soft overhead / directional sky highlight for natural car paint & glass reflections
  const topGlow = x.createRadialGradient(W * st.gx, H * st.gy, 6, W * st.gx, H * st.gy, 140);
  topGlow.addColorStop(0, st.glow);
  topGlow.addColorStop(0.45, st.glowMid);
  topGlow.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = topGlow;
  x.fillRect(0, 0, W, H * 0.55);

  // City skyline reflections along the horizon
  const rng = mulberry32(2026);
  const cols = ["#5ef2ff", "#b388ff", "#ff5f8a", "#ffd166", "#5ef2ff"];
  for (let i = 0; i < 36; i++) {
    const bx = (i / 36) * W;
    const bw = 8 + rng() * 14;
    const bh = 12 + rng() * 34;
    x.fillStyle = mode === "day" ? "rgba(65, 82, 108, 0.55)" : "rgba(12, 13, 28, 0.85)";
    x.fillRect(bx, H * 0.5 - bh, bw, bh);
    if (st.neon > 0.02) {
      x.fillStyle = cols[i % cols.length];
      x.globalAlpha = st.neon;
      x.fillRect(bx + 1, H * 0.5 - bh + 3, bw - 2, 3);
      if (rng() > 0.4) x.fillRect(bx + 2, H * 0.5 - bh * 0.5, bw - 4, 2);
      x.globalAlpha = 1;
    }
  }

  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  return t;
}

function makeHeadlightBeamTexture() {
  const W = 256, H = 256;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d");
  x.clearRect(0, 0, W, H);

  // Canvas top is nearest the car, bottom is farthest. Soft edges, no hard outlines.
  const img = x.createImageData(W, H);
  const smooth = (v) => { const k = Math.min(1, Math.max(0, v)); return k * k * (3 - 2 * k); };
  for (let py = 0; py < H; py++) {
    const far = py / (H - 1);
    const fade = smooth(far / 0.12) * Math.pow(1 - far, 1.4);
    for (let px = 0; px < W; px++) {
      let a = 0;
      for (const side of [-1, 1]) {
        const centre = 0.5 + side * (0.07 + 0.08 * far);
        const spread = 0.05 + 0.17 * far;
        const off = (px / (W - 1) - centre) / spread;
        a += Math.exp(-off * off * 1.6);
      }
      const i = (py * W + px) * 4;
      img.data[i] = 255; img.data[i + 1] = 244; img.data[i + 2] = 220;
      img.data[i + 3] = 255 * Math.min(1, a) * fade * 0.6;
    }
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeRadialSpriteTexture(stops) {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(64, 64, 2, 64, 64, 64);
  for (const [p, col] of stops) g.addColorStop(p, col);
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeSmokeTexture() {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d");
  const rng = mulberry32(77);
  for (let i = 0; i < 14; i++) {
    const ox = 64 + (rng() - 0.5) * 28;
    const oy = 64 + (rng() - 0.5) * 28;
    const rad = 26 + rng() * 24;
    const g = x.createRadialGradient(ox, oy, 2, ox, oy, rad);
    g.addColorStop(0, "rgba(215, 225, 245, 0.12)");
    g.addColorStop(0.55, "rgba(170, 182, 210, 0.06)");
    g.addColorStop(1, "rgba(140, 150, 180, 0)");
    x.fillStyle = g;
    x.beginPath();
    x.arc(ox, oy, rad, 0, Math.PI * 2);
    x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeTyreTreadTexture() {
  const W = 64, H = 128;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const x = c.getContext("2d");
  x.fillStyle = "#15161e";
  x.fillRect(0, 0, W, H);
  // Circumferential grooves
  x.fillStyle = "#08080c";
  for (const gx of [14, 26, 38, 50]) x.fillRect(gx, 0, 3, H);
  // Angled siping blocks
  x.strokeStyle = "#09090e";
  x.lineWidth = 2.2;
  for (let y = 0; y < H; y += 10) {
    x.beginPath();
    x.moveTo(2, y); x.lineTo(24, y + 5);
    x.moveTo(62, y); x.lineTo(40, y + 5);
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 5);
  return t;
}

function makeGrilleTexture() {
  const S = 64;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d");
  x.fillStyle = "#06070d";
  x.fillRect(0, 0, S, S);
  x.strokeStyle = "#25293e";
  x.lineWidth = 1.6;
  for (let y = -S; y < S * 2; y += 8) {
    x.beginPath(); x.moveTo(0, y); x.lineTo(S, y + S); x.stroke();
    x.beginPath(); x.moveTo(S, y); x.lineTo(0, y + S); x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(5, 1.5);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- Shared GFX assets ----------
export function createGfxAssets() {
  const asphalt = makeAsphaltTextures();
  const concreteTex = makeConcreteTexture();
  const skyEnvs = {
    night: makeSkyEnvTexture("night"),
    dawn: makeSkyEnvTexture("dawn"),
    day: makeSkyEnvTexture("day"),
    dusk: makeSkyEnvTexture("dusk"),
  };
  const skyTex = skyEnvs.night;
  const headBeamTex = makeHeadlightBeamTexture();
  const lampPoolTex = makeRadialSpriteTexture([
    [0, "rgba(170, 240, 255, 0.34)"],
    [0.45, "rgba(120, 200, 255, 0.12)"],
    [1, "rgba(0, 0, 0, 0)"],
  ]);
  const lampHaloTex = makeRadialSpriteTexture([
    [0, "rgba(220, 250, 255, 0.85)"],
    [0.3, "rgba(94, 242, 255, 0.32)"],
    [1, "rgba(0, 0, 0, 0)"],
  ]);
  const tailPoolTex = makeRadialSpriteTexture([
    [0, "rgba(255, 38, 75, 0.45)"],
    [0.5, "rgba(255, 24, 60, 0.14)"],
    [1, "rgba(0, 0, 0, 0)"],
  ]);
  const revPoolTex = makeRadialSpriteTexture([
    [0, "rgba(235, 245, 255, 0.45)"],
    [0.5, "rgba(200, 225, 255, 0.14)"],
    [1, "rgba(0, 0, 0, 0)"],
  ]);
  const smokeTex = makeSmokeTexture();
  const sparkTex = makeRadialSpriteTexture([
    [0, "rgba(255, 255, 240, 1)"],
    [0.35, "rgba(255, 176, 64, 0.85)"],
    [0.75, "rgba(255, 90, 30, 0.25)"],
    [1, "rgba(0, 0, 0, 0)"],
  ]);
  const treadTex = makeTyreTreadTexture();
  const grilleTex = makeGrilleTexture();

  const bldgVariants = [0, 1, 2].map((v) => {
    const bt = makeBuildingTextures(v);
    return new THREE.MeshStandardMaterial({
      map: bt.map,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: bt.emissiveMap,
      emissiveIntensity: 1.25,
      roughness: 0.55,
      metalness: 0.25,
    });
  });

  const mats = {
    ground: new THREE.MeshStandardMaterial({
      map: asphalt.map,
      bumpMap: asphalt.bumpMap,
      bumpScale: 0.012,
      color: 0x3b3a54,
      roughness: 0.96,
      metalness: 0.05,
    }),
    road: new THREE.MeshStandardMaterial({
      map: asphalt.map,
      bumpMap: asphalt.bumpMap,
      bumpScale: 0.018,
      roughnessMap: asphalt.roughnessMap,
      color: 0x76788e,
      roughness: 0.82,
      metalness: 0.14,
    }),
    lot: new THREE.MeshStandardMaterial({
      map: asphalt.map,
      bumpMap: asphalt.bumpMap,
      bumpScale: 0.016,
      roughnessMap: asphalt.roughnessMap,
      color: 0x666882,
      roughness: 0.84,
      metalness: 0.14,
    }),
    curb: new THREE.MeshStandardMaterial({
      map: concreteTex,
      bumpMap: concreteTex,
      bumpScale: 0.015,
      color: 0x9aa0be,
      roughness: 0.82,
      metalness: 0.08,
    }),
    sidewalk: new THREE.MeshStandardMaterial({
      map: concreteTex,
      bumpMap: concreteTex,
      bumpScale: 0.01,
      color: 0x6e7391,
      roughness: 0.88,
      metalness: 0.06,
    }),
    crosswalk: new THREE.MeshStandardMaterial({
      color: 0xd9e0f7,
      emissive: 0x1a2238,
      roughness: 0.65,
    }),
    bldgVariants,
    bldgRoof: new THREE.MeshStandardMaterial({ color: 0x121326, roughness: 0.88, metalness: 0.15 }),
    lampPole: new THREE.MeshStandardMaterial({ color: 0x23273d, roughness: 0.42, metalness: 0.72 }),
    lampHead: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 2.2, 2.5), toneMapped: true }),
    lampPool: new THREE.MeshBasicMaterial({
      map: lampPoolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }),
    lampHalo: new THREE.SpriteMaterial({
      map: lampHaloTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.7,
    }),
    trunk: new THREE.MeshStandardMaterial({ color: 0x3b2a26, roughness: 0.92 }),
    foliage1: new THREE.MeshStandardMaterial({ color: 0x163c45, emissive: 0x041118, roughness: 0.82 }),
    foliage2: new THREE.MeshStandardMaterial({ color: 0x1f4f54, emissive: 0x05151c, roughness: 0.8 }),
    carGlass: new THREE.MeshStandardMaterial({
      color: 0x070d1a, roughness: 0.07, metalness: 0.82, envMapIntensity: 1.8,
    }),
    carDarkTrim: new THREE.MeshStandardMaterial({ color: 0x12131d, roughness: 0.55, metalness: 0.38 }),
    carChrome: new THREE.MeshStandardMaterial({ color: 0xd4dcf2, roughness: 0.18, metalness: 0.88 }),
    carGrille: new THREE.MeshStandardMaterial({ map: grilleTex, roughness: 0.6, metalness: 0.4 }),
    tyre: new THREE.MeshStandardMaterial({
      map: treadTex, bumpMap: treadTex, bumpScale: 0.015, color: 0x22232d, roughness: 0.84, metalness: 0.08,
    }),
    alloy: new THREE.MeshStandardMaterial({ color: 0xc2cae6, roughness: 0.24, metalness: 0.82 }),
    brakeDisc: new THREE.MeshStandardMaterial({ color: 0x6f758c, roughness: 0.38, metalness: 0.75 }),
    caliper: new THREE.MeshStandardMaterial({ color: 0xff3b5c, roughness: 0.35, metalness: 0.35 }),
    mirrorGlass: new THREE.MeshStandardMaterial({ color: 0x9fb8e8, roughness: 0.05, metalness: 0.95 }),
    parkedHead: new THREE.MeshStandardMaterial({
      color: 0x9fb2cc, emissive: 0x1a2233, roughness: 0.15, metalness: 0.5,
    }),
    parkedTail: new THREE.MeshStandardMaterial({
      color: 0x6e0e1e, emissive: 0x2a050c, roughness: 0.22, metalness: 0.3,
    }),
    indOff: new THREE.MeshStandardMaterial({ color: 0x2b1d0e, roughness: 0.28, metalness: 0.3 }),
    revOff: new THREE.MeshStandardMaterial({ color: 0x2a2f3d, roughness: 0.25, metalness: 0.35 }),
    tailPool: new THREE.MeshBasicMaterial({
      map: tailPoolTex, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending,
    }),
    revPool: new THREE.MeshBasicMaterial({
      map: revPoolTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
    }),
  };

  return {
    asphalt,
    concreteTex,
    skyTex,
    skyEnvs,
    headBeamTex,
    smokeTex,
    sparkTex,
    mats,
  };
}

// ---------- Shared Rounded Car Geometries (built once in code) ----------
let CAR_GEOS = null;

function getCarGeos() {
  if (CAR_GEOS) return CAR_GEOS;

  // 1. Sculpted rounded lower car body (side profile in X=z, Y=y, extruded across width)
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-1.92, 0.26);
  // Rear wheel arch cutout hint + sill
  bodyShape.lineTo(-1.74, 0.26);
  bodyShape.absarc(-1.38, 0.32, 0.36, Math.PI, 0, true);
  bodyShape.lineTo(1.02, 0.25);
  bodyShape.absarc(1.38, 0.32, 0.36, Math.PI, 0, true);
  bodyShape.lineTo(1.94, 0.24);
  // Rounded aerodynamic front bumper & hood nose
  bodyShape.quadraticCurveTo(2.07, 0.27, 2.08, 0.44);
  bodyShape.quadraticCurveTo(2.08, 0.62, 1.94, 0.70);
  bodyShape.bezierCurveTo(1.65, 0.78, 1.25, 0.84, 0.86, 0.90);
  bodyShape.lineTo(-1.94, 0.96);
  bodyShape.quadraticCurveTo(-2.06, 0.94, -2.06, 0.76);
  bodyShape.quadraticCurveTo(-2.07, 0.46, -1.98, 0.30);
  bodyShape.closePath();

  const lowerBody = new THREE.ExtrudeGeometry(bodyShape, {
    depth: 1.60,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.06,
    bevelOffset: -0.025,
    bevelSegments: 5,
    curveSegments: 10,
    steps: 1,
  });
  lowerBody.translate(0, 0, -0.80);
  lowerBody.rotateY(-Math.PI / 2);
  lowerBody.computeVertexNormals();

  // 2. Honda Civic EG6 hatchback greenhouse: long flat roofline & steep rear hatch glass
  const glassShape = new THREE.Shape();
  glassShape.moveTo(-1.98, 0.92);
  glassShape.lineTo(-1.74, 1.39);
  glassShape.quadraticCurveTo(-1.66, 1.46, -1.36, 1.46);
  glassShape.lineTo(-0.28, 1.45);
  glassShape.quadraticCurveTo(0.12, 1.42, 0.92, 0.89);
  glassShape.lineTo(-1.98, 0.92);

  const cabinGlass = new THREE.ExtrudeGeometry(glassShape, {
    depth: 1.28,
    bevelEnabled: true,
    bevelThickness: 0.10,
    bevelSize: 0.015,
    bevelSegments: 3,
    curveSegments: 10,
    steps: 1,
  });
  cabinGlass.translate(0, 0, -0.64);
  cabinGlass.rotateY(-Math.PI / 2);
  cabinGlass.computeVertexNormals();

  // 3. Curved painted roof cap & pillars
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-1.66, 1.30);
  roofShape.quadraticCurveTo(-1.48, 1.50, -1.05, 1.50);
  roofShape.lineTo(-0.30, 1.50);
  roofShape.quadraticCurveTo(0.08, 1.47, 0.45, 1.24);
  roofShape.lineTo(0.38, 1.21);
  roofShape.quadraticCurveTo(0.05, 1.42, -0.30, 1.43);
  roofShape.lineTo(-1.10, 1.43);
  roofShape.quadraticCurveTo(-1.42, 1.43, -1.60, 1.28);
  roofShape.closePath();

  const roofArch = new THREE.ExtrudeGeometry(roofShape, {
    depth: 1.26,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.025,
    bevelSegments: 3,
    curveSegments: 14,
  });
  roofArch.translate(0, 0, -0.63);
  roofArch.rotateY(-Math.PI / 2);
  roofArch.computeVertexNormals();

  // 4. Flared rounded fender arch
  const fenderGeo = new THREE.TorusGeometry(0.355, 0.055, 8, 18, Math.PI);
  fenderGeo.rotateY(Math.PI / 2);

  // 5. Wheel-well dark inner liner
  const wellGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.30, 16, 1, false, 0, Math.PI);
  wellGeo.rotateZ(Math.PI / 2);

  // 6. Detailed rounded tyre (Lathe profile rotated around X)
  const tyrePts = [
    new THREE.Vector2(0.20, -0.115),
    new THREE.Vector2(0.28, -0.132),
    new THREE.Vector2(0.322, -0.118),
    new THREE.Vector2(0.332, -0.085),
    new THREE.Vector2(0.334, 0.0),
    new THREE.Vector2(0.332, 0.085),
    new THREE.Vector2(0.322, 0.118),
    new THREE.Vector2(0.28, 0.132),
    new THREE.Vector2(0.20, 0.115),
  ];
  const tyreGeo = new THREE.LatheGeometry(tyrePts, 24);
  tyreGeo.rotateZ(Math.PI / 2);
  tyreGeo.computeVertexNormals();

  // 7. Alloy rim barrel + 5 twin-spokes
  const rimLipGeo = new THREE.TorusGeometry(0.215, 0.022, 8, 22);
  rimLipGeo.rotateY(Math.PI / 2);
  const discGeo = new THREE.CylinderGeometry(0.175, 0.175, 0.026, 18);
  discGeo.rotateZ(Math.PI / 2);
  const hubCapGeo = new THREE.CylinderGeometry(0.052, 0.058, 0.05, 14);
  hubCapGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.026, 0.19, 0.024);

  // 8. Aerodynamic side mirror shell
  const mirShape = new THREE.Shape();
  mirShape.moveTo(0, -0.042);
  mirShape.quadraticCurveTo(0.095, -0.044, 0.105, 0.0);
  mirShape.quadraticCurveTo(0.095, 0.048, 0, 0.042);
  mirShape.quadraticCurveTo(-0.025, 0.02, -0.025, 0);
  mirShape.quadraticCurveTo(-0.025, -0.02, 0, -0.042);
  const mirrorShellGeo = new THREE.ExtrudeGeometry(mirShape, {
    depth: 0.055,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.016,
    bevelSegments: 3,
    curveSegments: 8,
  });
  mirrorShellGeo.center();

  const exhaustGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.14, 12);
  exhaustGeo.rotateX(Math.PI / 2);

  CAR_GEOS = {
    lowerBody,
    cabinGlass,
    roofArch,
    fenderGeo,
    wellGeo,
    tyreGeo,
    rimLipGeo,
    discGeo,
    hubCapGeo,
    spokeGeo,
    mirrorShellGeo,
    exhaustGeo,
  };
  return CAR_GEOS;
}

// Greenhouse: sides lean inward; every part uses the same edge points (no gaps).
function buildCabin(group, paint, mats) {
  const halfW = (y) => 0.86 - (y - 0.92) * 0.3;
  const body = paint.clone(), glass = mats.carGlass.clone();
  body.side = glass.side = THREE.DoubleSide;
  const add = (geo, mat) => {
    const m = new THREE.Mesh(geo, mat);
    m.userData.castShadow = true;
    group.add(m);
  };
  const line = new THREE.Shape();
  line.moveTo(0.92, 0.9);
  line.lineTo(0.22, 1.40);
  line.quadraticCurveTo(0.05, 1.5, -0.25, 1.5);
  line.lineTo(-1.15, 1.49);
  line.quadraticCurveTo(-1.5, 1.47, -1.62, 1.34);
  line.lineTo(-1.92, 0.92);
  const pts = line.getPoints(8);
  const windows = [
    [[0.66, 1.0], [0.17, 1.36], [0.03, 1.41], [-0.46, 1.41], [-0.46, 1.0]],
    [[-0.6, 1.0], [-0.6, 1.41], [-1.14, 1.41], [-1.42, 1.34], [-1.66, 1.0]],
  ].map((w) => w.map(([z, y]) => new THREE.Vector2(z, y)));
  const side = (shape, s, mat) => {
    const geo = new THREE.ShapeGeometry(shape);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, s * halfW(p.getY(i)), p.getY(i), p.getX(i));
    geo.computeVertexNormals();
    add(geo, mat);
  };
  // Strip across the car between two outline points
  const across = (list, mat) => {
    const v = [], idx = [];
    list.forEach((q, i) => {
      v.push(halfW(q.y), q.y, q.x, -halfW(q.y), q.y, q.x);
      if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    add(geo, mat);
  };
  const n = pts.length;
  across(pts.slice(0, 2), glass);      // windscreen
  across(pts.slice(1, n - 1), body);   // roof
  across(pts.slice(n - 2), glass);     // rear hatch window
  for (const s of [1, -1]) {
    const frame = new THREE.Shape(pts);
    frame.holes = windows.map((w) => new THREE.Path(w));
    side(frame, s, body);
    for (const w of windows) side(new THREE.Shape(w), s, glass);
    // Rounded rail hides the seam between side, windscreen and roof
    const curve = new THREE.CatmullRomCurve3(
      pts.map((q) => new THREE.Vector3(s * halfW(q.y), q.y, q.x)), false, "centripetal");
    add(new THREE.TubeGeometry(curve, 60, 0.035, 8), body);
  }
}

function addBox(parent, w, h, d, x, y, z, mat, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(UNIT_BOX, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  if (rx || ry || rz) m.rotation.set(rx, ry, rz);
  parent.add(m);
  return m;
}

// ---------- Distinct 3D Silhouettes for Vios (Sedan), Innova (MPV), Hilux (Pickup) ----------
function extrudeSide(pts, width, bevel = 0.08) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: width, bevelEnabled: true, bevelThickness: bevel, bevelSize: 0.04, bevelSegments: 2, curveSegments: 6, steps: 1,
  });
  geo.translate(0, 0, -width / 2);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

export function buildVehicleVariant(id, bm, mats) {
  const g = new THREE.Group();
  const glass = mats.carGlass, trim = mats.carDarkTrim, chrome = mats.carChrome, grille = mats.carGrille;
  const head = new THREE.MeshBasicMaterial({ color: 0xfff3d6 });
  const tail = new THREE.MeshBasicMaterial({ color: 0xd92638 });
  const amber = new THREE.MeshBasicMaterial({ color: 0xffaa33 });

  if (id === "vios") {
    // Classic 3-box compact sedan: sloped hood, curved cabin, distinct rear trunk deck
    const body = new THREE.Mesh(extrudeSide([
      [-2.14, 0.30], [2.12, 0.30], [2.16, 0.56], [2.04, 0.72], [1.05, 0.88],
      [-1.08, 0.90], [-1.96, 0.88], [-2.16, 0.72],
    ], 1.58, 0.08), bm);
    body.userData.castShadow = true;
    g.add(body);
    const cabin = new THREE.Mesh(extrudeSide([
      [-1.44, 0.89], [-1.02, 1.38], [0.18, 1.38], [0.92, 0.87],
    ], 1.32, 0.07), glass);
    g.add(cabin);
    addBox(g, 1.34, 0.08, 1.24, 0, 1.40, -0.42, bm); // sedan roof panel
    addBox(g, 1.42, 0.04, 0.14, 0, 0.91, -1.96, bm); // trunk lip spoiler
    addBox(g, 1.12, 0.14, 0.06, 0, 0.56, 2.16, grille);
    addBox(g, 1.20, 0.04, 0.07, 0, 0.65, 2.16, chrome); // Vios chrome V-bar
    for (const s of [1, -1]) {
      addBox(g, 0.38, 0.10, 0.06, s * 0.62, 0.68, 2.12, head);
      addBox(g, 0.42, 0.11, 0.06, s * 0.60, 0.76, -2.14, tail);
      addBox(g, 0.10, 0.08, 0.06, s * 0.78, 0.76, -2.13, amber);
      addBox(g, 0.05, 0.07, 2.0, s * 0.85, 0.25, 0, trim);
    }
    return g;
  }

  if (id === "innova") {
    // Tall boxy 7-seater MPV: high upright front, long flat roof to vertical tailgate
    const body = new THREE.Mesh(extrudeSide([
      [-2.24, 0.36], [2.22, 0.36], [2.26, 0.74], [2.04, 0.92], [1.12, 1.06],
      [-2.14, 1.08], [-2.28, 0.86],
    ], 1.68, 0.08), bm);
    body.userData.castShadow = true;
    g.add(body);
    const cabin = new THREE.Mesh(extrudeSide([
      [-2.14, 1.04], [-2.00, 1.72], [0.42, 1.72], [1.10, 1.04],
    ], 1.46, 0.06), glass);
    g.add(cabin);
    addBox(g, 1.50, 0.09, 2.48, 0, 1.74, -0.79, bm); // long flat MPV roof
    for (const s of [1, -1]) {
      addBox(g, 0.05, 0.06, 2.10, s * 0.58, 1.81, -0.82, trim); // roof rails
      addBox(g, 0.40, 0.14, 0.07, s * 0.64, 0.86, 2.24, head);
      addBox(g, 0.44, 0.22, 0.07, s * 0.68, 0.92, -2.26, tail); // vertical MPV taillights
      addBox(g, 0.12, 0.14, 0.07, s * 0.80, 0.78, -2.26, amber);
      addBox(g, 0.06, 0.10, 2.2, s * 0.90, 0.30, 0, trim); // side step
    }
    addBox(g, 1.18, 0.30, 0.08, 0, 0.74, 2.26, grille); // big Innova grille
    addBox(g, 1.24, 0.05, 0.09, 0, 0.87, 2.26, chrome);
    addBox(g, 1.24, 0.05, 0.09, 0, 0.64, 2.26, chrome);
    return g;
  }

  // Toyota Hilux double-cab pickup: high flat bonnet, upright double-cab, real open rear cargo bed
  const frontCab = new THREE.Mesh(extrudeSide([
    [-0.58, 0.42], [2.28, 0.42], [2.32, 0.92], [2.16, 1.08], [1.14, 1.12], [-0.58, 1.12],
  ], 1.72, 0.08), bm);
  frontCab.userData.castShadow = true;
  g.add(frontCab);
  const cabGlass = new THREE.Mesh(extrudeSide([
    [-0.52, 1.10], [-0.46, 1.82], [0.56, 1.82], [1.12, 1.10],
  ], 1.50, 0.06), glass);
  g.add(cabGlass);
  addBox(g, 1.56, 0.09, 1.08, 0, 1.85, 0.05, bm); // cab roof
  // Real open rear pickup bed (floor, black bedliner, side walls, tailgate)
  addBox(g, 1.72, 0.14, 1.76, 0, 0.49, -1.46, bm);
  addBox(g, 1.54, 0.08, 1.62, 0, 0.57, -1.46, trim); // matte black bedliner
  addBox(g, 1.72, 0.60, 0.12, 0, 0.82, -2.28, bm);   // tailgate
  addBox(g, 1.68, 0.06, 0.14, 0, 1.13, -2.28, trim); // tailgate top cap
  for (const s of [1, -1]) {
    addBox(g, 0.12, 0.60, 1.76, s * 0.80, 0.82, -1.46, bm);   // bed side walls
    addBox(g, 0.14, 0.06, 1.76, s * 0.80, 1.13, -1.46, trim); // bed rail cap
    // Chrome sports roll-bar in the bed
    addBox(g, 0.06, 0.72, 0.06, s * 0.64, 1.44, -0.70, chrome);
    // Flared pickup fenders & side running boards
    addBox(g, 0.08, 0.08, 2.0, s * 0.94, 0.34, 0.25, trim);
    // Tall headlights & vertical pickup taillights
    addBox(g, 0.40, 0.16, 0.07, s * 0.68, 0.96, 2.30, head);
    addBox(g, 0.22, 0.34, 0.07, s * 0.76, 0.86, -2.32, tail);
    addBox(g, 0.12, 0.12, 0.07, s * 0.76, 0.66, -2.32, amber);
  }
  addBox(g, 1.34, 0.06, 0.06, 0, 1.80, -0.70, chrome); // sports bar crossbar
  addBox(g, 1.24, 0.36, 0.08, 0, 0.84, 2.31, grille);  // bold Hilux front grille
  addBox(g, 1.30, 0.05, 0.09, 0, 1.00, 2.31, chrome);
  addBox(g, 1.80, 0.14, 0.16, 0, 0.44, 2.28, trim);    // front bull-bar bumper
  return g;
}

// ---------- Build Rounded Car Mesh ----------
export function buildRoundedCarMesh({
  colorHex,
  isPlayer,
  bodyMatFn,
  M,
  gfx,
  dashTex,
}) {
  const geos = getCarGeos();
  const mats = gfx.mats;
  const g = new THREE.Group();
  const bm = bodyMatFn(colorHex);

  // Main sculpted rounded body
  const bodyMesh = new THREE.Mesh(geos.lowerBody, bm);
  bodyMesh.userData.castShadow = true;
  g.add(bodyMesh);

  // Wheel wells & flared arches
  for (const s of [1, -1]) {
    for (const wz of [1.38, -1.38]) {
      const well = new THREE.Mesh(geos.wellGeo, mats.carDarkTrim);
      well.position.set(s * 0.79, 0.33, wz);
      g.add(well);

      const arch = new THREE.Mesh(geos.fenderGeo, bm);
      arch.position.set(s * 0.895, 0.33, wz);
      g.add(arch);
    }
    // Sculpted side skirt & door crease trim
    addBox(g, 0.06, 0.075, 1.92, s * 0.92, 0.255, 0, mats.carDarkTrim);
    addBox(g, 0.025, 0.03, 0.16, s * 0.935, 0.77, -0.18, mats.carDarkTrim); // flush door handle
  }

  // Front grille, lower splitter & rear diffuser + dual exhausts
  addBox(g, 1.02, 0.20, 0.06, 0, 0.46, 2.13, mats.carGrille);
  addBox(g, 1.08, 0.025, 0.07, 0, 0.57, 2.13, mats.carChrome);
  addBox(g, 1.84, 0.055, 0.20, 0, 0.225, 2.07, mats.carDarkTrim); // front splitter
  addBox(g, 1.78, 0.16, 0.15, 0, 0.29, -2.06, mats.carDarkTrim);  // rear diffuser
  for (const fx of [-0.36, -0.12, 0.12, 0.36]) {
    addBox(g, 0.025, 0.14, 0.18, fx, 0.28, -2.09, mats.carDarkTrim); // diffuser fins
  }
  // Classic EG6 single right-side stainless cannon muffler
  const ex = new THREE.Mesh(geos.exhaustGeo, mats.carChrome);
  ex.position.set(-0.56, 0.26, -2.13);
  g.add(ex);
  // Iconic EG6 rear hatch wing / duckbill spoiler at the top of the glass
  addBox(g, 1.38, 0.055, 0.26, 0, 1.48, -1.78, bm, 0.16);
  addBox(g, 1.38, 0.025, 0.10, 0, 1.505, -1.89, mats.carDarkTrim, 0.18);
  // Lower bumper air intake slot (EG6 signature wide mouth)
  addBox(g, 1.26, 0.11, 0.05, 0, 0.30, 2.12, mats.carGrille);

  // Upper cabin greenhouse + roof + pillars + exterior mirrors (hidden from inside when in FP cockpit)
  // Shown only in first person, where the solid body would hide the wheel.
  const hood = addBox(g, 1.66, 0.05, 1.12, 0, 0.82, 1.48, bm, 0.14);
  hood.visible = false;
  const cabinGroup = new THREE.Group();
  g.add(cabinGroup);

  buildCabin(cabinGroup, bm, mats);
  for (const s of [1, -1]) {
    addBox(g, 0.02, 0.025, 1.9, s * 0.945, 0.6, 0, mats.carDarkTrim); // side moulding
    addBox(g, 0.012, 0.46, 0.014, s * 0.942, 0.62, 0.55, mats.carDarkTrim); // door seams
    addBox(g, 0.012, 0.46, 0.014, s * 0.942, 0.62, -0.62, mats.carDarkTrim);
    addBox(cabinGroup, 0.02, 0.022, 2.4, s * 0.857, 0.965, -0.47, mats.carChrome); // window sill
  }

  // Exterior aerodynamic side mirrors (+X is driver left, -X is passenger right)
  const indLeftMat = isPlayer
    ? new THREE.MeshStandardMaterial({ color: 0x2b1d0e, emissive: 0x000000, roughness: 0.22 })
    : mats.indOff;
  const indRightMat = isPlayer
    ? new THREE.MeshStandardMaterial({ color: 0x2b1d0e, emissive: 0x000000, roughness: 0.22 })
    : mats.indOff;

  for (const s of [1, -1]) {
    const mg = new THREE.Group();
    // Placed at z = 0.89 so mirror shell sits cleanly at base of A-pillar
    mg.position.set(s * 0.96, 1.05, 0.6);
    cabinGroup.add(mg);

    addBox(mg, 0.12, 0.032, 0.04, -s * 0.07, -0.04, 0, mats.carDarkTrim, 0, 0, s * 0.28); // stalk
    const shell = new THREE.Mesh(geos.mirrorShellGeo, bm);
    shell.scale.x = s;
    mg.add(shell);

    // Mirror reflective glass facing -Z (rearward)
    addBox(mg, 0.14, 0.075, 0.012, s * 0.02, 0, -0.042, mats.mirrorGlass);
    // Integrated LED mirror turn-signal strip facing +Z / outer edge
    addBox(mg, 0.13, 0.018, 0.018, s * 0.03, 0.005, 0.042, s > 0 ? indLeftMat : indRightMat);
  }

  // ---------- Working Lights ----------
  const headMat = isPlayer
    ? new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 1.65, 1.45), toneMapped: true })
    : mats.parkedHead;
  const drlMat = isPlayer
    ? new THREE.MeshBasicMaterial({ color: new THREE.Color(0.85, 2.1, 2.4), toneMapped: true })
    : mats.parkedHead;
  const tailMat = isPlayer
    ? new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 0.06, 0.16), toneMapped: true })
    : mats.parkedTail;
  const revMat = isPlayer
    ? new THREE.MeshStandardMaterial({ color: 0x2a2f3d, emissive: 0x000000, roughness: 0.2 })
    : mats.revOff;

  for (const s of [1, -1]) {
    const indMat = s > 0 ? indLeftMat : indRightMat;
    // Front headlamp cluster (dark housing + twin LED projectors + cyan DRL eyebrow + outer amber blinker)
    addBox(g, 0.44, 0.13, 0.10, s * 0.59, 0.69, 2.04, mats.carDarkTrim, 0, -s * 0.16, 0);
    addBox(g, 0.12, 0.065, 0.04, s * 0.50, 0.685, 2.09, headMat, 0, -s * 0.14, 0);
    addBox(g, 0.12, 0.065, 0.04, s * 0.65, 0.685, 2.08, headMat, 0, -s * 0.18, 0);
    addBox(g, 0.36, 0.022, 0.045, s * 0.58, 0.74, 2.085, drlMat, 0, -s * 0.16, -s * 0.06);
    addBox(g, 0.085, 0.065, 0.055, s * 0.78, 0.685, 2.05, indMat, 0, -s * 0.32, 0);

    // Rear tail lamp pod (brake/tail LED + white reverse lamp + outer amber blinker)
    addBox(g, 0.48, 0.13, 0.08, s * 0.58, 0.80, -2.14, mats.carDarkTrim, 0, s * 0.12, 0);
    addBox(g, 0.34, 0.075, 0.045, s * 0.54, 0.815, -2.19, tailMat, 0, s * 0.10, 0);
    addBox(g, 0.18, 0.036, 0.045, s * 0.48, 0.758, -2.19, revMat, 0, s * 0.08, 0);
    addBox(g, 0.095, 0.075, 0.05, s * 0.77, 0.815, -2.17, indMat, 0, s * 0.28, 0);
  }
  // EG6 rear center black garnish & license plate recess (no cyber light bar)
  addBox(g, 0.70, 0.11, 0.035, 0, 0.79, -2.165, mats.carDarkTrim);
  addBox(g, 0.36, 0.09, 0.038, 0, 0.50, -2.14, mats.carChrome); // plate outline
  if (isPlayer) {
    addBox(cabinGroup, 0.42, 0.022, 0.03, 0, 1.38, -1.24, tailMat);
  }

  // ---------- Detailed 5-Twin-Spoke Alloy Wheels ----------
  const steerPivots = [];
  const wheelRollers = [];
  const wheelPos = [
    [0.85, 1.38, true, 1],
    [-0.85, 1.38, true, -1],
    [0.85, -1.38, false, 1],
    [-0.85, -1.38, false, -1],
  ];
  for (const [wx, wz, front, side] of wheelPos) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, 0.33, wz);
    g.add(pivot);

    // Non-rotating brake disc & sport caliper
    const disc = new THREE.Mesh(geos.discGeo, mats.brakeDisc);
    disc.position.x = -side * 0.02;
    pivot.add(disc);
    addBox(pivot, 0.055, 0.11, 0.08, -side * 0.015, 0.05, front ? -0.11 : 0.11, mats.caliper);

    // Rotating tyre + alloy rim group
    const roller = new THREE.Group();
    pivot.add(roller);
    wheelRollers.push(roller);

    const tyre = new THREE.Mesh(geos.tyreGeo, mats.tyre);
    tyre.userData.castShadow = true;
    roller.add(tyre);

    const lip = new THREE.Mesh(geos.rimLipGeo, mats.alloy);
    lip.position.x = side * 0.085;
    roller.add(lip);

    const cap = new THREE.Mesh(geos.hubCapGeo, mats.carDarkTrim);
    cap.position.x = side * 0.088;
    roller.add(cap);

    // 5 twin-spokes
    for (let k = 0; k < 5; k++) {
      const baseA = (k / 5) * Math.PI * 2;
      for (const off of [-0.13, 0.13]) {
        const a = baseA + off;
        const sp = new THREE.Mesh(geos.spokeGeo, mats.alloy);
        sp.position.set(side * 0.085, Math.cos(a) * 0.115, Math.sin(a) * 0.115);
        sp.rotation.x = -a;
        roller.add(sp);
      }
    }

    if (front) steerPivots.push(pivot);
  }

  // Soft contact shadow under every car
  const sh = new THREE.Mesh(UNIT_PLANE, M.shadowPlane);
  sh.rotation.x = -Math.PI / 2;
  sh.scale.set(2.55, 4.9, 1);
  sh.position.y = 0.038;
  g.add(sh);

  const out = {
    group: g,
    steerPivots,
    wheelRollers,
    wheelAngle: 0,
    headMat,
    drlMat,
    tailMat,
    revMat,
    indLeftMat,
    indRightMat,
    glow: null,
    pool: null,
    tailPool: null,
    revPool: null,
    headLights: [],
    roof: cabinGroup,
    body: bodyMesh,
    hood,
    interior: null,
  };

  if (isPlayer) {
    // Underglow + dual-cone headlight ground pool + rear brake/reverse ground pools
    const ug = new THREE.Mesh(UNIT_PLANE, M.underglow);
    ug.rotation.x = -Math.PI / 2;
    ug.scale.set(3.3, 5.6, 1);
    ug.position.y = 0.042;
    ug.visible = false;
    g.add(ug);
    out.glow = ug;

    const headPoolMat = new THREE.MeshBasicMaterial({
      map: gfx.headBeamTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.85,
    });
    const hp = new THREE.Mesh(UNIT_PLANE, headPoolMat);
    hp.rotation.x = -Math.PI / 2;
    hp.scale.set(8.5, 16.5, 1);
    hp.position.set(0, 0.048, 10.2);
    g.add(hp);
    out.pool = hp;

    const tp = new THREE.Mesh(UNIT_PLANE, mats.tailPool);
    tp.rotation.x = -Math.PI / 2;
    tp.scale.set(3.2, 2.6, 1);
    tp.position.set(0, 0.046, -2.9);
    g.add(tp);
    out.tailPool = tp;

    const rp = new THREE.Mesh(UNIT_PLANE, mats.revPool);
    rp.rotation.x = -Math.PI / 2;
    rp.scale.set(3.8, 4.2, 1);
    rp.position.set(0, 0.047, -3.8);
    g.add(rp);
    out.revPool = rp;

    // Real SpotLights for High graphics road/obstacle illumination
    for (const s of [1, -1]) {
      const spot = new THREE.SpotLight(0xfff4e0, 26, 36, 0.52, 0.62, 1.35);
      spot.position.set(s * 0.58, 0.72, 2.12);
      spot.target.position.set(s * 0.7, 0.05, 16);
      g.add(spot);
      g.add(spot.target);
      out.headLights.push(spot);
    }

    // ----- First-Person Cockpit Base (dash, cluster, contoured wheel, windshield frame) -----
    const inter = new THREE.Group();
    g.add(inter);
    out.interior = inter;

    // Sculpted multi-layer dashboard
    addBox(inter, 1.66, 0.4, 0.43, 0, 0.86, 0.835, M.interior);
    addBox(inter, 1.68, 0.05, 0.47, 0, 1.055, 0.84, M.interiorTrim);
    addBox(inter, 1.64, 0.012, 0.018, 0, 1.028, 0.615, M.trimCyan); // ambient dash light strip

    const eye = new THREE.Vector3(0.38, 1.24, -0.28);
    addBox(inter, 0.62, 0.31, 0.12, 0.38, 0.97, 0.60, M.interior);
    const cluster = new THREE.Group();
    cluster.position.set(0.38, 1.04, 0.52);
    inter.add(cluster);
    cluster.lookAt(eye);
    const gaugeMat = new THREE.MeshBasicMaterial({ map: dashTex, toneMapped: false });
    const screen = new THREE.Mesh(UNIT_PLANE, gaugeMat);
    screen.scale.set(0.52, 0.2275, 1);
    screen.position.z = 0.012;
    cluster.add(screen);
    const hood = new THREE.Mesh(UNIT_BOX, M.interiorTrim);
    hood.scale.set(0.575, 0.28, 0.04);
    hood.position.z = -0.02;
    cluster.add(hood);

    // Contoured 3-spoke sport steering wheel with paddle shifters
    const tilt = new THREE.Group();
    tilt.position.set(0.38, 0.69, 0.36);
    tilt.rotation.x = 0.42;
    tilt.scale.setScalar(1.65); // bigger wheel
    inter.add(tilt);
    const spin = new THREE.Group();
    tilt.add(spin);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.132, 0.022, 12, 36), M.wheelRim);
    spin.add(rim);
    // Left, right & bottom metallic spokes + paddle shifters + top 12-o'clock cyan centering band
    addBox(spin, 0.11, 0.030, 0.022, -0.072, -0.01, 0, M.hub, 0, 0, 0.12);
    addBox(spin, 0.11, 0.030, 0.022, 0.072, -0.01, 0, M.hub, 0, 0, -0.12);
    addBox(spin, 0.034, 0.11, 0.022, 0, -0.072, 0, M.hub);
    addBox(spin, 0.028, 0.025, 0.046, 0, 0.132, 0.002, M.trimCyan); // 12-o'clock stripe
    // Shift paddles behind spokes
    addBox(spin, 0.026, 0.068, 0.01, 0.095, 0.02, 0.022, M.hub);
    addBox(spin, 0.026, 0.068, 0.01, -0.095, 0.02, 0.022, M.hub);

    const hubm = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.048, 0.042, 18), M.interiorTrim);
    hubm.rotation.x = Math.PI / 2;
    spin.add(hubm);
    const emblem = new THREE.Mesh(new THREE.RingGeometry(0.016, 0.023, 4), M.trimCyan);
    emblem.position.z = -0.022;
    emblem.rotation.y = Math.PI;
    spin.add(emblem);

    out.wheelSpin = spin;
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.34, 10), M.interior);
    column.rotation.x = Math.PI / 2 + 0.42;
    column.position.set(0.38, 0.72, 0.62);
    inter.add(column);
    addBox(inter, 0.16, 0.02, 0.02, 0.38 + 0.17, 0.79, 0.55, M.interiorTrim);
    addBox(inter, 0.16, 0.02, 0.02, 0.38 - 0.17, 0.79, 0.55, M.interiorTrim);

    // Windshield A-pillars, header, sun visors, ceiling & subtle glass tint
    addBox(inter, 0.065, 0.84, 0.065, 0.77, 1.33, 0.64, M.interior, -0.85);
    addBox(inter, 0.065, 0.84, 0.065, -0.77, 1.33, 0.64, M.interior, -0.85);
    addBox(inter, 1.6, 0.06, 0.09, 0, 1.63, 0.3, M.interior);
    addBox(inter, 0.38, 0.018, 0.14, 0.42, 1.595, 0.32, M.interiorTrim, 0.15);  // driver sun visor
    addBox(inter, 0.38, 0.018, 0.14, -0.42, 1.595, 0.32, M.interiorTrim, 0.15); // passenger sun visor
    addBox(inter, 1.54, 0.03, 1.45, 0, 1.655, -0.45, M.ceiling);
    const glassMat = new THREE.MeshBasicMaterial({
      color: 0x9fd8ff, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide,
    });
    const ws = new THREE.Mesh(UNIT_PLANE, glassMat);
    ws.scale.set(1.52, 0.82, 1);
    ws.position.set(0, 1.33, 0.64);
    ws.rotation.x = -0.85;
    inter.add(ws);

    out.eye = eye;
  }

  return out;
}

// Update player car lights & rolling wheels each frame
const _tailIdle = new THREE.Color(0.68, 0.05, 0.14);
const _tailBrake = new THREE.Color(2.5, 0.16, 0.32);
const _indOn = new THREE.Color(2.4, 1.05, 0.06);
const _indIdle = new THREE.Color(0, 0, 0);
const _revOn = new THREE.Color(2.2, 2.3, 2.5);

export function updatePlayerCarLights(player, { car, input, signal, now, dt, highGfx }) {
  // Spin wheels proportional to linear speed
  player.wheelAngle += (car.v / 0.33) * dt;
  for (const r of player.wheelRollers) r.rotation.x = player.wheelAngle;

  // Brake lights: pedal pressed, braking deceleration, handbrake while moving, or Park
  const braking =
    input.down ||
    car.brakeAmt > 0.08 ||
    (input.hand && Math.abs(car.v) > 0.08) ||
    car.gear === "P";
  player.tailMat.color.copy(braking ? _tailBrake : _tailIdle);
  if (player.tailPool) player.tailPool.material.opacity = braking ? 0.68 : 0.22;

  // Reverse lights
  const inRev = car.gear === "R";
  player.revMat.emissive.copy(inRev ? _revOn : _indIdle);
  player.revMat.color.setHex(inRev ? 0xf5f8ff : 0x2a2f3d);
  if (player.revPool) player.revPool.material.opacity = inRev ? 0.58 : 0;

  // Left (+X, signal === -1) & Right (-X, signal === 1) blinkers
  const blink = (now % 800) < 420;
  const leftOn = signal === -1 && blink;
  const rightOn = signal === 1 && blink;
  player.indLeftMat.emissive.copy(leftOn ? _indOn : _indIdle);
  player.indLeftMat.color.setHex(leftOn ? 0xffb020 : 0x2b1d0e);
  player.indRightMat.emissive.copy(rightOn ? _indOn : _indIdle);
  player.indRightMat.color.setHex(rightOn ? 0xffb020 : 0x2b1d0e);

  for (const sp of player.headLights) sp.visible = highGfx;
}

// ---------- World UV-tiled Ground Helper & World Props ----------
export function tiledGroundRect(parent, cx, cz, w, d, y, mat, tile = 8, receiveShadow = true) {
  const geo = new THREE.PlaneGeometry(w, d);
  const uv = geo.attributes.uv;
  const uMax = w / tile;
  const vMax = d / tile;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * uMax, uv.getY(i) * vMax);
  }
  const m = new THREE.Mesh(geo, mat);
  m.rotation.x = -Math.PI / 2;
  m.position.set(cx, y, cz);
  m.receiveShadow = receiveShadow;
  m.userData.isGround = true;
  parent.add(m);
  return m;
}

// Build UV-scaled building box so window stories never stretch, with dark roof cap
export function makeTexturedBuildingMesh(w, h, d, wallMat, roofMat) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  // BoxGeometry face order: +X, -X, +Y (top), -Y (bottom), +Z, -Z
  // Texture has 8 cols and 16 floors -> 1 repeat = 20m wide x 48m tall
  const tileW = 20;
  const tileH = 48;
  const scaleFace = (faceIdx, su, sv) => {
    const base = faceIdx * 4;
    for (let k = 0; k < 4; k++) {
      uv.setXY(base + k, uv.getX(base + k) * su, uv.getY(base + k) * sv);
    }
  };
  scaleFace(0, Math.max(0.25, d / tileW), h / tileH);
  scaleFace(1, Math.max(0.25, d / tileW), h / tileH);
  scaleFace(4, Math.max(0.25, w / tileW), h / tileH);
  scaleFace(5, Math.max(0.25, w / tileW), h / tileH);

  const materials = [wallMat, wallMat, roofMat, roofMat, wallMat, wallMat];
  const mesh = new THREE.Mesh(geo, materials);
  mesh.userData.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// Populate curbs, sidewalks, crosswalks, street lamps, and trees for any world
export function addWorldDetails(g, wd, ox, oz, gfx, M) {
  const mats = gfx.mats;
  const dummy = new THREE.Object3D();

  const curbBoxes = []; // { cx, y, cz, w, h, d }
  const lampList = [];  // { x, z, rotY }
  const treeList = [];  // { x, z, scale, rot }
  const crossRects = []; // { cx, cz, w, d }

  const pushCurb = (cx, cz, w, d, h = 0.13) => {
    if (w <= 0.05 || d <= 0.05) return;
    curbBoxes.push({ cx, y: h / 2, cz, w, h, d });
  };

  if (wd.kind === "roam") {
    const hRoads = wd.roads.filter((r) => r.dir === "h");
    const vRoads = wd.roads.filter((r) => r.dir === "v");

    // Crosswalks at every valid road intersection (adapts to 14m/18m road widths)
    for (const hr of hRoads) {
      const hcz = hr.z + hr.d / 2;
      const hw = hr.d / 2;
      for (const vr of vRoads) {
        const vcx = vr.x + vr.w / 2;
        if (vcx < hr.x || vcx > hr.x + hr.w || hcz < vr.z || hcz > vr.z + vr.d) continue;
        const vw = vr.w / 2;
        for (const s of [-1, 1]) {
          for (let off = -(hw - 1.4); off <= (hw - 1.39); off += 1.25) {
            crossRects.push({ cx: vcx + s * (vw + 1.4) + ox, cz: hcz + off + oz, w: 2.2, d: 0.48 });
          }
          for (let off = -(vw - 1.4); off <= (vw - 1.39); off += 1.25) {
            crossRects.push({ cx: vcx + off + ox, cz: hcz + s * (hw + 1.4) + oz, w: 0.48, d: 2.2 });
          }
          // Stop lines
          crossRects.push({ cx: vcx + s * (vw + 3.1) + ox, cz: hcz + oz, w: 0.28, d: hr.d - 0.8 });
          crossRects.push({ cx: vcx + ox, cz: hcz + s * (hw + 3.1) + oz, w: vr.w - 0.8, d: 0.28 });
        }
      }
    }

    // City blocks between roads
    const cols = wd.blockCols || [[35, 105], [115, 185], [195, 265], [275, 345]];
    const rows = wd.blockRows || [[25, 95], [105, 175]];
    const rng = mulberry32(5150);

    cols.forEach(([x0, x1], ci) => {
      rows.forEach(([z0, z1], ri) => {
        const isLotBlock = (ci === 1 && ri === 1) || (ci === 4 && ri === 1);
        const bw = x1 - x0;
        const bd = z1 - z0;
        const bcx = (x0 + x1) / 2 + ox;
        const bcz = (z0 + z1) / 2 + oz;

        if (!isLotBlock) {
          // Raised concrete sidewalk plaza with chamfered outer curb rim
          tiledGroundRect(g, bcx, bcz, bw - 0.6, bd - 0.6, 0.115, mats.sidewalk, 6, true);
          pushCurb(bcx, z0 + 0.2 + oz, bw, 0.4, 0.13);
          pushCurb(bcx, z1 - 0.2 + oz, bw, 0.4, 0.13);
          pushCurb(x0 + 0.2 + ox, bcz, 0.4, bd - 0.8, 0.13);
          pushCurb(x1 - 0.2 + ox, bcz, 0.4, bd - 0.8, 0.13);

          // Street lamps at corners & mid-blocks facing the road
          lampList.push(
            { x: x0 + 1.1 + ox, z: z0 + 1.4 + oz, rotY: Math.PI },
            { x: x1 - 1.1 + ox, z: z0 + 1.4 + oz, rotY: Math.PI },
            { x: (x0 + x1) / 2 + ox, z: z0 + 1.1 + oz, rotY: Math.PI },
            { x: x0 + 1.1 + ox, z: z1 - 1.4 + oz, rotY: 0 },
            { x: x1 - 1.1 + ox, z: z1 - 1.4 + oz, rotY: 0 },
            { x: (x0 + x1) / 2 + ox, z: z1 - 1.1 + oz, rotY: 0 },
          );

          // Sidewalk boulevard trees between street lamps
          for (const tx of [x0 + bw * 0.26, x0 + bw * 0.74]) {
            treeList.push({ x: tx + ox, z: z0 + 1.85 + oz, scale: 0.9 + rng() * 0.25, rot: rng() * 6.28 });
            treeList.push({ x: tx + ox, z: z1 - 1.85 + oz, scale: 0.9 + rng() * 0.25, rot: rng() * 6.28 });
          }
          for (const tz of [z0 + bd * 0.28, z0 + bd * 0.72]) {
            treeList.push({ x: x0 + 1.65 + ox, z: tz + oz, scale: 0.85 + rng() * 0.25, rot: rng() * 6.28 });
            treeList.push({ x: x1 - 1.65 + ox, z: tz + oz, scale: 0.85 + rng() * 0.25, rot: rng() * 6.28 });
          }
        } else {
          // Parking lot perimeter curbs with wide 18m driveway openings on all 4 sides
          const gap = 18;
          const segX = (bw - gap) / 2;
          const segZ = (bd - gap) / 2;
          pushCurb(x0 + segX / 2 + ox, z0 + 0.35 + oz, segX, 0.55, 0.13);
          pushCurb(x1 - segX / 2 + ox, z0 + 0.35 + oz, segX, 0.55, 0.13);
          pushCurb(x0 + segX / 2 + ox, z1 - 0.35 + oz, segX, 0.55, 0.13);
          pushCurb(x1 - segX / 2 + ox, z1 - 0.35 + oz, segX, 0.55, 0.13);
          pushCurb(x0 + 0.35 + ox, z0 + segZ / 2 + oz, 0.55, segZ, 0.13);
          pushCurb(x0 + 0.35 + ox, z1 - segZ / 2 + oz, 0.55, segZ, 0.13);
          pushCurb(x1 - 0.35 + ox, z0 + segZ / 2 + oz, 0.55, segZ, 0.13);
          pushCurb(x1 - 0.35 + ox, z1 - segZ / 2 + oz, 0.55, segZ, 0.13);

          // Corner lamps & planter trees around the parking lot
          lampList.push(
            { x: x0 + 2.0 + ox, z: z0 + 2.0 + oz, rotY: Math.PI * 0.25 },
            { x: x1 - 2.0 + ox, z: z0 + 2.0 + oz, rotY: -Math.PI * 0.25 },
            { x: x0 + 2.0 + ox, z: z1 - 2.0 + oz, rotY: Math.PI * 0.75 },
            { x: x1 - 2.0 + ox, z: z1 - 2.0 + oz, rotY: -Math.PI * 0.75 },
          );
          for (const [tx, tz] of [
            [x0 + 4.5, z0 + 2.2], [x1 - 4.5, z0 + 2.2],
            [x0 + 4.5, z1 - 2.2], [x1 - 4.5, z1 - 2.2],
          ]) {
            treeList.push({ x: tx + ox, z: tz + oz, scale: 0.92, rot: rng() * 6.28 });
          }
        }
      });
    });
  } else {
    // Challenge level: curbs framing building plots & lot perimeter, plus lamps & trees
    const rng = mulberry32(808);
    for (const o of wd.obstacles) {
      if (o.kind !== "building") continue;
      const m = 0.85;
      const cx = o.x + o.w / 2 + ox;
      const cz = o.z + o.d / 2 + oz;
      pushCurb(cx, o.z - m / 2 + oz, o.w + m * 2, m, 0.13);
      pushCurb(cx, o.z + o.d + m / 2 + oz, o.w + m * 2, m, 0.13);
      pushCurb(o.x - m / 2 + ox, cz, m, o.d, 0.13);
      pushCurb(o.x + o.w + m / 2 + ox, cz, m, o.d, 0.13);
    }
    for (const l of wd.lots) {
      // Lot edge curbs on left, right, and north end (leaving south entrance open)
      pushCurb(l.x - 0.3 + ox, l.z + l.d / 2 + oz, 0.5, l.d, 0.12);
      pushCurb(l.x + l.w + 0.3 + ox, l.z + l.d / 2 + oz, 0.5, l.d, 0.12);
      pushCurb(l.x + l.w / 2 + ox, l.z - 0.3 + oz, l.w + 1.1, 0.5, 0.12);

      lampList.push(
        { x: l.x - 0.8 + ox, z: l.z + 4 + oz, rotY: Math.PI / 2 },
        { x: l.x + l.w + 0.8 + ox, z: l.z + 4 + oz, rotY: -Math.PI / 2 },
        { x: l.x - 0.8 + ox, z: l.z + l.d - 5 + oz, rotY: Math.PI / 2 },
        { x: l.x + l.w + 0.8 + ox, z: l.z + l.d - 5 + oz, rotY: -Math.PI / 2 },
      );
      for (const [tx, tz] of [
        [l.x - 1.0, l.z + 15], [l.x + l.w + 1.0, l.z + 15],
        [l.x - 1.0, l.z + 25], [l.x + l.w + 1.0, l.z + 25],
      ]) {
        treeList.push({ x: tx + ox, z: tz + oz, scale: 0.88 + rng() * 0.18, rot: rng() * 6.28 });
      }
    }
  }

  // Wheel-stop kerbs inside parking bays (visual 0.075m low wheel-stops at closed end)
  for (const b of wd.bays) {
    const bx = b.x + b.w / 2 + ox;
    const bz = b.z + b.d / 2 + oz;
    if (b.open === "south") pushCurb(bx, b.z + 0.55 + oz, b.w * 0.62, 0.18, 0.08);
    else if (b.open === "north") pushCurb(bx, b.z + b.d - 0.55 + oz, b.w * 0.62, 0.18, 0.08);
    else if (b.open === "east") pushCurb(b.x + 0.55 + ox, bz, 0.18, b.d * 0.62, 0.08);
    else if (b.open === "west") pushCurb(b.x + b.w - 0.55 + ox, bz, 0.18, b.d * 0.62, 0.08);
  }

  // 1. Instanced crosswalks & stop bars
  if (crossRects.length) {
    const im = new THREE.InstancedMesh(UNIT_PLANE, mats.crosswalk, crossRects.length);
    im.receiveShadow = true;
    im.userData.isGround = true;
    crossRects.forEach((c, i) => {
      dummy.position.set(c.cx, 0.041, c.cz);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.scale.set(c.w, c.d, 1);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true;
    g.add(im);
  }

  // 2. Instanced concrete curbs
  if (curbBoxes.length) {
    const im = new THREE.InstancedMesh(UNIT_BOX, mats.curb, curbBoxes.length);
    im.receiveShadow = true;
    im.userData.castShadow = true;
    curbBoxes.forEach((c, i) => {
      dummy.position.set(c.cx, c.y, c.cz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(c.w, c.h, c.d);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true;
    g.add(im);
  }

  // 3. Instanced street lamps (+ light pools & High-gfx halos)
  if (lampList.length) {
    const poleGeo = new THREE.CylinderGeometry(0.055, 0.095, 5.8, 8);
    const armGeo = new THREE.BoxGeometry(0.08, 0.08, 1.55);
    const fixtureGeo = new THREE.BoxGeometry(0.28, 0.09, 0.58);
    const ledGeo = new THREE.PlaneGeometry(0.22, 0.48);

    const n = lampList.length;
    const poles = new THREE.InstancedMesh(poleGeo, mats.lampPole, n);
    const arms = new THREE.InstancedMesh(armGeo, mats.lampPole, n);
    const fixtures = new THREE.InstancedMesh(fixtureGeo, mats.lampPole, n);
    const leds = new THREE.InstancedMesh(ledGeo, mats.lampHead, n);
    const pools = new THREE.InstancedMesh(UNIT_PLANE, mats.lampPool, n);
    poles.userData.castShadow = true;
    arms.userData.castShadow = true;
    pools.userData.isGround = true;

    const haloGroup = new THREE.Group();
    haloGroup.userData.halo = true;
    g.add(haloGroup);

    lampList.forEach((l, i) => {
      const fx = Math.sin(l.rotY);
      const fz = Math.cos(l.rotY);

      dummy.position.set(l.x, 2.9, l.z);
      dummy.rotation.set(0, l.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);

      dummy.position.set(l.x + fx * 0.68, 5.86, l.z + fz * 0.68);
      dummy.rotation.set(-0.18, l.rotY, 0);
      dummy.updateMatrix();
      arms.setMatrixAt(i, dummy.matrix);

      const lx = l.x + fx * 1.42;
      const lz = l.z + fz * 1.42;
      dummy.position.set(lx, 5.98, lz);
      dummy.rotation.set(0, l.rotY, 0);
      dummy.updateMatrix();
      fixtures.setMatrixAt(i, dummy.matrix);

      dummy.position.set(lx, 5.93, lz);
      dummy.rotation.set(Math.PI / 2, l.rotY, 0);
      dummy.updateMatrix();
      leds.setMatrixAt(i, dummy.matrix);

      dummy.position.set(lx + fx * 0.8, 0.044, lz + fz * 0.8);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.scale.set(11.5, 11.5, 1);
      dummy.updateMatrix();
      pools.setMatrixAt(i, dummy.matrix);

      const sp = new THREE.Sprite(mats.lampHalo);
      sp.position.set(lx, 5.82, lz);
      sp.scale.set(2.8, 2.8, 1);
      haloGroup.add(sp);
    });

    for (const im of [poles, arms, fixtures, leds, pools]) {
      im.instanceMatrix.needsUpdate = true;
      g.add(im);
    }
  }

  // 4. Instanced urban trees with planter rings & multi-cluster rounded canopies
  if (treeList.length) {
    const n = treeList.length;
    const ringGeo = new THREE.CylinderGeometry(0.55, 0.6, 0.16, 10);
    const trunkGeo = new THREE.CylinderGeometry(0.11, 0.18, 2.1, 8);
    const crownGeo = new THREE.IcosahedronGeometry(1.18, 1);

    const rings = new THREE.InstancedMesh(ringGeo, mats.curb, n);
    const trunks = new THREE.InstancedMesh(trunkGeo, mats.trunk, n);
    const mainCrowns = new THREE.InstancedMesh(crownGeo, mats.foliage1, n);
    const sideCrowns = new THREE.InstancedMesh(crownGeo, mats.foliage2, n * 2);
    trunks.userData.castShadow = true;
    mainCrowns.userData.castShadow = true;
    sideCrowns.userData.castShadow = true;

    treeList.forEach((t, i) => {
      const s = t.scale;
      dummy.position.set(t.x, 0.16, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      rings.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, 1.15 * s, t.z);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, 2.85 * s, t.z);
      dummy.rotation.set(0.2, t.rot, 0.1);
      dummy.scale.set(1.08 * s, 0.96 * s, 1.08 * s);
      dummy.updateMatrix();
      mainCrowns.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x + Math.cos(t.rot) * 0.52 * s, 2.45 * s, t.z + Math.sin(t.rot) * 0.52 * s);
      dummy.scale.set(0.76 * s, 0.72 * s, 0.76 * s);
      dummy.updateMatrix();
      sideCrowns.setMatrixAt(i * 2, dummy.matrix);

      dummy.position.set(t.x - Math.cos(t.rot) * 0.44 * s, 3.35 * s, t.z - Math.sin(t.rot) * 0.44 * s);
      dummy.scale.set(0.68 * s, 0.65 * s, 0.68 * s);
      dummy.updateMatrix();
      sideCrowns.setMatrixAt(i * 2 + 1, dummy.matrix);
    });

    for (const im of [rings, trunks, mainCrowns, sideCrowns]) {
      im.instanceMatrix.needsUpdate = true;
      g.add(im);
    }
  }
}

// ---------- Real-Time Planar Wet-Road Reflection ----------
export function createRoadReflector() {
  const rt = new THREE.WebGLRenderTarget(512, 512, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });
  const vCam = new THREE.PerspectiveCamera();
  const textureMatrix = new THREE.Matrix4();
  const bias = new THREE.Matrix4().set(
    0.5, 0, 0, 0.5,
    0, 0.5, 0, 0.5,
    0, 0, 0.5, 0.5,
    0, 0, 0, 1,
  );

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      tRefl: { value: rt.texture },
      uTexMat: { value: textureMatrix },
      uCamPos: { value: new THREE.Vector3() },
      uOpacity: { value: 0.24 },
    },
    vertexShader: `
      uniform mat4 uTexMat;
      varying vec4 vProjUv;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vProjUv = uTexMat * wp;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D tRefl;
      uniform vec3 uCamPos;
      uniform float uOpacity;
      varying vec4 vProjUv;
      varying vec3 vWorldPos;
      void main() {
        if (vProjUv.w <= 0.0) discard;
        vec2 uv = vProjUv.xy / vProjUv.w;
        // Wet asphalt micro-ripple distortion & puddle mask in world meters
        float rippleX = sin(vWorldPos.x * 5.3 + vWorldPos.z * 3.7) * 0.0035;
        float rippleY = cos(vWorldPos.z * 6.1 - vWorldPos.x * 4.2) * 0.0065;
        vec3 refl = texture2D(tRefl, clamp(uv + vec2(rippleX, rippleY), 0.002, 0.998)).rgb;

        float puddle = 0.45 + 0.55 * smoothstep(-0.2, 0.55,
          sin(vWorldPos.x * 0.24 + 0.5) * cos(vWorldPos.z * 0.24 - 0.4) +
          0.5 * sin(vWorldPos.x * 0.13 - vWorldPos.z * 0.17));

        vec3 viewDir = normalize(uCamPos - vWorldPos);
        float fresnel = 0.35 + 0.65 * pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 2.4);
        float distFade = 1.0 - smoothstep(45.0, 165.0, length(uCamPos - vWorldPos));

        float a = uOpacity * puddle * fresnel * distFade;
        gl_FragColor = vec4(refl, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    toneMapped: true,
  });

  const plane = new THREE.Mesh(new THREE.PlaneGeometry(520, 520), mat);
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = 0.026;
  plane.renderOrder = 1;
  plane.userData.isGround = true;

  const _camPos = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const _look = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const planeY = 0.026;

  return {
    mesh: plane,
    setSize(w, h) {
      const rw = Math.max(128, Math.min(256, Math.floor(w * 0.25)));
      const rh = Math.max(128, Math.min(256, Math.floor(h * 0.25)));
      if (rt.width !== rw || rt.height !== rh) rt.setSize(rw, rh);
    },
    render(renderer, scene, camera, worldGroup, player) {
      if (!plane.visible) return;
      camera.updateMatrixWorld();
      _camPos.setFromMatrixPosition(camera.matrixWorld);
      if (_camPos.y <= planeY + 0.08) return;

      camera.getWorldDirection(_fwd);
      _look.copy(_camPos).add(_fwd);
      _up.set(0, 1, 0).applyQuaternion(camera.quaternion);

      vCam.fov = camera.fov;
      vCam.aspect = camera.aspect;
      vCam.near = camera.near;
      vCam.far = camera.far;
      vCam.position.set(_camPos.x, 2 * planeY - _camPos.y, _camPos.z);
      vCam.up.set(_up.x, -_up.y, _up.z);
      vCam.lookAt(_look.x, 2 * planeY - _look.y, _look.z);
      vCam.updateProjectionMatrix();
      vCam.updateMatrixWorld();

      textureMatrix.copy(bias).multiply(vCam.projectionMatrix).multiply(vCam.matrixWorldInverse);
      mat.uniforms.uCamPos.value.copy(_camPos);

      // Hide cached flat ground decals during reflection pass (avoids traversing worldGroup every frame)
      const hidden = [];
      plane.visible = false;
      if (worldGroup) {
        if (!worldGroup._groundList) {
          worldGroup._groundList = [];
          worldGroup.traverse((o) => { if (o.userData && o.userData.isGround) worldGroup._groundList.push(o); });
        }
        for (const o of worldGroup._groundList) {
          if (o.visible) { o.visible = false; hidden.push(o); }
        }
      }
      if (player) {
        for (const p of [player.glow, player.pool, player.tailPool, player.revPool]) {
          if (p && p.visible) { p.visible = false; hidden.push(p); }
        }
      }
      const prevFog = scene.fog;
      const prevShadow = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;

      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.render(scene, vCam);
      renderer.setRenderTarget(null);

      renderer.shadowMap.autoUpdate = prevShadow;
      scene.fog = prevFog;
      for (const o of hidden) o.visible = true;
      plane.visible = true;
    },
  };
}

// ---------- Skid Marks, Tyre Smoke & Collision Sparks ----------
export function createDrivingEffects(scene, gfx) {
  // 1. Skid mark ring buffer (up to 640 quad segments, zero per-frame allocations)
  const MAX_SKIDS = 640;
  const skidPos = new Float32Array(MAX_SKIDS * 6 * 3);
  const skidCol = new Float32Array(MAX_SKIDS * 6 * 4);
  const skidGeo = new THREE.BufferGeometry();
  skidGeo.setAttribute("position", new THREE.BufferAttribute(skidPos, 3));
  skidGeo.setAttribute("color", new THREE.BufferAttribute(skidCol, 4));
  skidGeo.setDrawRange(0, 0);

  const skidMat = new THREE.MeshBasicMaterial({
    color: 0x050508,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const skidMesh = new THREE.Mesh(skidGeo, skidMat);
  skidMesh.frustumCulled = false;
  skidMesh.userData.isGround = true;
  scene.add(skidMesh);

  let skidHead = 0;
  let skidCount = 0;
  const prevWheels = [null, null, null, null];
  const wheelLocals = [
    [0.84, 1.38], [-0.84, 1.38],
    [0.84, -1.38], [-0.84, -1.38],
  ];

  function addSkidQuad(x0, z0, x1, z1, hw, alpha) {
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.04 || len > 2.2) return;
    const nx = (-dz / len) * hw;
    const nz = (dx / len) * hw;
    const y = 0.045;

    const base = skidHead * 6;
    const pts = [
      x0 - nx, y, z0 - nz,
      x0 + nx, y, z0 + nz,
      x1 + nx, y, z1 + nz,
      x0 - nx, y, z0 - nz,
      x1 + nx, y, z1 + nz,
      x1 - nx, y, z1 - nz,
    ];
    for (let k = 0; k < 18; k += 3) pts[k + 1] += fxHeight(pts[k]);
    for (let k = 0; k < 18; k++) skidPos[base * 3 + k] = pts[k];
    for (let v = 0; v < 6; v++) {
      const ci = (base + v) * 4;
      skidCol[ci] = 1;
      skidCol[ci + 1] = 1;
      skidCol[ci + 2] = 1;
      skidCol[ci + 3] = alpha;
    }
    skidHead = (skidHead + 1) % MAX_SKIDS;
    skidCount = Math.min(MAX_SKIDS, skidCount + 1);
    skidGeo.attributes.position.needsUpdate = true;
    skidGeo.attributes.color.needsUpdate = true;
    skidGeo.setDrawRange(0, skidCount * 6);
  }

  // 2. Tyre smoke & exhaust puff particle pool
  const MAX_SMOKE = 72;
  const smokeGroup = new THREE.Group();
  scene.add(smokeGroup);
  const smokePool = [];
  for (let i = 0; i < MAX_SMOKE; i++) {
    const sm = new THREE.SpriteMaterial({
      map: gfx.smokeTex,
      color: 0xc9d4f0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(sm);
    sp.visible = false;
    smokeGroup.add(sp);
    smokePool.push({ sp, sm, life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0, size0: 0.4, grow: 1.5, alpha0: 0.3 });
  }
  let smokeIdx = 0;
  let smokeAcc = 0;
  let exhaustAcc = 0;

  function spawnSmoke(x, y, z, vx, vy, vz, size0, grow, maxLife, alpha0) {
    y += fxHeight(x);
    const p = smokePool[smokeIdx];
    smokeIdx = (smokeIdx + 1) % MAX_SMOKE;
    p.life = maxLife;
    p.maxLife = maxLife;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.size0 = size0; p.grow = grow; p.alpha0 = alpha0;
    p.sp.position.set(x, y, z);
    p.sp.scale.set(size0, size0, 1);
    p.sm.opacity = alpha0;
    p.sp.visible = true;
  }

  // 3. Collision spark particle pool
  const MAX_SPARKS = 64;
  const sparkGroup = new THREE.Group();
  scene.add(sparkGroup);
  const sparkMatBase = new THREE.SpriteMaterial({
    map: gfx.sparkTex,
    color: 0xffd27d,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const sparkPool = [];
  for (let i = 0; i < MAX_SPARKS; i++) {
    const sm = sparkMatBase.clone();
    const sp = new THREE.Sprite(sm);
    sp.visible = false;
    sparkGroup.add(sp);
    sparkPool.push({ sp, sm, life: 0, maxLife: 0.4, vx: 0, vy: 0, vz: 0 });
  }
  let sparkIdx = 0;

  function spawnSparks(wx, wz, hit, car) {
    const len = Math.hypot(hit.x, hit.z) || 1;
    const nx = hit.x / len;
    const nz = hit.z / len;
    // Contact point is on car perimeter opposite the push-out vector
    const cx = wx - nx * 1.45;
    const cz = wz - nz * 1.45;
    const count = Math.min(26, Math.round(6 + hit.impact * 4.5));
    for (let i = 0; i < count; i++) {
      const p = sparkPool[sparkIdx];
      sparkIdx = (sparkIdx + 1) % MAX_SPARKS;
      const a = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * (3.5 + hit.impact * 0.65);
      p.vx = nx * (1.5 + Math.random() * 2.5) + Math.cos(a) * spd + Math.sin(car.h) * car.v * 0.25;
      p.vy = 1.6 + Math.random() * 3.8;
      p.vz = nz * (1.5 + Math.random() * 2.5) + Math.sin(a) * spd + Math.cos(car.h) * car.v * 0.25;
      p.maxLife = 0.22 + Math.random() * 0.34;
      p.life = p.maxLife;
      p.sp.position.set(cx + (Math.random() - 0.5) * 0.5, fxHeight(cx) + 0.42 + Math.random() * 0.28, cz + (Math.random() - 0.5) * 0.5);
      const sz = 0.14 + Math.random() * 0.16;
      p.sp.scale.set(sz, sz, 1);
      p.sm.opacity = 1;
      p.sm.color.setHex(Math.random() > 0.35 ? 0xffb84d : 0x8ef6ff);
      p.sp.visible = true;
    }
  }

  return {
    setHighGfx(on) {
      skidMesh.visible = on;
      smokeGroup.visible = on;
      sparkGroup.visible = on;
      if (!on) {
        for (let i = 0; i < 4; i++) prevWheels[i] = null;
      }
    },
    clear() {
      skidHead = 0;
      skidCount = 0;
      skidGeo.setDrawRange(0, 0);
      for (let i = 0; i < 4; i++) prevWheels[i] = null;
      for (const p of smokePool) { p.life = 0; p.sp.visible = false; }
      for (const p of sparkPool) { p.life = 0; p.sp.visible = false; }
    },
    onCollision(wx, wz, hit, car, highGfx) {
      if (!highGfx || !hit || hit.impact < 0.35) return;
      spawnSparks(wx, wz, hit, car);
    },
    update(dt, wx, wz, car, input, highGfx) {
      if (!highGfx) return;

      const fx = Math.sin(car.h), fz = Math.cos(car.h);
      const sx = fz, sz = -fx; // +X left in car space: world = (fz, 0, -fx)

      const handSlide = input.hand && Math.abs(car.v) > 1.6 ? Math.min(1, Math.abs(car.v) / 8) : 0;
      const hardBrake = car.brakeAmt > 0.85 && Math.abs(car.v) > 10.5 ? 0.45 : 0;
      const launchSlip = car.launchSlip || 0; // wheelspin from launch control
      const slipAmt = Math.max(car.slip, launchSlip, handSlide, hardBrake);

      // Update wheel skid tracks
      for (let i = 0; i < 4; i++) {
        const lx = wheelLocals[i][0], lz = wheelLocals[i][1];
        const px = wx + fx * lz + sx * lx;
        const pz = wz + fz * lz + sz * lx;
        const wheelSlip = i >= 2 ? Math.max(car.slip * 0.85, handSlide, hardBrake * 0.7) : Math.max(car.slip, launchSlip, hardBrake);

        if (wheelSlip > 0.06) {
          const prev = prevWheels[i];
          if (prev) {
            const dist = Math.hypot(px - prev.x, pz - prev.z);
            if (dist >= 0.18) {
              addSkidQuad(prev.x, prev.z, px, pz, 0.13, Math.min(0.68, 0.18 + wheelSlip * 0.55));
              prev.x = px; prev.z = pz;
            }
          } else {
            prevWheels[i] = { x: px, z: pz };
          }
        } else {
          prevWheels[i] = null;
        }
      }

      // Spawn tyre smoke when tyres slip
      if (slipAmt > 0.08 && Math.abs(car.v) > 1.2) {
        smokeAcc += dt * (14 + slipAmt * 28);
        while (smokeAcc >= 1) {
          smokeAcc -= 1;
          const wi = (handSlide > Math.max(car.slip, launchSlip) ? 2 : 0) + (Math.random() < 0.5 ? 0 : 1);
          const lx = wheelLocals[wi][0], lz = wheelLocals[wi][1];
          const px = wx + fx * lz + sx * lx;
          const pz = wz + fz * lz + sz * lx;
          spawnSmoke(
            px + (Math.random() - 0.5) * 0.18,
            0.16 + Math.random() * 0.08,
            pz + (Math.random() - 0.5) * 0.18,
            (Math.random() - 0.5) * 0.8 - fx * car.v * 0.08,
            0.35 + Math.random() * 0.45,
            (Math.random() - 0.5) * 0.8 - fz * car.v * 0.08,
            0.38 + slipAmt * 0.25,
            1.6 + slipAmt * 1.1,
            0.55 + Math.random() * 0.45,
            Math.min(0.42, 0.14 + slipAmt * 0.3),
          );
        }
      }

      // Subtle exhaust puffs when revving (including revving in Neutral!)
      const revRatio = (car.rpm - 800) / 5700;
      if (car.throttle > 0.35 || revRatio > 0.35) {
        exhaustAcc += dt * (4 + revRatio * 10);
        while (exhaustAcc >= 1) {
          exhaustAcc -= 1;
          const side = Math.random() < 0.5 ? 0.54 : -0.54;
          const ex = wx - fx * 2.18 + sx * side;
          const ez = wz - fz * 2.18 + sz * side;
          spawnSmoke(
            ex,
            0.27,
            ez,
            -fx * (1.2 + revRatio * 1.8) + (Math.random() - 0.5) * 0.3,
            0.18 + Math.random() * 0.2,
            -fz * (1.2 + revRatio * 1.8) + (Math.random() - 0.5) * 0.3,
            0.18,
            0.75,
            0.35 + Math.random() * 0.2,
            0.09 + car.throttle * 0.07,
          );
        }
      }

      // Step active smoke particles
      for (const p of smokePool) {
        if (p.life <= 0) continue;
        p.life -= dt;
        if (p.life <= 0) { p.sp.visible = false; continue; }
        const t = 1 - p.life / p.maxLife;
        p.sp.position.x += p.vx * dt;
        p.sp.position.y += p.vy * dt;
        p.sp.position.z += p.vz * dt;
        p.vx *= 1 - dt * 1.8;
        p.vz *= 1 - dt * 1.8;
        const sc = p.size0 + p.grow * t;
        p.sp.scale.set(sc, sc, 1);
        p.sm.opacity = p.alpha0 * (1 - t) * (1 - t * 0.5);
      }

      // Step active spark particles
      for (const p of sparkPool) {
        if (p.life <= 0) continue;
        p.life -= dt;
        if (p.life <= 0) { p.sp.visible = false; continue; }
        p.vy -= 14.5 * dt;
        p.sp.position.x += p.vx * dt;
        p.sp.position.y += p.vy * dt;
        p.sp.position.z += p.vz * dt;
        if (p.sp.position.y < fxHeight(p.sp.position.x) + 0.05) {
          p.sp.position.y = fxHeight(p.sp.position.x) + 0.05;
          p.vy = Math.abs(p.vy) * 0.38;
          p.vx *= 0.7;
          p.vz *= 0.7;
        }
        p.sm.opacity = Math.max(0, p.life / p.maxLife);
      }
    },
  };
}

export function createSkyDome() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    fog: false,
    toneMapped: false,
    uniforms: {
      uZenith: { value: new THREE.Color(0x03040b) },
      uMid: { value: new THREE.Color(0x080c1f) },
      uHorizon: { value: new THREE.Color(0x0c1026) },
      uSunDir: { value: new THREE.Vector3(0.45, 0.82, 0.31) },
      uSunCol: { value: new THREE.Color(0xe4ecff) },
      uSunSize: { value: 0.0012 },
      uHalo: { value: 1.0 },
      uStarAmt: { value: 1.0 },
      uCloudAmt: { value: 1.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 pos = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
        gl_Position = pos.xyww;
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uSunDir;
      uniform vec3 uSunCol;
      uniform float uSunSize;
      uniform float uHalo;
      uniform float uStarAmt;
      uniform float uCloudAmt;
      uniform float uTime;
      varying vec3 vDir;

      float hash31(vec3 p) {
        p = fract(p * vec3(443.897, 441.423, 437.195));
        p += dot(p, p.yzx + 19.19);
        return fract((p.x + p.y) * p.z);
      }

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm3(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 3; i++) {
          v += a * noise2(p);
          p = p * 2.03 + vec2(17.1, 31.7);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
        col = mix(col, uZenith, smoothstep(0.28, 1.0, h));

        float cosA = max(dot(dir, normalize(uSunDir)), 0.0);
        float horizonVis = smoothstep(-0.04, 0.08, dir.y);
        float mie = pow(cosA, 4.0) * 0.22 * uHalo * (1.0 - smoothstep(0.0, 0.45, h));
        float disc = smoothstep(1.0 - uSunSize, 1.0 - uSunSize * 0.4, cosA);
        float halo = (pow(cosA, 10.0) * 0.32 + pow(cosA, 64.0) * 0.55) * uHalo;
        col += uSunCol * (disc * 1.45 + halo + mie) * horizonVis;

        if (uStarAmt > 0.01 && h > 0.05) {
          vec3 grid = dir * 165.0;
          vec3 cell = floor(grid);
          vec3 f = fract(grid) - 0.5;
          float rnd = hash31(cell);
          if (rnd > 0.982) {
            float d = length(f);
            float star = smoothstep(0.32, 0.04, d) * ((rnd - 0.982) / 0.018);
            col += vec3(0.82, 0.88, 1.0) * star * uStarAmt * smoothstep(0.05, 0.35, h) * 0.9;
          }
        }

        if (uCloudAmt > 0.01 && h > 0.02) {
          vec2 cuv = dir.xz / (h + 0.14) * 1.35 + vec2(uTime * 0.004, uTime * 0.0018);
          float n = fbm3(cuv);
          float cov = smoothstep(0.50, 0.78, n) * smoothstep(0.02, 0.22, h) * uCloudAmt;
          vec3 cloudLit = mix(uMid * 0.85 + vec3(0.06), uSunCol * 0.85 + uHorizon * 0.35, 0.35 + 0.65 * pow(cosA, 2.0));
          col = mix(col, cloudLit, cov * 0.55);
        }

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 14), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, uniforms: mat.uniforms };
}
