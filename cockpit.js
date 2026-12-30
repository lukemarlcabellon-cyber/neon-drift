// NEON DRIFT — first-person cockpit detail, procedural materials, soft cabin light, live mirrors & reverse camera.
import * as THREE from "./vendor/three.module.min.js";

function makeLeatherTexture() {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d");
  x.fillStyle = "#222437";
  x.fillRect(0, 0, S, S);
  for (let i = 0; i < 2200; i++) {
    const px = (i * 73) % S;
    const py = ((i * 139) + Math.floor(i / S) * 19) % S;
    const v = 24 + (i % 20);
    x.fillStyle = `rgb(${v},${v + 2},${v + 14})`;
    x.fillRect(px, py, 2, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 6);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeQuiltedSeatTexture() {
  const S = 128;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d");
  x.fillStyle = "#1d1830";
  x.fillRect(0, 0, S, S);
  x.strokeStyle = "rgba(94, 242, 255, 0.22)";
  x.lineWidth = 1.5;
  const step = 32;
  for (let i = -S; i < S * 2; i += step) {
    x.beginPath(); x.moveTo(i, 0); x.lineTo(i + S, S); x.stroke();
    x.beginPath(); x.moveTo(i + S, 0); x.lineTo(i, S); x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 4);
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

export function makeCockpit(player, M, box, eye) {
  const root = new THREE.Group();
  player.interior.add(root);

  const leatherTex = makeLeatherTexture();
  const quiltTex = makeQuiltedSeatTexture();
  const carbonTex = makeCarbonTexture();

  // Upgrade shared dashboard / trim / steering wheel materials with procedural grain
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
  M.wheelRim.emissive.setHex(0x161a36);
  M.wheelRim.roughness = 0.38;
  M.wheelRim.metalness = 0.25;
  M.wheelRim.needsUpdate = true;

  const skin = new THREE.MeshStandardMaterial({ color: 0xc8906e, roughness: 0.72 });
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x26335b, roughness: 0.85 });
  const seatBolster = new THREE.MeshStandardMaterial({
    map: leatherTex, bumpMap: leatherTex, bumpScale: 0.006, color: 0x8580a8, roughness: 0.62,
  });
  const seatQuilt = new THREE.MeshStandardMaterial({
    map: quiltTex, bumpMap: quiltTex, bumpScale: 0.008, color: 0xaaa2cc, roughness: 0.72,
  });
  const stitchMat = new THREE.MeshBasicMaterial({ color: 0x5ef2ff });
  const hazardMat = new THREE.MeshBasicMaterial({ color: 0xff4d6d });
  const speakerMat = new THREE.MeshStandardMaterial({ color: 0x11121f, roughness: 0.5, metalness: 0.5 });

  // Soft interior lighting: overhead cabin dome + subtle cyan footwell/console glow
  const cabinLight = new THREE.PointLight(0xb8dcff, 1.15, 2.8, 1.3);
  cabinLight.position.set(0.12, 1.48, -0.02);
  root.add(cabinLight);

  const footLight = new THREE.PointLight(0x5ef2ff, 0.55, 1.6, 1.5);
  footLight.position.set(0.28, 0.68, 0.52);
  root.add(footLight);

  // Small overhead dome lamp fixture on roof liner
  box(root, 0.14, 0.015, 0.09, 0, 1.635, -0.05, M.interiorTrim);
  box(root, 0.09, 0.008, 0.05, 0, 1.625, -0.05, stitchMat);

  // Floor, carpet mats, doors, roof edges, B-pillars
  box(root, 1.78, 0.04, 2.25, 0, 0.4, -0.125, M.interior);
  box(root, 0.56, 0.012, 0.65, 0.39, 0.425, 0.32, seatQuilt);  // driver floor mat
  box(root, 0.56, 0.012, 0.65, -0.39, 0.425, 0.32, seatQuilt); // passenger floor mat
  box(root, 1.8, 0.62, 0.05, 0, 0.62, 1.0, M.interior); // firewall

  for (const s of [1, -1]) {
    box(root, 0.07, 0.62, 2.07, s * 0.88, 0.69, -0.035, M.interior);
    box(root, 0.018, 0.24, 0.82, s * 0.842, 0.76, -0.05, seatQuilt);       // quilted door card insert
    box(root, 0.11, 0.04, 1.7, s * 0.85, 0.99, -0.22, M.interiorTrim);
    box(root, 0.055, 0.055, 0.48, s * 0.818, 0.86, -0.18, seatBolster);    // padded armrest
    box(root, 0.025, 0.03, 0.11, s * 0.832, 0.91, 0.24, M.hub);            // metallic door pull handle
    box(root, 0.015, 0.016, 0.96, s * 0.838, 0.94, -0.08, M.trimCyan);     // ambient door LED strip
    const spk = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.018, 16), speakerMat);
    spk.rotation.z = Math.PI / 2;
    spk.position.set(s * 0.842, 0.58, 0.48);
    root.add(spk);

    box(root, 0.08, 0.07, 1.4, s * 0.77, 1.63, -0.45, M.interior);         // roof edge
    box(root, 0.07, 0.66, 0.1, s * 0.82, 1.3, -0.85, M.interior);          // B-pillar

    // Bolstered sport seat with quilted center, raised side bolsters, cyan piping & twin-post headrest
    const sx = s * 0.39;
    box(root, 0.36, 0.11, 0.48, sx, 0.535, -0.35, seatQuilt);              // seat cushion center
    box(root, 0.085, 0.145, 0.49, sx + 0.21, 0.555, -0.35, seatBolster);   // left thigh bolster
    box(root, 0.085, 0.145, 0.49, sx - 0.21, 0.555, -0.35, seatBolster);   // right thigh bolster

    box(root, 0.34, 0.60, 0.10, sx, 0.87, -0.62, seatQuilt, -0.12);        // backrest quilted insert
    box(root, 0.085, 0.58, 0.13, sx + 0.20, 0.87, -0.60, seatBolster, -0.12); // shoulder bolster
    box(root, 0.085, 0.58, 0.13, sx - 0.20, 0.87, -0.60, seatBolster, -0.12); // shoulder bolster
    box(root, 0.32, 0.014, 0.02, sx, 1.15, -0.66, stitchMat);              // cyan accent piping

    box(root, 0.02, 0.08, 0.02, sx + 0.065, 1.19, -0.67, M.hub);           // headrest post
    box(root, 0.02, 0.08, 0.02, sx - 0.065, 1.19, -0.67, M.hub);           // headrest post
    box(root, 0.24, 0.16, 0.085, sx, 1.28, -0.685, seatBolster);           // sculpted headrest
  }
  box(root, 1.45, 0.14, 0.45, 0, 0.55, -1.12, seatQuilt);                  // rear bench
  box(root, 1.45, 0.52, 0.11, 0, 0.82, -1.36, seatBolster, -0.15);

  // Dashboard air vents, climate controls & passenger trim
  const addVent = (vx, vy, vz, vw) => {
    box(root, vw, 0.065, 0.03, vx, vy, vz, M.interiorTrim);
    for (const dy of [-0.016, 0, 0.016]) {
      box(root, vw - 0.02, 0.006, 0.036, vx, vy + dy, vz - 0.004, M.hub);
    }
  };
  addVent(0.73, 1.01, 0.62, 0.14);   // left driver vent
  addVent(-0.04, 1.09, 0.62, 0.24);  // center top vent
  addVent(-0.66, 1.01, 0.62, 0.16);  // right passenger vent

  // Center stack dials & hazard switch under infotainment screen
  box(root, 0.28, 0.12, 0.06, -0.04, 0.86, 0.58, M.interiorTrim);
  for (const kx of [-0.12, 0.04]) {
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.024, 14), M.hub);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(kx, 0.86, 0.545);
    root.add(knob);
  }
  box(root, 0.026, 0.024, 0.015, -0.04, 0.86, 0.548, hazardMat);

  // Center console, brushed carbon shift bezel, illuminated PRND pips & ergonomic gear selector
  box(root, 0.25, 0.29, 0.98, 0, 0.57, 0.12, M.interiorTrim);
  box(root, 0.21, 0.014, 0.38, 0, 0.718, 0.22, M.interior);
  box(root, 0.008, 0.008, 0.92, 0.122, 0.716, 0.12, M.trimCyan);
  box(root, 0.008, 0.008, 0.92, -0.122, 0.716, 0.12, M.trimCyan);

  const gearPips = {};
  const pipPositions = [["P", 0.33], ["R", 0.26], ["N", 0.19], ["D", 0.12]];
  for (const [gName, pz] of pipPositions) {
    const pm = new THREE.MeshBasicMaterial({ color: 0x3b4266 });
    box(root, 0.022, 0.006, 0.022, 0.072, 0.727, pz, pm);
    gearPips[gName] = pm;
  }

  const lever = new THREE.Group();
  lever.position.set(0, 0.69, 0.22);
  root.add(lever);
  box(lever, 0.026, 0.14, 0.026, 0, 0.07, 0, M.hub);
  box(lever, 0.082, 0.052, 0.068, 0, 0.158, 0, M.wheelRim);
  box(lever, 0.05, 0.008, 0.03, 0, 0.186, 0, stitchMat);
  const LEVER = { P: 0.45, R: 0.15, N: -0.15, D: -0.45 };

  // Metallic sport pedals
  const pedal = (x, w) => {
    const p = new THREE.Group();
    p.position.set(x, 0.66, 0.66);
    root.add(p);
    box(p, 0.025, 0.2, 0.025, 0, -0.1, 0, M.interiorTrim);
    box(p, w, 0.105, 0.022, 0, -0.2, -0.01, M.hub);
    return p;
  };
  const brakePedal = pedal(0.42, 0.11), gasPedal = pedal(0.26, 0.065);



  // Screens: rear-view mirror, sculpted side-view mirrors, and infotainment / reverse cam
  const target = (w, h) => {
    const t = new THREE.WebGLRenderTarget(w, h);
    t.texture.repeat.x = -1; // mirrored image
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
  const left = view(38, 1.5, 1.04, 1.05, 0.84, -0.2, -0.08, target(160, 106));
  const right = view(38, 1.5, -1.04, 1.05, 0.84, 0.2, -0.08, target(160, 106));
  const park = view(70, 1.6, 0, 1.0, -2.25, 0, -0.55, target(256, 160));

  // Rear-view mirror + mounting stalk
  box(root, 0.022, 0.11, 0.022, 0.04, 1.575, 0.37, M.interiorTrim, -0.3);
  panel(rear.rt.texture, 0.26, 0.078, 0.04, 1.50, 0.4, 0.026);
  // Left & right side-view mirrors + door stalks
  box(root, 0.09, 0.03, 0.04, 0.82, 1.06, 0.78, M.interiorTrim);
  box(root, 0.09, 0.03, 0.04, -0.82, 1.06, 0.78, M.interiorTrim);
  panel(left.rt.texture, 0.18, 0.12, 0.87, 1.11, 0.78, 0.032);
  panel(right.rt.texture, 0.18, 0.12, -0.87, 1.11, 0.78, 0.032);

  const info = document.createElement("canvas");
  info.width = 256;
  info.height = 160;
  const ctx = info.getContext("2d");
  const infoTex = new THREE.CanvasTexture(info);
  infoTex.colorSpace = THREE.SRGBColorSpace;
  const screen = panel(infoTex, 0.25, 0.156, -0.04, 0.97, 0.57, 0.028, false);
  let shown = "";
  function drawInfo(gear, trans) {
    const label = trans === "cvt" ? "CVT" : trans === "auto" || trans === true ? "AUTOMATIC" : "MANUAL";
    const key = `${gear}:${label}`;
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

    const bg = ctx.createLinearGradient(0, 0, 0, 160);
    bg.addColorStop(0, "#0d1229");
    bg.addColorStop(1, "#070814");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 256, 160);

    ctx.strokeStyle = "rgba(94, 242, 255, 0.35)";
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, 248, 152);

    ctx.textAlign = "center";
    ctx.fillStyle = "#5ef2ff";
    ctx.font = "700 22px Orbitron, sans-serif";
    ctx.fillText("NEON DRIFT", 128, 44);

    // Decorative neon audio bars
    const bars = [14, 26, 18, 32, 24, 36, 20, 28, 16, 24, 14];
    bars.forEach((bh, i) => {
      ctx.fillStyle = i % 2 ? "#b388ff" : "#5ef2ff";
      ctx.fillRect(62 + i * 12, 92 - bh, 7, bh);
    });

    ctx.fillStyle = "#e9ebf4";
    ctx.font = "700 14px Orbitron, sans-serif";
    ctx.fillText(`MODE: ${label} · [${gear}]`, 128, 116);
    ctx.fillStyle = "#9aa0b8";
    ctx.font = "500 12px Orbitron, sans-serif";
    ctx.fillText("Shift to R for rear camera", 128, 139);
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

  return {
    setHighGfx(on) {
      highQuality = on;
      footLight.visible = on;
      cabinLight.intensity = on ? 1.15 : 0.9;
    },
    update(car, steerAngle, dt = 1 / 60) {
      lever.rotation.x += (LEVER[car.gear] - lever.rotation.x) * (1 - Math.exp(-dt * 16));
      for (const [gName, pm] of Object.entries(gearPips)) {
        pm.color.setHex(car.gear === gName ? 0x5ef2ff : 0x2e3352);
      }
      gasPedal.rotation.x = -car.gas * 0.4;
      brakePedal.rotation.x = -car.brakeAmt * 0.4;
      drawInfo(car.gear, car.trans || (car.auto ? "auto" : "manual"));
    },
    render(renderer, scene) {
      turn++;
      // Throttle mirror refreshes (every 3rd frame on HI, every 8th frame on LO) to avoid 3-4x full-scene renders per frame.
      const step = highQuality ? (shown.startsWith("R:") ? 2 : 3) : (shown.startsWith("R:") ? 4 : 8);
      if (turn % step !== 0) return;
      const inRev = shown.startsWith("R:");
      // Round-robin only visible mirrors (~20 FPS at 60 Hz); reverse cam renders only in R
      const pool = inRev ? mirrors : mirrors.filter((m) => m !== park);
      const list = [pool[Math.floor(turn / step) % pool.length]];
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
