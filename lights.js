// Headlight switch: OFF > PARK > LOW, plus high beam and flash-to-pass, like a real stalk.
const KEY = "neondrift_lights";
const MODES = ["off", "park", "low"];

export function makeLights({ player, night, spotEnabled = () => true, typing }) {
  const sw = document.getElementById("light-btn"), beam = document.getElementById("beam-btn");
  let mode = "low", high = false, held = 0, audio = null;
  try { const v = localStorage.getItem(KEY); if (MODES.includes(v)) mode = v; } catch (e) { /* ignore */ }

  const click = () => {
    try {
      audio ||= new AudioContext();
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = "square"; o.frequency.value = 1700;
      g.gain.setValueAtTime(0.04, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.03);
      o.connect(g).connect(audio.destination);
      o.start(); o.stop(audio.currentTime + 0.035);
    } catch (e) { /* sound is optional */ }
  };
  const show = () => {
    sw.textContent = { off: "OFF", park: "PARK", low: "LOW" }[mode];
    sw.title = "Headlight switch (H)";
    sw.style.color = mode === "off" ? "" : "#5dff9b"; // green tell-tale
    const on = high && mode === "low";
    const lit = on || held;
    beam.style.background = lit ? "#1f5fff" : ""; // blue high-beam tell-tale
    beam.setAttribute("aria-pressed", String(!!lit));
  };
  const turn = () => {
    mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
    if (mode !== "low") high = false;
    try { localStorage.setItem(KEY, mode); } catch (e) { /* ignore */ }
    click(); show();
  };
  // Hold to flash; a short tap with low beams on toggles high beam.
  const press = () => { if (!held) { held = performance.now(); click(); show(); } };
  const release = (cancel) => {
    if (!held) return;
    if (cancel !== true && mode === "low" && performance.now() - held < 300) high = !high;
    held = 0; click(); show();
  };

  sw.onclick = () => { sw.blur(); turn(); };
  beam.addEventListener("pointerdown", (e) => { e.preventDefault(); beam.setPointerCapture(e.pointerId); press(); });
  beam.addEventListener("pointerup", () => release());
  beam.addEventListener("pointercancel", () => release(true));
  addEventListener("keydown", (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing()) return;
    if (e.code === "KeyH") turn();
    if (e.code === "KeyJ") press();
  });
  addEventListener("keyup", (e) => { if (e.code === "KeyJ") release(); });
  addEventListener("blur", () => release(true));
  show();

  // Runs every frame, after the game's own brake / reverse / indicator update.
  function update(glb) {
    const main = held ? "high" : mode === "low" ? (high ? "high" : "low") : mode;
    update.main = main;
    const beamOn = main === "low" || main === "high", hi = main === "high";
    const nv = night();
    const nightAmt = typeof nv === "number" ? Math.max(0, Math.min(1, nv)) : (nv ? 1 : 0);
    const dim = 0.22 + 0.78 * nightAmt;
    const allowSpot = spotEnabled();

    if (player.pool) {
      player.pool.visible = beamOn;
      player.pool.material.opacity = (hi ? 1 : 0.8) * dim;
      player.pool.scale.set(hi ? 10 : 8.5, hi ? 30 : 16.5, 1);
      player.pool.position.z = hi ? 17 : 10.2;
    }
    if (player.glow) {
      player.glow.material.opacity = allowSpot ? nightAmt * (main === "off" ? 0.12 : 0.75) : 0;
    }
    for (const spot of player.headLights) { // intensity, not visibility: avoids shader rebuild stutter
      spot.intensity = beamOn && allowSpot ? (hi ? 60 : 26) * dim : 0;
      spot.distance = hi ? 70 : 36;
      spot.target.position.y = hi ? 0.5 : 0.05;
    }

    const braking = player.tailMat.color.r > 0.6;
    const tailLit = main !== "off" || braking;
    if (player.tailPool && !tailLit) player.tailPool.material.opacity = 0;
    if (!tailLit) player.tailMat.color.setHex(0x2a0508);
    player.tailMat.visible = !glb || tailLit;
    player.revMat.visible = !glb || player.revMat.color.r > 0.6;
    for (const m of [player.indLeftMat, player.indRightMat]) m.visible = !glb || m.color.r > 0.5;
    if (glb) {
      const headInt = main === "off" ? 0 : main === "park" ? 0.45 : 1.0;
      const tailInt = braking ? 2.5 : tailLit ? 1.0 : 0;
      if (glb.headMats) for (const m of glb.headMats) m.emissiveIntensity = headInt;
      if (glb.tailMats) for (const m of glb.tailMats) m.emissiveIntensity = tailInt;
    }
  }
  update.main = mode;
  return update;
}
