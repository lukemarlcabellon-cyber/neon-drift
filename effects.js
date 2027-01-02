// Skid marks, tyre smoke, exhaust puffs, collision sparks, and wet-road reflection.
// Belongs here: particle pools & planar reflector. Does NOT belong here: physics or map layout.

import * as THREE from "./vendor/three.module.min.js";

function makeRadialSpriteTexture(stops) {
  const S = 128, c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(64, 64, 2, 64, 64, 64);
  for (const [p, col] of stops) g.addColorStop(p, col);
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeSmokeTexture() {
  const S = 128, c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d");
  let a = 77;
  const rng = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = 0; i < 14; i++) {
    const ox = 64 + (rng() - 0.5) * 28, oy = 64 + (rng() - 0.5) * 28, rad = 26 + rng() * 24;
    const g = x.createRadialGradient(ox, oy, 2, ox, oy, rad);
    g.addColorStop(0, "rgba(215, 225, 245, 0.12)");
    g.addColorStop(0.55, "rgba(170, 182, 210, 0.06)");
    g.addColorStop(1, "rgba(140, 150, 180, 0)");
    x.fillStyle = g; x.beginPath(); x.arc(ox, oy, rad, 0, Math.PI * 2); x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createRoadReflector() {
  const rt = new THREE.WebGLRenderTarget(512, 512, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true });
  const vCam = new THREE.PerspectiveCamera();
  const textureMatrix = new THREE.Matrix4();
  const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      tRefl: { value: rt.texture },
      uTexMat: { value: textureMatrix },
      uCamPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(0.45, 0.82, 0.31) },
      uSunCol: { value: new THREE.Color(0xe4ecff) },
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
      uniform vec3 uSunDir;
      uniform vec3 uSunCol;
      uniform float uOpacity;
      varying vec4 vProjUv;
      varying vec3 vWorldPos;
      void main() {
        if (vProjUv.w <= 0.0) discard;
        vec2 uv = vProjUv.xy / vProjUv.w;
        float wetRaw = sin(vWorldPos.x * 0.22 + 0.5) * cos(vWorldPos.z * 0.22 - 0.4)
                     + 0.45 * sin(vWorldPos.x * 0.11 - vWorldPos.z * 0.15)
                     + 0.20 * cos(vWorldPos.x * 0.63 + vWorldPos.z * 0.57);
        float wetMask = smoothstep(-0.08, 0.52, wetRaw);
        float puddle = 0.12 + 0.88 * wetMask;
        float rippleAmp = mix(0.0045, 0.0018, wetMask);
        float rippleX = sin(vWorldPos.x * 5.3 + vWorldPos.z * 3.7) * rippleAmp;
        float rippleY = cos(vWorldPos.z * 6.1 - vWorldPos.x * 4.2) * (rippleAmp * 1.6);
        vec3 refl = texture2D(tRefl, clamp(uv + vec2(rippleX, rippleY), 0.002, 0.998)).rgb;
        vec3 viewDir = normalize(uCamPos - vWorldPos);
        float fresnel = 0.18 + 0.82 * pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 3.0);
        float distFade = 1.0 - smoothstep(45.0, 165.0, length(uCamPos - vWorldPos));
        vec3 n = normalize(vec3(rippleX * 14.0, 1.0, rippleY * 14.0));
        vec3 sDir = normalize(uSunDir);
        vec3 hVec = normalize(sDir + viewDir);
        float glint = pow(max(dot(n, hVec), 0.0), 96.0) * wetMask * smoothstep(-0.02, 0.16, sDir.y) * 0.28;
        vec3 finalCol = refl + uSunCol * glint;
        gl_FragColor = vec4(finalCol, uOpacity * puddle * fresnel * distFade);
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

  const _camPos = new THREE.Vector3(), _fwd = new THREE.Vector3(), _look = new THREE.Vector3(), _up = new THREE.Vector3();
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
      vCam.fov = camera.fov; vCam.aspect = camera.aspect; vCam.near = camera.near; vCam.far = camera.far;
      vCam.position.set(_camPos.x, 2 * planeY - _camPos.y, _camPos.z);
      vCam.up.set(_up.x, -_up.y, _up.z);
      vCam.lookAt(_look.x, 2 * planeY - _look.y, _look.z);
      vCam.updateProjectionMatrix(); vCam.updateMatrixWorld();
      textureMatrix.copy(bias).multiply(vCam.projectionMatrix).multiply(vCam.matrixWorldInverse);
      mat.uniforms.uCamPos.value.copy(_camPos);

      const hidden = [];
      plane.visible = false;
      if (worldGroup) {
        if (!worldGroup._groundList) {
          worldGroup._groundList = [];
          worldGroup._lampSprites = [];
          worldGroup._reflChunks = [];
          worldGroup.traverse((o) => {
            if (o.userData?.isGround) worldGroup._groundList.push(o);
            if (o.isSprite) worldGroup._lampSprites.push(o);
            if (o.userData?.chunkCenter) worldGroup._reflChunks.push(o);
          });
        }
        for (const o of worldGroup._groundList) if (o.visible) { o.visible = false; hidden.push(o); }
        for (const o of worldGroup._lampSprites) if (o.visible) { o.visible = false; hidden.push(o); }
        for (const o of worldGroup._reflChunks) {
          if (!o.visible) continue;
          const cc = o.userData.chunkCenter;
          const dx = cc.x - _camPos.x, dz = cc.z - _camPos.z;
          if (dx * dx + dz * dz > 135 * 135) { o.visible = false; hidden.push(o); }
        }
      }
      if (player) {
        for (const p of [player.glow, player.pool, player.tailPool, player.revPool]) {
          if (p && p.visible) { p.visible = false; hidden.push(p); }
        }
      }
      const prevFog = scene.fog, prevShadow = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, vCam); renderer.setRenderTarget(null);
      renderer.shadowMap.autoUpdate = prevShadow;
      scene.fog = prevFog;
      for (const o of hidden) o.visible = true;
      plane.visible = true;
    },
  };
}

export function createDrivingEffects(scene, fxHeightFn) {
  const smokeTex = makeSmokeTexture();
  const sparkTex = makeRadialSpriteTexture([
    [0, "rgba(255, 255, 240, 1)"], [0.35, "rgba(255, 176, 64, 0.85)"],
    [0.75, "rgba(255, 90, 30, 0.25)"], [1, "rgba(0, 0, 0, 0)"],
  ]);

  const MAX_SKIDS = 640;
  const skidPos = new Float32Array(MAX_SKIDS * 6 * 3);
  const skidCol = new Float32Array(MAX_SKIDS * 6 * 4);
  const skidGeo = new THREE.BufferGeometry();
  skidGeo.setAttribute("position", new THREE.BufferAttribute(skidPos, 3));
  skidGeo.setAttribute("color", new THREE.BufferAttribute(skidCol, 4));
  skidGeo.setDrawRange(0, 0);

  const skidMesh = new THREE.Mesh(skidGeo, new THREE.MeshBasicMaterial({
    color: 0x050508, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  skidMesh.frustumCulled = false;
  skidMesh.userData.isGround = true;
  scene.add(skidMesh);

  let skidHead = 0, skidCount = 0;
  const prevWheels = [null, null, null, null];
  const wheelLocals = [[0.84, 1.38], [-0.84, 1.38], [0.84, -1.38], [-0.84, -1.38]];

  function addSkidQuad(x0, z0, x1, z1, hw, alpha) {
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
    if (len < 0.04 || len > 2.2) return;
    const nx = (-dz / len) * hw, nz = (dx / len) * hw, y = 0.045;
    const base = skidHead * 6;
    const pts = [x0 - nx, y, z0 - nz, x0 + nx, y, z0 + nz, x1 + nx, y, z1 + nz, x0 - nx, y, z0 - nz, x1 + nx, y, z1 + nz, x1 - nx, y, z1 - nz];
    for (let k = 0; k < 18; k += 3) pts[k + 1] += fxHeightFn(pts[k]);
    for (let k = 0; k < 18; k++) skidPos[base * 3 + k] = pts[k];
    for (let v = 0; v < 6; v++) {
      const ci = (base + v) * 4;
      skidCol[ci] = skidCol[ci + 1] = skidCol[ci + 2] = 1; skidCol[ci + 3] = alpha;
    }
    skidHead = (skidHead + 1) % MAX_SKIDS;
    skidCount = Math.min(MAX_SKIDS, skidCount + 1);
    skidGeo.attributes.position.needsUpdate = true;
    skidGeo.attributes.color.needsUpdate = true;
    skidGeo.setDrawRange(0, skidCount * 6);
  }

  const MAX_SMOKE = 72, smokeGroup = new THREE.Group();
  scene.add(smokeGroup);
  const smokePool = [];
  for (let i = 0; i < MAX_SMOKE; i++) {
    const sm = new THREE.SpriteMaterial({ map: smokeTex, color: 0xc9d4f0, transparent: true, opacity: 0, depthWrite: false });
    const sp = new THREE.Sprite(sm); sp.visible = false; smokeGroup.add(sp);
    smokePool.push({ sp, sm, life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0, size0: 0.4, grow: 1.5, alpha0: 0.3 });
  }
  let smokeIdx = 0, smokeAcc = 0, exhaustAcc = 0;

  function spawnSmoke(x, y, z, vx, vy, vz, size0, grow, maxLife, alpha0) {
    const p = smokePool[smokeIdx]; smokeIdx = (smokeIdx + 1) % MAX_SMOKE;
    p.life = maxLife; p.maxLife = maxLife;
    p.vx = vx; p.vy = vy; p.vz = vz; p.size0 = size0; p.grow = grow; p.alpha0 = alpha0;
    p.sp.position.set(x, y + fxHeightFn(x), z);
    p.sp.scale.set(size0, size0, 1); p.sm.opacity = alpha0; p.sp.visible = true;
  }

  const MAX_SPARKS = 64, sparkGroup = new THREE.Group();
  scene.add(sparkGroup);
  const sparkMatBase = new THREE.SpriteMaterial({ map: sparkTex, color: 0xffd27d, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const sparkPool = [];
  for (let i = 0; i < MAX_SPARKS; i++) {
    const sm = sparkMatBase.clone(), sp = new THREE.Sprite(sm); sp.visible = false; sparkGroup.add(sp);
    sparkPool.push({ sp, sm, life: 0, maxLife: 0.4, vx: 0, vy: 0, vz: 0 });
  }
  let sparkIdx = 0;

  function spawnSparks(wx, wz, hit, car) {
    const len = Math.hypot(hit.x, hit.z) || 1, nx = hit.x / len, nz = hit.z / len;
    const cx = wx - nx * 1.45, cz = wz - nz * 1.45;
    const count = Math.min(26, Math.round(6 + hit.impact * 4.5));
    for (let i = 0; i < count; i++) {
      const p = sparkPool[sparkIdx]; sparkIdx = (sparkIdx + 1) % MAX_SPARKS;
      const a = Math.random() * Math.PI * 2, spd = 2.0 + Math.random() * (3.5 + hit.impact * 0.65);
      p.vx = nx * (1.5 + Math.random() * 2.5) + Math.cos(a) * spd + Math.sin(car.h) * car.v * 0.25;
      p.vy = 1.6 + Math.random() * 3.8;
      p.vz = nz * (1.5 + Math.random() * 2.5) + Math.sin(a) * spd + Math.cos(car.h) * car.v * 0.25;
      p.maxLife = 0.22 + Math.random() * 0.34; p.life = p.maxLife;
      p.sp.position.set(cx + (Math.random() - 0.5) * 0.5, fxHeightFn(cx) + 0.42 + Math.random() * 0.28, cz + (Math.random() - 0.5) * 0.5);
      const sz = 0.14 + Math.random() * 0.16;
      p.sp.scale.set(sz, sz, 1); p.sm.opacity = 1;
      p.sm.color.setHex(Math.random() > 0.35 ? 0xffb84d : 0x8ef6ff);
      p.sp.visible = true;
    }
  }

  return {
    setHighGfx(on) {
      skidMesh.visible = on; smokeGroup.visible = on; sparkGroup.visible = on;
      if (!on) for (let i = 0; i < 4; i++) prevWheels[i] = null;
    },
    clear() {
      skidHead = 0; skidCount = 0; skidGeo.setDrawRange(0, 0);
      for (let i = 0; i < 4; i++) prevWheels[i] = null;
      for (const p of smokePool) { p.life = 0; p.sp.visible = false; }
      for (const p of sparkPool) { p.life = 0; p.sp.visible = false; }
    },
    onCollision(wx, wz, hit, car, highGfx) {
      if (highGfx && hit && hit.impact >= 0.35) spawnSparks(wx, wz, hit, car);
    },
    update(dt, wx, wz, car, input, highGfx) {
      if (!highGfx) return;
      const fx = Math.sin(car.h), fz = Math.cos(car.h), sx = fz, sz = -fx;
      const handSlide = input.hand && Math.abs(car.v) > 1.6 ? Math.min(1, Math.abs(car.v) / 8) : 0;
      const hardBrake = car.brakeAmt > 0.85 && Math.abs(car.v) > 10.5 ? 0.45 : 0;
      const launchSlip = car.launchSlip || 0;
      const slipAmt = Math.max(car.slip, launchSlip, handSlide, hardBrake);

      for (let i = 0; i < 4; i++) {
        const lx = wheelLocals[i][0], lz = wheelLocals[i][1];
        const px = wx + fx * lz + sx * lx, pz = wz + fz * lz + sz * lx;
        const wheelSlip = i >= 2 ? Math.max(car.slip * 0.85, handSlide, hardBrake * 0.7) : Math.max(car.slip, launchSlip, hardBrake);
        if (wheelSlip > 0.06) {
          const prev = prevWheels[i];
          if (prev) {
            if (Math.hypot(px - prev.x, pz - prev.z) >= 0.18) {
              addSkidQuad(prev.x, prev.z, px, pz, 0.13, Math.min(0.68, 0.18 + wheelSlip * 0.55));
              prev.x = px; prev.z = pz;
            }
          } else prevWheels[i] = { x: px, z: pz };
        } else prevWheels[i] = null;
      }

      if (slipAmt > 0.08 && Math.abs(car.v) > 1.2) {
        smokeAcc += dt * (14 + slipAmt * 28);
        while (smokeAcc >= 1) {
          smokeAcc -= 1;
          const wi = (handSlide > Math.max(car.slip, launchSlip) ? 2 : 0) + (Math.random() < 0.5 ? 0 : 1);
          const lx = wheelLocals[wi][0], lz = wheelLocals[wi][1];
          spawnSmoke(wx + fx * lz + sx * lx + (Math.random() - 0.5) * 0.18, 0.16 + Math.random() * 0.08, wz + fz * lz + sz * lx + (Math.random() - 0.5) * 0.18,
            (Math.random() - 0.5) * 0.8 - fx * car.v * 0.08, 0.35 + Math.random() * 0.45, (Math.random() - 0.5) * 0.8 - fz * car.v * 0.08,
            0.38 + slipAmt * 0.25, 1.6 + slipAmt * 1.1, 0.55 + Math.random() * 0.45, Math.min(0.42, 0.14 + slipAmt * 0.3));
        }
      }

      const revRatio = (car.rpm - 800) / 5700;
      if (car.throttle > 0.35 || revRatio > 0.35) {
        exhaustAcc += dt * (4 + revRatio * 10);
        while (exhaustAcc >= 1) {
          exhaustAcc -= 1;
          const side = Math.random() < 0.5 ? 0.54 : -0.54;
          spawnSmoke(wx - fx * 2.18 + sx * side, 0.27, wz - fz * 2.18 + sz * side,
            -fx * (1.2 + revRatio * 1.8) + (Math.random() - 0.5) * 0.3, 0.18 + Math.random() * 0.2, -fz * (1.2 + revRatio * 1.8) + (Math.random() - 0.5) * 0.3,
            0.18, 0.75, 0.35 + Math.random() * 0.2, 0.09 + car.throttle * 0.07);
        }
      }

      for (const p of smokePool) {
        if (p.life <= 0) continue;
        p.life -= dt;
        if (p.life <= 0) { p.sp.visible = false; continue; }
        const t = 1 - p.life / p.maxLife;
        p.sp.position.x += p.vx * dt; p.sp.position.y += p.vy * dt; p.sp.position.z += p.vz * dt;
        p.vx *= 1 - dt * 1.8; p.vz *= 1 - dt * 1.8;
        const sc = p.size0 + p.grow * t; p.sp.scale.set(sc, sc, 1);
        p.sm.opacity = p.alpha0 * (1 - t) * (1 - t * 0.5);
      }
      for (const p of sparkPool) {
        if (p.life <= 0) continue;
        p.life -= dt;
        if (p.life <= 0) { p.sp.visible = false; continue; }
        p.vy -= 14.5 * dt;
        p.sp.position.x += p.vx * dt; p.sp.position.y += p.vy * dt; p.sp.position.z += p.vz * dt;
        const gy = fxHeightFn(p.sp.position.x) + 0.05;
        if (p.sp.position.y < gy) { p.sp.position.y = gy; p.vy = Math.abs(p.vy) * 0.38; p.vx *= 0.7; p.vz *= 0.7; }
        p.sm.opacity = Math.max(0, p.life / p.maxLife);
      }
    },
  };
}
