// Residential area, winding hill road, viewpoint, signs, distance culling and minimap.
import * as THREE from "./vendor/three.module.min.js";
import { heightAt } from "./hills.js";
import { WIND, windZ } from "./sim.js";
import { G, garageWalls } from "./garage.js";
import { mergeStatic } from "./mobile.js";

export function addDistrict(g, wd, M) {
  const ox = -wd.w / 2, oz = -wd.d / 2;
  const basic = (color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
  const std = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, side: THREE.DoubleSide });
  const add = (geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  // Single combined BufferGeometry per strip along the winding road
  const ribbon = (a, b, mat, x0 = WIND.x0, x1 = WIND.x1, step = 2) => {
    const verts = [];
    for (let x = x0; x < x1; x += step) {
      const end = step > 2 ? x + 2 : Math.min(x1, x + 2);
      for (const [px, [off, y]] of [[x, a], [end, a], [end, b], [x, a], [end, b], [x, b]]) {
        verts.push(px + ox, heightAt(px + ox) + y, windZ(px) + off + oz);
      }
    }
    if (!verts.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    geo.computeVertexNormals();
    add(geo, mat, 0, 0, 0).receiveShadow = true;
  };
  const road = std(0x15161f), rail = std(0xaab4c8), cyan = basic(0x5ef2ff), white = basic(0xdfe6ff);
  const postGeo = new THREE.BoxGeometry(0.14, 0.8, 0.14);
  const poleGeo = new THREE.CylinderGeometry(0.08, 0.1, 4.5, 6);
  const lampGeo = new THREE.SphereGeometry(0.24, 6, 5);
  const leafGeo = new THREE.ConeGeometry(1.6, 4.5, 6);
  const trunkGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.8, 5);
  const dummy = new THREE.Object3D();
  const makeIM = (geo, mat, pts) => {
    if (!pts.length) return;
    const im = new THREE.InstancedMesh(geo, mat, pts.length);
    pts.forEach(([x, y, z], i) => { dummy.position.set(x, y, z); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    im.instanceMatrix.needsUpdate = true;
    g.add(im);
  };
  ribbon([-WIND.hw, 0.03], [WIND.hw, 0.03], road);
  ribbon([-0.09, 0.045], [0.09, 0.045], white, WIND.x0, WIND.x1, 4); // dashes
  const postPts = [];
  for (const s of [-1, 1]) {
    ribbon([s * (WIND.hw - 0.35), 0.045], [s * (WIND.hw - 0.15), 0.045], cyan);
    ribbon([s * WIND.hw, 0.45], [s * WIND.hw, 0.8], rail, WIND.x0 + 6, WIND.x1); // guardrail
    for (let x = WIND.x0 + 6; x < WIND.x1; x += 4) {
      postPts.push([x + ox, heightAt(x + ox) + 0.4, windZ(x) + s * WIND.hw + oz]);
    }
  }
  makeIM(postGeo, rail, postPts);
  const pole = std(0x2a2d40), lamp = basic(0xfff0c0), leaf = std(0x1f4d46);
  const ground = (x, z) => [x + ox, heightAt(x + ox), z + oz];
  const polePts = [], lampPts = [], leafPts = [], trunkPts = [];
  for (let i = 0, x = WIND.x0 + 10; x < WIND.x1 - 5; x += 18, i++) {
    const [px, y, pz] = ground(x, windZ(x) + (i % 2 ? 1 : -1) * (WIND.hw + 1.2));
    polePts.push([px, y + 2.25, pz]);
    lampPts.push([px, y + 4.6, pz]);
    const [tx, ty, tz] = ground(x + 9, windZ(x + 9) + (i % 2 ? -1 : 1) * (WIND.hw + 5.5));
    leafPts.push([tx, ty + 2.6, tz]);
    trunkPts.push([tx, ty + 0.4, tz]);
  }
  // Rural valley & highway roadside trees and lamps (x: 560..1320)
  for (let i = 0, x = 570; x < 1320; x += 38, i++) {
    const [lx, ly, lz] = ground(x, 480 + (i % 2 ? 1 : -1) * 9.5);
    polePts.push([lx, ly + 2.25, lz]);
    lampPts.push([lx, ly + 4.6, lz]);
    const [tx, ty, tz] = ground(x + 16, 480 + (i % 2 ? -1 : 1) * 14);
    leafPts.push([tx, ty + 2.6, tz]);
    trunkPts.push([tx, ty + 0.4, tz]);
    const [hx, hy, hz] = ground(x + 10, 30 + (i % 2 ? 1 : -1) * 11.5);
    polePts.push([hx, hy + 2.25, hz]);
    lampPts.push([hx, hy + 4.6, hz]);
  }
  makeIM(poleGeo, pole, polePts);
  makeIM(lampGeo, lamp, lampPts);
  makeIM(leafGeo, leaf, leafPts);
  makeIM(trunkGeo, pole, trunkPts);
  const sign = (x, z, text, color) => {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 96;
    const k = c.getContext("2d");
    k.fillStyle = color;
    k.fillRect(0, 0, 256, 96);
    k.fillStyle = "#fff";
    k.font = "700 34px sans-serif";
    k.textAlign = "center";
    k.fillText(text, 128, 60);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const [px, y, pz] = ground(x, z);
    add(new THREE.BoxGeometry(0.12, 2, 0.12), pole, px, y + 1, pz);
    for (const s of [-1, 1]) { // one face each way, so the text is never mirrored
      add(new THREE.PlaneGeometry(2.4, 0.9), new THREE.MeshBasicMaterial({ map }), px + s * 0.07, y + 2.3, pz)
        .rotation.y = s * Math.PI / 2;
    }
  };
  sign(258, 392, "MOUNTAIN 14%", "#a86a10");
  sign(458, 355, "SUMMIT VIEW", "#14663f");
  sign(36, 266, "PARKING", "#1b4fa8");
  sign(448, 224, "DRIFT PLAZA", "#7a2a8f");
  sign(560, 466, "RURAL VALLEY", "#14663f");
  sign(560, 44, "HIGHWAY 1.3KM", "#14663f");
  sign(1322, 130, "EAST LOOP", "#1b4fa8");

  const concrete = std(0x3a3d52), edge = basic(0xb388ff);
  const slab = (x0, x1, z0, z1, y, mat = concrete, t = 0.2) =>
    add(new THREE.BoxGeometry(x1 - x0, t, z1 - z0), mat, (x0 + x1) / 2 + ox, y - t / 2, (z0 + z1) / 2 + oz);
  const run = G.b - G.a, tilt = Math.atan2(G.h, run), len = Math.hypot(run, G.h);
  slab(G.x0, G.x1, G.z0, G.z1, 0.03);
  for (const [n, z0, z1] of [[1, 298, G.z1], [2, G.z0, 278]]) {
    const y = n * G.h, rest = n === 1 ? [G.z0, 298] : [278, G.z1];
    slab(G.x0, G.x1, rest[0], rest[1], y); // floor, with an opening above the ramp
    slab(G.x0, G.a, z0, z1, y);
    slab(G.b, G.x1, z0, z1, y);
    const ramp = add(new THREE.BoxGeometry(len, 0.2, z1 - z0), concrete,
      (G.a + G.b) / 2 + ox, y - G.h / 2 - 0.1, (z0 + z1) / 2 + oz);
    ramp.rotation.z = n === 1 ? tilt : -tilt;
  }
  for (const y of [0, G.h, 2 * G.h]) {
    for (let i = 0; i < 6; i++) slab(141.6 + i * 4.4, 141.75 + i * 4.4, 290, 296, y + 0.05, basic(0xdfe6ff), 0.02);
    for (const o of garageWalls()) { // parapets, matching what you can collide with
      if (o.y0 > y + 0.1 || o.y1 < y || o.w * o.d < 0.5 && o.w === o.d) continue;
      slab(o.x, o.x + o.w, o.z, o.z + o.d, y + 0.9, edge, 0.14);
    }
  }
  for (const x of [G.x0, 138, 152, 166, G.x1]) {
    for (const z of [G.z0, 288, G.z1]) slab(x - 0.2, x + 0.2, z - 0.2, z + 0.2, 2 * G.h, concrete, 2 * G.h);
  }
  sign(122, 268, "CAR PARK", "#1b4fa8");

  for (const o of wd.obstacles) {
    const cx = o.x + o.w / 2 + ox, cz = o.z + o.d / 2 + oz, y = heightAt(cx);
    if (o.kind === "house") {
      add(new THREE.BoxGeometry(o.w, o.height, o.d), std(o.color), cx, y + o.height / 2, cz).castShadow = true;
      add(new THREE.ConeGeometry(Math.hypot(o.w, o.d) / 2, 2.4, 4, 1, false, Math.PI / 4), std(0x5a2f45), cx, y + o.height + 1.2, cz);
      for (const s of [-1, 1]) {
        for (const dx of [-2.6, 2.6]) add(new THREE.PlaneGeometry(1.6, 1.2), basic(0xffd58a), cx + dx, y + 2, cz + s * (o.d / 2 + 0.03));
      }
    } else if (o.kind === "rail") { // viewpoint fence
      add(new THREE.BoxGeometry(o.w, 0.9, o.d), rail, cx, heightAt(o.x + o.w + ox) + 0.35, cz);
    }
  }
}

// Spatial 160m x 160m chunk streamer: batches meshes per chunk and culls entire chunks by distance.
export function makeChunkStreamer(group, wd, excludeSet = new Set()) {
  const CHUNK = 160;
  const box = new THREE.Box3(), size = new THREE.Vector3(), center = new THREE.Vector3();
  const chunks = new Map();
  const keepTop = [];

  for (const o of [...group.children]) {
    if (!o.visible || excludeSet.has(o) || o.userData?.isGround) {
      keepTop.push(o);
      continue;
    }
    box.setFromObject(o);
    if (box.isEmpty()) { keepTop.push(o); continue; }
    box.getSize(size);
    if (size.x > 165 || size.z > 165) { keepTop.push(o); continue; }
    box.getCenter(center);
    const cx = Math.floor(center.x / CHUNK);
    const cz = Math.floor(center.z / CHUNK);
    const key = `${cx},${cz}`;
    if (!chunks.has(key)) {
      const cg = new THREE.Group();
      cg.userData.chunkCenter = { x: (cx + 0.5) * CHUNK, z: (cz + 0.5) * CHUNK };
      chunks.set(key, cg);
      group.add(cg);
    }
    chunks.get(key).add(o);
  }

  for (const cg of chunks.values()) {
    mergeStatic(cg, excludeSet);
    cg.updateMatrixWorld(true);
    cg.traverse((o) => {
      if (o !== cg && !excludeSet.has(o)) {
        o.matrixAutoUpdate = false;
        o.updateMatrix();
      }
    });
  }

  const list = [...chunks.values()];
  return (p, far) => {
    const pad = CHUNK * 0.72;
    const limit2 = (far + pad) * (far + pad);
    for (const cg of list) {
      const c = cg.userData.chunkCenter;
      const dx = c.x - p.x, dz = c.z - p.z;
      const vis = dx * dx + dz * dz < limit2;
      if (cg.visible !== vis) cg.visible = vis;
    }
  };
}

// North-up map of roads and buildings with an arrow for the car (220m view).
export function drawMinimap(ctx, wd, car) {
  const S = ctx.canvas.width, k = S / 220;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#0a0b16";
  ctx.fillRect(0, 0, S, S);
  ctx.setTransform(k, 0, 0, k, S / 2 - car.x * k, S / 2 - car.z * k);
  ctx.fillStyle = "#414663";
  for (const r of [...wd.roads, ...wd.lots, { x: G.x0, z: G.z0, w: G.x1 - G.x0, d: G.z1 - G.z0 }]) ctx.fillRect(r.x, r.z, r.w, r.d);
  ctx.strokeStyle = "#414663";
  ctx.lineWidth = WIND.hw * 2;
  ctx.beginPath();
  for (let x = WIND.x0; x <= WIND.x1; x += 4) ctx.lineTo(x, windZ(x));
  ctx.stroke();
  const minX = car.x - 125, maxX = car.x + 125, minZ = car.z - 125, maxZ = car.z + 125;
  for (const o of wd.obstacles) {
    if (o.kind !== "building" && o.kind !== "house") continue;
    if (o.x + o.w < minX || o.x > maxX || o.z + o.d < minZ || o.z > maxZ) continue;
    ctx.fillStyle = o.kind === "house" ? "#8a5a70" : "#23264a";
    ctx.fillRect(o.x, o.z, o.w, o.d);
  }
  ctx.translate(car.x, car.z);
  ctx.rotate(-car.h);
  ctx.fillStyle = "#5ef2ff";
  ctx.beginPath();
  ctx.moveTo(0, 7);
  ctx.lineTo(4.5, -5.5);
  ctx.lineTo(-4.5, -5.5);
  ctx.fill();
}
