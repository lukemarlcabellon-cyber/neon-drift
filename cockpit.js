// NEON DRIFT — Stage 3 per-car LHD first-person interiors, procedural materials,
// animated clutch/brake/gas pedals, live mirrors & reverse camera.
import * as THREE from "./vendor/three.module.min.js";
import { mergeGeometries } from "./vendor/addons/BufferGeometryUtils.js";

function makeLeatherTexture(baseHex = "#b8bcc8", grainR = 172, grainG = 176, grainB = 188) {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d");
  x.fillStyle = baseHex;
  x.fillRect(0, 0, S, S);
  for (let i = 0; i < 2200; i++) {
    const px = (i * 73) % S;
    const py = ((i * 139) + Math.floor(i / S) * 19) % S;
    const d = i % 20;
    x.fillStyle = `rgb(${grainR + d},${grainG + d},${grainB + d})`;
    x.fillRect(px, py, 2, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 6);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeFabricTexture(bgHex, stripeHex, lineHex, style = "quilt") {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d");
  x.fillStyle = bgHex;
  x.fillRect(0, 0, S, S);
  if (style === "wood") {
    for (let y = 0; y < S; y++) {
      const w = Math.sin(y * 0.22) * 0.5 + Math.cos(y * 0.09) * 0.5;
      x.fillStyle = w > 0.2 ? stripeHex : lineHex;
      x.globalAlpha = 0.22 + Math.abs(w) * 0.28;
      x.fillRect(0, y, S, 1);
    }
    x.globalAlpha = 1;
  } else if (style === "ribbed") {
    x.fillStyle = stripeHex;
    for (let xp = 0; xp < S; xp += 8) x.fillRect(xp, 0, 3, S);
    x.strokeStyle = lineHex;
    x.lineWidth = 1;
    for (let y = 0; y < S; y += 16) {
      x.beginPath(); x.moveTo(0, y); x.lineTo(S, y); x.stroke();
    }
  } else if (style === "plaid") {
    x.strokeStyle = lineHex;
    x.lineWidth = 1.5;
    for (let i = 0; i < S; i += 24) {
      x.beginPath(); x.moveTo(i, 0); x.lineTo(i, S); x.stroke();
      x.beginPath(); x.moveTo(0, i); x.lineTo(S, i); x.stroke();
    }
    x.fillStyle = stripeHex;
    x.globalAlpha = 0.25;
    for (let i = 0; i < S; i += 48) x.fillRect(i, 0, 12, S);
    x.globalAlpha = 1;
  } else {
    x.strokeStyle = lineHex;
    x.lineWidth = 1.5;
    for (let i = -S; i < S * 2; i += 32) {
      x.beginPath(); x.moveTo(i, 0); x.lineTo(i + S, S); x.stroke();
      x.beginPath(); x.moveTo(i + S, 0); x.lineTo(i, S); x.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(style === "wood" ? 3 : 4, style === "wood" ? 1 : 4);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeCarbonTexture() {
  const S = 64;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d");
  x.fillStyle = "#161826";
  x.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 8) {
    for (let xp = 0; xp < S; xp += 8) {
      const alt = ((xp + y) / 8) % 2 === 0;
      x.fillStyle = alt ? "#23263a" : "#121420";
      x.fillRect(xp, y, 7, 3);
      x.fillStyle = alt ? "#121420" : "#202336";
      x.fillRect(xp, y + 4, 7, 3);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(5, 5);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Per-car interior specs grounded in the user's LHD reference photos.
const INTERIOR_THEMES = {
  innova: {
    name: "INNOVA 2.8D",
    dash: 0x5c606e,
    trim: 0x8f5634,      // warm dark woodgrain trim strip
    trimTex: "wood",
    pillarAccent: 0xb6beca, // brushed silver center stack pillars
    seatBolster: 0x2c2b30,
    seatTex: "innova",
    stitch: 0x66b3ff,    // ice-blue cluster/ambient glow
    wheelRim: 0x4b3528,  // wood/leather rim feel
    cabinTint: 0xdceeff,
    footTint: 0x4da3ff,
    clockPod: true,
    sliderAC: false,
    ui: "carplay",
    parkPos: [0, 1.12, -2.46],
  },
  vios: {
    name: "VIOS TRD",
    dash: 0x454958,
    trim: 0x8e95a8,      // dark carbon / piano trim
    trimTex: "carbon",
    pillarAccent: 0x2a2d3a,
    seatBolster: 0x242630,
    seatTex: "vios",
    stitch: 0xff4757,    // TRD red stitching
    wheelRim: 0x2b2d38,
    cabinTint: 0xdbe6ff,
    footTint: 0xff4757,
    clockPod: false,
    sliderAC: false,
    ui: "vios",
    parkPos: [0, 0.96, -2.28],
  },
  civic: {
    name: "CIVIC EG6",
    dash: 0x6a6e76,      // classic 90s grey-charcoal dash
    trim: 0x8f949c,      // light grey EG lower bezel
    trimTex: "carbon",
    pillarAccent: 0x767b84,
    seatBolster: 0x1e2026, // deep black Prelude/EG bucket seats
    seatTex: "civic",
    stitch: 0xff9f43,    // warm 90s amber accent
    wheelRim: 0x2c2e34,
    cabinTint: 0xffe6cc,
    footTint: 0xff9f43,
    clockPod: false,
    sliderAC: true,      // classic horizontal blue-to-red AC slider bar
    ui: "civic",
    parkPos: [0, 0.92, -2.18],
  },
  hilux: {
    name: "HILUX 2.8D",
    dash: 0x4a4e58,
    trim: 0x7c8390,      // tough brushed silver trim strips
    trimTex: "carbon",
    pillarAccent: 0xa8b0bc,
    seatBolster: 0x23262c,
    seatTex: "hilux",
    stitch: 0xdbe6f5,    // crisp white/silver utility stitching
    wheelRim: 0x333740,
    cabinTint: 0xe6f0ff,
    footTint: 0x9ec5ff,
    clockPod: true,      // top center digital clock pod
    sliderAC: false,
    ui: "hilux",
    parkPos: [0, 1.14, -2.64],
  },
};

export function makeCockpit(player, M, box, eye) {
  const root = new THREE.Group();
  player.interior.add(root);

  const leatherTex = makeLeatherTexture();
  const carbonTex = makeCarbonTexture();
  const woodTex = makeFabricTexture("#3a1f10", "#6c3f20", "#1c0e06", "wood");
  const seatTextures = {
    innova: makeFabricTexture("#4a2926", "#6b3d35", "rgba(210,185,170,0.28)", "plaid"),
    vios: makeFabricTexture("#1f212b", "#2a2d3a", "rgba(255,71,87,0.34)", "quilt"),
    civic: makeFabricTexture("#18191e", "#202229", "rgba(180,185,195,0.12)", "ribbed"),
    hilux: makeFabricTexture("#22252b", "#2e323b", "rgba(219,230,245,0.22)", "ribbed"),
  };

  // Shared dashboard / trim / steering wheel materials updated per car
  M.interior.map = leatherTex;
  M.interior.bumpMap = leatherTex;
  M.interior.bumpScale = 0.005;
  M.interior.color.setHex(0x888da8);
  M.interior.roughness = 0.68;
  M.interior.needsUpdate = true;

  M.interiorTrim.map = carbonTex;
  M.interiorTrim.bumpMap = carbonTex;
  M.interiorTrim.bumpScale = 0.004;
  M.interiorTrim.color.setHex(0x9da4c4);
  M.interiorTrim.roughness = 0.42;
  M.interiorTrim.metalness = 0.35;
  M.interiorTrim.needsUpdate = true;

  M.wheelRim.map = leatherTex;
  M.wheelRim.bumpMap = leatherTex;
  M.wheelRim.bumpScale = 0.007;
  M.wheelRim.color.setHex(0xb8c0e4);
  M.wheelRim.emissive.setHex(0x121626);
  M.wheelRim.roughness = 0.38;
  M.wheelRim.metalness = 0.25;
  M.wheelRim.needsUpdate = true;

  const seatBolster = new THREE.MeshStandardMaterial({
    map: leatherTex, bumpMap: leatherTex, bumpScale: 0.006, color: 0x2c2b30, roughness: 0.62,
  });
  const seatQuilt = new THREE.MeshStandardMaterial({
    map: seatTextures.civic, bumpMap: seatTextures.civic, bumpScale: 0.008, color: 0xffffff, roughness: 0.78,
  });
  const pillarMat = new THREE.MeshStandardMaterial({
    color: 0xb6beca, roughness: 0.35, metalness: 0.55,
  });
  const dashAccentMat = new THREE.MeshStandardMaterial({
    map: woodTex, color: 0xffffff, roughness: 0.32, metalness: 0.15,
  });
  const stitchMat = new THREE.MeshBasicMaterial({ color: 0x5ef2ff });
  const hazardMat = new THREE.MeshBasicMaterial({ color: 0xff4d6d });
  const speakerMat = new THREE.MeshStandardMaterial({ color: 0x11121f, roughness: 0.5, metalness: 0.5 });

  // Soft interior lighting
  const cabinLight = new THREE.PointLight(0xdceeff, 1.95, 3.4, 1.2);
  cabinLight.position.set(0.12, 1.48, -0.02);
  root.add(cabinLight);

  const footLight = new THREE.PointLight(0x5ef2ff, 0.85, 2.0, 1.4);
  footLight.position.set(0.28, 0.68, 0.52);
  root.add(footLight);

  // Overhead dome lamp fixture & windshield header + sun visors
  box(root, 0.14, 0.015, 0.09, 0, 1.635, -0.05, M.interiorTrim);
  box(root, 0.09, 0.008, 0.05, 0, 1.625, -0.05, stitchMat);
  box(root, 1.56, 0.055, 0.09, 0, 1.635, 0.25, M.interior);
  box(root, 0.36, 0.018, 0.11, 0.38, 1.59, 0.21, seatBolster, 0.22);
  box(root, 0.36, 0.018, 0.11, -0.38, 1.59, 0.21, seatBolster, 0.22);

  // Slanted windshield A-pillars
  for (const s of [1, -1]) {
    box(root, 0.065, 0.68, 0.075, s * 0.785, 1.37, 0.455, M.interior, -0.66);
  }

  // Hilux passenger A-pillar grab handle
  const hiluxGrab = new THREE.Group();
  hiluxGrab.userData.dynamic = true;
  root.add(hiluxGrab);
  box(hiluxGrab, 0.026, 0.24, 0.026, -0.715, 1.35, 0.43, pillarMat, -0.66);
  box(hiluxGrab, 0.024, 0.024, 0.065, -0.745, 1.43, 0.39, M.interiorTrim);
  box(hiluxGrab, 0.024, 0.024, 0.065, -0.745, 1.27, 0.50, M.interiorTrim);

  // Sculpted instrument binnacle hood, steering column & signal/wiper stalks
  box(root, 0.38, 0.028, 0.16, 0.38, 1.155, 0.57, M.interior);
  box(root, 0.028, 0.13, 0.15, 0.56, 1.09, 0.57, M.interior);
  box(root, 0.028, 0.13, 0.15, 0.20, 1.09, 0.57, M.interior);
  box(root, 0.085, 0.075, 0.18, 0.38, 0.99, 0.48, M.interiorTrim, -0.22);
  box(root, 0.13, 0.014, 0.014, 0.49, 1.01, 0.42, M.hub); // turn signal stalk
  box(root, 0.13, 0.014, 0.014, 0.27, 1.01, 0.42, M.hub); // wiper stalk

  // Passenger glovebox lid & handle
  box(root, 0.44, 0.18, 0.022, -0.49, 0.84, 0.585, M.interiorTrim);
  box(root, 0.09, 0.022, 0.016, -0.34, 0.89, 0.572, pillarMat);

  // Floor, carpet mats, firewall
  box(root, 1.78, 0.04, 2.25, 0, 0.4, -0.125, M.interior);
  box(root, 0.56, 0.012, 0.65, 0.39, 0.425, 0.32, seatBolster);
  box(root, 0.56, 0.012, 0.65, -0.39, 0.425, 0.32, seatBolster);
  box(root, 1.8, 0.62, 0.05, 0, 0.62, 1.0, M.interior);

  // Door cards, bolsters, roof rails & B-pillars
  for (const s of [1, -1]) {
    box(root, 0.07, 0.62, 2.07, s * 0.88, 0.69, -0.035, M.interior);
    box(root, 0.018, 0.24, 0.82, s * 0.842, 0.76, -0.05, seatQuilt);
    box(root, 0.11, 0.04, 1.7, s * 0.85, 0.99, -0.22, M.interiorTrim);
    box(root, 0.055, 0.055, 0.48, s * 0.818, 0.86, -0.18, seatBolster);
    box(root, 0.025, 0.03, 0.11, s * 0.832, 0.91, 0.24, M.hub);
    box(root, 0.015, 0.014, 0.96, s * 0.838, 0.94, -0.08, stitchMat);
    const spk = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.018, 16), speakerMat);
    spk.rotation.z = Math.PI / 2;
    spk.position.set(s * 0.842, 0.58, 0.48);
    root.add(spk);

    box(root, 0.08, 0.07, 1.4, s * 0.77, 1.63, -0.45, M.interior);
    box(root, 0.07, 0.66, 0.1, s * 0.82, 1.3, -0.85, M.interior);

    // Front seats
    const sx = s * 0.39;
    box(root, 0.36, 0.11, 0.48, sx, 0.535, -0.35, seatQuilt);
    box(root, 0.085, 0.145, 0.49, sx + 0.21, 0.555, -0.35, seatBolster);
    box(root, 0.085, 0.145, 0.49, sx - 0.21, 0.555, -0.35, seatBolster);
    box(root, 0.34, 0.60, 0.10, sx, 0.87, -0.62, seatQuilt, -0.12);
    box(root, 0.085, 0.58, 0.13, sx + 0.20, 0.87, -0.60, seatBolster, -0.12);
    box(root, 0.085, 0.58, 0.13, sx - 0.20, 0.87, -0.60, seatBolster, -0.12);
    box(root, 0.32, 0.014, 0.02, sx, 1.15, -0.66, stitchMat);
    box(root, 0.02, 0.08, 0.02, sx + 0.065, 1.19, -0.67, M.hub);
    box(root, 0.02, 0.08, 0.02, sx - 0.065, 1.19, -0.67, M.hub);
    box(root, 0.24, 0.16, 0.085, sx, 1.28, -0.685, seatBolster);
  }
  box(root, 1.45, 0.14, 0.45, 0, 0.55, -1.12, seatQuilt);
  box(root, 1.45, 0.52, 0.11, 0, 0.82, -1.36, seatBolster, -0.15);

  // Per-car horizontal dash accent strip (woodgrain on Innova, silver on Hilux/Vios, grey bezel on Civic)
  const dashStrip = box(root, 1.56, 0.048, 0.025, 0, 0.96, 0.605, dashAccentMat);
  dashStrip.userData.dynamic = true;
  // Center stack vertical trim pillars (Innova silver / Hilux accent)
  const leftPillar = box(root, 0.026, 0.39, 0.036, 0.015, 0.87, 0.535, pillarMat);
  leftPillar.userData.dynamic = true;
  const rightPillar = box(root, 0.026, 0.39, 0.036, -0.295, 0.87, 0.535, pillarMat);
  rightPillar.userData.dynamic = true;

  // Dashboard air vents
  const addVent = (vx, vy, vz, vw) => {
    box(root, vw, 0.065, 0.03, vx, vy, vz, M.interiorTrim);
    for (const dy of [-0.016, 0, 0.016]) {
      box(root, vw - 0.02, 0.006, 0.036, vx, vy + dy, vz - 0.004, M.hub);
    }
  };
  addVent(0.73, 1.01, 0.62, 0.14);
  addVent(-0.14, 1.10, 0.59, 0.25);
  addVent(-0.66, 1.01, 0.62, 0.16);

  // Optional top center digital clock pod (Innova & Hilux)
  const clockPod = new THREE.Group();
  clockPod.userData.dynamic = true;
  root.add(clockPod);
  box(clockPod, 0.12, 0.036, 0.036, -0.14, 1.155, 0.57, M.interiorTrim);
  const clockFace = new THREE.MeshBasicMaterial({ color: 0x7ec8ff });
  box(clockPod, 0.075, 0.018, 0.008, -0.14, 1.155, 0.55, clockFace);

  // Center stack climate controls: modern rotary dials vs. classic Civic EG6 slider bar
  const rotaryGroup = new THREE.Group();
  rotaryGroup.userData.dynamic = true;
  root.add(rotaryGroup);
  box(rotaryGroup, 0.28, 0.11, 0.06, -0.14, 0.835, 0.56, M.interiorTrim);
  for (const kx of [-0.22, -0.14, -0.06]) {
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.022, 0.024, 14), M.hub);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(kx, 0.835, 0.525);
    rotaryGroup.add(knob);
  }
  box(rotaryGroup, 0.028, 0.018, 0.015, -0.14, 0.882, 0.525, hazardMat);

  const sliderGroup = new THREE.Group();
  sliderGroup.userData.dynamic = true;
  root.add(sliderGroup);
  box(sliderGroup, 0.27, 0.10, 0.055, -0.14, 0.835, 0.56, M.interiorTrim);
  box(sliderGroup, 0.09, 0.014, 0.012, -0.20, 0.825, 0.53, new THREE.MeshBasicMaterial({ color: 0x3b82f6 }));
  box(sliderGroup, 0.09, 0.014, 0.012, -0.11, 0.825, 0.53, new THREE.MeshBasicMaterial({ color: 0xef4444 }));
  box(sliderGroup, 0.18, 0.012, 0.012, -0.14, 0.86, 0.53, M.hub);

  // Center console, cupholders & illuminated gear selector
  box(root, 0.25, 0.29, 0.98, 0, 0.57, 0.12, M.interiorTrim);
  box(root, 0.21, 0.014, 0.38, 0, 0.718, 0.22, M.interior);
  for (const cz of [-0.04, -0.15]) {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.034, 0.012, 14), M.hub);
    cup.position.set(0, 0.719, cz);
    root.add(cup);
  }
  box(root, 0.008, 0.008, 0.92, 0.122, 0.716, 0.12, stitchMat);
  box(root, 0.008, 0.008, 0.92, -0.122, 0.716, 0.12, stitchMat);

  const gearPips = {};
  const pipPositions = [["P", 0.33], ["R", 0.26], ["N", 0.19], ["D", 0.12]];
  for (const [gName, pz] of pipPositions) {
    const pm = new THREE.MeshBasicMaterial({ color: 0x3b4266 });
    const pipMesh = box(root, 0.022, 0.006, 0.022, 0.072, 0.727, pz, pm);
    pipMesh.userData.dynamic = true;
    gearPips[gName] = pm;
  }

  const lever = new THREE.Group();
  lever.userData.dynamic = true;
  lever.position.set(0, 0.69, 0.22);
  root.add(lever);
  box(lever, 0.026, 0.14, 0.026, 0, 0.07, 0, M.hub);
  box(lever, 0.082, 0.052, 0.068, 0, 0.158, 0, M.wheelRim);
  box(lever, 0.05, 0.008, 0.03, 0, 0.186, 0, stitchMat);
  const LEVER = { P: 0.45, R: 0.15, N: -0.15, D: -0.45, M: -0.45 };

  // Metallic pedals: gas, brake, and clutch (shown automatically in manual mode)
  const pedal = (x, w) => {
    const p = new THREE.Group();
    p.userData.dynamic = true;
    p.position.set(x, 0.66, 0.66);
    root.add(p);
    box(p, 0.025, 0.2, 0.025, 0, -0.1, 0, M.interiorTrim);
    box(p, w, 0.105, 0.022, 0, -0.2, -0.01, M.hub);
    return p;
  };
  const clutchPedal = pedal(0.56, 0.09);
  const brakePedal = pedal(0.41, 0.11);
  const gasPedal = pedal(0.26, 0.065);

  // Live mirrors & reverse camera
  const target = (w, h) => {
    const t = new THREE.WebGLRenderTarget(w, h, {
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    t.texture.repeat.x = -1;
    t.texture.offset.x = 1;
    return t;
  };
  const panel = (map, w, h, x, y, z, frame = 0.028, toneMapped = true) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    root.add(g);
    g.lookAt(eye);
    box(g, w + frame, h + frame, 0.034, 0, 0, -0.022, M.interiorTrim);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map, toneMapped }));
    g.add(m);
    return m;
  };
  const view = (fov, aspect, x, y, z, yaw, pitch, rt) => {
    const cam = new THREE.PerspectiveCamera(fov, aspect, 0.2, 48);
    cam.rotation.order = "YXZ";
    cam.position.set(x, y, z);
    cam.rotation.set(pitch, yaw, 0);
    player.group.add(cam);
    return { cam, rt };
  };

  const rear = view(30, 3.4, 0, 1.42, -0.9, 0, -0.06, target(272, 80));
  const left = view(40, 1.5, 1.14, 1.08, 0.74, -0.22, -0.07, target(160, 106));
  const right = view(40, 1.5, -1.14, 1.08, 0.74, 0.22, -0.07, target(160, 106));
  const park = view(70, 1.6, 0, 1.0, -2.25, 0, -0.55, target(256, 160));

  box(root, 0.022, 0.11, 0.022, 0.04, 1.575, 0.37, M.interiorTrim, -0.3);
  panel(rear.rt.texture, 0.26, 0.078, 0.04, 1.50, 0.4, 0.026);
  box(root, 0.15, 0.03, 0.04, 0.87, 1.09, 0.72, M.interiorTrim);
  box(root, 0.15, 0.03, 0.04, -0.87, 1.09, 0.72, M.interiorTrim);
  panel(left.rt.texture, 0.19, 0.125, 0.96, 1.14, 0.72, 0.03);
  panel(right.rt.texture, 0.19, 0.125, -0.96, 1.14, 0.72, 0.03);

  // Per-car infotainment screen canvas (redrawn only on car/gear/mode change)
  const info = document.createElement("canvas");
  info.width = 256;
  info.height = 160;
  const ctx = info.getContext("2d");
  const infoTex = new THREE.CanvasTexture(info);
  infoTex.colorSpace = THREE.SRGBColorSpace;
  const screen = panel(infoTex, 0.26, 0.16, -0.14, 0.99, 0.545, 0.026, false);
  screen.userData.dynamic = true;
  screen.parent.rotation.set(-0.05, Math.PI + 0.12, 0);

  // Batch static interior meshes by material to cut draw calls (~70 -> ~6)
  root.updateMatrixWorld(true);
  const staticGroups = new Map();
  const toRemove = [];
  const invRoot = root.matrixWorld.clone().invert();
  const collectStatic = (node) => {
    if (node.userData?.dynamic) return;
    if (node.isMesh && !node.material?.map?.isRenderTargetTexture) {
      const mat = node.material;
      if (!staticGroups.has(mat.uuid)) staticGroups.set(mat.uuid, { mat, geos: [] });
      const g = node.geometry.clone();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(invRoot, node.matrixWorld));
      staticGroups.get(mat.uuid).geos.push(g);
      toRemove.push(node);
      return;
    }
    for (const ch of node.children) collectStatic(ch);
  };
  collectStatic(root);
  for (const { mat, geos } of staticGroups.values()) {
    if (geos.length < 2) continue;
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const batched = new THREE.Mesh(merged, mat);
    batched.castShadow = false;
    batched.receiveShadow = false;
    batched.matrixAutoUpdate = false;
    batched.updateMatrix();
    root.add(batched);
    for (const n of toRemove) {
      if (n.material === mat) n.removeFromParent();
    }
  }

  let activeId = "civic";
  let shown = "";

  function applyTheme(id) {
    const key = INTERIOR_THEMES[id] ? id : "civic";
    if (key === activeId && dashStrip.userData.themed) return;
    activeId = key;
    dashStrip.userData.themed = true;
    const th = INTERIOR_THEMES[key];

    M.interior.color.setHex(th.dash);
    M.interiorTrim.color.setHex(th.trim);
    M.wheelRim.color.setHex(th.wheelRim);
    seatBolster.color.setHex(th.seatBolster);
    seatQuilt.map = seatTextures[th.seatTex];
    seatQuilt.bumpMap = seatTextures[th.seatTex];
    seatQuilt.needsUpdate = true;
    pillarMat.color.setHex(th.pillarAccent);
    stitchMat.color.setHex(th.stitch);
    dashAccentMat.map = th.trimTex === "wood" ? woodTex : carbonTex;
    dashAccentMat.color.setHex(th.trimTex === "wood" ? 0xffffff : th.pillarAccent);
    dashAccentMat.needsUpdate = true;
    cabinLight.color.setHex(th.cabinTint);
    footLight.color.setHex(th.footTint);
    clockPod.visible = th.clockPod;
    rotaryGroup.visible = !th.sliderAC;
    sliderGroup.visible = th.sliderAC;
    leftPillar.visible = key === "innova" || key === "hilux";
    rightPillar.visible = key === "innova" || key === "hilux";
    hiluxGrab.visible = key === "hilux";
    const pp = th.parkPos || [0, 1.0, -2.28];
    park.cam.position.set(pp[0], pp[1], pp[2]);
    shown = ""; // force infotainment redraw
  }

  function drawInfo(gear, trans) {
    const th = INTERIOR_THEMES[activeId] || INTERIOR_THEMES.civic;
    const label = trans === "cvt" ? "CVT" : trans === "auto" || trans === true ? "AUTO" : "MANUAL";
    const key = `${activeId}:${gear}:${label}`;
    if (key === shown) return;
    shown = key;
    const rev = gear === "R";
    if (screen.material.toneMapped !== rev) {
      screen.material.toneMapped = rev;
      screen.material.needsUpdate = true;
    }
    screen.material.map = rev ? park.rt.texture : infoTex;
    guides.visible = rev;
    if (rev) return;

    ctx.fillStyle = "#080b14";
    ctx.fillRect(0, 0, 256, 160);

    if (th.ui === "carplay") {
      // Innova CarPlay-style tile grid
      const icons = ["#34c759", "#007aff", "#ff3b30", "#ff9500", "#5856d6", "#ff2d55", "#5ac8fa", "#ffcc00"];
      ctx.fillStyle = "#111622";
      ctx.fillRect(0, 0, 256, 160);
      ctx.fillStyle = "rgba(255,255,255,0.08)";
      ctx.fillRect(0, 0, 34, 160);
      icons.forEach((col, i) => {
        const cx = 56 + (i % 4) * 48;
        const cy = 34 + Math.floor(i / 4) * 52;
        ctx.fillStyle = col;
        ctx.fillRect(cx, cy, 32, 32);
      });
      ctx.fillStyle = "#dce6f5";
      ctx.font = "700 12px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`${th.name} · ${label} [${gear}]`, 144, 148);
    } else if (th.ui === "vios") {
      // Vios blue touchscreen radio layout
      const bg = ctx.createLinearGradient(0, 0, 0, 160);
      bg.addColorStop(0, "#10326e");
      bg.addColorStop(1, "#08142b");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 256, 160);
      ctx.strokeStyle = "rgba(255,71,87,0.7)";
      ctx.lineWidth = 2;
      ctx.strokeRect(4, 4, 248, 152);
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      ctx.fillRect(18, 26, 98, 42);
      ctx.fillRect(140, 26, 98, 42);
      ctx.fillRect(18, 80, 98, 42);
      ctx.fillRect(140, 80, 98, 42);
      ctx.fillStyle = "#eef4ff";
      ctx.font = "700 13px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("AM / FM", 67, 52);
      ctx.fillText("BT AUDIO", 189, 52);
      ctx.fillText("PHONE", 67, 106);
      ctx.fillText(`${label} [${gear}]`, 189, 106);
      ctx.fillStyle = "#9ec5ff";
      ctx.font = "600 11px sans-serif";
      ctx.fillText("Shift to R for rear camera", 128, 143);
    } else if (th.ui === "hilux") {
      // Hilux FM radio head unit (matches 100.50 MHz reference photo)
      const bg = ctx.createLinearGradient(0, 0, 0, 160);
      bg.addColorStop(0, "#1b2845");
      bg.addColorStop(1, "#0b111e");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 256, 160);
      ctx.strokeStyle = "rgba(180,205,245,0.45)";
      ctx.lineWidth = 2;
      ctx.strokeRect(4, 4, 248, 152);
      ctx.fillStyle = "#dbe6f5";
      ctx.textAlign = "center";
      ctx.font = "600 12px sans-serif";
      ctx.fillText("RADIO 1 · FM1", 128, 42);
      ctx.font = "700 28px sans-serif";
      ctx.fillText("100.50 MHz", 128, 86);
      ctx.fillStyle = "#9ab0d0";
      ctx.font = "600 12px sans-serif";
      ctx.fillText(`${th.name} · ${label} [${gear}]`, 128, 124);
      ctx.fillText("Shift to R for rear camera", 128, 144);
    } else {
      // Classic 90s Civic EG6 dark 1-DIN stereo / pocket
      ctx.fillStyle = "#141518";
      ctx.fillRect(0, 0, 256, 160);
      ctx.strokeStyle = "#3a3d45";
      ctx.lineWidth = 2;
      ctx.strokeRect(10, 10, 236, 140);
      ctx.fillStyle = "#22252b";
      ctx.fillRect(18, 28, 220, 44);
      ctx.fillStyle = "#ff9f43";
      ctx.textAlign = "center";
      ctx.font = "700 20px monospace";
      ctx.fillText(`EG6 · ${gear}`, 128, 57);
      ctx.fillStyle = "#8f949c";
      ctx.font = "600 12px sans-serif";
      ctx.fillText(`MODE: ${label}`, 128, 106);
      ctx.fillText("R = Reverse Cam", 128, 128);
    }
    infoTex.needsUpdate = true;
  }

  // Reverse camera guide lines
  const pts = [-0.08, -0.07, -0.045, 0.04, 0.08, -0.07, 0.045, 0.04, -0.064, -0.03, 0.064, -0.03];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pts.flatMap((v, i) => (i % 2 ? [] : [v, pts[i + 1], 0.002])), 3));
  const guides = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x7dffb2, toneMapped: false }));
  screen.add(guides);

  let turn = 0;
  let highQuality = true;
  const mirrors = [rear, left, rear, right];
  const revMirrors = [park, rear, park, left, park, right];
  applyTheme("civic");

  return {
    setVehicle(id) { applyTheme(id); },
    setHighGfx(on) {
      highQuality = on;
      footLight.visible = on;
      cabinLight.intensity = on ? 1.95 : 1.45;
    },
    update(car, steerAngle, dt = 1 / 60) {
      if (car.vehicleId && car.vehicleId !== activeId) applyTheme(car.vehicleId);
      const targetAngle = LEVER[car.gear] ?? -0.45;
      lever.rotation.x += (targetAngle - lever.rotation.x) * (1 - Math.exp(-dt * 16));
      const th = INTERIOR_THEMES[activeId] || INTERIOR_THEMES.civic;
      for (const [gName, pm] of Object.entries(gearPips)) {
        pm.color.setHex(car.gear === gName ? th.stitch : 0x2e3352);
      }
      const isManual = (car.trans || (car.auto ? "auto" : "manual")) === "manual";
      clutchPedal.visible = isManual;
      if (isManual) clutchPedal.rotation.x = -(car.clutch || 0) * 0.42;
      gasPedal.rotation.x = -car.gas * 0.4;
      brakePedal.rotation.x = -car.brakeAmt * 0.4;
      drawInfo(car.gear, car.trans || (car.auto ? "auto" : "manual"));
    },
    render(renderer, scene) {
      if (!root.visible) return;
      turn++;
      const inRev = shown.includes(":R:");
      const forceRev = inRev && !park._wasRev;
      park._wasRev = inRev;
      const step = highQuality ? (inRev ? 2 : 3) : (inRev ? 4 : 8);
      if (!forceRev && turn % step !== 0) return;
      const pool = inRev ? revMirrors : mirrors;
      const list = forceRev ? [park] : [pool[Math.floor(turn / step) % pool.length]];
      const prevShadow = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      player.interior.visible = false;
      for (const v of list) {
        renderer.setRenderTarget(v.rt);
        renderer.render(scene, v.cam);
      }
      renderer.setRenderTarget(null);
      player.interior.visible = true;
      renderer.shadowMap.autoUpdate = prevShadow;
    },
    show(on) { root.visible = on; },
  };
}
