// NEON DRIFT — fake bloom for headlights and taillights.
// No post-processing: a few additive sprites sharing one small texture, on for every graphics tier.
import * as THREE from "./vendor/three.module.min.js";

// Lamp positions in metres: x = half spacing, hy / ty = head / tail height, z = distance from car centre.
// Tune these if a glow sits slightly off its lamp.
const LAMPS = {
  civic:  { x: 0.60, hy: 0.66, ty: 0.80, z: 2.10 },
  vios:   { x: 0.62, hy: 0.70, ty: 0.90, z: 2.12 },
  innova: { x: 0.66, hy: 0.82, ty: 0.98, z: 2.12 },
  hilux:  { x: 0.68, hy: 0.90, ty: 0.94, z: 2.12 },
};
const PULL = 0.3; // draw slightly toward the camera so the body does not slice the halo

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
    // night: 0 (day) .. 1 (night), brake: 0 .. 1
    update(camera, { night = 1, brake = 0, vehicle = "civic", show = true } = {}) {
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
        const x = side * p.x, y = end > 0 ? p.hy : p.ty, z = end * p.z;
        const dx = _cam.x - x, dy = _cam.y - y, dz = _cam.z - z;
        const d = Math.hypot(dx, dy, dz) || 1;
        // Fade out as the camera moves behind the lamp; hidden sprites cost no draw call.
        const facing = Math.max(0, Math.min(1, ((dz * end) / d + 0.05) / 0.4));
        s.visible = facing > 0.01;
        if (!s.visible) continue;
        const pull = Math.min(PULL, d * 0.5) / d;
        s.position.set(x + dx * pull, y + dy * pull, z + dz * pull);
        const size = end > 0 ? 0.5 + 0.65 * n : 0.4 + 0.3 * n + (braking ? 0.35 : 0);
        s.scale.set(size, size, 1);
        s.material.opacity = facing * (end > 0 ? 0.2 + 0.75 * n : 0.25 + 0.35 * n + (braking ? 0.4 : 0));
      }
    },
    dispose() {
      root.removeFromParent();
      head.dispose();
      tail.dispose();
    },
  };
}
