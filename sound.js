// Web Audio engine sound bank (real RPM WAVs from vehicles.js + Web Audio synth fallback).
// Belongs here: all sound synthesis, WAV decoding, and playback. Does NOT belong here: physics or map.

import { VEHICLES, getVehicle } from "./vehicles.js";

const LOOP_RPM = 3000;

export function createSound() {
  let ac = null, master = null, noiseBuf = null;
  let muted = false;
  try { muted = localStorage.getItem("neondrift_mute") === "1"; } catch (e) { /* ignore */ }

  let engBus = null, engGain = null, engTone = null, engDrive = null, shaper = null;
  let sampleBus = null, sampleFilter = null;
  let activeBankId = null, activeNodes = [], starterUntil = 0, starterNode = null;
  const bankCache = new Map();
  const rawCache = new Map();

  function prefetchUrl(url) {
    if (!url || rawCache.has(url)) return rawCache.get(url);
    const p = fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
    rawCache.set(url, p);
    return p;
  }
  for (const v of Object.values(VEHICLES)) {
    if (v.sounds?.start) prefetchUrl(v.sounds.start);
    if (v.sounds?.stop) prefetchUrl(v.sounds.stop);
  }

  let oscs = [];
  let lfo = null, lfoPitch = null, lfoAmpGain = null;
  let exhSrc = null, exhFilt = null, exhGain = null;
  let intakeSrc = null, intakeFilt = null, intakeGain = null;
  let prevThrottle = 0, lastPop = -1;
  let skidGain = null, skidFilt = null, windGain = null, windFilt = null, roadGain = null, roadFilt = null, turboOsc = null, turboGain = null;

  async function decodeUrl(url) {
    const raw = await prefetchUrl(url);
    if (!raw) throw new Error(`Failed to fetch ${url}`);
    return ac.decodeAudioData(raw.slice(0));
  }

  function loadBank(vehicleId) {
    const cfg = getVehicle(vehicleId).sounds;
    if (!ac || !cfg) return null;
    if (bankCache.has(vehicleId)) return bankCache.get(vehicleId);
    const state = {
      ready: false, failed: false, layers: [], startBuf: null, stopBuf: null,
      gain: cfg.gain || 1, idleBase: cfg.idleBase || 0.34, pitchMul: cfg.pitchMul || 1, startPitch: cfg.startPitch || 1, startVol: cfg.startVol || 0.38, startXfade: cfg.startXfade || 0, promise: null,
    };
    bankCache.set(vehicleId, state);
    state.promise = Promise.all([
      Promise.all((cfg.layers || []).map(async (l) => ({ rpm: l.rpm, hz: l.hz, vol: l.vol, raw: l.raw, buf: await decodeUrl(l.url) }))),
      cfg.start ? decodeUrl(cfg.start).catch(() => null) : Promise.resolve(null),
      cfg.stop ? decodeUrl(cfg.stop).catch(() => null) : Promise.resolve(null),
    ]).then(([layers, startBuf, stopBuf]) => {
      layers.sort((a, b) => a.rpm - b.rpm);
      state.layers = layers;
      state.startBuf = startBuf;
      state.stopBuf = stopBuf;
      state.ready = layers.length > 0;
    }).catch(() => { state.failed = true; });
    return state;
  }

  function activateBankNodes(vehicleId, state) {
    if (activeBankId === vehicleId && activeNodes.length) return;
    for (const n of activeNodes) {
      try { n.src.stop(); } catch (e) { /* ignore */ }
      try { n.src.disconnect(); n.gain.disconnect(); } catch (e) { /* ignore */ }
    }
    activeNodes = [];
    activeBankId = vehicleId;
    for (const l of state.layers) {
      const src = ac.createBufferSource();
      src.buffer = l.buf; src.loop = true;
      const gain = ac.createGain(); gain.gain.value = 0;
      src.connect(gain); gain.connect(l.raw ? sampleBus : sampleFilter); src.start();
      activeNodes.push({ rpm: l.rpm, hz: l.hz, raw: l.raw, vol: l.vol || 1, src, gain });
    }
  }

  function makeNoise(sec) {
    const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * sec), ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  function makeShaper() {
    const n = 1024, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(2.2 * x) * 0.85; }
    const ws = ac.createWaveShaper(); ws.curve = curve; ws.oversample = "2x"; return ws;
  }

  function makeEngineLoop() {
    const rate = ac.sampleRate, fire = Math.round(rate / (LOOP_RPM / 30)), count = 32;
    const buf = ac.createBuffer(1, fire * count, rate), d = buf.getChannelData(0), cyl = [1, 0.82, 0.93, 0.76];
    for (let n = 0; n < count; n++) {
      const amp = cyl[n % 4] * (0.9 + Math.random() * 0.2);
      for (let i = 0; i < fire * 3; i++) {
        const x = i / rate;
        d[(n * fire + i) % d.length] += amp * (
          Math.sin(2 * Math.PI * 122 * x) * Math.exp(-x * 185) * 0.85 +
          Math.sin(2 * Math.PI * 315 * x) * Math.exp(-x * 290) * 0.65 +
          Math.sin(2 * Math.PI * 560 * x) * Math.exp(-x * 390) * 0.42 +
          Math.sin(2 * Math.PI * 820 * x) * Math.exp(-x * 520) * 0.22 +
          (Math.random() * 2 - 1) * Math.exp(-x * 520) * 0.32
        );
      }
    }
    let peak = 0;
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
    for (let i = 0; i < d.length; i++) d[i] *= 0.8 / peak;
    return buf;
  }

  function ensure() {
    if (ac) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try { ac = new AC(); } catch (e) { ac = null; return false; }
    master = ac.createGain(); master.gain.value = muted ? 0 : 0.8; master.connect(ac.destination);
    engBus = ac.createGain(); engBus.gain.value = 0; engBus.connect(master);
    sampleBus = ac.createGain(); sampleBus.gain.value = 0; sampleBus.connect(engBus);
    sampleFilter = ac.createBiquadFilter(); sampleFilter.type = "lowpass"; sampleFilter.frequency.value = 6500; sampleFilter.Q.value = 0.7; sampleFilter.connect(sampleBus);
    engGain = ac.createGain(); engGain.gain.value = 0;
    engTone = ac.createBiquadFilter(); engTone.type = "lowpass"; engTone.frequency.value = 400; engTone.Q.value = 0.9;
    engDrive = ac.createGain(); engDrive.gain.value = 1; shaper = makeShaper();

    const src = ac.createBufferSource(); src.buffer = makeEngineLoop(); src.loop = true; src.playbackRate.value = 800 / LOOP_RPM;
    const pipe = ac.createBiquadFilter(); pipe.type = "peaking"; pipe.frequency.value = 110; pipe.Q.value = 1.4; pipe.gain.value = 7;
    const muffler = ac.createBiquadFilter(); muffler.type = "peaking"; muffler.frequency.value = 320; muffler.Q.value = 1.1; muffler.gain.value = 5;
    src.connect(pipe); pipe.connect(muffler); muffler.connect(engDrive); engDrive.connect(shaper); shaper.connect(engTone); engTone.connect(engGain); engGain.connect(engBus);
    src.start(); oscs.push({ o: src });

    lfo = ac.createOscillator(); lfo.type = "sine"; lfo.frequency.value = 6.3;
    lfoPitch = ac.createGain(); lfoPitch.gain.value = 0; lfoAmpGain = ac.createGain(); lfoAmpGain.gain.value = 0;
    lfo.connect(lfoPitch); lfo.connect(lfoAmpGain);
    for (const { o } of oscs) lfoPitch.connect(o.detune);
    lfoAmpGain.connect(engGain.gain); lfo.start();
    const lfo2 = ac.createOscillator(); lfo2.type = "sine"; lfo2.frequency.value = 2.7;
    const lfo2g = ac.createGain(); lfo2g.gain.value = 0.5; lfo2.connect(lfo2g); lfo2g.connect(lfoAmpGain); lfo2.start();

    noiseBuf = makeNoise(0.4);
    exhSrc = ac.createBufferSource(); exhSrc.buffer = noiseBuf; exhSrc.loop = true;
    exhFilt = ac.createBiquadFilter(); exhFilt.type = "lowpass"; exhFilt.frequency.value = 180; exhFilt.Q.value = 0.7;
    exhGain = ac.createGain(); exhGain.gain.value = 0; exhSrc.connect(exhFilt); exhFilt.connect(exhGain); exhGain.connect(engBus); exhSrc.start();

    intakeSrc = ac.createBufferSource(); intakeSrc.buffer = noiseBuf; intakeSrc.loop = true; intakeSrc.playbackRate.value = 1.31;
    intakeFilt = ac.createBiquadFilter(); intakeFilt.type = "bandpass"; intakeFilt.frequency.value = 900; intakeFilt.Q.value = 0.8;
    intakeGain = ac.createGain(); intakeGain.gain.value = 0; intakeSrc.connect(intakeFilt); intakeFilt.connect(intakeGain); intakeGain.connect(engBus); intakeSrc.start();

    turboOsc = ac.createOscillator(); turboOsc.type = "sine"; turboOsc.frequency.value = 1400;
    turboGain = ac.createGain(); turboGain.gain.value = 0; turboOsc.connect(turboGain); turboGain.connect(master); turboOsc.start();

    for (const id of Object.keys(VEHICLES)) loadBank(id);
    return true;
  }

  function wake() {
    if (!ensure()) return;
    if (ac.state === "suspended") ac.resume().catch(() => {});
  }

  function setMuted(m) {
    muted = m;
    try { localStorage.setItem("neondrift_mute", m ? "1" : "0"); } catch (e) { /* ignore */ }
    if (master) master.gain.setTargetAtTime(m ? 0 : 0.8, ac.currentTime, 0.02);
  }

  function pop(at, level) {
    const src = ac.createBufferSource(); src.buffer = noiseBuf; src.playbackRate.value = 0.6 + Math.random() * 0.5;
    const f = ac.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 260 + Math.random() * 320;
    const g = ac.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(level, at + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
    src.connect(f); f.connect(g); g.connect(engBus); src.start(at); src.stop(at + 0.11);
    const o = ac.createOscillator(); o.type = "sine"; o.frequency.setValueAtTime(120, at); o.frequency.exponentialRampToValueAtTime(55, at + 0.07);
    const og = ac.createGain(); og.gain.setValueAtTime(0.0001, at); og.gain.exponentialRampToValueAtTime(level * 0.8, at + 0.008); og.gain.exponentialRampToValueAtTime(0.0001, at + 0.1);
    o.connect(og); og.connect(engBus); o.start(at); o.stop(at + 0.12);
  }

  function setEngine(rpm, active, throttle, vehicleId = "civic", inCar = false) {
    if (!ac) return;
    const spec = getVehicle(vehicleId), isDiesel = spec.fuel === "diesel", t = ac.currentTime;
    const ratio = Math.min(1, Math.max(0, (rpm - spec.idleRpm) / (spec.redline - spec.idleRpm)));
    const thr = active ? Math.min(1, Math.max(0, throttle)) : 0;

    const bank = loadBank(vehicleId), useReal = !!(bank && bank.ready);
    if (useReal) {
      activateBankNodes(vehicleId, bank);
      const n = activeNodes.length;
      let lo = 0, hi = 0, blend = 0;
      if (n > 1) {
        if (rpm <= activeNodes[0].rpm) lo = hi = 0;
        else if (rpm >= activeNodes[n - 1].rpm) lo = hi = n - 1;
        else {
          for (let i = 0; i < n - 1; i++) {
            if (rpm >= activeNodes[i].rpm && rpm <= activeNodes[i + 1].rpm) {
              lo = i; hi = i + 1;
              blend = (rpm - activeNodes[i].rpm) / Math.max(1, activeNodes[i + 1].rpm - activeNodes[i].rpm);
              break;
            }
          }
        }
      }
      const vtecBoost = !isDiesel && spec.vtec && active && thr > 0.2 ? Math.min(1, Math.max(0, (rpm - 4700) / 700)) : 0;
      const pitchMul = (bank.pitchMul || 1) * (1 + vtecBoost * 0.04);
      for (let i = 0; i < n; i++) {
        const node = activeNodes[i];
        // Recordings with a measured pitch (hz) all play the same note, so a crossfade sounds like one engine
        const rate = node.raw ? rpm / spec.idleRpm : node.hz ? (rpm * (239 / 5500)) / node.hz : rpm / node.rpm;
        node.src.playbackRate.setTargetAtTime(Math.min(node.hz ? 2.1 : 1.48, Math.max(0.45, rate * (node.raw ? 1 : pitchMul))), t, 0.02);
        const idlePair = n > 1 && !activeNodes[lo].hz && activeNodes[hi].hz; // idle note differs: switch quickly
      const mix = Math.max(0, Math.min(1, idlePair || activeNodes[lo].raw ? (blend - 0.05) / 0.25 : (blend - 0.25) / 0.5));
        const w = lo === hi ? (i === lo ? 1 : 0) : i === lo ? Math.cos(mix * Math.PI * 0.5) : i === hi ? Math.sin(mix * Math.PI * 0.5) : 0;
        node.gain.gain.setTargetAtTime(w * node.vol, t, 0.03);
      }
      let lvl = active ? (bank.idleBase + ratio * 0.28 + thr * 0.34) * bank.gain : 0;
      if (thr > 0.05 && t < starterUntil && starterNode) {
        const sg = starterNode.g.gain;
        sg.cancelScheduledValues(t); sg.setTargetAtTime(0, t, 0.04);
        starterNode.src.stop(t + 0.25);
        starterUntil = 0; starterNode = null;
      }
      if (t < starterUntil) lvl *= Math.max(0, Math.min(1, 1 - (starterUntil - t) / (bank.startXfade || 0.6)));
      let tc = 0.04;
      if (active && rpm > spec.redline - 120) { lvl *= 0.55 + 0.45 * (Math.sin(t * Math.PI * 2 * 11) > 0 ? 1 : 0); tc = 0.012; }
      const maxFreq = inCar ? 2600 : 7500;
      sampleFilter.frequency.setTargetAtTime((inCar ? 1100 : 2200) + ratio * (maxFreq * 0.55) + thr * (maxFreq * 0.35), t, 0.04);
      sampleBus.gain.setTargetAtTime(lvl, t, tc);
    } else if (sampleBus) {
      sampleBus.gain.setTargetAtTime(0, t, 0.03);
    }

    const pitchScale = isDiesel ? 0.72 : (spec.vtec ? 1.0 : 0.92);
    for (const { o } of oscs) o.playbackRate.setTargetAtTime(Math.max(0.2, (rpm / LOOP_RPM) * pitchScale), t, 0.018);
    const vtec = !isDiesel && spec.vtec && active && thr > 0.25 ? Math.min(1, Math.max(0, (rpm - 4700) / 550)) : 0;
    const synthMix = useReal ? 0 : 1;
    if (isDiesel) {
      engTone.frequency.setTargetAtTime(190 + ratio * 620 + thr * 420, t, 0.05);
      engDrive.gain.setTargetAtTime(1.05 + thr * 0.85 + ratio * 0.15, t, 0.05);
      exhFilt.frequency.setTargetAtTime(110 + ratio * 240 + thr * 210, t, 0.06);
      exhGain.gain.setTargetAtTime(active ? (0.07 + ratio * 0.06 + thr * 0.1) * synthMix : 0, t, 0.06);
      intakeFilt.frequency.setTargetAtTime(520 + ratio * 980 + thr * 420, t, 0.05);
      intakeGain.gain.setTargetAtTime(active ? thr * (0.04 + ratio * 0.07) * synthMix : 0, t, 0.06);
    } else {
      engTone.frequency.setTargetAtTime((spec.vtec ? 340 : 280) + ratio * (spec.vtec ? 1950 : 1450) + thr * 980 + vtec * 1350, t, 0.04);
      engDrive.gain.setTargetAtTime(0.7 + thr * 0.9 + ratio * 0.25 + vtec * 0.55, t, 0.04);
      exhFilt.frequency.setTargetAtTime(175 + ratio * 440 + thr * 300 + vtec * 380, t, 0.05);
      const overrun = active && thr < 0.05 && rpm > 2200;
      exhGain.gain.setTargetAtTime(active ? (0.055 + ratio * 0.08 + thr * 0.1 + vtec * 0.04 + (overrun ? 0.05 : 0)) * synthMix : 0, t, 0.05);
      if (spec.vtec && overrun && rpm > 3000 && t - lastPop > 0.22 && Math.random() < 0.06) { lastPop = t; pop(t + 0.02, 0.05 + Math.random() * 0.08); }
      intakeFilt.frequency.setTargetAtTime(860 + ratio * 2000 + thr * 600 + vtec * 950, t, 0.04);
      intakeGain.gain.setTargetAtTime(active ? thr * (0.055 + ratio * 0.11 + vtec * 0.09) * synthMix : 0, t, 0.05);
    }
    if (turboGain && turboOsc) {
      const spool = isDiesel && active ? Math.max(0, (rpm - 1400) / (spec.redline - 1400)) * thr : 0;
      turboOsc.frequency.setTargetAtTime(1400 + spool * 1750, t, 0.08);
      turboGain.gain.setTargetAtTime(spool * 0.026, t, 0.09);
    }
    const idle = active ? 1 - ratio : 0;
    lfoPitch.gain.setTargetAtTime((isDiesel ? 10 : 2) + idle * (isDiesel ? 36 : 22), t, 0.08);
    lfoAmpGain.gain.setTargetAtTime(idle * (isDiesel ? 0.065 : 0.04) * synthMix, t, 0.08);
    let lvl = active ? (0.05 + ratio * 0.075 + thr * 0.075) * synthMix : 0, tc = 0.06;
    if (active && rpm > spec.redline - 120) { lvl *= 0.55 + 0.45 * (Math.sin(t * Math.PI * 2 * 11) > 0 ? 1 : 0); tc = 0.012; }
    engGain.gain.setTargetAtTime(lvl * 2.5, t, tc);
    engBus.gain.setTargetAtTime(active ? 1 : 0, t, 0.03);
    if (active && prevThrottle > 0.35 && thr < 0.05 && rpm > 4200 && t - lastPop > 0.7) {
      lastPop = t; const count = 1 + Math.floor(Math.random() * 3); let at = t + 0.05;
      for (let i = 0; i < count; i++) { at += 0.04 + Math.random() * 0.09; pop(at, 0.16 + Math.random() * 0.14); }
    }
    prevThrottle = thr;
  }

  function stop() {
    if (!ac) return;
    const t = ac.currentTime;
    for (const [g, tc] of [[engBus, 0.02], [engGain, 0.04], [exhGain, 0.04], [intakeGain, 0.04], [skidGain, 0.04], [windGain, 0.06], [roadGain, 0.05]]) {
      if (g) g.gain.setTargetAtTime(0, t, tc);
    }
    prevThrottle = 0;
  }

  function setSkid(amount) {
    if (!ac) return;
    if (!skidGain) {
      if (amount <= 0) return;
      const src = ac.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      skidFilt = ac.createBiquadFilter(); skidFilt.type = "bandpass"; skidFilt.Q.value = 14;
      skidGain = ac.createGain(); skidGain.gain.value = 0;
      src.connect(skidFilt); skidFilt.connect(skidGain); skidGain.connect(master); src.start();
    }
    const t = ac.currentTime;
    skidFilt.frequency.setTargetAtTime(1100 + amount * 350, t, 0.05);
    skidGain.gain.setTargetAtTime(amount > 0.02 ? 0.12 + amount * 0.3 : 0, t, 0.05);
  }

  function collision() {
    wake(); if (!ac) return;
    const t = ac.currentTime;
    const src = ac.createBufferSource(); src.buffer = noiseBuf;
    const f = ac.createBiquadFilter(); f.type = "lowpass"; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(120, t + 0.22);
    const ng = ac.createGain(); ng.gain.setValueAtTime(0.85, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    src.connect(f); f.connect(ng); ng.connect(master); src.start(t); src.stop(t + 0.3);
    const o = ac.createOscillator(); o.type = "sine"; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.2);
    const og = ac.createGain(); og.gain.setValueAtTime(0.65, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    o.connect(og); og.connect(master); o.start(t); o.stop(t + 0.26);
  }

  function success() {
    wake(); if (!ac) return;
    const t0 = ac.currentTime + 0.02;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const t = t0 + i * 0.09, o = ac.createOscillator(); o.type = "triangle"; o.frequency.value = f;
      const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.26, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
      o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.46);
    });
  }

  function grind() {
    wake(); if (!ac) return;
    const t = ac.currentTime;
    const o = ac.createOscillator(); o.type = "sawtooth"; o.frequency.setValueAtTime(145, t); o.frequency.linearRampToValueAtTime(92, t + 0.16);
    const f = ac.createBiquadFilter(); f.type = "bandpass"; f.frequency.setValueAtTime(540, t); f.Q.value = 3.2;
    const g = ac.createGain(); g.gain.setValueAtTime(0.32, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.connect(f); f.connect(g); g.connect(master); o.start(t); o.stop(t + 0.24);
    const ns = ac.createBufferSource(); ns.buffer = noiseBuf;
    const nf = ac.createBiquadFilter(); nf.type = "highpass"; nf.frequency.value = 1100;
    const ng = ac.createGain(); ng.gain.setValueAtTime(0.22, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    ns.connect(nf); nf.connect(ng); ng.connect(master); ns.start(t); ns.stop(t + 0.2);
  }

  function playStartBuf(bank) {
    const src = ac.createBufferSource(); src.buffer = bank.startBuf;
    if (bank.startPitch && bank.startPitch !== 1) src.playbackRate.value = bank.startPitch;
    const g = ac.createGain(); g.gain.value = bank.startVol;
    src.connect(g); g.connect(master); src.start();
    starterNode = { src, g };
    const dur = bank.startBuf.duration / (bank.startPitch || 1);
    if (bank.startXfade) { // hand over to the idle loop instead of playing on top of it
      const end = ac.currentTime + dur;
      g.gain.setValueAtTime(bank.startVol, end - bank.startXfade);
      g.gain.linearRampToValueAtTime(0, end);
      starterUntil = end;
    } else starterUntil = ac.currentTime + Math.min(1.6, dur * 0.45);
  }

  function synthStarter() {
    if (!ac) return;
    const t = ac.currentTime, o = ac.createOscillator(); o.type = "sawtooth";
    const f = ac.createBiquadFilter(); f.type = "bandpass"; f.frequency.setValueAtTime(340, t); f.Q.value = 2.4;
    const g = ac.createGain(); g.gain.setValueAtTime(0.001, t);
    for (let i = 0; i < 6; i++) {
      const s = t + i * 0.155;
      g.gain.setValueAtTime(0.24, s); g.gain.exponentialRampToValueAtTime(0.04, s + 0.11);
      o.frequency.setValueAtTime(98 + i * 4, s); o.frequency.linearRampToValueAtTime(126 + i * 6, s + 0.1);
    }
    o.frequency.setValueAtTime(75, t + 0.94); o.frequency.exponentialRampToValueAtTime(165, t + 1.12); o.frequency.exponentialRampToValueAtTime(92, t + 1.42);
    g.gain.setValueAtTime(0.34, t + 0.94); g.gain.exponentialRampToValueAtTime(0.001, t + 1.45);
    o.connect(f); f.connect(g); g.connect(master); o.start(t); o.stop(t + 1.48);
  }

  function starter(vehicleId = "civic") {
    wake(); if (!ac) return;
    const bank = loadBank(vehicleId);
    if (bank && bank.startBuf) { playStartBuf(bank); return; }
    if (bank && bank.promise && !bank.failed) {
      bank.promise.then(() => { if (bank.startBuf) playStartBuf(bank); else synthStarter(); });
      return;
    }
    synthStarter();
  }

  function shutdown(vehicleId = "civic") {
    wake(); if (!ac) return;
    const bank = loadBank(vehicleId);
    if (bank && bank.stopBuf) {
      const src = ac.createBufferSource(); src.buffer = bank.stopBuf;
      const g = ac.createGain(); g.gain.value = 0.42; src.connect(g); g.connect(master); src.start();
      return;
    }
    const t = ac.currentTime, o = ac.createOscillator(); o.type = "triangle";
    o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(28, t + 0.42);
    const g = ac.createGain(); g.gain.setValueAtTime(0.28, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.48);
  }

  function stall() {
    wake(); if (!ac) return;
    const t = ac.currentTime, o = ac.createOscillator(); o.type = "sawtooth";
    o.frequency.setValueAtTime(105, t); o.frequency.setValueAtTime(72, t + 0.08); o.frequency.exponentialRampToValueAtTime(24, t + 0.28);
    const f = ac.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 320;
    const g = ac.createGain(); g.gain.setValueAtTime(0.38, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(f); f.connect(g); g.connect(master); o.start(t); o.stop(t + 0.32);
  }

  function setRoadWind(speedMs, inCar, onGround) {
    if (!ac || !noiseBuf) return;
    const spd = Math.max(0, Math.abs(speedMs));
    if (!windGain && spd > 2) {
      const ws = ac.createBufferSource(); ws.buffer = noiseBuf; ws.loop = true;
      windFilt = ac.createBiquadFilter(); windFilt.type = "bandpass"; windFilt.Q.value = 1.6;
      windGain = ac.createGain(); windGain.gain.value = 0; ws.connect(windFilt); windFilt.connect(windGain); windGain.connect(master); ws.start();
      const rs = ac.createBufferSource(); rs.buffer = noiseBuf; rs.loop = true;
      roadFilt = ac.createBiquadFilter(); roadFilt.type = "lowpass"; roadFilt.Q.value = 0.9;
      roadGain = ac.createGain(); roadGain.gain.value = 0; rs.connect(roadFilt); roadFilt.connect(roadGain); roadGain.connect(master); rs.start();
    }
    if (!windGain) return;
    const t = ac.currentTime, k = Math.min(1, spd / 42), cabin = inCar ? 0.62 : 1.0;
    windFilt.frequency.setTargetAtTime(240 + k * 920, t, 0.08);
    windGain.gain.setTargetAtTime(k * k * 0.24 * cabin, t, 0.08);
    roadFilt.frequency.setTargetAtTime(140 + k * 240, t, 0.08);
    roadGain.gain.setTargetAtTime(onGround ? k * 0.19 * (inCar ? 0.8 : 1.0) : 0, t, 0.06);
  }

  function shiftClunk() {
    wake(); if (!ac) return;
    const t = ac.currentTime, o = ac.createOscillator(); o.type = "triangle";
    o.frequency.setValueAtTime(165, t); o.frequency.exponentialRampToValueAtTime(52, t + 0.065);
    const g = ac.createGain(); g.gain.setValueAtTime(0.24, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.09);
  }

  function handbrake(engaged) {
    wake(); if (!ac) return;
    const t = ac.currentTime;
    const clicks = engaged ? 4 : 1;
    for (let i = 0; i < clicks; i++) {
      const at = t + i * 0.042;
      const o = ac.createOscillator(); o.type = "triangle";
      o.frequency.setValueAtTime(engaged ? 1150 + i * 140 : 420, at);
      o.frequency.exponentialRampToValueAtTime(engaged ? 320 : 140, at + 0.025);
      const g = ac.createGain(); g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(engaged ? 0.22 : 0.18, at + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.032);
      o.connect(g); g.connect(master); o.start(at); o.stop(at + 0.036);
    }
  }

  return { wake, setMuted, isMuted: () => muted, setEngine, setSkid, setRoadWind, shiftClunk, handbrake, stop, collision, success, pop: (lvl) => { if (ac && engBus) pop(ac.currentTime + 0.01, lvl || 0.18); }, grind, starter, shutdown, stall };
}
