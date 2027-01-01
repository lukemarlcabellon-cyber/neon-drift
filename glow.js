// NEON DRIFT — fake bloom for headlights and taillights.
// No post-processing: a few additive sprites sharing one small texture, on for every graphics tier.
import * as THREE from "./vendor/three.module.min.js";

// Lamp positions in metres, per car: head = [half spacing, height, forward], tail = [half spacing, height, backward].
// Civic, Vios and Hilux were solved from in-game screenshots; Innova is an estimate.
const LAMPS = {
  civic:   { head: [0.52, 0.61, 1.83], tail: [0.56, 0.73, 1.86] },
  vios:    { head: [0.65, 0.66, 1.86], tail: [0.64, 0.81, 1.93] },
  innova:  { head: [0.70, 0.90, 1.98], tail: [0.68, 1.11, 2.18] },
  hilux:   { head: [0.66, 0.95, 2.28], tail: [0.82, 0.85, 2.42] },
  traffic: { head: [0.60, 0.66, 2.10], tail: [0.60, 0.80, 2.10] }, // the simple built-in traffic body
};
const PULL = 0.4; // draw slightly toward the camera so the body does not slice the halo

let texture = null;
function glowTexture() {
  if (texture) return texture;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.12, "rgba(255,255,255,0.85)");
  g.addColorStop(0.3, "rgba(255,255,255,0.28)");
  g.addColorStop(0.6, "rgba(255,255,255,0.07)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const material = (color) => new THREE.SpriteMaterial({
  map: glowTexture(), color, transparent: true, blending: THREE.AdditiveBlending,
  depthWrite: false, toneMapped: false, fog: false,
});

const _cam = new THREE.Vector3();

export function makeCarGlow(parent) {
  const root = new THREE.Group();
  parent.add(root);
  const head = material(0xfff1d0), tail = material(0xff1830);
  const lamps = [1, 1, -1, -1].map((end, i) => {
    const s = new THREE.Sprite(end > 0 ? head : tail);
    s.userData.end = end;
    s.userData.side = i % 2 ? -1 : 1;
    root.add(s);
    return s;
  });

  return {
    // night: 0 (day) .. 1 (night), brake: 0 .. 1, head/tail: 0 (off) .. 1+
    update(camera, { night = 1, brake = 0, head: headAmt = 1, tail: tailAmt = 1, vehicle = "civic", show = true } = {}) {
      root.visible = show;
      if (!show) return;
      const p = LAMPS[vehicle] || LAMPS.civic;
      const n = Math.max(0, Math.min(1, night));
      const braking = brake > 0.05;

      // Camera position in the car's own space.
      root.updateWorldMatrix(true, false);
      root.worldToLocal(_cam.setFromMatrixPosition(camera.matrixWorld));

      for (const s of lamps) {
        const { end, side } = s.userData;
        const lampOn = end > 0 ? headAmt > 0.01 : (tailAmt > 0.01 || braking);
        if (!lampOn) { s.visible = false; continue; }
        const [halfX, y, reach] = end > 0 ? p.head : p.tail;
        const x = side * halfX, z = end * reach;
        const dx = _cam.x - x, dy = _cam.y - y, dz = _cam.z - z;
        const d = Math.hypot(dx, dy, dz) || 1;
        // Fade out as the camera moves behind the lamp; hidden sprites cost no draw call.
        const facing = Math.max(0, Math.min(1, ((dz * end) / d + 0.05) / 0.4));
        s.visible = facing > 0.01;
        if (!s.visible) continue;
        const pull = Math.min(PULL, d * 0.5) / d;
        s.position.set(x + dx * pull, y + dy * pull, z + dz * pull);
        const tailBase = tailAmt > 0.01 ? (0.25 + 0.35 * n) * tailAmt : 0;
        const size = end > 0 ? (0.5 + 0.65 * n) * Math.min(1.15, 0.55 + 0.45 * headAmt) : (tailAmt > 0.01 ? 0.4 + 0.3 * n : 0.35) + (braking ? 0.35 : 0);
        s.scale.set(size, size, 1);
        s.material.opacity = facing * (end > 0 ? (0.2 + 0.75 * n) * headAmt : Math.min(1, tailBase + (braking ? 0.55 : 0)));
      }
    },
    dispose() {
      root.removeFromParent();
      head.dispose();
      tail.dispose();
    },
  };
}
