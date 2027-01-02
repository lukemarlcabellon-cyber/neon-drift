// NEON DRIFT — 3D parking simulator (Three.js r160, pinned in ./vendor).
import * as THREE from "./vendor/three.module.min.js";
import {
  CAR, IDLE_RPM, REDLINE, ALMOST_STOP, GEAR_TOPS_KMH,
  makeCar, placeCar, setGear, setGearboxType, shiftUp, shiftDown, gearLabel, startEngine, stopEngine, restartEngine, selectHPattern,
  stepCar, resolveCollisions, penetration, carInsideBay,
} from "./physics/car.js";
import { makeCockpit } from "./cockpit.js";
import { createGfxAssets, createSkyDome, buildRoundedCarMesh, buildVehicleVariant, updatePlayerCarLights, loadCar, makePicker } from "./car-visuals.js";
import { createRoadReflector, createDrivingEffects } from "./effects.js";
import { createSound } from "./sound.js";
import { makeLights } from "./lights.js";
import { makeCarGlow } from "./glow.js";
import {
  KEY_ACTIONS, LAYOUT_ITEMS, formatKey, actionLabel,
  loadKeys, saveKeys, rebindKey, resetKeys, matchActionKey,
  loadSteerMode, saveSteerMode,
  loadLayout, saveLayout, defaultLayout, snapToGrid, clampOffset, findOverlaps,
} from "./controls.js";
import { mergeStatic, makeAutoScale, makeTilt } from "./mobile.js";
import {
  G, inGarage, enableHills, setCarLevel, fxHeight,
  createMapMaterials, makeRoamWorld, CHALLENGES,
  buildMapScene, makeChunkStreamer, drawMinimap, createMapApi, feelAt, roughAt,
} from "./map.js";
import { VEHICLE_ORDER, getVehicle, getBox } from "./vehicles.js";

let mapApi = null;
const poseGround = { y: 0, pitch: 0, roll: 0, ready: false };
function carGround(dt = 0) {
  if (car.air) {
    poseGround.y = car.air.y;
    poseGround.pitch = car.tilt ?? 0;
    poseGround.roll = 0;
    poseGround.ready = true;
    return poseGround;
  }
  if (!mapApi) {
    poseGround.y = poseGround.pitch = poseGround.roll = 0;
    return poseGround;
  }
  const rx = renderPose?.x ?? car.x;
  const rz = renderPose?.z ?? car.z;
  const rh = renderPose?.h ?? car.h;
  const cy = car.y || 0;
  const fx = Math.sin(rh), fz = Math.cos(rh);
  const halfWB = (getVehicle(car.vehicleId).wheelbase || 2.7) * 0.5;
  const halfT = 0.8;
  // Pose on the smooth ground only; bumps belong to the suspension, which steadies them at speed
  const ground = (x, z) => mapApi.surfaceAt(x, z, cy).y - (world?.kind === "roam" ? roughAt(x, z) : 0);
  const yF = ground(rx + fx * halfWB, rz + fz * halfWB);
  const yR = ground(rx - fx * halfWB, rz - fz * halfWB);
  const yL = ground(rx + fz * halfT, rz - fx * halfT);
  const yRi = ground(rx - fz * halfT, rz + fx * halfT);
  const targetY = (yF + yR) * 0.5;
  const targetPitch = (yF - yR) / (2 * halfWB);
  const targetRoll = (yL - yRi) / (2 * halfT);
  if (!poseGround.ready) {
    poseGround.y = targetY;
    poseGround.pitch = targetPitch;
    poseGround.roll = targetRoll;
    poseGround.ready = true;
  } else if (dt > 0) {
    const k = 1 - Math.exp(-dt * 18);
    poseGround.y += (targetY - poseGround.y) * Math.min(1, k * 1.5);
    poseGround.pitch += (targetPitch - poseGround.pitch) * k;
    poseGround.roll += (targetRoll - poseGround.roll) * k;
  }
  return poseGround;
}
const byId = (id) => document.getElementById(id);
const canvas = byId("game");
const gaugesEl = byId("gauges");
const gaugeCtx = gaugesEl.getContext("2d");
const timeEl = byId("time");
const hitsEl = byId("hits");
const hudChEls = Array.from(document.querySelectorAll(".hud-ch"));
const overlay = byId("overlay");
const panel = byId("panel");
const pauseBtn = byId("pause-btn");
const camBtn = byId("cam-btn");
const lcBtn = byId("lc-btn");
const launchHudEl = byId("launch-hud");
const launchMsgEl = byId("launch-msg");
const launchTimeEl = byId("launch-time");
const transBtn = byId("trans-btn");
const muteBtn = byId("mute-btn");
const touchControls = byId("touch-controls");
const gearBtns = Array.from(document.querySelectorAll("[data-gear]"));
const autoShifter = byId("auto-shifter");
const autoTrack = byId("auto-track");
const autoThumb = byId("auto-thumb");
const GEAR_SLOTS = ["P", "R", "N", "D", "M"];
let lockFlashTimer = null;
function activeSlot() {
  return car.gear === "D" && car.trans === "manual" ? "M" : car.gear;
}
const hShifter = byId("h-shifter");
const hsBtns = Array.from(document.querySelectorAll(".hs-btn[data-slot]"));
const hsClutchPill = byId("hs-clutch-pill");
const hsStallPill = byId("hs-stall-pill");
const clutchPedal = byId("clutch-pedal");
const ignBtn = byId("ign-btn");
const drvBtn = byId("drv-btn");
let ignHolding = false;
let ignHoldTime = 0;
let ignDeniedTimer = 0;
function flashIgnDenied() {
  if (!ignBtn) return;
  ignBtn.classList.add("denied");
  clearTimeout(ignDeniedTimer);
  ignDeniedTimer = setTimeout(() => ignBtn.classList.remove("denied"), 320);
}
function syncIgnBtn() {
  if (!ignBtn) return;
  const inGame = state === "playing" || state === "paused" || state === "complete";
  ignBtn.classList.toggle("hidden", !inGame && !editingLayout);
  ignBtn.classList.toggle("stalled", !!car.stalled);
  ignBtn.classList.toggle("cranking", (car.cranking || 0) > 0);
  ignBtn.classList.toggle("on", car.engineOn !== false && !car.stalled && (car.cranking || 0) <= 0);
  ignBtn.classList.toggle("off", car.engineOn === false);
  ignBtn.classList.toggle("holding", ignHolding && ignHoldTime > 0);
  ignBtn.style.setProperty("--kill-pct", `${Math.min(100, Math.round((ignHoldTime / 2) * 100))}%`);
  ignBtn.textContent = car.stalled ? "IGN" : (car.cranking || 0) > 0 ? "..." : car.engineOn === false ? "OFF" : "ENG";
}
function syncDrvBtn() {
  if (!drvBtn) return;
  const d = car.drivetrain || "fwd";
  drvBtn.textContent = d.toUpperCase();
  drvBtn.classList.toggle("rwd", d === "rwd");
  drvBtn.classList.toggle("awd", d === "awd");
  drvBtn.title = `Wheel drive: ${d.toUpperCase()} (tap to cycle FWD / RWD / AWD)`;
}
function beginIgnAction() {
  sound.wake();
  if (state !== "playing") return;
  if (car.engineOn === false || car.stalled) {
    const res = startEngine(car, input.clutch);
    if (!res.ok) flashIgnDenied();
    else { if (car.ignEvent === "start") { sound.starter(car.vehicleId); car.ignEvent = ""; } }
    syncUi();
    return;
  }
  if (Math.abs(car.v) <= ALMOST_STOP) {
    const res = stopEngine(car, false);
    if (res.ok && car.ignEvent === "stop") { sound.shutdown(car.vehicleId); car.ignEvent = ""; }
    syncUi();
  } else {
    ignHolding = true;
    ignHoldTime = 0;
  }
}
function endIgnAction() {
  ignHolding = false;
  ignHoldTime = 0;
  syncIgnBtn();
}
const antiStallBtn = byId("antistall-btn");
const keyHint = byId("key-hint");
let keys = loadKeys();
let steerMode = loadSteerMode();
let listeningAction = null;
let pendingSwap = null;
let editingLayout = false;
let layoutDraft = null;
let selectedLayoutId = null;
function currentOrient() { return window.innerHeight > window.innerWidth ? "portrait" : "landscape"; }
let activeLayout = loadLayout(currentOrient());

const ctrlModal = byId("controls-modal");
const ctrlClose = byId("ctrl-close");
const keyListEl = byId("key-list");
const conflictEl = byId("ctrl-conflict");
const conflictMsg = byId("ctrl-conflict-msg");
const swapBtn = byId("ctrl-swap-btn");
const cancelSwapBtn = byId("ctrl-cancel-swap");
const keysResetBtn = byId("keys-reset-btn");
const editLayoutBtn = byId("edit-layout-btn");
const layoutResetBtn = byId("layout-reset-btn");
const layoutGrid = byId("layout-grid");
const layoutToolbar = byId("layout-toolbar");
const ltName = byId("lt-name");
const ltScale = byId("lt-scale");
const ltOpacity = byId("lt-opacity");
const ltWarn = byId("lt-warn");
const ltReset = byId("lt-reset");
const ltCancel = byId("lt-cancel");
const ltSave = byId("lt-save");
const ltResizeHandle = byId("lt-resize-handle");
const steerBtnsEl = byId("steer-buttons");
const steerWheelEl = byId("steer-wheel");
const steerSliderEl = byId("steer-slider");
const steerRangeEl = byId("steer-range");
let uiSteerAxis = 0;

function applySteerMode() {
  if (steerBtnsEl) steerBtnsEl.classList.toggle("hidden", steerMode !== "buttons");
  if (steerWheelEl) steerWheelEl.classList.toggle("hidden", steerMode !== "wheel");
  if (steerSliderEl) steerSliderEl.classList.toggle("hidden", steerMode !== "slider");
  document.querySelectorAll(".sm-btn[data-steer]").forEach((b) => {
    b.classList.toggle("active", b.dataset.steer === steerMode);
  });
}

function applyLayout(layoutObj = activeLayout) {
  document.querySelectorAll("[data-layout-id]").forEach((el) => {
    const id = el.dataset.layoutId;
    const e = layoutObj[id] || { dx: 0, dy: 0, scale: 1, opacity: 1 };
    // Separate properties keep each control's own CSS transform (its default position).
    el.style.translate = `${e.dx}px ${e.dy}px`;
    el.style.scale = String(e.scale);
    el.style.opacity = String(e.opacity);
  });
}

function renderKeyList() {
  if (!keyListEl) return;
  keyListEl.innerHTML = KEY_ACTIONS.map((a) => {
    const isL = listeningAction === a.id;
    const txt = isL ? "Press key…" : formatKey(keys[a.id]);
    return `<div class="key-row"><span>${a.label}</span><button class="key-bind-btn${isL ? " listening" : ""}" type="button" data-bind="${a.id}" ${a.reserved ? "disabled" : ""}>${txt}</button></div>`;
  }).join("");
  keyListEl.querySelectorAll("[data-bind]").forEach((b) => {
    b.addEventListener("click", () => {
      pendingSwap = null;
      if (conflictEl) conflictEl.classList.add("hidden");
      listeningAction = b.dataset.bind;
      renderKeyList();
    });
  });
}

function openControlsModal(tab = "keys") {
  listeningAction = null;
  pendingSwap = null;
  if (conflictEl) conflictEl.classList.add("hidden");
  if (ctrlModal) ctrlModal.classList.remove("hidden");
  document.querySelectorAll(".ctrl-tab[data-ctab]").forEach((b) => b.classList.toggle("active", b.dataset.ctab === tab));
  byId("ctrl-pane-keys")?.classList.toggle("hidden", tab !== "keys");
  byId("ctrl-pane-touch")?.classList.toggle("hidden", tab !== "touch");
  renderKeyList();
  applySteerMode();
}

function closeControlsModal() {
  listeningAction = null;
  pendingSwap = null;
  if (conflictEl) conflictEl.classList.add("hidden");
  if (ctrlModal) ctrlModal.classList.add("hidden");
}

function checkLayoutOverlaps() {
  const nodes = Array.from(document.querySelectorAll("[data-layout-id]")).filter((el) => !el.classList.contains("hidden") && el.offsetParent !== null);
  nodes.forEach((n) => n.classList.remove("overlap"));
  const items = nodes.map((el) => ({ id: el.dataset.layoutId, rect: el.getBoundingClientRect(), el }));
  const { collidingIds } = findOverlaps(items);
  for (const it of items) {
    if (collidingIds.has(it.id)) it.el.classList.add("overlap");
  }
  if (ltWarn) ltWarn.classList.toggle("hidden", collidingIds.size === 0);
}

function updateResizeHandle() {
  if (!ltResizeHandle) return;
  if (!editingLayout || !selectedLayoutId) {
    ltResizeHandle.classList.add("hidden");
    return;
  }
  const el = document.querySelector(`[data-layout-id="${selectedLayoutId}"]`);
  if (!el || el.classList.contains("hidden") || el.offsetParent === null) {
    ltResizeHandle.classList.add("hidden");
    return;
  }
  const r = el.getBoundingClientRect();
  ltResizeHandle.classList.remove("hidden");
  ltResizeHandle.style.left = `${Math.min(window.innerWidth - 14, r.right)}px`;
  ltResizeHandle.style.top = `${Math.min(window.innerHeight - 14, r.bottom)}px`;
}
function selectLayoutItem(id) {
  selectedLayoutId = id;
  document.querySelectorAll("[data-layout-id]").forEach((el) => el.classList.toggle("selected", el.dataset.layoutId === id));
  const meta = LAYOUT_ITEMS.find((i) => i.id === id);
  const suffix = id === "clutch" && car.trans !== "clutch" ? " (Manual only)" : "";
  if (ltName) ltName.textContent = (meta ? meta.label : "Tap a control") + suffix;
  const cur = (layoutDraft && layoutDraft[id]) || { scale: 1, opacity: 1 };
  if (ltScale) ltScale.value = String(Math.round(cur.scale * 100));
  if (ltOpacity) ltOpacity.value = String(Math.round(cur.opacity * 100));
  updateResizeHandle();
}

function enterLayoutEditor() {
  closeControlsModal();
  if (state === "playing") pauseGame();
  clearInput();
  editingLayout = true;
  layoutDraft = JSON.parse(JSON.stringify(activeLayout));
  document.body.classList.add("editing-layout");
  touchControls.classList.remove("hidden");
  overlay.classList.add("hidden"); // ensure CSS :has(.overlay:not(.hidden)) never hides controls
  if (clutchPedal) {
    clutchPedal.classList.remove("hidden");
    clutchPedal.classList.toggle("manual-only-preview", car.trans !== "clutch");
  }
  // Show EVERY button inside side-btns & BOTH gear selectors separately during edit mode
  document.querySelectorAll(".side-btns .icon-btn").forEach((b) => {
    if (b.classList.contains("hidden")) { b.dataset.wasHidden = "1"; b.classList.remove("hidden"); }
  });
  if (layoutGrid) layoutGrid.classList.remove("hidden");
  if (layoutToolbar) layoutToolbar.classList.remove("hidden");
  syncAutoShifter();
  applyLayout(layoutDraft);
  selectLayoutItem("gas");
  checkLayoutOverlaps();
}

function exitLayoutEditor(save) {
  if (save && layoutDraft) {
    activeLayout = layoutDraft;
    saveLayout(currentOrient(), activeLayout);
  }
  editingLayout = false;
  layoutDraft = null;
  selectedLayoutId = null;
  document.body.classList.remove("editing-layout");
  document.querySelectorAll("[data-layout-id]").forEach((el) => el.classList.remove("selected", "overlap"));
  if (clutchPedal) clutchPedal.classList.remove("manual-only-preview");
  if (layoutGrid) layoutGrid.classList.add("hidden");
  if (layoutToolbar) layoutToolbar.classList.add("hidden");
  document.querySelectorAll(".side-btns .icon-btn[data-was-hidden]").forEach((b) => {
    delete b.dataset.wasHidden;
    b.classList.add("hidden");
  });
  if (ltResizeHandle) ltResizeHandle.classList.add("hidden");
  applyLayout(activeLayout);
  if (state === "paused") overlay.classList.remove("hidden");
  syncUi();
}
let grindFlashTimer = null;
function flashGrind() {
  if (!hShifter) return;
  hShifter.classList.add("grind");
  clearTimeout(grindFlashTimer);
  grindFlashTimer = setTimeout(() => hShifter.classList.remove("grind"), 320);
}
function fk(id) { return formatKey(keys[id]); }
function updateKeyHint() {
  if (!keyHint) return;
  const t = car.trans || (car.auto ? "auto" : "manual");
  const drive = `${fk("gas")} ${fk("left")} ${fk("brake")} ${fk("right")}`;
  if (t === "clutch") {
    keyHint.innerHTML = `<b>${drive}</b> drive · <b>${fk("clutch")}</b> clutch · <b>1-6 ${fk("gearR")} ${fk("gearN")}</b> or <b>${fk("shiftUp")}/${fk("shiftDown")}</b> · <b>${fk("ignition")}</b> eng · <b>${fk("camera")}</b> cam`;
  } else if (t === "manual") {
    keyHint.innerHTML = `<b>${drive}</b> drive · <b>${fk("shiftUp")}/${fk("shiftDown")}</b> shift · <b>${fk("gearM")}/${fk("gearD")}</b> back · <b>${fk("ignition")}</b> eng · <b>${fk("launch")}</b> lc`;
  } else {
    keyHint.innerHTML = `<b>${drive}</b> drive · <b>${fk("gearP")} ${fk("gearR")} ${fk("gearN")} ${fk("gearD")}</b> gear · <b>${fk("gearM")}</b> M · <b>${fk("ignition")}</b> eng · <b>${fk("camera")}</b> cam`;
  }
}
function syncManualShifter() {
  const isClutch = car.trans === "clutch";
  const show = editingLayout ? isClutch : state === "playing" && (mode === "roam" || mode === "challenge") && isClutch;
  if (hShifter) hShifter.classList.toggle("hidden", !show);
  if (clutchPedal) clutchPedal.classList.toggle("hidden", !isClutch && !editingLayout);
  syncIgnBtn();
  syncDrvBtn();
  if (antiStallBtn) {
    antiStallBtn.classList.toggle("hidden", !show);
    antiStallBtn.classList.toggle("on", !!car.antiStall);
    antiStallBtn.setAttribute("aria-pressed", car.antiStall ? "true" : "false");
    antiStallBtn.title = car.antiStall ? "Easy Anti-Stall: ON (tap to turn off)" : "Easy Anti-Stall: OFF (tap to prevent stalling)";
  }
  if (hsClutchPill) hsClutchPill.classList.toggle("engaged", !!input.clutch || car.clutch >= 0.55);
  if (hsStallPill) {
    const showPill = !!car.stalled || car.engineOn === false;
    hsStallPill.classList.toggle("hidden", !showPill);
    hsStallPill.textContent = car.stalled ? "STALLED · PRESS I" : "ENGINE OFF · PRESS I";
  }
  const slot = car.gear === "D" ? String(car.gearIdx) : car.gear === "R" ? "R" : "N";
  const speeds = getBox(getVehicle(car.vehicleId), true).tops.length;
  document.querySelector(".hs-gate")?.classList.toggle("five", speeds < 6);
  for (const b of hsBtns) {
    // 5-speed: no 6th, and R takes its place under 5th
    if (b.dataset.slot === "6") b.style.display = speeds < 6 ? "none" : "";
    if (b.dataset.slot === "R") b.style.gridArea = speeds < 6 ? "g6" : "gr";
    const isAct = b.dataset.slot === slot;
    b.classList.toggle("active", isAct);
    b.setAttribute("aria-checked", isAct ? "true" : "false");
  }
  // The lever rests in the current gear unless a finger is moving it.
  const knob = byId("hs-knob");
  const at = hsBtns.find((b) => b.dataset.slot === slot);
  if (knob && at && at.offsetWidth && !knob.classList.contains("dragging")) {
    knob.style.left = `${at.offsetLeft + at.offsetWidth / 2}px`;
    knob.style.top = `${at.offsetTop + at.offsetHeight / 2}px`;
    knob.textContent = slot;
  }
}
function syncAutoShifter() {
  if (!autoShifter) return;
  const isClutch = car.trans === "clutch";
  const show = editingLayout ? !isClutch : state === "playing" && (mode === "roam" || mode === "challenge") && !isClutch;
  autoShifter.classList.toggle("hidden", !show);
  syncManualShifter();
  updateKeyHint();
  const slot = activeSlot();
  const idx = Math.max(0, GEAR_SLOTS.indexOf(slot));
  if (autoThumb) autoThumb.style.transform = `translateY(${idx * 44}px)`;
  autoShifter.classList.toggle("in-m", slot === "M");
  for (const b of gearBtns) {
    const isAct = b.dataset.gear === slot;
    b.classList.toggle("active", isAct);
    b.setAttribute("aria-checked", isAct ? "true" : "false");
    if (b.dataset.gear === "M") b.textContent = slot === "M" ? String(car.gearIdx) : "M";
  }
}
function trySelectGear(g) {
  const ok = setGear(car, g);
  if (!ok && autoShifter) {
    autoShifter.classList.add("locked");
    clearTimeout(lockFlashTimer);
    lockFlashTimer = setTimeout(() => autoShifter.classList.remove("locked"), 280);
  }
  syncUi();
}

const isTouch = "ontouchstart" in window || (navigator.maxTouchPoints || 0) > 0 ||
  (window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
if (isTouch) document.body.classList.add("touch");
const isPC = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
if (isPC) document.body.classList.add("pc");

// ---------- Renderer, scene, camera ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isTouch, powerPreference: "high-performance" });
renderer.info.autoReset = false;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.75 : 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05050d);
scene.fog = new THREE.FogExp2(0x060611, 0.0042);

const camera = new THREE.PerspectiveCamera(60, 2 / 3, 0.05, 700);
camera.position.set(0, 26, 45);
scene.add(camera);

const hemiLight = new THREE.HemisphereLight(0x9cb4ff, 0x1e1336, 1.05);
scene.add(hemiLight);
const sun = new THREE.DirectionalLight(0xe4ecff, 1.75);
sun.position.set(40, 70, 25);
scene.add(sun);

const gfx = createGfxAssets();
if (gfx.skyEnvs) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  for (const key of Object.keys(gfx.skyEnvs)) {
    const raw = gfx.skyEnvs[key];
    const rt = pmrem.fromEquirectangular(raw);
    gfx.skyEnvs[key] = rt.texture;
    raw.dispose();
  }
  gfx.skyTex = gfx.skyEnvs.night;
  pmrem.dispose();
}
const skyDome = createSkyDome();
scene.add(skyDome.mesh);
const mapMats = createMapMaterials();
const roadReflector = createRoadReflector();
scene.add(roadReflector.mesh);
const drivingFx = createDrivingEffects(scene, fxHeight);

// ---------- Shared textures / materials ----------
function makeGlowTexture(inner, mid) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(64, 64, 4, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(0.55, mid);
  g.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeStripeTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 32;
  const x = c.getContext("2d");
  x.fillStyle = "#24243a";
  x.fillRect(0, 0, 128, 32);
  x.fillStyle = "#ffc44d";
  for (let i = -32; i < 160; i += 32) {
    x.beginPath();
    x.moveTo(i, 32); x.lineTo(i + 16, 32); x.lineTo(i + 32, 0); x.lineTo(i + 16, 0);
    x.closePath(); x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

function makePMarkerTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const x = c.getContext("2d");
  x.clearRect(0, 0, 128, 128);
  x.strokeStyle = "rgba(94, 242, 255, 0.55)";
  x.lineWidth = 6;
  x.strokeRect(12, 12, 104, 104);
  x.fillStyle = "rgba(94, 242, 255, 0.85)";
  x.font = "900 82px Orbitron, 'Segoe UI', sans-serif";
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillText("P", 64, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const TEX = {
  shadow: makeGlowTexture("rgba(0,0,0,0.6)", "rgba(0,0,0,0.38)"),
  underglow: makeGlowTexture("rgba(94,242,255,0.55)", "rgba(94,242,255,0.16)"),
  headpool: makeGlowTexture("rgba(255,244,214,0.5)", "rgba(255,244,214,0.1)"),
  stripes: makeStripeTexture(),
  pmark: makePMarkerTexture(),
};

const M = {
  ground: gfx.mats.ground,
  road: gfx.mats.road,
  lot: gfx.mats.lot,
  dash: new THREE.MeshBasicMaterial({ color: 0xc5cde8 }),
  edgeCyan: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 1.85, 2.25) }),
  edgePurple: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 0.55, 2.35) }),
  bay: new THREE.MeshBasicMaterial({ color: 0xb0bedf }),
  building: gfx.mats.bldgVariants[0],
  trimCyan: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 1.9, 2.35) }),
  trimPurple: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.35, 0.55, 2.45) }),
  barrier: new THREE.MeshStandardMaterial({ map: TEX.stripes, roughness: 0.72 }),
  glass: gfx.mats.carGlass,
  rubber: gfx.mats.tyre,
  hub: gfx.mats.alloy,
  darkTrim: gfx.mats.carDarkTrim,
  head: new THREE.MeshBasicMaterial({ color: 0xfff3d6 }),
  tail: new THREE.MeshBasicMaterial({ color: 0x9c1226 }),
  interior: new THREE.MeshStandardMaterial({ color: 0x0e0e1c, roughness: 0.8 }),
  ceiling: new THREE.MeshStandardMaterial({ color: 0x22223a, roughness: 0.9 }),
  interiorTrim: new THREE.MeshStandardMaterial({ color: 0x1c1c30, roughness: 0.55, metalness: 0.25 }),
  wheelRim: new THREE.MeshStandardMaterial({ color: 0x8b92c4, emissive: 0x232850, roughness: 0.45, metalness: 0.4 }),
  glowPlane: new THREE.MeshBasicMaterial({ color: 0x5ef2ff, transparent: true, opacity: 0.16, depthWrite: false }),
  lineCyan: new THREE.LineBasicMaterial({ color: 0x3ec8e8, transparent: true, opacity: 0.55 }),
  linePurple: new THREE.LineBasicMaterial({ color: 0xa855f7 }),
  shadowPlane: new THREE.MeshBasicMaterial({ map: TEX.shadow, transparent: true, depthWrite: false }),
  underglow: new THREE.MeshBasicMaterial({ map: TEX.underglow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  headpool: new THREE.MeshBasicMaterial({ map: TEX.headpool, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  pmark: new THREE.MeshBasicMaterial({ map: TEX.pmark, transparent: true, depthWrite: false }),
  targetLine: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 2.0, 2.4) }),
  targetFill: new THREE.MeshBasicMaterial({ color: 0x5ef2ff, transparent: true, opacity: 0.18, depthWrite: false }),
};

// ---------- Geometry helpers ----------
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_PLANE = new THREE.PlaneGeometry(1, 1);

function box(parent, w, h, d, x, y, z, mat, rotX) {
  const m = new THREE.Mesh(UNIT_BOX, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  if (rotX) m.rotation.x = rotX;
  parent.add(m);
  return m;
}

function groundRect(parent, cx, cz, w, d, y, mat) {
  const m = new THREE.Mesh(UNIT_PLANE, mat);
  m.rotation.x = -Math.PI / 2;
  m.scale.set(w, d, 1);
  m.position.set(cx, y, cz);
  m.userData.isGround = true;
  parent.add(m);
  return m;
}

const bodyMats = new Map();
function bodyMat(hex) {
  let m = bodyMats.get(hex);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color: hex,
      roughness: 0.24,
      metalness: 0.52,
      envMapIntensity: 1.55,
    });
    bodyMats.set(hex, m);
  }
  return m;
}

// ---------- Car mesh ----------
const PARKED_TYRE_GEO = new THREE.CylinderGeometry(0.31, 0.31, 0.22, 8);
PARKED_TYRE_GEO.rotateZ(Math.PI / 2);
const PARKED_HUB_GEO = new THREE.CylinderGeometry(0.18, 0.18, 0.23, 8);
PARKED_HUB_GEO.rotateZ(Math.PI / 2);
const PARKED_GLASS_MAT = new THREE.MeshStandardMaterial({ color: 0x0a101c, roughness: 0.12, metalness: 0.65 });

function makeParkedCarMesh(colorHex) {
  const g = new THREE.Group(), bm = bodyMat(colorHex);
  const put = (w, h, d, x, y, z, mat, cast = false) => {
    const m = new THREE.Mesh(UNIT_BOX, mat);
    m.scale.set(w, h, d); m.position.set(x, y, z);
    if (cast) m.userData.castShadow = true;
    g.add(m); return m;
  };
  put(1.82, 0.56, 4.16, 0, 0.50, 0, bm, true);
  put(1.56, 0.46, 2.08, 0, 0.99, -0.14, bm);
  put(1.59, 0.38, 1.98, 0, 0.99, -0.14, PARKED_GLASS_MAT);
  put(1.74, 0.16, 0.12, 0, 0.34, 2.06, M.darkTrim);
  put(1.74, 0.16, 0.12, 0, 0.34, -2.06, M.darkTrim);
  for (const sx of [-0.62, 0.62]) {
    put(0.34, 0.13, 0.04, sx, 0.58, 2.08, M.head);
    put(0.36, 0.14, 0.04, sx, 0.62, -2.08, M.tail);
  }
  for (const sx of [-0.82, 0.82]) for (const sz of [1.35, -1.35]) {
    const t = new THREE.Mesh(PARKED_TYRE_GEO, M.rubber); t.position.set(sx, 0.31, sz); g.add(t);
    const h = new THREE.Mesh(PARKED_HUB_GEO, M.hub); h.position.set(sx, 0.31, sz); g.add(h);
  }
  return { group: g };
}

function makeCarMesh(colorHex, isPlayer) {
  return buildRoundedCarMesh({
    colorHex,
    isPlayer,
    bodyMatFn: bodyMat,
    M,
    gfx,
    dashTex,
  });
}

// ---------- High-DPI Gauge cluster drawing (1024 x 448, shared by dashboard and HUD) ----------
const dashCanvas = document.createElement("canvas");
dashCanvas.width = 1024;
dashCanvas.height = 448;
gaugesEl.width = 1024;
gaugesEl.height = 448;
const dashCtx = dashCanvas.getContext("2d");
const dashTex = new THREE.CanvasTexture(dashCanvas);
dashTex.colorSpace = THREE.SRGBColorSpace;
dashTex.anisotropy = 8;

const GAUGE_A0 = Math.PI * 0.75;
const GAUGE_SWEEP = Math.PI * 1.5;
const gaugeFont = (px, weight) => `${weight} ${px}px Orbitron, "Segoe UI", sans-serif`;

function drawDial(g, o) {
  const { cx, cy, r, max, major, minor, value, unit, accent, fmt, redFrom, digital } = o;

  // Recessed dial face
  const faceGrad = g.createRadialGradient(cx, cy - 12, 8, cx, cy, r + 6);
  faceGrad.addColorStop(0, "rgba(22, 26, 52, 0.92)");
  faceGrad.addColorStop(0.75, "rgba(10, 12, 26, 0.96)");
  faceGrad.addColorStop(1, "rgba(5, 6, 15, 0.98)");
  g.fillStyle = faceGrad;
  g.beginPath();
  g.arc(cx, cy, r + 4, 0, Math.PI * 2);
  g.fill();

  // Outer track
  g.lineCap = "butt";
  g.lineWidth = 10;
  g.strokeStyle = "rgba(255, 255, 255, 0.10)";
  g.beginPath();
  g.arc(cx, cy, r, GAUGE_A0, GAUGE_A0 + GAUGE_SWEEP);
  g.stroke();

  // Illuminated active progress arc
  const t = Math.max(0, Math.min(1.012, value / max));
  if (t > 0.004) {
    g.strokeStyle = redFrom != null && value >= redFrom ? "#ff4d6d" : accent;
    g.save();
    g.globalAlpha = 0.48;
    g.beginPath();
    g.arc(cx, cy, r, GAUGE_A0, GAUGE_A0 + GAUGE_SWEEP * Math.min(1, t));
    g.stroke();
    g.restore();
  }

  if (redFrom != null) {
    g.strokeStyle = "rgba(255, 77, 109, 0.88)";
    g.beginPath();
    g.arc(cx, cy, r, GAUGE_A0 + GAUGE_SWEEP * (redFrom / max), GAUGE_A0 + GAUGE_SWEEP);
    g.stroke();
  }

  for (let v = 0; v <= max + 1e-6; v += minor) {
    const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
    const a = GAUGE_A0 + GAUGE_SWEEP * (v / max);
    const ca = Math.cos(a), sa = Math.sin(a);
    const r1 = r - 8, r2 = r - (isMajor ? 22 : 15);
    const isRed = redFrom != null && v >= redFrom - 1e-4;
    g.strokeStyle = isRed
      ? "rgba(255, 110, 136, 0.95)"
      : isMajor ? "rgba(242, 245, 255, 0.96)" : "rgba(205, 212, 236, 0.42)";
    g.lineWidth = isMajor ? 3 : 1.5;
    g.beginPath();
    g.moveTo(cx + ca * r1, cy + sa * r1);
    g.lineTo(cx + ca * r2, cy + sa * r2);
    g.stroke();
    if (isMajor) {
      g.fillStyle = isRed ? "#ff8fa3" : "#f4f6ff";
      g.font = gaugeFont(15, 700);
      g.fillText(fmt(v), cx + ca * (r - 36), cy + sa * (r - 36));
    }
  }

  // Digital readout window in open lower arc
  g.fillStyle = "rgba(6, 8, 18, 0.85)";
  g.strokeStyle = "rgba(255, 255, 255, 0.14)";
  g.lineWidth = 1.2;
  g.beginPath();
  g.roundRect(cx - 42, cy + 32, 84, 34, 8);
  g.fill();
  g.stroke();

  g.fillStyle = "#ffffff";
  g.font = gaugeFont(25, 900);
  g.fillText(digital != null ? digital : String(Math.round(value)), cx, cy + 50);
  g.fillStyle = accent;
  g.font = gaugeFont(10.5, 700);
  g.fillText(unit.toUpperCase(), cx, cy + 75);

  // Glowing needle drawn over dial face
  const a = GAUGE_A0 + GAUGE_SWEEP * t;
  const ca = Math.cos(a), sa = Math.sin(a);
  g.save();
  g.shadowColor = "#ff3b5c";
  // shadowBlur skipped for smooth 60fps Canvas 2D rendering
  g.strokeStyle = "#ff4d6d";
  g.lineWidth = 4.2;
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(cx - ca * 14, cy - sa * 14);
  g.lineTo(cx + ca * (r - 12), cy + sa * (r - 12));
  g.stroke();
  g.strokeStyle = "#ffd6de";
  g.lineWidth = 1.6;
  g.beginPath();
  g.moveTo(cx, cy);
  g.lineTo(cx + ca * (r - 13), cy + sa * (r - 13));
  g.stroke();
  g.restore();

  g.fillStyle = "#17192c";
  g.beginPath();
  g.arc(cx, cy, 10, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = accent;
  g.lineWidth = 2.4;
  g.beginPath();
  g.arc(cx, cy, 10, 0, Math.PI * 2);
  g.stroke();
}

function drawGauges(g, d) {
  g.clearRect(0, 0, 1024, 448);
  g.save();
  g.scale(2, 2);
  g.textAlign = "center";
  g.textBaseline = "middle";

  const panelGrad = g.createLinearGradient(0, 0, 0, 224);
  panelGrad.addColorStop(0, "rgba(14, 16, 34, 0.95)");
  panelGrad.addColorStop(1, "rgba(6, 7, 16, 0.96)");
  g.fillStyle = panelGrad;
  g.beginPath();
  g.roundRect(3, 3, 506, 218, 28);
  g.fill();
  g.lineWidth = 2.5;
  g.strokeStyle = "rgba(94, 242, 255, 0.48)";
  g.beginPath();
  g.roundRect(3, 3, 506, 218, 28);
  g.stroke();

  drawDial(g, {
    cx: 120, cy: 114, r: 86, max: 160, major: 20, minor: 10,
    value: d.speed, digital: String(Math.round(d.speed)), unit: "km/h",
    accent: "#5ef2ff", fmt: (v) => String(v),
  });
  const vSpec = getVehicle(d.vehicleId);
  const shiftOn = d.rpm >= (vSpec.vtec ? vSpec.redline - 500 : vSpec.redline - 300);
  drawDial(g, {
    cx: 392, cy: 114, r: 86, max: vSpec.dialMax, major: 1000, minor: 500,
    value: d.rpm, digital: String(Math.round(d.rpm / 10) * 10), unit: vSpec.fuel === "diesel" ? "rpm · DSL" : "rpm",
    accent: shiftOn ? "#ffaa33" : "#b388ff", redFrom: vSpec.redline, fmt: (v) => String(v / 1000),
  });
  // Civic amber VTEC / universal shift lamp above gear box
  if (shiftOn) {
    g.fillStyle = "rgba(255, 170, 51, 0.22)";
    g.beginPath(); g.roundRect(228, 30, 56, 12, 6); g.fill();
    g.fillStyle = "#ffaa33"; g.font = gaugeFont(8.5, 900);
    g.fillText(vSpec.vtec ? "VTEC" : "SHIFT", 256, 36);
  }

  // Central gear display card
  g.fillStyle = "rgba(16, 20, 42, 0.9)";
  g.strokeStyle = "rgba(94, 242, 255, 0.3)";
  g.lineWidth = 1.6;
  g.beginPath();
  g.roundRect(220, 42, 72, 92, 14);
  g.fill();
  g.stroke();

  g.fillStyle = "#5ef2ff";
  g.font = gaugeFont(10.5, 700);
  g.fillText("GEAR", 256, 55);
  g.fillStyle = "#ffffff";
  g.font = gaugeFont(58, 900);
  g.fillText(d.gear, 256, 98);

  // Transmission mode pill (AUTO / CVT / MANUAL)
  const tm = d.trans || (d.auto ? "auto" : "manual");
  g.fillStyle = tm === "cvt" ? "rgba(94, 242, 255, 0.16)" : tm === "auto" ? "rgba(125, 255, 178, 0.14)" : "rgba(255, 209, 102, 0.16)";
  g.beginPath();
  g.roundRect(220, 142, 72, 22, 11);
  g.fill();
  g.fillStyle = tm === "cvt" ? "#5ef2ff" : tm === "auto" ? "#7dffb2" : "#ffd166";
  g.font = gaugeFont(12, 700);
  g.fillText(tm === "cvt" ? "CVT" : tm === "auto" ? "AUTO" : "MANUAL", 256, 153);

  // Pedal bars (brake left, throttle right)
  const brk = Math.min(1, d.brake || 0);
  const thr = Math.min(1, d.gas || 0);
  g.fillStyle = "rgba(255,255,255,0.08)";
  g.fillRect(212, 54, 4, 76);
  g.fillRect(296, 54, 4, 76);
  g.fillStyle = "#ff4d6d";
  g.fillRect(212, 54 + 76 * (1 - brk), 4, 76 * brk);
  g.fillStyle = "#7dffb2";
  g.fillRect(296, 54 + 76 * (1 - thr), 4, 76 * thr);

  const lamp = (text, x, y, on, color, size) => {
    g.save();
    // shadowBlur skipped for performance
    g.fillStyle = on ? color : "rgba(154, 160, 184, 0.22)";
    g.font = gaugeFont(size, 900);
    g.fillText(text, x, y);
    g.restore();
  };
  lamp("◀", 224, 24, d.left, "#7dffb2", 21);
  lamp("☀", 256, 24, true, "#5ef2ff", 15);
  lamp("▶", 288, 24, d.right, "#7dffb2", 21);
  lamp("(P)", 224, 188, d.park, "#ff4d6d", 14);
  lamp("TC", 258, 188, d.slip, "#ffd166", 14);
  lamp("⚠", 290, 188, d.hit, "#ff8a4c", 17);
  g.restore();
}

const player = makeCarMesh(0x5ef2ff, true);
scene.add(player.group);
const cockpit = makeCockpit(player, M, box, player.eye);

// First-person seat height (cm) and field of view offset, saved on this device.
const view = { seat: 0, fov: 0, mouse: false, sens: 100 };
let mouseAxis = 0;
window.addEventListener("pointermove", (e) => {
  if (e.pointerType !== "mouse" || e.buttons) return; // dragging still looks around
  const r = canvas.getBoundingClientRect();
  const x = Math.max(-1, Math.min(1, (e.clientX - r.left - r.width / 2) / (r.width * 0.35)));
  mouseAxis = Math.abs(x) < 0.06 ? 0 : Math.max(-1, Math.min(1, x * view.sens / 100));
});
window.addEventListener("blur", () => { mouseAxis = 0; });
try { Object.assign(view, JSON.parse(localStorage.getItem("neondrift_view")) || {}); } catch (e) { /* ignore */ }
document.addEventListener("input", (e) => {
  if (e.target.hasAttribute("data-tod-scrub")) {
    timeOfDay = Math.max(0, Math.min(1, Number(e.target.value) / 100));
    try { localStorage.setItem("neondrift_tod", String(timeOfDay)); } catch (err) { /* ignore */ }
    applyTimeOfDay();
    const valEl = panel.querySelector('[data-action="tod"] .setting-val');
    if (valEl) valEl.textContent = `${TOD_PRESETS[nearestPresetIdx(timeOfDay)].name} (${formatTodClock(timeOfDay)})`;
    return;
  }
  if (e.target.hasAttribute("data-gfx-dist")) {
    gfxQuality = "custom";
    gfxCustom.dist = Math.max(150, Math.min(400, Number(e.target.value)));
    saveGfxSettings();
    const t = curTier();
    camera.far = t.far; camera.updateProjectionMatrix();
    scene.fog.density = t.fog;
    const dVal = panel.querySelector("[data-gfx-dist-val]");
    if (dVal) dVal.textContent = `${gfxCustom.dist} m`;
    const gVal = panel.querySelector('[data-action="gfx"] .setting-val');
    if (gVal) gVal.textContent = t.label;
    markPauseDirty();
    return;
  }
  if (e.target.hasAttribute("data-tilt-sens")) {
    tilt.sens = Math.max(0.5, Math.min(2, Number(e.target.value) / 100));
    saveTiltSettings();
    const el = panel.querySelector("[data-tilt-sens-val]");
    if (el) el.textContent = `${Math.round(tilt.sens * 100)}%`;
    markPauseDirty();
    return;
  }
  if (e.target.hasAttribute("data-tilt-dead")) {
    tilt.dead = Math.max(0, Math.min(8, Number(e.target.value)));
    saveTiltSettings();
    const el = panel.querySelector("[data-tilt-dead-val]");
    if (el) el.textContent = `${tilt.dead}°`;
    markPauseDirty();
    return;
  }
  const key = e.target.dataset && e.target.dataset.view;
  if (!key) return;
  view[key] = key === "mouse" ? e.target.checked : Number(e.target.value);
  try { localStorage.setItem("neondrift_view", JSON.stringify(view)); } catch (err) { /* ignore */ }
  markPauseDirty();
});

// Suspension: the body rides on damped springs while the wheels stay on the road.
const sprung = new THREE.Group();
const wheelSet = new Set(player.wheelRollers.map((r) => r.parent));
for (const o of [...player.group.children]) {
  if (!wheelSet.has(o) && !(o.isMesh && o.geometry.type === "PlaneGeometry")) sprung.add(o);
}
player.group.add(sprung);

// Wrap default Civic EG6 body parts so switching vehicles swaps real 3D silhouettes (Hatch, Sedan, MPV, Pickup).
const civicBodyParts = [...sprung.children].filter((o) => o !== player.interior && !player.headLights.includes(o));
const variantMats = {
  vios: bodyMat(getVehicle("vios").defaultColor),
  innova: bodyMat(getVehicle("innova").defaultColor),
  hilux: bodyMat(getVehicle("hilux").defaultColor),
};
const variantGroups = {
  vios: buildVehicleVariant("vios", variantMats.vios, gfx.mats),
  innova: buildVehicleVariant("innova", variantMats.innova, gfx.mats),
  hilux: buildVehicleVariant("hilux", variantMats.hilux, gfx.mats),
};
for (const vg of Object.values(variantGroups)) { vg.visible = false; sprung.add(vg); }
// Head and taillight bloom rides on the sprung body, so it follows the suspension.
const playerGlow = makeCarGlow(sprung);
const spring = () => ({ x: 0, v: 0 });
const wheelRest = new Map([...wheelSet].map((w) => [w, w.position.y]));
let droop = 0;
const sus = {
  pitch: spring(), roll: spring(), heave: spring(), t: 0, v: 0, h: 0, grade: 0, wasAir: false,
  bumpPitch: 0, bumpRoll: 0, bumpLift: 0,
  startY: 0, startRx: 0, startRz: 0,
  wheelBump: { FL: spring(), FR: spring(), RL: spring(), RR: spring() },
};
const START_VIB_SCALE = { civic: 0.35, vios: 0.50, innova: 0.80, hilux: 1.00 };
function stepSpring(s, target, dt, k = 110, damp = 8) {
  s.v += (k * (target - s.x) - damp * s.v) * dt;
  s.x += s.v * dt;
}
function updateSuspension() {
  const dt = Math.min(0.05, clockT - sus.t);
  if (dt <= 0) return; // paused
  const vs = getVehicle(car.vehicleId).sus;
  const clip = (n) => Math.max(-11, Math.min(11, n));
  const accel = clip((car.v - sus.v) / dt);
  const side = clip(car.v * Math.atan2(Math.sin(car.h - sus.h), Math.cos(car.h - sus.h)) / dt);
  // Crests, dips, weighted landings and collisions bounce the body.
  const isAir = !!car.air;
  if (sus.wasAir && !isAir) {
    const thump = Math.min(2.2, 0.7 + Math.abs(car.v) * 0.04);
    sus.heave.v -= thump;
    game.shake = Math.max(game.shake, Math.min(0.55, thump * 0.22));
  }
  if (!isAir) sus.heave.v += Math.max(-0.55, Math.min(0.55, -((car.grade || 0) - sus.grade) * car.v * (vs.k < 90 ? 0.8 : 0.6)));
  if (game.shake > 0.3) sus.heave.v += (Math.random() - 0.5) * game.shake * 0.25;
  Object.assign(sus, { t: clockT, v: car.v, h: car.h, grade: car.grade || 0, wasAir: isAir });
  for (let left = dt; left > 0; left -= 1 / 120) {
    const step = Math.min(left, 1 / 120);
    stepSpring(sus.pitch, -accel * vs.pitchMul, step, vs.k, vs.damp); // dive/squat tuned per vehicle weight
    stepSpring(sus.roll, side * vs.rollMul, step, vs.k, vs.damp);     // body roll tuned per vehicle height
    stepSpring(sus.heave, isAir ? 0.08 : 0, step, vs.k, vs.damp);
  }
  const lim = (v) => Math.max(-0.095, Math.min(0.095, v));
  // Rough ground: body & suspension react at low speed (<20 km/h), fade smoothly 20..60 km/h, steady >60 km/h (no camera shake)
  let targetBP = 0, targetBR = 0, targetBL = 0;
  let wFL = 0, wFR = 0, wRL = 0, wRR = 0;
  if (world.kind === "roam" && !isAir) {
    const spec = getVehicle(car.vehicleId);
    const fx = Math.sin(car.h), fz = Math.cos(car.h);
    const at = (f, l) => feelAt(world, car.x + fx * f + fz * l, car.z + fz * f - fx * l); // height above smooth ground
    const fl = at(1.35, 0.8), fr = at(1.35, -0.8), rl = at(-1.35, 0.8), rr = at(-1.35, -0.8);
    const avgRough = (fl + fr + rl + rr) * 0.25;
    const kmh = Math.abs(car.v) * 3.6;
    const s01 = Math.max(0, Math.min(1, (kmh - 20) / 40));
    const speedFade = 1 - s01 * s01 * (3 - 2 * s01);
    const massScale = Math.sqrt(1100 / Math.max(800, spec.weightKg));
    const soft = Math.min(1.25, (100 / vs.k) * massScale) * speedFade;
    // Body rides on the terrain (so it never sinks into mud) while pitch/roll/bounce fade with speed
    targetBL = avgRough;
    targetBP = ((rl + rr - fl - fr) / 2 / 2.7) * soft;
    targetBR = ((fl + rl - fr - rr) / 2 / 1.6) * soft;
    // Each wheel tracks its own bump height at all speeds with suspension travel limits
    const bodyNow = sus.bumpLift;
    wFL = Math.max(bodyNow - 0.10, Math.min(bodyNow + 0.11, fl));
    wFR = Math.max(bodyNow - 0.10, Math.min(bodyNow + 0.11, fr));
    wRL = Math.max(bodyNow - 0.10, Math.min(bodyNow + 0.11, rl));
    wRR = Math.max(bodyNow - 0.10, Math.min(bodyNow + 0.11, rr));
  }
  for (let left = dt; left > 0; left -= 1 / 120) {
    const step = Math.min(left, 1 / 120);
    stepSpring(sus.wheelBump.FL, wFL, step, 900, 30);
    stepSpring(sus.wheelBump.FR, wFR, step, 900, 30);
    stepSpring(sus.wheelBump.RL, wRL, step, 900, 30);
    stepSpring(sus.wheelBump.RR, wRR, step, 900, 30);
  }
  const bumpEase = 1 - Math.exp(-dt * 10);
  sus.bumpPitch += (targetBP - sus.bumpPitch) * bumpEase;
  sus.bumpRoll += (targetBR - sus.bumpRoll) * bumpEase;
  // Slow: the body follows every bump. Fast: its weight averages them out and it stays level
  const kmhNow = Math.abs(car.v) * 3.6, follow = Math.max(0, Math.min(1, (60 - kmhNow) / 40));
  sus.bumpLift += (targetBL - sus.bumpLift) * (1 - Math.exp(-dt * (0.8 + 7.2 * follow)));
  sprung.rotation.set(lim(sus.pitch.x) + sus.bumpPitch, 0, lim(sus.roll.x) + sus.bumpRoll);
  sprung.position.y = vs.rideH + Math.max(-0.14, Math.min(0.45, sus.heave.x + sus.bumpLift));
  const lug = car.lugShake || 0; // engine lugging rocks the body
  sprung.position.y += Math.sin(clockT * 55) * 0.012 * lug;
  sprung.rotation.z += Math.sin(clockT * 47) * 0.01 * lug;
  // Engine start vibration: cranking (small uneven shake) then catch flare (stronger jolt fading to idle); zero on shutoff
  let svY = 0, svRx = 0, svRz = 0;
  if (state === "playing" && car.engineOn !== false && !car.stalled) {
    const sc = START_VIB_SCALE[car.vehicleId] ?? 0.5;
    if ((car.cranking || 0) > 0) {
      const odd = Math.sin(clockT * 52) * 0.6 + Math.sin(clockT * 83 + 1.1) * 0.4;
      svY = odd * 0.0022 * sc;
      svRz = odd * 0.0030 * sc;
      svRx = Math.cos(clockT * 67) * 0.0012 * sc;
    } else if ((car.flareTimer || 0) > 0) {
      const f = Math.min(1, car.flareTimer / 0.38);
      const env = f * f;
      const jolt = Math.sin((1 - f) * Math.PI * 2.4) * 0.65 + 0.55;
      svY = jolt * env * 0.0055 * sc;
      svRz = jolt * env * 0.0080 * sc;
      svRx = -env * 0.0030 * sc;
    }
  }
  sus.startY = svY; sus.startRx = svRx; sus.startRz = svRz;
  sprung.position.y += svY;
  sprung.rotation.x += svRx;
  sprung.rotation.z += svRz;
  // Wheels hang down in the air and bounce with spring-damper rebound over rough ground.
  droop += ((car.air ? 0.1 : 0) - droop) * (1 - Math.exp(-dt * (car.air ? 7 : 25)));
  wheelRest.forEach((y, w) => {
    const wb = w.position.z > 0 ? (w.position.x > 0 ? sus.wheelBump.FL.x : sus.wheelBump.FR.x) : (w.position.x > 0 ? sus.wheelBump.RL.x : sus.wheelBump.RR.x);
    w.position.y = y - droop + Math.max(-0.08, Math.min(0.36, wb));
  });
}

// Turn signals (Z / X), first-person look (drag, B) and chase free view (drag to orbit, wheel/pinch to zoom)
let signal = 0, signalArmed = false;
const look = { yaw: 0, pitch: 0, back: false, id: null, x: 0, y: 0 };
const ORBIT_HOME = { pitch: 0.29, dist: 5.0 };
const orbit = { yaw: 0, pitch: ORBIT_HOME.pitch, dist: ORBIT_HOME.dist, back: 0 };
const chasePointers = new Map();
const clampNum = (v, a, b) => Math.max(a, Math.min(b, v));
function resetOrbit() {
  orbit.yaw = 0;
  orbit.pitch = ORBIT_HOME.pitch;
  orbit.dist = ORBIT_HOME.dist;
  orbit.back = 0;
  chasePointers.clear();
}
function setSignal(s) { signal = signal === s ? 0 : s; signalArmed = false; }
canvas.style.touchAction = "none";
canvas.addEventListener("pointerdown", (e) => {
  if (state !== "playing") return;
  if (camMode === "fp") {
    if (look.id !== null) return;
    look.id = e.pointerId; look.x = e.clientX; look.y = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  } else if (camMode === "chase") {
    e.preventDefault();
    chasePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    orbit.back = 0;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }
});
canvas.addEventListener("pointermove", (e) => {
  if (camMode === "fp") {
    if (e.pointerId !== look.id) return;
    look.yaw = Math.max(-2.2, Math.min(2.2, look.yaw - (e.clientX - look.x) * 0.006));
    look.pitch = Math.max(-0.75, Math.min(0.45, look.pitch - (e.clientY - look.y) * 0.005));
    look.x = e.clientX; look.y = e.clientY;
    return;
  }
  const p = chasePointers.get(e.pointerId);
  if (!p) return;
  if (chasePointers.size === 1) {
    // One finger or mouse: orbit 360 degrees around the car.
    orbit.yaw -= (e.clientX - p.x) * 0.008;
    orbit.pitch = clampNum(orbit.pitch + (e.clientY - p.y) * 0.005, -0.06, 1.05);
  } else {
    // Two fingers: pinch to zoom.
    let other = null;
    for (const [id, q] of chasePointers) if (id !== e.pointerId) { other = q; break; }
    if (other) {
      const before = Math.hypot(p.x - other.x, p.y - other.y);
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (before > 8 && after > 8) orbit.dist = clampNum(orbit.dist * (before / after), 4, 16);
    }
  }
  p.x = e.clientX; p.y = e.clientY;
  orbit.back = 0;
});
for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) {
  canvas.addEventListener(ev, (e) => {
    if (e.pointerId === look.id) look.id = null;
    chasePointers.delete(e.pointerId);
  });
}
canvas.addEventListener("wheel", (e) => {
  if (camMode !== "chase" || state !== "playing") return;
  e.preventDefault();
  orbit.dist = clampNum(orbit.dist * Math.exp(e.deltaY * 0.0012), 4, 16);
  orbit.back = 0;
}, { passive: false });

// ---------- Graphics quality ----------
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
sun.shadow.mapSize.set(isTouch ? 512 : 1024, isTouch ? 512 : 1024);
Object.assign(sun.shadow.camera, isTouch ? { left: -24, right: 24, top: 24, bottom: -24, near: 12, far: 110 } : { left: -32, right: 32, top: 32, bottom: -32, near: 12, far: 130 });
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.025;
sun.shadow.radius = 2.4;
scene.add(sun.target);

const haloMats = [0x5ef2ff, 0xb388ff].map((color) => new THREE.MeshBasicMaterial({
  color, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
}));
const GFX_TIERS = {
  low:    { id: "low",    label: "Low",    short: "LO", shadows: false, shadowSize: 0,    far: 220, cull: 175, trafficFar: 110, fog: 0.0062, spot: false, reflector: false, env: false, worldEnv: false, roadSpec: 0,    skyHalo: 0.25, stars: 0.60, lambertWorld: true,  blobTraffic: true,  highCockpit: false, detailScale: 0.25 },
  medium: { id: "medium", label: "Medium", short: "MD", shadows: true,  shadowSize: isTouch ? 768 : 1024,  far: 275, cull: 200, trafficFar: 120, fog: 0.0052, spot: true,  reflector: false, env: true,  worldEnv: false, roadSpec: 0.55, skyHalo: 0.65, stars: 0.85, lambertWorld: false, blobTraffic: false, highCockpit: true,  detailScale: 0.60 },
  high:   { id: "high",   label: "High",   short: "HI", shadows: true,  shadowSize: isTouch ? 1024 : 2048, far: 360, cull: 250, trafficFar: 150, fog: 0.0044, spot: true,  reflector: true,  env: true,  worldEnv: true,  roadSpec: 1.00, skyHalo: 1.00, stars: 1.00, lambertWorld: false, blobTraffic: false, highCockpit: true,  detailScale: 1.00 },
};
let gfxQuality = isTouch ? "low" : "medium";
const gfxCustom = { dist: 220, lod: "low", shadowSize: 0, reflector: false, env: false, highCockpit: false };
const _customTier = { ...GFX_TIERS.low, id: "custom", label: "Custom", short: "CU" };
function syncCustomFromPreset(id) {
  const t = GFX_TIERS[id] || GFX_TIERS.low;
  gfxCustom.dist = t.far;
  gfxCustom.lod = t.id;
  gfxCustom.shadowSize = t.shadowSize;
  gfxCustom.reflector = t.reflector;
  gfxCustom.env = t.env;
  gfxCustom.highCockpit = t.highCockpit;
}
function saveGfxSettings() {
  try {
    localStorage.setItem("neondrift_gfx", gfxQuality);
    localStorage.setItem("neondrift_gfx_custom", JSON.stringify(gfxCustom));
  } catch (e) { /* ignore */ }
}
const autoScale = makeAutoScale(() => resize());
try {
  const saved = localStorage.getItem("neondrift_gfx");
  if (saved === "low" || saved === "medium" || saved === "high" || saved === "custom") gfxQuality = saved;
  syncCustomFromPreset(gfxQuality === "custom" ? (isTouch ? "low" : "medium") : gfxQuality);
  const savedCustom = JSON.parse(localStorage.getItem("neondrift_gfx_custom") || "null");
  if (savedCustom && typeof savedCustom === "object") {
    if (Number.isFinite(savedCustom.dist)) gfxCustom.dist = Math.max(150, Math.min(400, savedCustom.dist));
    if (savedCustom.lod === "low" || savedCustom.lod === "medium" || savedCustom.lod === "high") gfxCustom.lod = savedCustom.lod;
    if ([0, 512, 768, 1024, 2048].includes(savedCustom.shadowSize)) gfxCustom.shadowSize = savedCustom.shadowSize;
    if (typeof savedCustom.reflector === "boolean") gfxCustom.reflector = savedCustom.reflector;
    if (typeof savedCustom.env === "boolean") gfxCustom.env = savedCustom.env;
    if (typeof savedCustom.highCockpit === "boolean") gfxCustom.highCockpit = savedCustom.highCockpit;
  }
} catch (e) { /* ignore */ }
const curTier = () => {
  if (gfxQuality !== "custom") return GFX_TIERS[gfxQuality] || GFX_TIERS.medium;
  const base = GFX_TIERS[gfxCustom.lod] || GFX_TIERS.low;
  const d = gfxCustom.dist;
  Object.assign(_customTier, base, {
    id: "custom",
    label: "Custom",
    short: "CU",
    far: d,
    cull: Math.round(d * 0.72),
    trafficFar: Math.round(d * 0.44),
    fog: Math.max(0.0038, Math.min(0.0082, 1.36 / d)),
    shadows: gfxCustom.shadowSize > 0,
    shadowSize: gfxCustom.shadowSize,
    reflector: gfxCustom.reflector,
    env: gfxCustom.env,
    worldEnv: gfxCustom.env && gfxCustom.lod === "high",
    roadSpec: gfxCustom.env ? (gfxCustom.lod === "low" ? 0.35 : gfxCustom.lod === "medium" ? 0.55 : 1.0) : 0,
    highCockpit: gfxCustom.highCockpit,
  });
  return _customTier;
};
let prevShadowSize = -1;
const lambertCache = new Map();
function getLambertFor(stdMat) {
  if (lambertCache.has(stdMat)) return lambertCache.get(stdMat);
  const lm = new THREE.MeshLambertMaterial({
    color: stdMat.color,
    map: stdMat.map,
    emissive: stdMat.emissive,
    emissiveMap: stdMat.emissiveMap,
    emissiveIntensity: stdMat.emissiveIntensity,
    transparent: stdMat.transparent,
    opacity: stdMat.opacity,
    side: stdMat.side,
  });
  lambertCache.set(stdMat, lm);
  return lm;
}

const TOD_PRESETS = [
  { id: "night", label: "NGT", name: "Night", t: 0.00, zenith: 0x010104, mid: 0x02040c, horizon: 0x040612, bg: 0x040612, fog: 0x040612, hemiSky: 0x263560, hemiGnd: 0x06050d, hemiI: 0.14, sunCol: 0x7c96e6, sunI: 0.22, sunOff: [32, 58, 22], sunSize: 0.0012, stars: 1.0, exp: 0.88, glow: 1.0, isSun: false },
  { id: "dawn",  label: "DWN", name: "Dawn",  t: 0.25, zenith: 0x1b2754, mid: 0x704568, horizon: 0xd97d6c, bg: 0xd97d6c, fog: 0xd97d6c, hemiSky: 0xffb38a, hemiGnd: 0x34233d, hemiI: 1.32, sunCol: 0xffc088, sunI: 1.85, sunOff: [-56, 22, 18], sunSize: 0.0018, stars: 0.2, exp: 1.08, glow: 0.45, isSun: true },
  { id: "day",   label: "DAY", name: "Day",   t: 0.50, zenith: 0x2f6ec4, mid: 0x67a3e0, horizon: 0xa2c3e6, bg: 0xa2c3e6, fog: 0xa2c3e6, hemiSky: 0xf0f7ff, hemiGnd: 0x626b80, hemiI: 1.65, sunCol: 0xfff6e5, sunI: 2.35, sunOff: [28, 72, 24], sunSize: 0.0015, stars: 0.0, exp: 0.96, glow: 0.0, isSun: true },
  { id: "dusk",  label: "DSK", name: "Dusk",  t: 0.75, zenith: 0x161233, mid: 0x5c2b56, horizon: 0xb85b5c, bg: 0xb85b5c, fog: 0xb85b5c, hemiSky: 0xffa07a, hemiGnd: 0x2d1c3d, hemiI: 1.35, sunCol: 0xffb36b, sunI: 2.20, sunOff: [58, 24, 18], sunSize: 0.0020, stars: 0.35, exp: 1.12, glow: 0.65, isSun: true },
];
let timeOfDay = 0.0;
let todAuto = false;
let todCycleMin = 10;
let todGlow = 1.0, baseHemiI = 0.14, baseSunI = 0.22, cityGlow = 1.0;
const streetLights = Array.from({ length: 4 }, () => {
  const pl = new THREE.PointLight(0xffdfb0, 0, 34, 1.6);
  scene.add(pl);
  return pl;
});
const _slIdx = [-1, -1, -1, -1], _slD2 = [1e9, 1e9, 1e9, 1e9];
const _todCurSunOff = [32, 58, 22];
const _todC0 = new THREE.Color(), _todC1 = new THREE.Color(), _todSunDir = new THREE.Vector3();
try {
  const savedTod = localStorage.getItem("neondrift_tod");
  if (savedTod !== null) {
    const num = Number(savedTod);
    const preset = TOD_PRESETS.find((p) => p.id === savedTod);
    if (preset) timeOfDay = preset.t;
    else if (Number.isFinite(num)) timeOfDay = ((num % 1) + 1) % 1;
  }
  todAuto = localStorage.getItem("neondrift_tod_auto") === "1";
  const savedLen = Number(localStorage.getItem("neondrift_tod_len"));
  if (savedLen === 5 || savedLen === 10 || savedLen === 20) todCycleMin = savedLen;
} catch (e) { /* ignore */ }

function nearestPresetIdx(t) {
  let best = 0, bestD = 9;
  for (let i = 0; i < TOD_PRESETS.length; i++) {
    const d = Math.min(Math.abs(t - TOD_PRESETS[i].t), 1 - Math.abs(t - TOD_PRESETS[i].t));
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}
function formatTodClock(t) {
  const mins = Math.round(((t % 1) + 1) % 1 * 1440) % 1440;
  const hh = String(Math.floor(mins / 60)).padStart(2, "0");
  const mm = String(mins % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function applyTimeOfDay() {
  const t = ((timeOfDay % 1) + 1) % 1;
  const n = TOD_PRESETS.length;
  let i0 = 0, i1 = 1, span = 0.25, u = 0;
  for (let i = 0; i < n; i++) {
    const a = TOD_PRESETS[i].t;
    const b = i + 1 < n ? TOD_PRESETS[i + 1].t : 1.0;
    if (t >= a && t <= b) {
      i0 = i;
      i1 = (i + 1) % n;
      span = b - a;
      u = span > 0 ? (t - a) / span : 0;
      break;
    }
  }
  const p0 = TOD_PRESETS[i0], p1 = TOD_PRESETS[i1];
  const lerpHex = (dst, h0, h1, k) => {
    _todC0.setHex(h0); _todC1.setHex(h1);
    dst.copy(_todC0).lerp(_todC1, k);
  };
  lerpHex(scene.fog.color, p0.horizon, p1.horizon, u);
  scene.background.copy(scene.fog.color);
  lerpHex(skyDome.uniforms.uZenith.value, p0.zenith, p1.zenith, u);
  lerpHex(skyDome.uniforms.uMid.value, p0.mid, p1.mid, u);
  skyDome.uniforms.uHorizon.value.copy(scene.fog.color);
  lerpHex(hemiLight.color, p0.hemiSky, p1.hemiSky, u);
  lerpHex(hemiLight.groundColor, p0.hemiGnd, p1.hemiGnd, u);
  baseHemiI = p0.hemiI + (p1.hemiI - p0.hemiI) * u;
  hemiLight.intensity = baseHemiI + 0.28 * todGlow * cityGlow;
  renderer.toneMappingExposure = p0.exp + (p1.exp - p0.exp) * u;
  todGlow = p0.glow + (p1.glow - p0.glow) * u;

  // One directional light for sun & moon: fade to zero across horizon crossover before swapping
  let sunFade = 1;
  let sunU = u;
  if (p0.isSun !== p1.isSun) {
    if (u < 0.45) { sunFade = 1 - u / 0.45; sunU = 0; }
    else if (u > 0.55) { sunFade = (u - 0.55) / 0.45; sunU = 1; }
    else { sunFade = 0; sunU = u < 0.5 ? 0 : 1; }
  }
  lerpHex(sun.color, p0.sunCol, p1.sunCol, sunU);
  baseSunI = (p0.sunI + (p1.sunI - p0.sunI) * sunU) * sunFade;
  sun.intensity = baseSunI + 0.16 * todGlow * cityGlow;
  for (let k = 0; k < 3; k++) {
    _todCurSunOff[k] = p0.sunOff[k] + (p1.sunOff[k] - p0.sunOff[k]) * sunU;
  }
  _todSunDir.set(_todCurSunOff[0], _todCurSunOff[1], _todCurSunOff[2]).normalize();
  skyDome.uniforms.uSunDir.value.copy(_todSunDir);
  skyDome.uniforms.uSunCol.value.copy(sun.color);
  skyDome.uniforms.uSunSize.value = p0.sunSize + (p1.sunSize - p0.sunSize) * sunU;
  const tier = curTier();
  skyDome.uniforms.uHalo.value = tier.skyHalo * sunFade;
  skyDome.uniforms.uStarAmt.value = (p0.stars + (p1.stars - p0.stars) * u) * tier.stars;
  skyDome.uniforms.uCloudAmt.value = tier.id === "low" ? 0 : tier.id === "medium" ? 0.65 : 1.0;
  if (mapMats?.water) {
    const wu = mapMats.water.uniforms;
    wu.uSunDir.value.copy(_todSunDir);
    wu.uSunCol.value.copy(sun.color);
    wu.uZenith.value.copy(skyDome.uniforms.uZenith.value);
    wu.uHorizon.value.copy(scene.fog.color);
    wu.uFogDensity.value = scene.fog.density;
    wu.uSpecAmt.value = tier.id === "low" ? 0.18 : tier.id === "medium" ? 0.70 : 1.0;
  }
  if (roadReflector?.mesh?.material?.uniforms) {
    const ru = roadReflector.mesh.material.uniforms;
    ru.uSunDir.value.copy(_todSunDir);
    ru.uSunCol.value.copy(sun.color);
    ru.uOpacity.value = 0.16 + 0.10 * todGlow;
  }

  // Staggered building windows & night halos (off in daytime)
  const rampGroup = (arr) => {
    if (!arr) return;
    for (let i = 0; i < arr.length; i++) {
      const bm = arr[i];
      if (!bm || bm.emissiveIntensity === undefined) continue;
      const g = Math.max(0, Math.min(1, (todGlow - (0.12 + i * 0.14)) / 0.45));
      bm.emissiveIntensity = g * 1.25;
    }
  };
  rampGroup(gfx.mats?.bldgVariants);
  rampGroup(mapMats?.bldgVariants);

  const haloOp = todGlow * 0.16;
  if (mapMats?.haloMats) for (const hm of mapMats.haloMats) hm.opacity = haloOp;
  for (const hm of haloMats) hm.opacity = haloOp;

  const lampOn = Math.max(0, Math.min(1, (todGlow - 0.18) / 0.42));
  for (const mset of [mapMats, gfx.mats]) {
    if (!mset) continue;
    if (mset.lampHead) mset.lampHead.color.setRGB(0.22 + 1.85 * lampOn, 0.20 + 1.55 * lampOn, 0.16 + 1.05 * lampOn);
    if (mset.lampPool) mset.lampPool.opacity = lampOn * 0.95;
    if (mset.lampHalo) mset.lampHalo.opacity = lampOn * 0.85;
  }

  const near = TOD_PRESETS[nearestPresetIdx(t)];
  const activeEnv = tier.env ? (gfx.skyEnvs?.[near.id] || gfx.skyTex) : null;
  const worldEnv = tier.worldEnv ? activeEnv : null;
  if (scene.environment !== worldEnv) scene.environment = worldEnv;
  if (gfx.mats.carGlass && gfx.mats.carGlass.envMap !== activeEnv) {
    gfx.mats.carGlass.envMap = activeEnv; gfx.mats.carGlass.needsUpdate = true;
  }
  for (const m of bodyMats.values()) {
    if (m.envMap !== activeEnv) { m.envMap = activeEnv; m.needsUpdate = true; }
  }
  for (const m of [gfx.mats.road, mapMats?.road, gfx.mats.lot, mapMats?.lot]) {
    if (m && m.envMap !== activeEnv) { m.envMap = activeEnv; m.needsUpdate = true; }
  }
  const paintEnvI = tier.env ? (0.85 + 0.60 * todGlow) : 0;
  const glassEnvI = tier.env ? (1.05 + 0.30 * todGlow) : 0;
  const roadEnvI = tier.env ? (0.55 + 0.80 * todGlow) * tier.roadSpec : 0;
  for (const m of bodyMats.values()) m.envMapIntensity = paintEnvI;
  if (glb?.paints) for (const pm of glb.paints) pm.envMapIntensity = paintEnvI;
  else if (glb?.paint) glb.paint.envMapIntensity = paintEnvI;
  if (gfx.mats.carGlass) gfx.mats.carGlass.envMapIntensity = glassEnvI;
  if (gfx.mats.road) gfx.mats.road.envMapIntensity = roadEnvI;
  if (gfx.mats.lot) gfx.mats.lot.envMapIntensity = roadEnvI * 0.92;
  if (mapMats?.road) mapMats.road.envMapIntensity = roadEnvI;
  if (mapMats?.lot) mapMats.lot.envMapIntensity = roadEnvI * 0.92;
  // Sync Lambert bldgVariants emissiveIntensity when on Low
  for (const bm of [...(gfx.mats?.bldgVariants || []), ...(mapMats?.bldgVariants || [])]) {
    const lm = lambertCache.get(bm);
    if (lm) lm.emissiveIntensity = bm.emissiveIntensity;
  }

  const tb = byId("tod-btn");
  if (tb) {
    tb.textContent = near.label;
    tb.title = `Time of day: ${near.name} (T)`;
  }
  markPauseDirty();
}
function cycleTimeOfDay() {
  const next = (nearestPresetIdx(timeOfDay) + 1) % TOD_PRESETS.length;
  timeOfDay = TOD_PRESETS[next].t;
  try { localStorage.setItem("neondrift_tod", String(timeOfDay)); } catch (e) { /* ignore */ }
  applyTimeOfDay();
}

function applyGraphics() {
  const tier = curTier();
  // City ambient boost + 4 pooled real street PointLights on the nearest lamps (Medium/High)
  const inCity = !world || world.kind !== "roam" || (car.x < 560 && car.z < 520);
  cityGlow += ((inCity ? 1 : 0) - cityGlow) * Math.min(1, dt * 2.5);
  hemiLight.intensity = baseHemiI + 0.28 * todGlow * cityGlow;
  sun.intensity = baseSunI + 0.16 * todGlow * cityGlow;
  const lampOn = Math.max(0, Math.min(1, (todGlow - 0.18) / 0.42));
  if (tier.spot && lampOn > 0.04 && worldLamps.length) {
    const px = player.group.position.x, pz = player.group.position.z;
    for (let k = 0; k < 4; k++) { _slIdx[k] = -1; _slD2[k] = 2304; }
    for (let i = 0; i < worldLamps.length; i++) {
      const l = worldLamps[i], dx = l.x - px, dz = l.z - pz, d2 = dx * dx + dz * dz;
      if (d2 >= _slD2[3]) continue;
      let pos = 3;
      while (pos > 0 && d2 < _slD2[pos - 1]) {
        _slD2[pos] = _slD2[pos - 1]; _slIdx[pos] = _slIdx[pos - 1]; pos--;
      }
      _slD2[pos] = d2; _slIdx[pos] = i;
    }
    for (let k = 0; k < 4; k++) {
      const idx = _slIdx[k], pl = streetLights[k];
      if (idx < 0) { pl.intensity = 0; continue; }
      const l = worldLamps[idx], d = Math.sqrt(_slD2[k]);
      const fade = Math.max(0, Math.min(1, (48 - d) / 20));
      pl.position.set(l.x, l.y, l.z);
      pl.intensity = lampOn * 32 * fade;
    }
  } else {
    for (let k = 0; k < 4; k++) streetLights[k].intensity = 0;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.75 : 2));
  renderer.shadowMap.enabled = tier.shadows;
  renderer.shadowMap.autoUpdate = false;
  sun.castShadow = tier.shadows;
  if (prevShadowSize !== tier.shadowSize) {
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    if (tier.shadowSize > 0) sun.shadow.mapSize.set(tier.shadowSize, tier.shadowSize);
    prevShadowSize = tier.shadowSize;
  }
  if (tier.shadows) renderer.shadowMap.needsUpdate = true;
  camera.far = tier.far;
  camera.updateProjectionMatrix();
  const curEnv = tier.env ? (gfx.skyEnvs?.[TOD_PRESETS[nearestPresetIdx(timeOfDay)].id] || gfx.skyTex) : null;
  scene.environment = tier.worldEnv ? curEnv : null;
  scene.fog.density = tier.fog;

  const useRough = tier.roadSpec > 0;
  for (const rm of [gfx.mats.road, mapMats?.road]) {
    if (!rm) continue;
    rm.envMap = curEnv;
    rm.roughnessMap = useRough ? gfx.asphalt.roughnessMap : null;
    rm.roughness = useRough ? (0.82 + (1 - tier.roadSpec) * 0.08) : 0.94;
    rm.envMapIntensity = tier.roadSpec * 1.35;
    rm.needsUpdate = true;
  }
  for (const lm of [gfx.mats.lot, mapMats?.lot]) {
    if (!lm) continue;
    lm.envMap = curEnv;
    lm.roughnessMap = useRough ? gfx.asphalt.roughnessMap : null;
    lm.roughness = useRough ? (0.84 + (1 - tier.roadSpec) * 0.08) : 0.94;
    lm.envMapIntensity = tier.roadSpec * 1.25;
    lm.needsUpdate = true;
  }

  for (const m of bodyMats.values()) {
    m.envMap = curEnv;
    m.envMapIntensity = tier.env ? 1.45 : 0;
    m.needsUpdate = true;
  }
  glb?.setClearcoat?.(tier.env);
  roadReflector.mesh.visible = tier.reflector;
  drivingFx.setHighGfx(tier.highCockpit);
  cockpit.setHighGfx(tier.highCockpit);
  for (const tc of trafficCars) if (tc.blob) tc.blob.visible = tier.blobTraffic;

  scene.traverse((o) => {
    if (o.userData && o.userData.halo) {
      o.visible = tier.id !== "low";
    } else if (o.isMesh) {
      if (o.userData && o.userData.castShadow) o.castShadow = tier.shadows;
      if (o.userData.detail) o.count = Math.ceil(o.userData.detail * (tier.detailScale ?? 1)); // grass, rocks, cane
      if (worldGroup && o.parent && (o.parent === worldGroup || o.parent.parent === worldGroup)) {
        if (!o.userData._stdMat && o.material?.isMeshStandardMaterial) o.userData._stdMat = o.material;
        if (o.userData._stdMat) {
          o.material = tier.lambertWorld ? getLambertFor(o.userData._stdMat) : o.userData._stdMat;
        }
      }
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const mt of mats) {
        if (mt && (mt.isMeshStandardMaterial || mt.isMeshLambertMaterial)) mt.needsUpdate = true;
      }
    }
  });

  applyTimeOfDay();
  const b = byId("gfx-btn");
  if (b) {
    b.textContent = tier.short;
    b.title = `Graphics: ${tier.label}`;
  }
  markPauseDirty();
}

function toggleFullscreen() {
  const el = document.documentElement;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
}

// ---------- World scene ----------
let world = null;
let worldGroup = null;
let targetFx = null;
let cull = null, mapAcc = 0, trafficCars = [], trafficTick = 0, worldLamps = [];

function buildTraffic(wd) {
  trafficCars = [];
  if (!wd.trafficLanes || wd.kind !== "roam") return;
  const cols = [0xff5f7e, 0x4fc3ff, 0xffb84d, 0xd0d8e8, 0x7dffb2, 0xb388ff];
  wd.trafficLanes.forEach((lane, i) => {
    const cg = makeCarMesh(cols[i % cols.length], false);
    const blob = new THREE.Mesh(UNIT_PLANE, M.shadowPlane);
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.04;
    blob.scale.set(2.3, 4.6, 1);
    blob.visible = curTier().blobTraffic;
    cg.group.add(blob);
    const pos = lane.min + ((i * 115) % (lane.max - lane.min));
    const tc = { lane, pos, mesh: cg.group, blob, x: lane.axis === "x" ? pos : lane.fixed, z: lane.axis === "x" ? lane.fixed : pos };
    tc.mesh.position.set(tc.x - wd.w / 2, 0, tc.z - wd.d / 2);
    tc.mesh.rotation.y = lane.axis === "x" ? (lane.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : (lane.dir > 0 ? 0 : Math.PI);
    worldGroup.add(tc.mesh);
    tc.glow = makeCarGlow(tc.mesh);
    trafficCars.push(tc);
  });
}

function updateTraffic(dt) {
  if (!trafficCars.length || !world || !mapApi) return;
  trafficTick++;
  const ox = -world.w / 2, oz = -world.d / 2;
  const farLim = curTier().trafficFar;
  const farLim2 = farLim * farLim;
  for (const tc of trafficCars) {
    const dx = tc.x - car.x, dz = tc.z - car.z;
    const d2 = dx * dx + dz * dz;
    const isFar = d2 > 140 * 140;
    if (isFar && (trafficTick & 3) !== 0) continue;
    const stepDt = isFar ? dt * 4 : dt;
    tc.pos += tc.lane.dir * tc.lane.speed * stepDt;
    if (tc.pos > tc.lane.max) tc.pos = tc.lane.min;
    if (tc.pos < tc.lane.min) tc.pos = tc.lane.max;
    tc.x = tc.lane.axis === "x" ? tc.pos : tc.lane.fixed;
    tc.z = tc.lane.axis === "x" ? tc.lane.fixed : tc.pos;
    tc.mesh.visible = d2 < farLim2;
    if (tc.mesh.visible) {
      const y = mapApi.surfaceAt(tc.x, tc.z, 0).y;
      tc.mesh.position.set(tc.x + ox, y, tc.z + oz);
    }
  }
}

const mapEl = byId("minimap"), mapCtx = mapEl.getContext("2d");
const _cullDir = new THREE.Vector3();
const _cullOpts = { camFx: 0, camFz: 1, useCone: false };
function updateMap(dt) {
  mapAcc += dt;
  if (mapAcc < 0.1 || !world) return;
  mapAcc = 0;
  const roam = mode === "roam" && state === "playing";
  mapEl.classList.toggle("hidden", !roam);
  if (roam) drawMinimap(mapCtx, world, car);
  if (cull) {
    _cullOpts.useCone = state === "playing" && camMode !== "fp";
    if (_cullOpts.useCone) {
      camera.getWorldDirection(_cullDir);
      const len = Math.hypot(_cullDir.x, _cullDir.z) || 1;
      _cullOpts.camFx = _cullDir.x / len;
      _cullOpts.camFz = _cullDir.z / len;
    }
    cull(player.group.position, state === "menu" ? 1e4 : curTier().cull, _cullOpts);
  }
}

function loadWorld(wd) {
  if (worldGroup) scene.remove(worldGroup);
  world = wd;
  enableHills(wd.kind === "roam");
  mapApi = createMapApi(wd);
  if (worldGroup) {
    worldGroup.traverse((obj) => {
      if (obj.geometry && typeof obj.geometry.dispose === "function") obj.geometry.dispose();
    });
  }
  const built = buildMapScene(wd, mapMats, (hex) => makeParkedCarMesh(hex));
  worldGroup = built.group;
  targetFx = built.targetFx;
  worldLamps = built.lamps || [];
  for (const tc of trafficCars) tc.glow?.dispose();
  if (wd.kind === "roam") buildTraffic(wd); else trafficCars = [];
  const exclude = new Set([...trafficCars.map((t) => t.mesh), ...(targetFx ? [targetFx.fill, targetFx.pm] : [])]);
  if (wd.kind === "roam") {
    cull = makeChunkStreamer(worldGroup, wd, exclude);
  } else {
    mergeStatic(worldGroup, exclude);
    cull = null;
  }
  worldGroup.updateMatrixWorld(true);
  const trafficSet = new Set(trafficCars.map((t) => t.mesh));
  if (wd.kind !== "roam") {
    worldGroup.traverse((o) => {
      if (o !== worldGroup && !trafficSet.has(o)) {
        o.matrixAutoUpdate = false;
        o.updateMatrix();
      }
    });
  }
  scene.add(worldGroup);
  drivingFx.clear();
  applyGraphics();
  renderer.compile(scene, camera);
  player.group.position.set(wd.start.x - wd.w / 2, 0, wd.start.z - wd.d / 2);
  const maxSpan = Math.max(wd.w, wd.d);
  scene.fog.density = maxSpan < 120 ? 0.0055 : 0.0036;
}

const sound = createSound();

// ---------- Progress ----------
const STORE_KEY = "neondrift_3d_v1";
const EMPTY_PROGRESS = () => ({ stars: [0, 0, 0, 0, 0], times: [null, null, null, null, null] });
let progress = loadProgress();

function loadProgress() {
  const out = EMPTY_PROGRESS();
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return out;
    const p = JSON.parse(raw);
    for (let i = 0; i < out.stars.length; i++) {
      const s = p && p.stars ? Math.floor(Number(p.stars[i]) || 0) : 0;
      out.stars[i] = Math.max(0, Math.min(3, s));
      const t = p && p.times ? Number(p.times[i]) : NaN;
      out.times[i] = Number.isFinite(t) && t > 0 ? t : null;
    }
  } catch (e) { /* ignore */ }
  return out;
}

function saveProgress() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(progress)); } catch (e) { /* ignore */ }
}

function isUnlocked(i) {
  return i === 0 || progress.stars[i - 1] > 0;
}

// ---------- Game state ----------
const input = { up: false, down: false, left: false, right: false, hand: false, launch: false, clutch: false, clutchAmt: 0 };
const car = makeCar();
let state = "menu"; // menu | levels | playing | paused | complete
let mode = "challenge"; // roam | challenge
let levelIndex = 0;
let camMode = "chase"; // chase | fp
const CAM_NAMES = { chase: "Chase", fp: "First person" };

// Launch control state (Free Roam only) and saved best 0-100 time.
const LAUNCH_STORE = "neondrift_launch_best";
let launchBest = null;
try {
  const b = Number(localStorage.getItem(LAUNCH_STORE));
  launchBest = Number.isFinite(b) && b > 0 ? b : null;
} catch (e) { /* ignore */ }
const launch = { armed: false, run: false, time: 0, result: null, popAcc: 0 };
const game = { time: 0, collisions: 0, hitCooldown: 0, stopTimer: 0, shake: 0, inside: false, lastImpact: 0 };

let snapCam = true;
const prevPose = { x: 0, z: 0, h: 0 };
const renderPose = { x: 0, z: 0, h: 0 };
const _wp = { x: 0, z: 0 };
const _fpBodyQuat = new THREE.Quaternion();
const _fpCamQuat = new THREE.Quaternion();
const _fpSprungQuat = new THREE.Quaternion();
const _fpEuler = new THREE.Euler(0, 0, 0, "YXZ");

function snapPose() {
  prevPose.x = renderPose.x = car.x;
  prevPose.z = renderPose.z = car.z;
  prevPose.h = renderPose.h = car.h;
  poseGround.ready = false;
  physAcc = 0;
  snapCam = true;
}

function syncRenderPose(alpha) {
  const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
  renderPose.x = prevPose.x + (car.x - prevPose.x) * a;
  renderPose.z = prevPose.z + (car.z - prevPose.z) * a;
  const dh = Math.atan2(Math.sin(car.h - prevPose.h), Math.cos(car.h - prevPose.h));
  renderPose.h = prevPose.h + dh * a;
}

function worldPos() {
  _wp.x = renderPose.x - world.w / 2;
  _wp.z = renderPose.z - world.d / 2;
  return _wp;
}

// ---------- Overlay / UI ----------
const hudCache = { time: "", hits: -1 };

function showOverlay(html) {
  panel.innerHTML = html;
  overlay.classList.remove("hidden");
}
function hideOverlay() {
  overlay.classList.add("hidden");
  panel.innerHTML = "";
}

function starsHtml(n) {
  let s = "";
  for (let i = 0; i < 3; i++) s += `<span class="${i < n ? "" : "off"}">★</span>`;
  return s;
}

function syncUi() {
  const inGame = state === "playing" || state === "paused" || state === "complete";
  pauseBtn.classList.toggle("hidden", !(state === "playing" || state === "paused"));
  pauseBtn.textContent = state === "paused" ? "▶" : "II";
  pauseBtn.setAttribute("aria-label", state === "paused" ? "Resume" : "Pause");
  touchControls.classList.toggle("hidden", state !== "playing");
  for (const h of hudChEls) h.classList.toggle("hidden", !(mode === "challenge" && inGame));
  camBtn.classList.toggle("hidden", !inGame);
  if (transBtn) {
    transBtn.classList.toggle("hidden", !inGame);
    const _tm = car.trans || (car.auto ? "auto" : "manual");
    transBtn.textContent = _tm === "cvt" ? "C" : _tm === "auto" ? "A" : _tm === "clutch" ? "H" : "M";
    transBtn.setAttribute("aria-label", `Gearbox: ${_tm}. Tap to cycle Auto / CVT / Manual Clutch`);
  }
  gaugesEl.classList.toggle("hidden", camMode === "fp" || !inGame);
  lcBtn.classList.toggle("hidden", !(inGame && mode === "roam"));
  lcBtn.classList.toggle("armed", launch.armed || launch.run);
  syncAutoShifter();
}

function resetLaunch(clearResult) {
  launch.armed = false;
  launch.run = false;
  launch.time = 0;
  launch.popAcc = 0;
  if (clearResult) launch.result = null;
  input.launch = false;
  car.launchRun = false;
  car.launchHold = false;
  car.launchSlip = 0;
  syncUi();
}

function canArmLaunch() {
  return state === "playing" && mode === "roam" && car.gear === "D" && Math.abs(car.v) < 0.4;
}

function toggleLaunch() {
  if (launch.run) return;
  if (launch.armed) { resetLaunch(false); return; }
  if (!canArmLaunch()) return;
  launch.armed = true;
  launch.result = null;
  input.launch = true;
  syncUi();
}

function clearInput() {
  input.left = input.right = input.up = input.down = input.hand = input.clutch = false;
  input.clutchAmt = 0;
  document.querySelectorAll(".pedal").forEach((p) => p.style.setProperty("--fill", "0%"));
  look.back = false;
  look.id = null;
  look.yaw = look.pitch = 0;
  document.querySelectorAll(".tbtn.active").forEach((b) => b.classList.remove("active"));
  if (autoShifter) autoShifter.classList.add("hidden");
  if (hShifter) hShifter.classList.add("hidden");
}

function showMenu() {
  state = "menu";
  mode = "challenge";
  clearInput();
  resetLaunch(true);
  resetOrbit();
  if (!world || world.kind !== "roam") loadWorld(makeRoamWorld());
  snapCam = true;
  showOverlay(`
    <p class="eyebrow">3D parking simulator</p>
    <h1>NEON DRIFT</h1>
    <p class="ov-text">Drive, steer and park under the neon lights. Pick a mode and take the wheel.</p>
    <ul class="keys">
      <li><kbd>W</kbd> / <kbd>↑</kbd> gas · <kbd>S</kbd> / <kbd>↓</kbd> brake (in <kbd>R</kbd>, gas drives backward)</li>
      <li><kbd>A</kbd> <kbd>D</kbd> / <kbd>←</kbd> <kbd>→</kbd> steer · <kbd>Space</kbd> handbrake · <kbd>C</kbd> camera</li>
      <li><kbd>R</kbd> reverse · <kbd>N</kbd> neutral · <kbd>P</kbd> park · <kbd>G</kbd> drive · <kbd>E</kbd> / <kbd>Q</kbd> shift</li>
      <li><kbd>L</kbd> launch control (Free Roam) · drag the view to orbit, scroll or pinch to zoom</li>
      <li><kbd>Esc</kbd> pause · on a touch screen use the on-screen buttons</li>
    </ul>
    <div class="btn-stack">
      <button class="btn" type="button" data-action="roam">Free Roam</button>
      <button class="btn btn-ghost" type="button" data-action="levels">Parking Challenges</button>
      <button class="btn btn-ghost" type="button" data-action="settings">Settings</button>
    </div>
  `);
  syncUi();
}

function showLevels() {
  state = "levels";
  mode = "challenge";
  clearInput();
  const list = CHALLENGES.map((c, i) => {
    const unlocked = isUnlocked(i) && c.ready;
    const stars = progress.stars[i] || 0;
    const best = progress.times[i];
    const sub = c.ready
      ? `${c.tag}${best != null ? ` · best ${best.toFixed(1)}s` : ""}`
      : `${c.tag} · coming soon`;
    const right = !c.ready
      ? `<span class="lock">SOON</span>`
      : unlocked ? `<span class="stars">${starsHtml(stars)}</span>` : `<span class="lock">LOCKED</span>`;
    return `<button class="level-btn" type="button" data-action="level" data-level="${i}" ${unlocked ? "" : "disabled"}>
      <span class="level-num">${i + 1}</span>
      <span class="level-info"><strong>${c.name}</strong><small>${sub}</small></span>
      <span class="level-stars">${right}</span>
    </button>`;
  }).join("");
  showOverlay(`
    <p class="eyebrow">Parking challenges</p>
    <h1>Choose a level</h1>
    <p class="ov-text">Park fully inside the glowing bay and stop the car. Clear a level to unlock the next.</p>
    <div class="level-list">${list}</div>
    <div class="btn-stack">
      <button class="btn btn-ghost" type="button" data-action="menu">Back to menu</button>
    </div>
  `);
  syncUi();
}

let pauseDirty = true;
function markPauseDirty() { pauseDirty = true; }
function transLabel() {
  const tm = car.trans || (car.auto ? "auto" : "manual");
  return tm === "cvt" ? "CVT" : tm === "auto" ? "Automatic" : tm === "clutch" ? "Manual (Clutch)" : "Semi-Auto";
}
function settingsHtml(isPause) {
  const tm = car.trans || (car.auto ? "auto" : "manual");
  const isManual = tm === "clutch" || car.baseTrans === "clutch";
  const todName = `${TOD_PRESETS[nearestPresetIdx(timeOfDay)].name} (${formatTodClock(timeOfDay)})`;
  const canFull = !!document.documentElement.requestFullscreen;
  const canTilt = isTouch || typeof DeviceOrientationEvent !== "undefined";
  return `
    <div class="settings-group">
      <p class="settings-heading">Driving</p>
      <button class="btn btn-ghost setting-row" type="button" data-action="trans"><span>Transmission</span><span class="setting-val">${transLabel()}</span></button>
      <button class="btn btn-ghost setting-row" type="button" data-action="drv"><span>Wheel drive</span><span class="setting-val">${(car.drivetrain || "fwd").toUpperCase()}</span></button>
      ${isManual ? `<button class="btn btn-ghost setting-row" type="button" data-action="antistall"><span>Anti-stall assist</span><span class="setting-val">${car.antiStall ? "On" : "Off"}</span></button>` : ""}
      ${canTilt ? `<button class="btn btn-ghost setting-row" type="button" data-action="tilt"><span>Tilt steering</span><span class="setting-val">${tilt.on ? "On" : "Off"}</span></button>
      <label>Tilt sensitivity (<span data-tilt-sens-val>${Math.round(tilt.sens * 100)}%</span>) <input type="range" data-tilt-sens min="50" max="200" step="10" value="${Math.round(tilt.sens * 100)}"></label>
      <label>Tilt deadzone (<span data-tilt-dead-val>${tilt.dead}°</span>) <input type="range" data-tilt-dead min="0" max="8" step="1" value="${tilt.dead}"></label>
      <button class="btn btn-ghost setting-row" type="button" data-action="tilt-invert"><span>Invert tilt</span><span class="setting-val">${tilt.invert ? "On" : "Off"}</span></button>
      <button class="btn btn-ghost setting-row" type="button" data-action="tilt-zero"><span>Recenter tilt</span><span class="setting-val">Zero</span></button>` : ""}
      <button class="btn btn-ghost setting-row" type="button" data-action="vehicle"><span>Vehicle</span><span class="setting-val">${getVehicle(car.vehicleId).name}</span></button>
      <label><input type="checkbox" data-view="mouse" ${view.mouse ? "checked" : ""}> Steer with mouse</label>
      <label>Mouse sensitivity <input type="range" data-view="sens" min="50" max="200" step="10" value="${view.sens}"></label>
      <button class="btn btn-ghost setting-row" type="button" data-action="controls"><span>Controls</span><span class="setting-val">Keys &amp; Touch</span></button>
    </div>
    <div class="settings-group">
      <p class="settings-heading">Display</p>
      ${isPause ? `<button class="btn btn-ghost setting-row" type="button" data-action="camera"><span>Camera</span><span class="setting-val">${CAM_NAMES[camMode]}</span></button>` : ""}
      <label>Seat height <input type="range" data-view="seat" min="-8" max="10" value="${view.seat}"></label>
      <label>Field of view <input type="range" data-view="fov" min="-10" max="12" value="${view.fov}"></label>
      <button class="btn btn-ghost setting-row" type="button" data-action="tod"><span>Time of day</span><span class="setting-val">${todName}</span></button>
      <button class="btn btn-ghost setting-row" type="button" data-action="tod-auto"><span>Auto cycle</span><span class="setting-val">${todAuto ? "On" : "Off"}</span></button>
      <button class="btn btn-ghost setting-row" type="button" data-action="tod-len"><span>Cycle length</span><span class="setting-val">${todCycleMin} min</span></button>
      <label>Time scrub <input type="range" data-tod-scrub min="0" max="100" value="${Math.round(timeOfDay * 100)}"></label>
      <button class="btn btn-ghost setting-row" type="button" data-action="gfx"><span>Graphics quality</span><span class="setting-val">${curTier().label}</span></button>
      <label>Render distance (<span data-gfx-dist-val>${curTier().far} m</span>) <input type="range" data-gfx-dist min="150" max="400" step="25" value="${curTier().far}"></label>
      <button class="btn btn-ghost setting-row" type="button" data-action="gfx-lod"><span>Detail / LOD</span><span class="setting-val">${GFX_TIERS[gfxCustom.lod].label}</span></button>
      <button class="btn btn-ghost setting-row" type="button" data-action="gfx-shadows"><span>Shadows</span><span class="setting-val">${gfxCustom.shadowSize ? gfxCustom.shadowSize + " px" : "Off"}</span></button>
      <button class="btn btn-ghost setting-row" type="button" data-action="gfx-refl"><span>Road reflections</span><span class="setting-val">${gfxCustom.reflector ? "On" : "Off"}</span></button>
      <button class="btn btn-ghost setting-row" type="button" data-action="gfx-env"><span>Car &amp; road env</span><span class="setting-val">${gfxCustom.env ? "On" : "Off"}</span></button>
      <button class="btn btn-ghost setting-row" type="button" data-action="gfx-mirrors"><span>FP mirrors</span><span class="setting-val">${gfxCustom.highCockpit ? "On" : "Off"}</span></button>
      <button class="btn btn-ghost setting-row" type="button" data-action="fpscap"><span>FPS cap</span><span class="setting-val">${fpsCap ? fpsCap + " FPS" : "Unlimited"}</span></button>
      ${canFull ? `<button class="btn btn-ghost setting-row" type="button" data-action="fullscreen"><span>Fullscreen</span><span class="setting-val">${document.fullscreenElement ? "On" : "Off"}</span></button>` : ""}
      <button class="btn btn-ghost setting-row" type="button" data-action="perf"><span>Perf HUD</span><span class="setting-val">${perfHud && !perfHud.classList.contains("hidden") ? "On" : "Off"}</span></button>
    </div>
    <div class="settings-group">
      <p class="settings-heading">Sound</p>
      <button class="btn btn-ghost setting-row" type="button" data-action="mute"><span>Sound</span><span class="setting-val">${sound.isMuted() ? "Muted" : "On"}</span></button>
    </div>
  `;
}
function showSettings() {
  showOverlay(`
    <p class="eyebrow">Settings</p>
    <h1>Preferences</h1>
    ${settingsHtml(false)}
    <div class="btn-stack">
      <button class="btn" type="button" data-action="menu">Back to menu</button>
    </div>
  `);
  syncUi();
}
function refreshSettingsView() {
  if (state === "paused") showPaused();
  else if (state === "menu") showSettings();
}
function showPaused() {
  showOverlay(`
    <p class="eyebrow">Paused</p>
    <h1>Take a break</h1>
    <p class="ov-text">${mode === "challenge" && CHALLENGES[levelIndex].ready ? CHALLENGES[levelIndex].name + " · the timer is stopped." : "Free roam · the engine is off."}</p>
    <div class="btn-stack">
      <button class="btn" type="button" data-action="resume">Resume</button>
      <button class="btn btn-ghost" type="button" data-action="restart">Restart</button>
    </div>
    ${settingsHtml(true)}
    <div class="btn-stack">
      <button class="btn btn-ghost" type="button" data-action="menu">Back to menu</button>
    </div>
  `);
  syncUi();
}

// ---------- Flow ----------
function resetRun() {
  game.time = 0;
  game.collisions = 0;
  game.hitCooldown = 0;
  game.sparkCooldown = 0;
  game.stopTimer = 0;
  game.shake = 0;
  game.inside = false;
  hudCache.time = "";
  hudCache.hits = -1;
  drivingFx.clear();
}

function startFreeRoam() {
  mode = "roam";
  levelIndex = -1;
  loadWorld(makeRoamWorld());
  placeCar(car, world.start);
  snapPose();
  resetRun();
  state = "playing";
  clearInput();
  resetLaunch(true);
  resetOrbit();
  snapCam = true;
  hideOverlay();
  syncUi();
}

function startChallenge(i) {
  const c = CHALLENGES[i];
  if (!c || !c.ready || !isUnlocked(i)) return;
  mode = "challenge";
  levelIndex = i;
  loadWorld(c.build());
  placeCar(car, world.start);
  snapPose();
  resetRun();
  state = "playing";
  clearInput();
  resetLaunch(true);
  resetOrbit();
  snapCam = true;
  hideOverlay();
  syncUi();
}

function pauseGame() {
  if (state !== "playing") return;
  state = "paused";
  sound.stop();
  clearInput();
  resetLaunch(false);
  markPauseDirty();
  showPaused();
}

function resumeGame() {
  if (state !== "paused") return;
  state = "playing";
  hideOverlay();
  syncUi();
}

function calcStars(time, hits) {
  const par = CHALLENGES[levelIndex].par;
  if (hits === 0 && time <= par) return 3;
  if (hits <= 1 && time <= par * 1.6) return 2;
  return 1;
}

function completeLevel() {
  if (state !== "playing") return;
  state = "complete";
  clearInput();
  resetLaunch(true);
  const c = CHALLENGES[levelIndex];
  const t = Math.round(game.time * 10) / 10;
  const stars = calcStars(t, game.collisions);
  const oldBest = progress.times[levelIndex];
  const newBest = oldBest == null || t < oldBest;
  if (stars > progress.stars[levelIndex]) progress.stars[levelIndex] = stars;
  if (newBest) progress.times[levelIndex] = t;
  saveProgress();
  sound.success();

  const next = CHALLENGES[levelIndex + 1];
  const hasNext = !!next && next.ready && isUnlocked(levelIndex + 1);
  const bestTxt = newBest ? "New best time!" : oldBest != null ? `Best ${oldBest.toFixed(1)}s` : "";
  showOverlay(`
    <p class="eyebrow">Level complete</p>
    <h1>${c.name}</h1>
    <div class="big-stars stars">${starsHtml(stars)}</div>
    <p class="ov-text">Time ${t.toFixed(1)}s${bestTxt ? " · " + bestTxt : ""} · Hits ${game.collisions}</p>
    ${hasNext ? "" : `<p class="ov-text">Level ${levelIndex + 2} is coming in the next update.</p>`}
    <div class="btn-stack">
      ${hasNext ? `<button class="btn" type="button" data-action="next">Next level</button>` : ""}
      <button class="btn ${hasNext ? "btn-ghost" : ""}" type="button" data-action="restart">Restart</button>
      <button class="btn btn-ghost" type="button" data-action="menu">Back to menu</button>
    </div>
  `);
  syncUi();
}

function cycleCamera() {
  camMode = camMode === "chase" ? "fp" : "chase";
  resetOrbit();
  snapPose();
  syncUi();
  markPauseDirty();
  if (state === "paused") showPaused();
}

function toggleTransmission() {
  const cur = car.baseTrans || (car.trans === "cvt" || car.trans === "clutch" ? car.trans : "auto");
  const next = cur === "auto" ? "cvt" : cur === "cvt" ? "clutch" : "auto";
  setGearboxType(car, next);
  if (next !== "clutch") input.clutch = false;
  syncUi();
  markPauseDirty();
  refreshSettingsView();
}

// ---------- Update ----------
function update(dt) {
  game.hitCooldown = Math.max(0, game.hitCooldown - dt);
  game.sparkCooldown = Math.max(0, (game.sparkCooldown || 0) - dt);

  input.axis = tilt.on ? tilt.axis : (steerMode !== "buttons" && Math.abs(uiSteerAxis) > 0.01) ? uiSteerAxis : view.mouse ? mouseAxis : 0;
  const prevJerk = car.jerkEvent || 0;
  const prevHand = !!car._prevHand;
  car._prevHand = !!input.hand;
  if (car._prevHand !== prevHand) sound.handbrake(car._prevHand);
  // Double tap the handbrake at low speed to lock it for parking; tap once to release
  if (car._prevHand && !prevHand) {
    const now = performance.now();
    if (car.parkHold) { car.parkHold = false; car._tapAt = 0; }
    else if (now - (car._tapAt || 0) < 450 && Math.abs(car.v) < 2) car.parkHold = true;
    else car._tapAt = now;
    document.querySelector('[data-key="hand"]')?.style.setProperty("box-shadow", car.parkHold ? "0 0 0 3px #ff4d4d, 0 0 14px #ff4d4d" : "");
  }
  if (!car.parkHold) document.querySelector('[data-key="hand"]')?.style.removeProperty("box-shadow");
  const held = input.hand;
  if (car.parkHold) input.hand = true;
  const stepRes = stepCar(car, input, dt, mapApi);
  input.hand = held;
  setCarLevel(world.kind === "roam" && inGarage(car.x, car.z) ? car.y : 0);
  if (stepRes && stepRes.landed > 1.2) {
    sus.heave.v -= Math.min(1.4, stepRes.landed * 0.24);
    sus.pitch.v += Math.min(0.5, stepRes.landed * 0.06);
    game.shake = Math.min(0.25, stepRes.landed * 0.03);
    if (stepRes.landed > 3) sound.collision();
  }
  if (car.grindTrigger) { car.grindTrigger = false; sound.grind(); flashGrind(); }
  if (car.ignEvent === "stall") { sound.stall(); car.ignEvent = ""; syncIgnBtn(); }
  else if (car.ignEvent === "start") { sound.starter(car.vehicleId); car.ignEvent = ""; syncIgnBtn(); }
  else if (car.ignEvent === "stop") { sound.shutdown(car.vehicleId); car.ignEvent = ""; syncIgnBtn(); }
  if (ignHolding) {
    if (car.engineOn === false || state !== "playing") {
      endIgnAction();
    } else {
      ignHoldTime += dt;
      if (ignHoldTime >= 2.0) {
        const res = stopEngine(car, true);
        if (res.ok) { sound.shutdown(car.vehicleId); car.ignEvent = ""; }
        endIgnAction();
        syncUi();
      } else {
        syncIgnBtn();
      }
    }
  } else if ((car.cranking || 0) > 0) {
    syncIgnBtn();
  }
  if ((car.jerkEvent || 0) > prevJerk + 0.1 && (car.trans !== "clutch" || car.rpm < (getVehicle(car.vehicleId).idleRpm || 800))) {
    game.shake = Math.max(game.shake, Math.min(0.22, car.jerkEvent * 0.2));
    sus.pitch.v += Math.min(0.42, car.jerkEvent * 0.35);
  }
  if (car.trans === "clutch") {
    syncManualShifter();
    if (clutchPedal && !editingLayout) {
      clutchPedal.style.setProperty("--fill", `${Math.round((car.clutch || 0) * 100)}%`);
    }
    if ((car.shudder || 0) > 0.1) {
      game.shake = Math.max(game.shake, car.shudder * 0.055);
    }
  }
  const hit = resolveCollisions(car, mapApi ? mapApi.obstaclesNear(car.x, car.z, 4) : world.obstacles);
  if (hit) {
    game.lastImpact = hit.impact;
    if (hit.impact > 0.4 && game.sparkCooldown <= 0) {
      game.sparkCooldown = 0.07;
      const wp = worldPos();
      drivingFx.onCollision(wp.x, wp.z, hit, car, curTier().highCockpit);
    }
    if (hit.impact > 1.0 && game.hitCooldown <= 0) {
      game.hitCooldown = 0.55;
      game.collisions++;
      game.shake = Math.min(0.35, 0.08 + hit.impact * 0.012);
      sound.collision();
    }
  }
  game.shake = game.shake > 0.001 ? game.shake * Math.exp(-5.5 * dt) : 0;

  if (mode === "challenge") {
    game.time += dt;
    const inside = world.target ? carInsideBay(car, world.target) : false;
    game.inside = inside;
    if (inside && Math.abs(car.v) < 0.15) {
      game.stopTimer += dt;
      if (game.stopTimer >= 0.4) {
        completeLevel();
        return;
      }
    } else {
      game.stopTimer = 0;
    }
  } else if (mode === "roam" && launch.armed) {
    // Launch control: hold shows READY, start begins the timer, cut ends it.
    if ((car.gear !== "D" || (!launch.run && !car.launchHold && Math.abs(car.v) > 1)) && !launch.run) {
      resetLaunch(false);
    } else {
      if (car.launchHold) {
        launch.popAcc += dt;
        if (launch.popAcc >= 0.16 + Math.random() * 0.14) {
          launch.popAcc = 0;
          sound.pop(0.12 + Math.random() * 0.1);
        }
      } else {
        launch.popAcc = 0;
      }
      if (!launch.run && car.launchRun) {
        launch.run = true;
        launch.time = 0;
        launch.result = null;
      }
      if (launch.run) {
        if (car.launchRun) {
          launch.time += dt;
        } else {
          if (car.launchEnd === "100") {
            const t = Math.round(launch.time * 100) / 100;
            const best = launchBest == null || t < launchBest;
            if (best) {
              launchBest = t;
              try { localStorage.setItem(LAUNCH_STORE, String(t)); } catch (e) { /* ignore */ }
            }
            launch.result = { t, best, bestT: launchBest };
          }
          resetLaunch(false);
        }
      }
    }
  }
}

// ---------- Camera ----------
function rayBox(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1) {
  let tmin = 0, tmax = 1;
  const axes = [[ox, dx, x0, x1], [oy, dy, y0, y1], [oz, dz, z0, z1]];
  for (const [o, d, a, b] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < a || o > b) return null;
    } else {
      let t1 = (a - o) / d, t2 = (b - o) / d;
      if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}

const _target = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _tmp = new THREE.Vector3();

function clampChase(from, to) {
  _dir.copy(to).sub(from);
  const len = _dir.length();
  if (len < 1e-4) return to;
  _dir.divideScalar(len);
  let best = 1;
  for (const o of (mapApi ? mapApi.obstaclesNear(car.x, car.z, 20) : [])) {
    if (o.kind !== "building" && o.kind !== "barrier" && o.kind !== "house") continue;
    if (o.kind === "barrier" && (o.height || 1) < 1.5) continue; // low rails never block the view
    const x0 = o.x - world.w / 2 - 0.55, z0 = o.z - world.d / 2 - 0.55;
    const groundY = mapApi ? mapApi.surfaceAt(o.x + o.w, o.z, 0).y : 0;
    const t = rayBox(from.x, from.y, from.z, _dir.x, _dir.y, _dir.z,
      x0, 0, z0, x0 + o.w + 1.1, groundY + (o.height || 3) + 0.9, z0 + o.d + 1.1);
    if (t != null && t < best) best = t;
  }
  if (best < 1) {
    const d = Math.max(1.4, len * best - 0.3);
    to.copy(from).addScaledVector(_dir, d);
  }
  return to;
}

function updateCamera(dt) {
  const wp = worldPos();
  const h = renderPose.h;
  const fx = Math.sin(h), fz = Math.cos(h);
  // Brief shake strictly from impacts, landings, stalls or bad shifts (never continuous RPM buzz at speed)
  const jolt = game.shake + (car.lugShake || 0) * 0.3;
  const imp = jolt > 0.002 ? jolt * 0.22 : 0;
  const sx = Math.sin(clockT * 83) * imp, sy = Math.cos(clockT * 97) * imp * 0.7;

  if (camMode === "fp") {
    const targetFov = (camera.aspect < 1 ? 66 : 62) + view.fov;
    if (camera.fov !== targetFov) { camera.fov = targetFov; camera.updateProjectionMatrix(); }
    camera.up.set(0, 1, 0);
    if (look.id === null) { // ease back to the road after a drag
      look.yaw *= Math.exp(-5 * dt);
      look.pitch *= Math.exp(-5 * dt);
    }
    // Light idle vibration ONLY in first person near idle RPM (fades out as RPM rises; diesel shakes more than gas)
    const engLive = state === "playing" && car.engineOn !== false && !car.stalled && (car.cranking || 0) <= 0;
    const spec = getVehicle(car.vehicleId);
    const isDiesel = spec.fuel === "diesel";
    const rpmFade = Math.max(0, 1 - Math.max(0, (car.rpm || 0) - spec.idleRpm) / 900);
    const idleVib = engLive && car.trans !== "clutch" ? (isDiesel ? 0.0011 : 0.00038) * rpmFade : 0;
    const glbEye = cockpit.getEye();
    const ex = look.back ? 0.02 : (glbEye ? glbEye[0] : 0.38);
    const ey = (glbEye ? glbEye[1] : 1.34 + seatRise()) + view.seat / 100 + Math.sin(clockT * (isDiesel ? 54 : 68)) * idleVib;
    const ez = look.back ? -0.35 : (glbEye ? glbEye[2] : -0.28);
    const gNow = carGround();
    const pitchSlope = gNow.pitch;
    const rollSlope = gNow.roll;
    _fpEuler.set(-Math.atan(pitchSlope), h, Math.atan(rollSlope), "YXZ");
    _fpBodyQuat.setFromEuler(_fpEuler);
    // The driver rides on the springs with the cabin, excluding engine-start shake so FP camera stays steady.
    _fpEuler.set(sprung.rotation.x - sus.startRx, sprung.rotation.y, sprung.rotation.z - sus.startRz, "YXZ");
    _fpSprungQuat.setFromEuler(_fpEuler);
    camera.position.set(ex + sx * 0.35, ey + sy * 0.35, ez).applyQuaternion(_fpSprungQuat);
    camera.position.y += sprung.position.y - sus.startY;
    camera.position.applyQuaternion(_fpBodyQuat);
    _fpBodyQuat.multiply(_fpSprungQuat);
    camera.position.x += wp.x;
    camera.position.y += gNow.y;
    camera.position.z += wp.z;
    _fpEuler.set(look.back ? -0.08 : look.pitch - 0.085, Math.PI + (look.back ? Math.PI : look.yaw), 0, "YXZ");
    _fpCamQuat.setFromEuler(_fpEuler).premultiply(_fpBodyQuat);
    camera.quaternion.copy(_fpCamQuat);
    snapCam = false;
    return;
  }

  // Chase, with free view. Drag orbits 360 degrees; after a short time driving
  // with no drag, the camera moves smoothly back behind the car.
  if (chasePointers.size === 0 && Math.abs(car.v) > 0.6) orbit.back += dt;
  else if (Math.abs(car.v) <= 0.6) orbit.back = 0;
  if (orbit.back > 2.2) {
    const m = 1 - Math.exp(-2.5 * dt);
    orbit.yaw += Math.atan2(Math.sin(-orbit.yaw), Math.cos(-orbit.yaw)) * m;
    orbit.pitch += (ORBIT_HOME.pitch - orbit.pitch) * m;
    orbit.dist += (ORBIT_HOME.dist - orbit.dist) * m;
  }
  orbit.yaw = Math.atan2(Math.sin(orbit.yaw), Math.cos(orbit.yaw));

  if (camera.fov !== 55) { camera.fov = 55; camera.updateProjectionMatrix(); }
  camera.up.set(0, 1, 0);
  const gy = carGround().y;
  _target.set(wp.x, gy + 1.3, wp.z);
  const a = h + Math.PI + orbit.yaw;
  const reach = orbit.dist * (camera.aspect < 1 ? 1.15 : 1); // a bit farther on upright phones, clear of the pedals
  const horiz = reach * Math.cos(orbit.pitch);
  _desired.set(
    wp.x + Math.sin(a) * horiz,
    gy + 1.3 + reach * Math.sin(orbit.pitch),
    wp.z + Math.cos(a) * horiz,
  );
  clampChase(_target, _desired);
  _desired.y = Math.max(_desired.y, (mapApi ? mapApi.surfaceAt(_desired.x + world.w / 2, _desired.z + world.d / 2, 0).y : 0) + 0.5);
  if (world.kind === "roam" && inGarage(renderPose.x, renderPose.z) && gy < 2 * G.h - 0.5) _desired.y = Math.min(_desired.y, gy + 2.7);
  const tx = renderPose.x, tz = renderPose.z;
  if (world.kind === "roam" && tx > 1140 && tx < 1300 && Math.abs(tz - 480) < 10) {
    _desired.y = Math.min(_desired.y, gy + 4.8);
    _desired.z = Math.max(471 - world.d / 2, Math.min(489 - world.d / 2, _desired.z));
  }
  // Lock chase distance to _desired (no speed-dependent lerp lag / mobile jitter)
  if (snapCam || chasePointers.size === 0) {
    camera.position.copy(_desired);
  } else {
    const k = 1 - Math.exp(-18 * dt);
    camera.position.lerp(_desired, k);
  }
  if (imp > 0) {
    camera.position.x += sx;
    camera.position.y += sy;
  }
  const fwdLook = Math.max(0, Math.cos(orbit.yaw)) * 1.4;
  _tmp.set(wp.x + fx * fwdLook, gy + (camera.aspect < 1 ? 0.75 : 1.05), wp.z + fz * fwdLook);
  camera.lookAt(_tmp);
  snapCam = false;
}

function updateMenuCamera(t) {
  camera.fov = 52;
  camera.up.set(0, 1, 0);
  const a = t * 0.06;
  const cx = 6, cz = 34;
  camera.position.set(cx + Math.sin(a) * 46, 27, cz + Math.cos(a) * 46);
  camera.lookAt(cx, 0, cz);
  camera.updateProjectionMatrix();
}

// ---------- Visuals ----------
let gaugeAcc = 0;
const launchHudCache = { msg: "", time: "" };
function updateLaunchHud() {
  const show = state === "playing" && mode === "roam" && (launch.armed || launch.result);
  launchHudEl.classList.toggle("hidden", !show);
  if (!show) return;
  let msg = "", time = "", ready = false;
  if (launch.result) {
    msg = launch.result.best ? "NEW BEST" : "0-100";
    time = launch.result.t.toFixed(2) + " s";
  } else if (launch.run) {
    msg = "GO!";
    time = launch.time.toFixed(2) + " s";
  } else if (car.launchHold) {
    msg = "LAUNCH READY";
    time = "4000 RPM";
    ready = true;
  } else {
    msg = "LAUNCH ARMED";
    time = launchBest != null ? "BEST " + launchBest.toFixed(2) + " s" : "BRAKE + GAS";
  }
  launchHudEl.classList.toggle("ready", ready);
  if (msg !== launchHudCache.msg) { launchHudCache.msg = msg; launchMsgEl.textContent = msg; }
  if (time !== launchHudCache.time) { launchHudCache.time = time; launchTimeEl.textContent = time; }
}

function updateVisuals(dt, now) {
  const wp = worldPos();
  const gNow = carGround(state === "playing" ? dt : 0);
  const h = renderPose.h;
  player.group.position.set(wp.x, gNow.y, wp.z);
  const pitchSlope = gNow.pitch;
  const rollSlope = gNow.roll;
  player.group.rotation.order = "YXZ";
  player.group.rotation.set(-Math.atan(pitchSlope), h, Math.atan(rollSlope));
  updateSuspension();
  const steerVis = (car.steer / CAR.maxSteer) * 2.5 * Math.PI;
  for (const p of player.steerPivots) p.rotation.y = -car.steer;
  if (player.wheelSpin) player.wheelSpin.rotation.z = steerVis;

  // Working car lights (headlights, brake lights, reverse lights, indicators) & rolling wheels
  updatePlayerCarLights(player, { car, input, signal, now, dt: state === "playing" ? dt : 0, highGfx: curTier().highCockpit });
  updateLights(glb);
  if (state === "playing") {
    drivingFx.update(dt, wp.x, wp.z, car, input, curTier().highCockpit);
  }

  // Target bay pulse
  if (targetFx) {
    const pulse = 0.5 + 0.5 * Math.sin(now / 220);
    const col = game.inside ? targetFx.onColor : targetFx.baseColor;
    targetFx.lineMat.color.copy(col);
    targetFx.fill.material.color.setHex(game.inside ? 0x7dffb2 : 0x5ef2ff);
    targetFx.fill.material.opacity = 0.12 + 0.14 * pulse;
    targetFx.pm.material.opacity = 0.65 + 0.35 * pulse;
  }

  // Gauges
  const gd = {
    speed: Math.abs(car.v) * 3.6,
    rpm: car.rpm,
    gear: gearLabel(car),
    auto: car.auto,
    trans: car.trans || (car.auto ? "auto" : "manual"),
    vehicleId: car.vehicleId,
    gas: car.gas,
    brake: car.brakeAmt,
    left: signal === -1 && now % 800 < 420,
    right: signal === 1 && now % 800 < 420,
    park: car.gear === "P" || input.hand || car.parkHold,
    slip: car.slip > 0.1,
    hit: game.hitCooldown > 0,
  };
  // Signal cancels after the wheel turns that way and comes back
  if (signal && car.steer * signal > 0.2) signalArmed = true;
  if (signalArmed && Math.abs(car.steer) < 0.04) { signal = 0; signalArmed = false; }
  gaugeAcc += dt;
  if (gaugeAcc >= (isTouch ? 0.05 : 0.03)) {
    gaugeAcc = 0;
    const gKey = `${Math.round(gd.speed)}|${Math.round(gd.rpm / 25)}|${gd.gear}|${gd.trans}|${gd.left ? 1 : 0}${gd.right ? 1 : 0}${gd.park ? 1 : 0}${gd.slip ? 1 : 0}${gd.hit ? 1 : 0}|${gd.vehicleId}|${car.stalled ? 1 : 0}${car.engineOn === false ? 1 : 0}`;
    if (gKey !== hudCache.gaugeKey) {
      hudCache.gaugeKey = gKey;
      if (camMode === "fp") {
        drawGauges(dashCtx, gd);
        dashTex.needsUpdate = true;
      }
      if (!gaugesEl.classList.contains("hidden")) drawGauges(gaugeCtx, gd);
    }
  }

  // HUD text
  if (mode === "challenge") {
    const tm = game.time.toFixed(1);
    if (tm !== hudCache.time) { hudCache.time = tm; timeEl.textContent = tm; }
    if (game.collisions !== hudCache.hits) { hudCache.hits = game.collisions; hitsEl.textContent = game.collisions; }
  }

  updateLaunchHud();

  // Engine sound follows RPM. Tyre squeal also plays during a launch run.
  const active = state === "playing";
  const engineLive = active && car.engineOn !== false && !car.stalled && (car.cranking || 0) <= 0;
  sound.setEngine(car.rpm + Math.sin(clockT * 31) * 130 * (car.lugShake || 0), engineLive, engineLive ? car.throttle : 0, car.vehicleId, camMode === "fp");
  sound.setSkid(active ? Math.max(car.slip, car.launchSlip || 0, (car.wheelSpin || 0) * 0.75) : 0);
  sound.setRoadWind(active ? car.v : 0, camMode === "fp", !car.air);
  if (active && sound._lastGear !== undefined && sound._lastGear !== car.gear) sound.shiftClunk();
  sound._lastGear = car.gear;
}

// ---------- Main loop ----------
const FIXED_DT = 1 / 60;
let last = performance.now();
let clockT = 0;
let physAcc = 0;
let shadowTick = 0;
let lastShadowX = 1e9, lastShadowZ = 1e9, lastShadowY = 1e9, lastShadowTod = -1;
let fpsCap = 0; // 0 = unlimited, 30, or 60
try { const sc = Number(localStorage.getItem("neondrift_fps_cap")); if (sc === 30 || sc === 60) fpsCap = sc; } catch (e) { /* ignore */ }
let lastRenderAt = 0;
const perfHud = byId("perf-hud");
const pfFps = byId("pf-fps"), pfMs = byId("pf-ms"), pfAvg = byId("pf-avg"), pfWorst = byId("pf-worst"), pfCalls = byId("pf-calls"), pfTris = byId("pf-tris"), pfTex = byId("pf-tex"), pfMode = byId("pf-mode");
let perfFrames = 0, perfAcc = 0, perfMsSum = 0, perfIntSum = 0, perfWorstMs = 0;
let slowPerfAcc = 0, suggestedLowerTier = false;
function showPerfTip(msg) {
  const tip = document.createElement("div");
  tip.textContent = msg;
  tip.style.cssText = "position:fixed;left:50%;bottom:18%;transform:translateX(-50%);z-index:20;padding:8px 14px;border-radius:10px;background:rgba(8,10,20,0.88);border:1px solid var(--accent);color:#fff;font:600 12px/1.3 var(--font-body);pointer-events:none;text-align:center;max-width:85vw;";
  document.body.appendChild(tip);
  setTimeout(() => tip.remove(), 5000);
}

function frame(now) {
  if (document.hidden) { last = now; requestAnimationFrame(frame); return; }
  if (fpsCap > 0 && now - lastRenderAt < (1000 / fpsCap) - 1.5) {
    requestAnimationFrame(frame);
    return;
  }
  const fStart = performance.now();
  const intervalMs = Math.max(0, now - last);
  lastRenderAt = now;
  const elapsed = Math.min((now - last) / 1000, 0.15);
  const dt = Math.min(elapsed, 0.05);
  last = now;
  clockT += dt;

  // Fixed 60 Hz physics accumulator for consistent jumps, suspension, and steering across refresh rates.
  if (state === "playing") {
    physAcc += elapsed;
    while (physAcc >= FIXED_DT && state === "playing") {
      prevPose.x = car.x;
      prevPose.z = car.z;
      prevPose.h = car.h;
      update(FIXED_DT);
      physAcc -= FIXED_DT;
    }
    syncRenderPose(physAcc / FIXED_DT);
  } else {
    physAcc = 0;
    syncRenderPose(1);
  }

  if (state === "playing") {
    if (todAuto) {
      timeOfDay = (timeOfDay + dt / (todCycleMin * 60)) % 1;
      applyTimeOfDay();
    }
    updateTraffic(dt); syncAutoShifter();
  }
  updateVisuals(dt, now);
  if (state === "playing" || state === "paused" || state === "complete") {
    if (state === "playing") updateCamera(dt);
  } else {
    updateMenuCamera(clockT);
  }
  updateMap(dt);
  const tier = curTier();
  // City ambient boost + 4 pooled real street PointLights on the nearest lamps (Medium/High)
  const inCity = !world || world.kind !== "roam" || (car.x < 560 && car.z < 520);
  cityGlow += ((inCity ? 1 : 0) - cityGlow) * Math.min(1, dt * 2.5);
  hemiLight.intensity = baseHemiI + 0.28 * todGlow * cityGlow;
  sun.intensity = baseSunI + 0.16 * todGlow * cityGlow;
  const lampOn = Math.max(0, Math.min(1, (todGlow - 0.18) / 0.42));
  if (tier.spot && lampOn > 0.04 && worldLamps.length) {
    const px = player.group.position.x, pz = player.group.position.z;
    for (let k = 0; k < 4; k++) { _slIdx[k] = -1; _slD2[k] = 2304; }
    for (let i = 0; i < worldLamps.length; i++) {
      const l = worldLamps[i], dx = l.x - px, dz = l.z - pz, d2 = dx * dx + dz * dz;
      if (d2 >= _slD2[3]) continue;
      let pos = 3;
      while (pos > 0 && d2 < _slD2[pos - 1]) {
        _slD2[pos] = _slD2[pos - 1]; _slIdx[pos] = _slIdx[pos - 1]; pos--;
      }
      _slD2[pos] = d2; _slIdx[pos] = i;
    }
    for (let k = 0; k < 4; k++) {
      const idx = _slIdx[k], pl = streetLights[k];
      if (idx < 0) { pl.intensity = 0; continue; }
      const l = worldLamps[idx], d = Math.sqrt(_slD2[k]);
      const fade = Math.max(0, Math.min(1, (48 - d) / 20));
      pl.position.set(l.x, l.y, l.z);
      pl.intensity = lampOn * 32 * fade;
    }
  } else {
    for (let k = 0; k < 4; k++) streetLights[k].intensity = 0;
  }
  if (tier.shadows) { // shadows update only when car moves > 0.35m or sun angle changes (~0.5 deg)
    const p = player.group.position;
    const so = _todCurSunOff;
    sun.position.set(p.x + so[0], p.y + so[1], p.z + so[2]);
    sun.target.position.copy(p);
    shadowTick++;
    const moved = Math.abs(p.x - lastShadowX) + Math.abs(p.z - lastShadowZ) + Math.abs(p.y - lastShadowY);
    if (Math.abs(timeOfDay - lastShadowTod) > 0.0014 || (moved > 0.55 && shadowTick % 4 === 0)) {
      renderer.shadowMap.needsUpdate = true;
      lastShadowX = p.x; lastShadowZ = p.z; lastShadowY = p.y; lastShadowTod = timeOfDay;
    }
  }
  roadReflector.mesh.position.set(player.group.position.x, 0.026, player.group.position.z);
  roadReflector.mesh.visible = tier.reflector && player.group.position.y < 0.02; // flat mirror: level ground only on High
  const inCar = camMode === "fp" && world && state !== "menu";
  cockpit.show(!!inCar);
  const activeId = car.vehicleId || "civic";
  const isCivic = activeId === "civic";
  const hideAllExterior = inCar && cockpit.hasGlb();
  for (const part of civicBodyParts) {
    if (part === player.hood) part.visible = !!inCar && !hideAllExterior;
    else if (part === player.roof || part === player.body) part.visible = isCivic && !inCar;
    else part.visible = isCivic && !hideAllExterior;
  }
  for (const [vid, vg] of Object.entries(variantGroups)) vg.visible = vid === activeId && !inCar;
  player.interior.visible = !!inCar;
  syncModel(inCar);
  if (skyDome.uniforms.uCloudAmt.value > 0) skyDome.uniforms.uTime.value = clockT;
  if (mapMats?.water) mapMats.water.uniforms.uTime.value = clockT;
  const skipPausedRender = state === "paused" && !picker?.open && !pauseDirty;
  if (!skipPausedRender) {
    if (state === "paused") updateCamera(0);
    renderer.info.reset();
    // Light bloom: every graphics tier, including Low; respects OFF / PARK / LOW / HIGH switch.
    const lm = updateLights.main || "low";
    const headAmt = lm === "off" ? 0 : lm === "park" ? 0.45 : lm === "high" ? 1.15 : 1;
    const tailAmt = lm === "off" ? 0 : 1;
    playerGlow.update(camera, { night: todGlow, brake: car.brakeAmt, head: headAmt, tail: tailAmt, vehicle: car.vehicleId, show: !inCar });
    for (const tc of trafficCars) if (tc.mesh.visible) tc.glow.update(camera, { night: todGlow, vehicle: "traffic" });
    if (inCar) {
      cockpit.update(car, player.wheelSpin.rotation.z, dt, todGlow > 0.25);
      cockpit.render(renderer, scene, camera);
    }
    if (tier.reflector && roadReflector.mesh.visible && shadowTick % 4 === 2) {
      roadReflector.render(renderer, scene, camera, worldGroup, player);
    }
    if (picker?.open) picker.render(renderer);
    else renderer.render(scene, camera);
    if (state === "paused") pauseDirty = false;
  }
  if (state === "playing" && gfxQuality !== "low" && !suggestedLowerTier) {
    if (intervalMs > 38) {
      slowPerfAcc += elapsed;
      if (slowPerfAcc >= 4.0) {
        suggestedLowerTier = true;
        showPerfTip("Frame time is high — try a lower Graphics quality in Pause → Display.");
      }
    } else {
      slowPerfAcc = Math.max(0, slowPerfAcc - elapsed * 2);
    }
  }
  if (perfHud && !perfHud.classList.contains("hidden")) {
    perfFrames++;
    perfMsSum += performance.now() - fStart;
    perfIntSum += intervalMs;
    if (intervalMs > perfWorstMs) perfWorstMs = intervalMs;
    perfAcc += elapsed;
    if (perfAcc >= 0.25) {
      const fps = Math.round(perfFrames / perfAcc);
      const ms = (perfMsSum / perfFrames).toFixed(1);
      const avgInt = (perfIntSum / perfFrames).toFixed(1);
      const worstInt = perfWorstMs.toFixed(1);
      if (pfFps) pfFps.textContent = String(fps);
      if (pfMs) pfMs.textContent = `${ms} ms`;
      if (pfAvg) pfAvg.textContent = `${avgInt} ms`;
      if (pfWorst) pfWorst.textContent = `${worstInt} ms`;
      if (pfCalls) pfCalls.textContent = String(renderer.info.render.calls);
      if (pfTris) pfTris.textContent = String(renderer.info.render.triangles);
      if (pfTex) pfTex.textContent = String(renderer.info.memory.textures);
      if (pfMode) pfMode.textContent = `${tier.short} · ${camMode === "fp" ? "FP" : "CH"}${fpsCap ? " · " + fpsCap : ""}`;
      perfFrames = 0; perfAcc = 0; perfMsSum = 0; perfIntSum = 0; perfWorstMs = 0;
    }
  }
  requestAnimationFrame(frame);
}

// ---------- Input ----------
const GEAR_KEYS = { r: "R", n: "N", p: "P", g: "D" };

window.addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if (editingLayout) {
    if (k === "escape") exitLayoutEditor(false);
    return;
  }
  if (listeningAction) {
    e.preventDefault();
    if (k === "escape") { listeningAction = null; renderKeyList(); return; }
    const res = rebindKey(keys, listeningAction, k, false);
    if (res.ok) {
      keys = res.keys;
      saveKeys(keys);
      listeningAction = null;
      pendingSwap = null;
      if (conflictEl) conflictEl.classList.add("hidden");
      renderKeyList();
      updateKeyHint();
    } else if (res.reason === "conflict") {
      pendingSwap = { actionId: listeningAction, newKey: k };
      if (conflictMsg) conflictMsg.textContent = `${formatKey(k)} is already bound to "${res.conflictLabel}". Swap?`;
      if (conflictEl) conflictEl.classList.remove("hidden");
      listeningAction = null;
      renderKeyList();
    }
    return;
  }
  if (k === "f3" && !e.repeat) { e.preventDefault(); if (perfHud) perfHud.classList.toggle("hidden"); return; }
  if (k === "escape") {
    if (ctrlModal && !ctrlModal.classList.contains("hidden")) { closeControlsModal(); return; }
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
    if (state === "playing") pauseGame();
    else if (state === "paused") resumeGame();
    return;
  }
  if (ctrlModal && !ctrlModal.classList.contains("hidden")) return;
  if (k === "arrowleft" || k === "arrowright" || k === "arrowup" || k === "arrowdown" || k === " ") e.preventDefault();
  sound.wake();
  input.gasAmt = input.brakeAmt = 1; // keys are full pedal
  if (matchActionKey(keys, "gas", k)) input.up = true;
  if (matchActionKey(keys, "brake", k)) input.down = true;
  if (matchActionKey(keys, "left", k)) input.left = true;
  if (matchActionKey(keys, "right", k)) input.right = true;
  if (matchActionKey(keys, "hand", k)) input.hand = true;
  if (matchActionKey(keys, "clutch", k)) { input.clutch = true; input.clutchAmt = 1; }
  if (matchActionKey(keys, "lookBack", k)) look.back = true;

  if (matchActionKey(keys, "fullscreen", k) && !e.repeat) { toggleFullscreen(); return; }
  if (k === "enter" && !e.repeat) {
    const primary = panel.querySelector(".btn:not(.btn-ghost):not([disabled])");
    if (primary && (state === "menu" || state === "paused" || state === "complete")) primary.click();
    return;
  }
  if (state !== "playing" || e.repeat) return;
  if (matchActionKey(keys, "camera", k)) cycleCamera();
  if (k === "t") cycleTimeOfDay();
  if (k === "v") cycleVehicle();
  else if (matchActionKey(keys, "launch", k)) toggleLaunch();
  else if (k === "z") setSignal(-1);
  else if (k === "x") setSignal(1);
  else if (matchActionKey(keys, "ignition", k)) { beginIgnAction(); }
  else if (matchActionKey(keys, "gearM", k) && car.trans !== "clutch") {
    const slot = activeSlot();
    setGear(car, slot === "M" ? "D" : "M");
    syncUi();
  }
  else if (matchActionKey(keys, "shiftUp", k)) {
    if (car.trans === "clutch") {
      const ok = shiftUp(car, input.clutch);
      if (!ok && (car.grindEvent || 0) > 0.2) { sound.grind(); flashGrind(); }
    } else {
      if (car.gear === "D" && car.trans !== "manual") setGear(car, "M");
      shiftUp(car);
    }
    syncUi();
  }
  else if (matchActionKey(keys, "shiftDown", k)) {
    if (car.trans === "clutch") {
      const ok = shiftDown(car, input.clutch);
      if (!ok && (car.grindEvent || 0) > 0.2) { sound.grind(); flashGrind(); }
    } else {
      if (car.gear === "D" && car.trans !== "manual") setGear(car, "M");
      shiftDown(car);
    }
    syncUi();
  }
  else if (car.trans === "clutch" && k >= "1" && k <= "6") {
    const res = selectHPattern(car, Number(k), input.clutch);
    if (!res.ok && res.reason === "grind") { sound.grind(); flashGrind(); }
    else if (res.overRev) { game.shake = Math.max(game.shake, 0.18); sus.pitch.v += 0.35; }
    syncUi();
  }
  else if (car.trans === "clutch" && (matchActionKey(keys, "gearR", k) || matchActionKey(keys, "gearN", k))) {
    const slot = matchActionKey(keys, "gearR", k) ? "R" : "N";
    const res = selectHPattern(car, slot, input.clutch);
    if (!res.ok) { sound.grind(); flashGrind(); }
    syncUi();
  }
  else if (car.trans !== "clutch") {
    if (matchActionKey(keys, "gearP", k)) { trySelectGear("P"); }
    else if (matchActionKey(keys, "gearR", k)) { trySelectGear("R"); }
    else if (matchActionKey(keys, "gearN", k)) { trySelectGear("N"); }
    else if (matchActionKey(keys, "gearD", k)) { trySelectGear("D"); }
  }
});

window.addEventListener("keyup", (e) => {
  const k = e.key.toLowerCase();
  if (matchActionKey(keys, "gas", k)) input.up = false;
  if (matchActionKey(keys, "brake", k)) input.down = false;
  if (matchActionKey(keys, "left", k)) input.left = false;
  if (matchActionKey(keys, "right", k)) input.right = false;
  if (matchActionKey(keys, "hand", k)) input.hand = false;
  if (matchActionKey(keys, "clutch", k)) { input.clutch = false; input.clutchAmt = 0; }
  if (matchActionKey(keys, "ignition", k)) endIgnAction();
  if (matchActionKey(keys, "lookBack", k)) look.back = false;
});

window.addEventListener("blur", clearInput);

// Touch buttons: steering, gas, brake, handbrake (per-pointer tracking for 3+ finger multi-touch)
document.querySelectorAll(".tbtn[data-key]:not(.pedal)").forEach((btn) => {
  const key = btn.dataset.key, ptrs = new Set();
  const on = (e) => {
    if (editingLayout) return;
    e.preventDefault();
    sound.wake();
    if (e.pointerId != null) ptrs.add(e.pointerId);
    input[key] = true;
    btn.classList.add("active");
    if (btn.setPointerCapture && e.pointerId != null) {
      try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
  };
  const off = (e) => {
    if (e) {
      e.preventDefault();
      if (e.pointerId != null) ptrs.delete(e.pointerId);
    }
    if (ptrs.size > 0) return;
    input[key] = false;
    btn.classList.remove("active");
  };
  btn.addEventListener("pointerdown", on);
  btn.addEventListener("pointerup", off);
  btn.addEventListener("pointercancel", off);
  btn.addEventListener("lostpointercapture", off);
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
});

// Prevent mobile browsers from hijacking 3+ finger touches as system/pinch gestures during play,
// without blocking normal click events on side/HUD buttons (Pause, Cam, LC, Lights, etc.).
const gameWrapEl = byId("game-wrap");
if (gameWrapEl) {
  const guardMultiTouch = (e) => {
    if (state !== "playing" || editingLayout) return;
    if (e.target && e.target.closest && e.target.closest(".side-btns, button:not(.tbtn), input, select, a")) return;
    if (e.touches && e.touches.length < 2 && !(e.target && e.target.closest && e.target.closest(".tbtn, .pedal, .steer-wheel"))) return;
    e.preventDefault();
  };
  gameWrapEl.addEventListener("touchstart", guardMultiTouch, { passive: false });
  gameWrapEl.addEventListener("touchmove", guardMultiTouch, { passive: false });
}

// Lever pedals: the higher the finger, the harder the press. Slide to adjust.
document.querySelectorAll(".pedal").forEach((btn) => {
  const key = btn.dataset.key, amt = key === "up" ? "gasAmt" : key === "down" ? "brakeAmt" : key === "clutch" ? "clutchAmt" : null;
  let id = null;
  const press = (e) => {
    const r = btn.getBoundingClientRect();
    const frac = Math.max(key === "clutch" ? 0 : 0.1, Math.min(1, (r.bottom - e.clientY) / (r.height * 0.85)));
    if (amt) input[amt] = frac;
    input[key] = frac > 0.02;
    btn.classList.add("pressed");
    btn.style.setProperty("--fill", `${Math.round(frac * 100)}%`);
  };
  const release = (e) => {
    if (e.pointerId !== id) return;
    id = null;
    if (amt) input[amt] = 0;
    input[key] = false;
    btn.classList.remove("pressed");
    if (key !== "clutch") btn.style.setProperty("--fill", "0%");
  };
  btn.addEventListener("pointerdown", (e) => {
    if (editingLayout || id !== null) return;
    e.preventDefault();
    sound.wake();
    id = e.pointerId;
    try { btn.setPointerCapture(id); } catch (err) { /* ignore */ }
    press(e);
  });
  btn.addEventListener("pointermove", (e) => { if (!editingLayout && e.pointerId === id) press(e); });
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) btn.addEventListener(ev, release);
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
});

// Vertical automatic selector: tap OR drag smoothly between P, R, N, D, M
if (autoTrack) {
  let trackPtr = null;
  const pickSlot = (clientY) => {
    const rect = autoTrack.getBoundingClientRect();
    const rel = (clientY - rect.top - 6) / Math.max(1, rect.height - 12);
    const idx = Math.max(0, Math.min(GEAR_SLOTS.length - 1, Math.floor(rel * GEAR_SLOTS.length)));
    trySelectGear(GEAR_SLOTS[idx]);
  };
  autoTrack.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    sound.wake();
    trackPtr = e.pointerId;
    try { autoTrack.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    pickSlot(e.clientY);
  });
  autoTrack.addEventListener("pointermove", (e) => {
    if (e.pointerId !== trackPtr) return;
    pickSlot(e.clientY);
  });
  const endTrack = (e) => { if (e.pointerId === trackPtr) trackPtr = null; };
  autoTrack.addEventListener("pointerup", endTrack);
  autoTrack.addEventListener("pointercancel", endTrack);
}
// + / - buttons beside M (auto-enter M if pressed from D, no clutch needed)
document.querySelectorAll("[data-shift]").forEach((btn) => {
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    sound.wake();
    if (car.gear === "D" && car.trans !== "manual") setGear(car, "M");
    const ok = btn.dataset.shift === "up" ? shiftUp(car, input.clutch) : shiftDown(car, input.clutch);
    if (car.trans === "clutch" && !ok && (car.grindEvent || 0) > 0.2) { sound.grind(); flashGrind(); }
    btn.classList.add("active");
    syncAutoShifter();
  });
  const off = () => btn.classList.remove("active");
  btn.addEventListener("pointerup", off);
  btn.addEventListener("pointercancel", off);
  btn.addEventListener("pointerleave", off);
});
// Keep legacy handler reference harmless if empty
document.querySelectorAll(".tbtn[data-shift-unused]").forEach((btn) => {
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    sound.wake();
    const ok = btn.dataset.shift === "up" ? shiftUp(car, input.clutch) : shiftDown(car, input.clutch);
    if (car.trans === "clutch" && !ok && (car.grindEvent || 0) > 0.2) { sound.grind(); flashGrind(); }
    btn.classList.add("active");
  });
  const off = () => btn.classList.remove("active");
  btn.addEventListener("pointerup", off);
  btn.addEventListener("pointercancel", off);
  btn.addEventListener("pointerleave", off);
});

// Overlay buttons
panel.addEventListener("click", (e) => {
  const b = e.target.closest("[data-action]");
  if (!b || b.disabled) return;
  b.blur();
  sound.wake();
  const act = b.dataset.action;
  if (act === "roam") startFreeRoam();
  else if (act === "levels") showLevels();
  else if (act === "settings") showSettings();
  else if (act === "level") startChallenge(Number(b.dataset.level));
  else if (act === "menu") showMenu();
  else if (act === "resume") resumeGame();
  else if (act === "restart") {
    if (mode === "challenge") startChallenge(levelIndex);
    else startFreeRoam();
  } else if (act === "next") startChallenge(levelIndex + 1);
  else if (act === "camera") cycleCamera();
  else if (act === "trans") toggleTransmission();
  else if (act === "drv") {
    const cur = car.drivetrain || "fwd";
    car.drivetrain = cur === "fwd" ? "rwd" : cur === "rwd" ? "awd" : "fwd";
    try { localStorage.setItem("neondrift_drv", car.drivetrain); } catch (err) { /* ignore */ }
    syncDrvBtn();
    refreshSettingsView();
  } else if (act === "antistall") {
    car.antiStall = !car.antiStall;
    try { localStorage.setItem("neondrift_antistall", car.antiStall ? "1" : "0"); } catch (err) { /* ignore */ }
    syncUi();
    refreshSettingsView();
  } else if (act === "tilt") {
    setTilt(!tilt.on).then(() => refreshSettingsView());
  } else if (act === "tilt-invert") {
    tilt.invert = !tilt.invert;
    saveTiltSettings();
    refreshSettingsView();
  } else if (act === "tilt-zero") {
    tilt.recenter();
    const el = panel.querySelector('[data-action="tilt-zero"] .setting-val');
    if (el) { el.textContent = "Centered!"; setTimeout(() => { if (el.isConnected) el.textContent = "Zero"; }, 900); }
  } else if (act === "vehicle") {
    returnToAfterPick = state === "paused" ? "paused" : "settings";
    resumeAfterPick = false;
    picker.show();
  } else if (act === "tod") {
    cycleTimeOfDay();
    refreshSettingsView();
  } else if (act === "tod-auto") {
    todAuto = !todAuto;
    try { localStorage.setItem("neondrift_tod_auto", todAuto ? "1" : "0"); } catch (err) { /* ignore */ }
    refreshSettingsView();
  } else if (act === "tod-len") {
    todCycleMin = todCycleMin === 10 ? 20 : todCycleMin === 20 ? 5 : 10;
    try { localStorage.setItem("neondrift_tod_len", String(todCycleMin)); } catch (err) { /* ignore */ }
    refreshSettingsView();
  } else if (act === "gfx") {
    gfxQuality = gfxQuality === "low" ? "medium" : gfxQuality === "medium" ? "high" : "low";
    syncCustomFromPreset(gfxQuality);
    saveGfxSettings();
    applyGraphics();
    refreshSettingsView();
  } else if (act === "gfx-lod") {
    gfxQuality = "custom";
    gfxCustom.lod = gfxCustom.lod === "low" ? "medium" : gfxCustom.lod === "medium" ? "high" : "low";
    saveGfxSettings();
    applyGraphics();
    refreshSettingsView();
  } else if (act === "gfx-shadows") {
    gfxQuality = "custom";
    const opts = [0, 512, 1024, 2048];
    const idx = opts.indexOf(gfxCustom.shadowSize);
    gfxCustom.shadowSize = opts[(idx + 1) % opts.length];
    saveGfxSettings();
    applyGraphics();
    refreshSettingsView();
  } else if (act === "gfx-refl") {
    gfxQuality = "custom";
    gfxCustom.reflector = !gfxCustom.reflector;
    saveGfxSettings();
    applyGraphics();
    refreshSettingsView();
  } else if (act === "gfx-env") {
    gfxQuality = "custom";
    gfxCustom.env = !gfxCustom.env;
    saveGfxSettings();
    applyGraphics();
    refreshSettingsView();
  } else if (act === "gfx-mirrors") {
    gfxQuality = "custom";
    gfxCustom.highCockpit = !gfxCustom.highCockpit;
    saveGfxSettings();
    applyGraphics();
    refreshSettingsView();
  } else if (act === "fullscreen") {
    toggleFullscreen();
    setTimeout(refreshSettingsView, 120);
  } else if (act === "mute") {
    sound.setMuted(!sound.isMuted());
    syncMuteBtn();
    refreshSettingsView();
  } else if (act === "controls") openControlsModal("keys");
  else if (act === "fpscap") {
    fpsCap = fpsCap === 0 ? 60 : fpsCap === 60 ? 30 : 0;
    try { localStorage.setItem("neondrift_fps_cap", String(fpsCap)); } catch (err) { /* ignore */ }
    refreshSettingsView();
  } else if (act === "perf") {
    if (perfHud) perfHud.classList.toggle("hidden");
    refreshSettingsView();
  }
});

pauseBtn.addEventListener("click", () => {
  pauseBtn.blur();
  if (state === "playing") pauseGame();
  else if (state === "paused") resumeGame();
});
camBtn.addEventListener("click", () => { camBtn.blur(); if (state === "playing" || state === "paused") cycleCamera(); });
lcBtn.addEventListener("click", () => { lcBtn.blur(); sound.wake(); toggleLaunch(); });
if (transBtn) transBtn.addEventListener("click", () => { transBtn.blur(); toggleTransmission(); });
if (ignBtn) {
  ignBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); ignBtn.blur(); beginIgnAction(); });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) ignBtn.addEventListener(ev, endIgnAction);
  ignBtn.addEventListener("contextmenu", (e) => e.preventDefault());
}
if (drvBtn) {
  drvBtn.addEventListener("click", () => {
    drvBtn.blur();
    const cur = car.drivetrain || "fwd";
    car.drivetrain = cur === "fwd" ? "rwd" : cur === "rwd" ? "awd" : "fwd";
    try { localStorage.setItem("neondrift_drv", car.drivetrain); } catch (e) { /* ignore */ }
    syncDrvBtn();
  });
}
try {
  const savedDrv = localStorage.getItem("neondrift_drv");
  if (savedDrv === "fwd" || savedDrv === "rwd" || savedDrv === "awd") car.drivetrain = savedDrv;
} catch (e) { /* ignore */ }
syncDrvBtn();
try { car.antiStall = localStorage.getItem("neondrift_antistall") === "1"; } catch (e) { /* ignore */ }
if (antiStallBtn) {
  antiStallBtn.addEventListener("click", () => {
    antiStallBtn.blur();
    car.antiStall = !car.antiStall;
    try { localStorage.setItem("neondrift_antistall", car.antiStall ? "1" : "0"); } catch (e) { /* ignore */ }
    syncUi();
  });
}
// Gear lever: drag the knob through the H gate and let go in a gear.
const hsKnob = byId("hs-knob");
const hsGrid = hsKnob.parentElement;
let leverPtr = null;
let leverAt = null;
const leverSlot = () => (car.gear === "D" ? String(car.gearIdx) : car.gear === "R" ? "R" : "N");
const near = (p, slot) => Math.hypot(slotPos(slot).x - p.x, slotPos(slot).y - p.y) < 22;
// The lever can only change column by going back through the neutral rail
function moveLever(e) {
  const p = gatePoint(e), ny = slotPos("N").y;
  leverAt = Math.abs(leverAt.y - ny) > 1 && Math.abs(p.x - leverAt.x) > 1 ? { x: leverAt.x, y: ny } : p;
  placeKnob(leverAt);
}

const slotPos6Shown = () => hsBtns.find((x) => x.dataset.slot === "6").style.display !== "none";
function slotPos(slot) {
  const b = hsBtns.find((x) => x.dataset.slot === slot);
  return { x: b.offsetLeft + b.offsetWidth / 2, y: b.offsetTop + b.offsetHeight / 2 };
}
function placeKnob(p, label) {
  hsKnob.style.left = `${p.x}px`;
  hsKnob.style.top = `${p.y}px`;
  if (label) hsKnob.textContent = label;
}
// Keep the lever on the neutral rail or inside one of the gear columns.
function gatePoint(e) {
  const r = hsGrid.getBoundingClientRect();
  const k = r.width / hsGrid.offsetWidth || 1;
  const px = (e.clientX - r.left) / k, py = (e.clientY - r.top) / k;
  const n = slotPos("N");
  const five = !slotPos6Shown();
  const columns = (five ? [["1", "2"], ["3", "4"], ["5", "R"]] : [["1", "2"], ["3", "4"], ["5", "6"], [null, "R"]]).map(([up, down]) => {
    const d = slotPos(down);
    return { x: d.x, top: up ? slotPos(up).y : n.y, bottom: d.y };
  });
  if (Math.abs(py - n.y) < 16) return { x: Math.max(columns[0].x, Math.min(columns[columns.length - 1].x, px)), y: n.y };
  const col = columns.reduce((best, c) => (Math.abs(c.x - px) < Math.abs(best.x - px) ? c : best));
  return { x: col.x, y: Math.max(col.top, Math.min(col.bottom, py)) };
}
function nearestSlot(p) {
  if (Math.abs(p.y - slotPos("N").y) < 16) return "N";
  const dist = (s) => Math.hypot(slotPos(s).x - p.x, slotPos(s).y - p.y);
  return ["1", "2", "3", "4", "5", "6", "R"].filter((s) => s !== "6" || slotPos6Shown()).reduce((a, b) => (dist(b) < dist(a) ? b : a));
}
function engageSlot(slot) {
  const res = selectHPattern(car, slot, input.clutch);
  if (!res.ok && (res.reason === "grind" || res.reason === "speed")) { sound.grind(); flashGrind(); }
  else if (res.overRev) { game.shake = Math.max(game.shake, 0.18); sus.pitch.v += 0.35; }
  syncUi();
}
hsGrid.addEventListener("pointerdown", (e) => {
  if (editingLayout || leverPtr !== null) return;
  e.preventDefault();
  sound.wake();
  // A shift starts only by grabbing the knob on the current gear
  const r = hsGrid.getBoundingClientRect(), k = r.width / hsGrid.offsetWidth || 1;
  if (!near({ x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }, leverSlot())) return;
  leverAt = slotPos(leverSlot());
  leverPtr = e.pointerId;
  hsKnob.classList.add("dragging");
  try { hsGrid.setPointerCapture(leverPtr); } catch (err) { /* ignore */ }
});
hsGrid.addEventListener("pointermove", (e) => {
  if (e.pointerId === leverPtr) moveLever(e);
});
for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) {
  hsGrid.addEventListener(ev, (e) => {
    if (e.pointerId !== leverPtr) return;
    leverPtr = null;
    hsKnob.classList.remove("dragging");
    if (ev === "pointerup") moveLever(e);
    const slot = nearestSlot(leverAt);
    // Same gear or released between gates: snap back silently
    if (ev === "pointerup" && slot !== leverSlot() && near(leverAt, slot)) engageSlot(slot);
    else syncUi();
  });
}
hsGrid.addEventListener("contextmenu", (e) => e.preventDefault());

function syncMuteBtn() {
  if (!muteBtn) return;
  muteBtn.classList.toggle("muted", sound.isMuted());
  muteBtn.setAttribute("aria-label", sound.isMuted() ? "Unmute sound" : "Mute sound");
}
for (const [id, s] of [["sig-l", -1], ["sig-r", 1]]) {
  byId(id).addEventListener("click", (e) => { e.currentTarget.blur(); setSignal(s); });
}
const fullBtnEl = byId("full-btn");
if (fullBtnEl) {
  fullBtnEl.addEventListener("click", (e) => { e.currentTarget.blur(); toggleFullscreen(); });
  if (!document.documentElement.requestFullscreen) fullBtnEl.classList.add("hidden");
}
// ---------- GLB car bodies, paint and car selection ----------
const BASE_SIZE = { hw: CAR.hw, hl: CAR.hl };
let glb = null, glbId = null;
// Own paint material, so painting the player never recolors parked or traffic cars.
const sharedPaint = player.body.material, ownPaint = sharedPaint.clone();
for (const root of civicBodyParts) root.traverse((o) => { if (o.material === sharedPaint) o.material = ownPaint; });
const paintOf = (id) => {
  try { const p = localStorage.getItem(`neondrift_paint_${id}`); if (p) return p; } catch (e) { /* ignore */ }
  return `#${getVehicle(id).defaultColor.toString(16).padStart(6, "0")}`;
};
function paintCar() {
  const col = paintOf(car.vehicleId);
  ownPaint.color.set(col);
  variantMats[car.vehicleId]?.color.set(col);
  if (glb?.paints) { for (const pm of glb.paints) pm.color.set(col); }
  else glb?.paint?.color.set(col);
  cockpit?.setPaint?.(col);
  markPauseDirty();
}
function setPaint(id, col) {
  try { localStorage.setItem(`neondrift_paint_${id}`, col); } catch (e) { /* ignore */ }
  paintCar();
  markPauseDirty();
}
const loadBox = document.createElement("div");
loadBox.className = "car-load";
loadBox.hidden = true;
loadBox.innerHTML = '<span></span><progress max="1" value="0"></progress>';
canvas.parentElement.appendChild(loadBox);
function useModel(id) {
  if (glb) { sprung.remove(glb.body); player.group.remove(glb.wheels); }
  glb = null; glbId = id;
  loadBox.hidden = true;
  if (!getVehicle(id).model) return;
  const name = getVehicle(id).short, text = loadBox.firstChild, bar = loadBox.lastChild;
  text.textContent = `Loading ${name}`; bar.hidden = false; bar.value = 0; loadBox.hidden = false;
  loadCar(id, player, (f) => { bar.value = f; }).then((m) => {
    if (glbId !== id || glb) return;
    glb = m; loadBox.hidden = true;
    sprung.add(m.body); player.group.add(m.wheels);
    m.setClearcoat?.(curTier().env);
    paintCar(); picker?.refresh();
  }).catch((err) => {
    console.warn(err);
    if (glbId !== id) return;
    text.textContent = `${name} model did not load. Showing the simple car.`; bar.hidden = true;
    setTimeout(() => { if (glbId === id && !glb) loadBox.hidden = true; }, 4000);
  });
}
// Taller cars seat the driver higher: cabin, hood and eye rise together.
function seatRise() { return getVehicle(car.vehicleId).seatRise || 0; }
const hoodY = player.hood.position.y;
const updateLights = makeLights({
  player, night: () => todGlow, spotEnabled: () => curTier().spot,
  typing: () => /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || ""),
});
function syncModel(inCar) {
  player.interior.position.y = cockpit.hasGlb() ? 0 : seatRise();
  player.hood.position.y = hoodY + seatRise();
  Object.assign(CAR, glb ? { hw: glb.hw, hl: glb.hl } : BASE_SIZE);
  for (const w of wheelSet) w.visible = !glb;
  if (!glb) return;
  if (variantGroups[glbId]) variantGroups[glbId].visible = false;
  for (const part of civicBodyParts) part.visible = !!inCar && !cockpit.hasGlb() && part === player.hood;
  glb.body.visible = !inCar;
  if (glb.interior) glb.interior.visible = false; // keep GLB interior hidden outside first-person
  for (const w of glb.parts) {
    w.pivot.rotation.order = "YXZ";
    w.pivot.rotation.x = (player.wheelAngle * 0.33) / w.r;
    w.pivot.rotation.y = w.front ? -car.steer : 0;
    w.pivot.position.y = w.y - droop + Math.max(-0.08, Math.min(0.36, sus.wheelBump[w.name]?.x || 0));
    w.pivot.visible = !inCar;
  }
}
let picker = null, resumeAfterPick = false, returnToAfterPick = null;
function previewCar() {
  const g = new THREE.Group();
  if (glb) {
    g.add(glb.body.clone(), glb.wheels.clone());
    g.traverse((o) => { o.visible = !o.userData?.isInterior; });
  }
  else {
    const body = variantGroups[car.vehicleId];
    for (const part of body ? [body] : civicBodyParts) {
      if (part === player.hood || part.isLight) continue;
      const c = part.clone(); c.visible = true; g.add(c);
    }
    for (const w of wheelSet) { const c = w.clone(); c.visible = true; g.add(c); }
  }
  g.traverse((o) => { if (o.isLight) o.visible = false; });
  g.visible = true;
  for (const o of g.children) o.visible = true;
  return g;
}

function applyVehicle(id) {
  const spec = getVehicle(id);
  car.vehicleId = spec.id;
  car.rpm = Math.max(spec.idleRpm, Math.min(spec.redline, car.rpm));
  player.group.scale.set(1, 1, 1); // real distinct 3D bodies, no stretched scaling
  const isCivic = spec.id === "civic";
  const inCar = camMode === "fp" && world && state !== "menu";
  for (const part of civicBodyParts) part.visible = isCivic && !(inCar && (cockpit.hasGlb() || part === player.body || part === player.roof));
  for (const [vid, vg] of Object.entries(variantGroups)) vg.visible = vid === spec.id && !inCar;
  const cb = byId("car-btn");
  if (cb) { cb.textContent = spec.short; cb.title = `${spec.name} (${spec.fuel.toUpperCase()}) · Press V to switch`; }
  cockpit?.setVehicle?.(spec.id);
  snapPose();
  try { localStorage.setItem("neondrift_car", spec.id); } catch (e) { /* ignore */ }
  if (glbId !== spec.id || (!glb && spec.model)) useModel(spec.id);
  paintCar();
  markPauseDirty();
}
function cycleVehicle() {
  const idx = VEHICLE_ORDER.indexOf(car.vehicleId || "civic");
  applyVehicle(VEHICLE_ORDER[(idx + 1) % VEHICLE_ORDER.length]);
}
try {
  const savedCar = localStorage.getItem("neondrift_car");
  if (savedCar) applyVehicle(savedCar);
  else applyVehicle("civic");
} catch (e) { applyVehicle("civic"); }
const carBtnEl = byId("car-btn");
if (carBtnEl) carBtnEl.addEventListener("click", (e) => {
  e.currentTarget.blur();
  resumeAfterPick = state === "playing";
  if (resumeAfterPick) pauseGame();
  picker.show();
});
picker = makePicker({
  wrap: canvas.parentElement, specs: Object.fromEntries(VEHICLE_ORDER.map((v) => [v, getVehicle(v)])),
  order: VEHICLE_ORDER, current: () => car.vehicleId, choose: applyVehicle, paintOf, setPaint,
  preview: previewCar, env: scene.environment,
  onClose: () => {
    markPauseDirty();
    if (returnToAfterPick === "paused") { returnToAfterPick = null; showPaused(); }
    else if (returnToAfterPick === "settings") { returnToAfterPick = null; showSettings(); }
    else if (resumeAfterPick) { resumeAfterPick = false; resumeGame(); }
  },
});
const todBtnEl = byId("tod-btn");
if (todBtnEl) todBtnEl.addEventListener("click", (e) => {
  e.currentTarget.blur();
  cycleTimeOfDay();
});
const gfxBtnEl = byId("gfx-btn");
if (gfxBtnEl) gfxBtnEl.addEventListener("click", (e) => {
  e.currentTarget.blur();
  gfxQuality = gfxQuality === "low" ? "medium" : gfxQuality === "medium" ? "high" : "low";
  syncCustomFromPreset(gfxQuality);
  saveGfxSettings();
  applyGraphics();
});
applyGraphics();
if (muteBtn) muteBtn.addEventListener("click", () => {
  muteBtn.blur();
  sound.wake();
  sound.setMuted(!sound.isMuted());
  syncMuteBtn();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && state === "playing") pauseGame();
});

// ---------- Resize ----------
function resize() {
  const wrap = canvas.parentElement;
  const w = wrap.clientWidth, h = wrap.clientHeight;
  if (!w || !h) return;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.75 : 2));
  renderer.setSize(w, h, false);
  roadReflector.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  markPauseDirty();
}
if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas.parentElement);
window.addEventListener("resize", resize);
resize();

// ---------- Debug / test hooks ----------
window.__neondrift = {
  startFreeRoam,
  startChallenge,
  showMenu,
  showLevels,
  tick(dt) { if (state === "playing") update(dt); },
  stepCamera(dt) { if (state === "playing") updateCamera(dt); },
  setInput(o) { Object.assign(input, o); },
  setCar(p) { placeCar(car, p); snapPose(); },
  setGear(g) { const ok = setGear(car, g); syncUi(); return ok; },
  shiftUp() { return shiftUp(car); },
  shiftDown() { return shiftDown(car); },
  setCamera(m) { if (CAM_NAMES[m]) { camMode = m; resetOrbit(); snapCam = true; syncUi(); } },
  getCamera() { return camMode; },
  toggleLaunch() { toggleLaunch(); },
  getOrbit() { return { yaw: orbit.yaw, pitch: orbit.pitch, dist: orbit.dist, back: orbit.back, dragging: chasePointers.size > 0 }; },
  setOrbit(o) { if (o.yaw != null) orbit.yaw = o.yaw; if (o.pitch != null) orbit.pitch = o.pitch; if (o.dist != null) orbit.dist = o.dist; },
  getCameraPos() { return { x: camera.position.x, y: camera.position.y, z: camera.position.z }; },
  orbitDrag(dx, dy) { orbit.yaw -= dx * 0.008; orbit.pitch = clampNum(orbit.pitch + dy * 0.005, -0.06, 1.05); orbit.back = 0; },
  getLaunch() { return { armed: launch.armed, run: launch.run, time: launch.time, best: launchBest, result: launch.result && { ...launch.result }, end: car.launchEnd, hold: car.launchHold, launchRun: car.launchRun, launchSlip: car.launchSlip, hud: launchHudEl.textContent.replace(/\s+/g, " ").trim(), hudHidden: launchHudEl.classList.contains("hidden") }; },
  setTransmission(auto) { car.auto = !!auto; syncUi(); },
  getWorld() { return world; },
  getState() {
    return {
      state, mode, level: levelIndex, camMode,
      car: { x: car.x, z: car.z, h: car.h, v: car.v, steer: car.steer, gear: car.gear, gearIdx: car.gearIdx, rpm: car.rpm, auto: car.auto, kmh: Math.abs(car.v) * 3.6, slip: car.slip },
      launch: { armed: launch.armed, run: launch.run, time: launch.time, best: launchBest },
      time: game.time, collisions: game.collisions, inside: game.inside,
      progress: JSON.parse(JSON.stringify(progress)),
    };
  },
  penetration() { return penetration(car, world.obstacles); },
};

// ---------- Boot ----------
drawGauges(gaugeCtx, { speed: 0, rpm: IDLE_RPM, gear: "D", auto: true });
drawGauges(dashCtx, { speed: 0, rpm: IDLE_RPM, gear: "D", auto: true });
dashTex.needsUpdate = true;
syncMuteBtn();
showMenu();
resize();
requestAnimationFrame(frame);

// Phones and tablets: landscape only. Pause while held upright.
const portraitTouch = window.matchMedia("(orientation: portrait) and (pointer: coarse)");
function checkRotation() {
  if (portraitTouch.matches) { clearInput(); pauseGame(); }
}
portraitTouch.addEventListener("change", checkRotation);
// pauseGame only acts during play, so also check when a level starts upright.
window.addEventListener("pointerup", () => setTimeout(checkRotation, 0));
// Android can lock the rotation in fullscreen. iPhone can't, so the player turns the phone.
document.getElementById("rotate-btn").addEventListener("click", async () => {
  try {
    await document.documentElement.requestFullscreen();
    await screen.orientation.lock("landscape");
  } catch (e) { /* not supported: the message stays until the phone is turned */ }
});

// Tilt steering (touch screens)
const tilt = makeTilt();
let tiltWantOn = false;
function saveTiltSettings() {
  try { localStorage.setItem("neondrift_tilt", JSON.stringify({ on: tiltWantOn, sens: tilt.sens, dead: tilt.dead, invert: tilt.invert })); } catch (e) { /* ignore */ }
}
try {
  const st = JSON.parse(localStorage.getItem("neondrift_tilt") || "null");
  if (st && typeof st === "object") {
    if (typeof st.on === "boolean") tiltWantOn = st.on;
    if (Number.isFinite(st.sens)) tilt.sens = Math.max(0.5, Math.min(2, st.sens));
    if (Number.isFinite(st.dead)) tilt.dead = Math.max(0, Math.min(8, st.dead));
    if (typeof st.invert === "boolean") tilt.invert = st.invert;
  }
} catch (e) { /* ignore */ }
const tiltBtn = byId("tilt-btn");
async function setTilt(on, persist = true) {
  const ok = await tilt.set(on);
  if (persist) {
    tiltWantOn = on ? ok : false;
    saveTiltSettings();
  }
  if (tiltBtn) {
    tiltBtn.title = on && !ok ? "Motion access was blocked" : "Tilt steering";
    if (on && !ok && persist) { tiltBtn.textContent = "OFF"; setTimeout(() => { tiltBtn.textContent = "TILT"; }, 1500); }
    tiltBtn.classList.toggle("active", ok);
    tiltBtn.setAttribute("aria-pressed", String(ok));
  }
  document.body.classList.toggle("tilting", ok);
  return ok;
}
if (tiltBtn) tiltBtn.addEventListener("click", () => { tiltBtn.blur(); setTilt(!tilt.on); });
if (tiltWantOn) {
  setTilt(true, false).then((ok) => {
    if (!ok) window.addEventListener("pointerdown", () => { if (tiltWantOn && !tilt.on) setTilt(true, false); }, { once: true });
  });
}


// ---------- Controls Modal, Steering Modes & Touch Layout Editor Wiring ----------
if (ctrlClose) ctrlClose.addEventListener("click", closeControlsModal);
document.querySelectorAll(".ctrl-tab[data-ctab]").forEach((btn) => {
  btn.addEventListener("click", () => openControlsModal(btn.dataset.ctab));
});
if (swapBtn) swapBtn.addEventListener("click", () => {
  if (!pendingSwap) return;
  const res = rebindKey(keys, pendingSwap.actionId, pendingSwap.newKey, true);
  if (res.ok) { keys = res.keys; saveKeys(keys); updateKeyHint(); }
  pendingSwap = null;
  if (conflictEl) conflictEl.classList.add("hidden");
  renderKeyList();
});
if (cancelSwapBtn) cancelSwapBtn.addEventListener("click", () => {
  pendingSwap = null;
  if (conflictEl) conflictEl.classList.add("hidden");
});
if (keysResetBtn) keysResetBtn.addEventListener("click", () => {
  keys = resetKeys();
  saveKeys(keys);
  pendingSwap = null;
  if (conflictEl) conflictEl.classList.add("hidden");
  renderKeyList();
  updateKeyHint();
});
document.querySelectorAll(".sm-btn[data-steer]").forEach((btn) => {
  btn.addEventListener("click", () => {
    steerMode = btn.dataset.steer;
    saveSteerMode(steerMode);
    uiSteerAxis = 0;
    applySteerMode();
  });
});
if (editLayoutBtn) editLayoutBtn.addEventListener("click", enterLayoutEditor);
if (layoutResetBtn) layoutResetBtn.addEventListener("click", () => {
  activeLayout = defaultLayout();
  saveLayout(currentOrient(), activeLayout);
  applyLayout(activeLayout);
});
if (ltSave) ltSave.addEventListener("click", () => exitLayoutEditor(true));
if (ltCancel) ltCancel.addEventListener("click", () => exitLayoutEditor(false));
if (ltReset) ltReset.addEventListener("click", () => {
  if (!editingLayout) return;
  layoutDraft = defaultLayout();
  applyLayout(layoutDraft);
  if (selectedLayoutId) selectLayoutItem(selectedLayoutId);
  checkLayoutOverlaps();
});
if (ltScale) ltScale.addEventListener("input", () => {
  if (!editingLayout || !selectedLayoutId || !layoutDraft) return;
  layoutDraft[selectedLayoutId].scale = Number(ltScale.value) / 100;
  applyLayout(layoutDraft);
  checkLayoutOverlaps();
  updateResizeHandle();
});
if (ltOpacity) ltOpacity.addEventListener("input", () => {
  if (!editingLayout || !selectedLayoutId || !layoutDraft) return;
  layoutDraft[selectedLayoutId].opacity = Number(ltOpacity.value) / 100;
  applyLayout(layoutDraft);
});

// In the editor, tapping a button only selects it and never runs its action.
window.addEventListener("click", (e) => {
  if (editingLayout && e.target.closest && e.target.closest(".side-btns")) {
    e.stopPropagation();
    e.preventDefault();
  }
}, true);

// Drag every [data-layout-id] element when in Edit Layout mode
document.querySelectorAll("[data-layout-id]").forEach((el) => {
  let dragging = false, ptrId = null, startX = 0, startY = 0, origDx = 0, origDy = 0, baseRect = null;
  el.addEventListener("pointerdown", (e) => {
    if (!editingLayout) return;
    e.preventDefault();
    e.stopPropagation();
    const id = el.dataset.layoutId;
    selectLayoutItem(id);
    dragging = true;
    ptrId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    origDx = layoutDraft[id].dx;
    origDy = layoutDraft[id].dy;
    const r = el.getBoundingClientRect();
    baseRect = { left: r.left - origDx, right: r.right - origDx, top: r.top - origDy, bottom: r.bottom - origDy };
    try { el.setPointerCapture(ptrId); } catch (err) { /* ignore */ }
  });
  el.addEventListener("pointermove", (e) => {
    if (!dragging || e.pointerId !== ptrId || !editingLayout) return;
    e.preventDefault();
    const id = el.dataset.layoutId;
    const rawDx = snapToGrid(origDx + (e.clientX - startX));
    const rawDy = snapToGrid(origDy + (e.clientY - startY));
    const clamped = clampOffset(rawDx, rawDy, baseRect, window.innerWidth, window.innerHeight);
    layoutDraft[id].dx = clamped.dx;
    layoutDraft[id].dy = clamped.dy;
    applyLayout(layoutDraft);
    checkLayoutOverlaps();
    updateResizeHandle();
  });
  const end = () => { dragging = false; ptrId = null; };
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) el.addEventListener(ev, end);
});

// Corner resize handle drag (mouse + touch)
if (ltResizeHandle) {
  let resizing = false, rPtr = null, rStartX = 0, rStartY = 0, rOrigScale = 1;
  ltResizeHandle.addEventListener("pointerdown", (e) => {
    if (!editingLayout || !selectedLayoutId || !layoutDraft) return;
    e.preventDefault();
    e.stopPropagation();
    resizing = true;
    rPtr = e.pointerId;
    rStartX = e.clientX;
    rStartY = e.clientY;
    rOrigScale = layoutDraft[selectedLayoutId].scale || 1;
    try { ltResizeHandle.setPointerCapture(rPtr); } catch (err) { /* ignore */ }
  });
  ltResizeHandle.addEventListener("pointermove", (e) => {
    if (!resizing || e.pointerId !== rPtr || !editingLayout || !selectedLayoutId || !layoutDraft) return;
    e.preventDefault();
    const delta = ((e.clientX - rStartX) + (e.clientY - rStartY)) / 180;
    const next = Math.max(0.6, Math.min(1.6, Math.round((rOrigScale + delta) * 20) / 20));
    layoutDraft[selectedLayoutId].scale = next;
    if (ltScale) ltScale.value = String(Math.round(next * 100));
    applyLayout(layoutDraft);
    checkLayoutOverlaps();
    updateResizeHandle();
  });
  const rEnd = () => { resizing = false; rPtr = null; };
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) ltResizeHandle.addEventListener(ev, rEnd);
}

// On-screen Steering Wheel drag
if (steerWheelEl) {
  let ptrId = null, lastAngle = 0, curDeg = 0;
  const ring = steerWheelEl.querySelector(".sw-ring");
  const ang = (e) => {
    const r = steerWheelEl.getBoundingClientRect();
    return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * (180 / Math.PI);
  };
  steerWheelEl.addEventListener("pointerdown", (e) => {
    if (editingLayout || ptrId !== null) return;
    e.preventDefault();
    sound.wake();
    ptrId = e.pointerId;
    lastAngle = ang(e);
    try { steerWheelEl.setPointerCapture(ptrId); } catch (err) { /* ignore */ }
  });
  steerWheelEl.addEventListener("pointermove", (e) => {
    if (e.pointerId !== ptrId || editingLayout) return;
    let delta = ang(e) - lastAngle;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    lastAngle = ang(e);
    curDeg = Math.max(-135, Math.min(135, curDeg + delta));
    uiSteerAxis = curDeg / 135;
    if (ring) ring.style.transform = `rotate(${curDeg}deg)`;
    steerWheelEl.setAttribute("aria-valuenow", String(Math.round(uiSteerAxis * 100)));
  });
  const release = (e) => {
    if (e.pointerId !== ptrId) return;
    ptrId = null; curDeg = 0; uiSteerAxis = 0;
    if (ring) ring.style.transform = "rotate(0deg)";
    steerWheelEl.setAttribute("aria-valuenow", "0");
  };
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) steerWheelEl.addEventListener(ev, release);
}

// On-screen Steering Slider
if (steerRangeEl) {
  steerRangeEl.addEventListener("input", () => {
    if (editingLayout) return;
    uiSteerAxis = Number(steerRangeEl.value) / 100;
  });
  const center = () => { steerRangeEl.value = "0"; uiSteerAxis = 0; };
  for (const ev of ["pointerup", "pointercancel", "change"]) steerRangeEl.addEventListener(ev, center);
}

// Re-apply orientation-specific layout on resize/rotate
window.addEventListener("resize", () => {
  if (editingLayout) return;
  activeLayout = loadLayout(currentOrient());
  applyLayout(activeLayout);
});

applySteerMode();
applyLayout(activeLayout);
updateKeyHint();
