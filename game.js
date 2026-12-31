// NEON DRIFT — 3D parking simulator (Three.js r160, pinned in ./vendor).
import * as THREE from "./vendor/three.module.min.js";
import {
  CAR, IDLE_RPM, REDLINE, ALMOST_STOP, GEAR_TOPS_KMH,
  makeCar, placeCar, setGear, setGearboxType, shiftUp, shiftDown, gearLabel, startEngine, stopEngine, restartEngine, selectHPattern,
  stepCar, resolveCollisions, queryObstacles, penetration, carInsideBay, makeRoamWorld, CHALLENGES,
} from "./sim.js";
import { makeCockpit } from "./cockpit.js";
import { MODELS, loadCar, makePicker } from "./carmodel.js";
import { makeLights } from "./lights.js";
import {
  KEY_ACTIONS, LAYOUT_ITEMS, formatKey, actionLabel,
  loadKeys, saveKeys, rebindKey, resetKeys, matchActionKey,
  loadSteerMode, saveSteerMode,
  loadLayout, saveLayout, defaultLayout, snapToGrid, clampOffset, findOverlaps,
} from "./controls.js";
import {
  createGfxAssets,
  buildRoundedCarMesh,
  buildVehicleVariant,
  updatePlayerCarLights,
  tiledGroundRect,
  makeTexturedBuildingMesh,
  addWorldDetails,
  createRoadReflector,
  createDrivingEffects,
} from "./gfx.js";

// ---------- DOM ----------
import { heightAt, slopeAt, applyHills, enableHills, fly } from "./hills.js";
import { mergeStatic, makeAutoScale, makeTilt } from "./mobile.js";
import { addDistrict, makeChunkStreamer, drawMinimap } from "./district.js";
import { G, inGarage, garageSurface } from "./garage.js";
import { setCarLevel } from "./hills.js";
import { VEHICLE_ORDER, getVehicle } from "./vehicles.js";
// Height and slope under the car: car park floors, otherwise the terrain.
function carGround() {
  if (car.air) return { y: car.air.y, sx: car.tilt }; // in the air
  if (world && world.kind === "roam" && inGarage(car.x, car.z)) return garageSurface(car.x, car.z, car.y || 0);
  const wx = world ? car.x - world.w / 2 : 0;
  return { y: heightAt(wx), sx: slopeAt(wx) };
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
  for (const b of hsBtns) {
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
const roadReflector = createRoadReflector();
scene.add(roadReflector.mesh);
const drivingFx = createDrivingEffects(scene, gfx);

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
  const key = e.target.dataset && e.target.dataset.view;
  if (!key) return;
  view[key] = key === "mouse" ? e.target.checked : Number(e.target.value);
  try { localStorage.setItem("neondrift_view", JSON.stringify(view)); } catch (err) { /* ignore */ }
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
const spring = () => ({ x: 0, v: 0 });
const wheelRest = new Map([...wheelSet].map((w) => [w, w.position.y]));
let droop = 0;
const sus = { pitch: spring(), roll: spring(), heave: spring(), t: 0, v: 0, h: 0, grade: 0, wasAir: false };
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
  sprung.rotation.set(lim(sus.pitch.x), 0, lim(sus.roll.x));
  sprung.position.y = vs.rideH + Math.max(-0.14, Math.min(0.11, sus.heave.x));
  // Wheels hang down in the air and come back up as the car lands.
  droop += ((car.air ? 0.1 : 0) - droop) * (1 - Math.exp(-dt * (car.air ? 7 : 25)));
  wheelRest.forEach((y, w) => { w.position.y = y - droop; });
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
Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 12, far: 130 });
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.025;
sun.shadow.radius = 2.4;
scene.add(sun.target);

const haloMats = [0x5ef2ff, 0xb388ff].map((color) => new THREE.MeshBasicMaterial({
  color, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
}));
let highGfx = !isTouch;
const autoScale = makeAutoScale(() => resize());
try {
  const saved = localStorage.getItem("neondrift_gfx");
  if (saved) highGfx = saved === "high";
} catch (e) { /* ignore */ }

const TOD_PRESETS = [
  { id: "night", label: "NGT", bg: 0x05050d, fog: 0x060611, hemiSky: 0x9cb4ff, hemiGnd: 0x1e1336, hemiI: 1.05, sunCol: 0xe4ecff, sunI: 1.75, sunOff: [32, 58, 22], exp: 1.08, glow: 1 },
  { id: "dusk",  label: "DSK", bg: 0x261538, fog: 0x3b1f47, hemiSky: 0xffa07a, hemiGnd: 0x2d1c3d, hemiI: 1.35, sunCol: 0xffb36b, sunI: 2.2,  sunOff: [58, 24, 18], exp: 1.12, glow: 0.65 },
  { id: "day",   label: "DAY", bg: 0x82b0e0, fog: 0xa2c3e6, hemiSky: 0xf0f7ff, hemiGnd: 0x626b80, hemiI: 1.65, sunCol: 0xfff6e5, sunI: 2.35, sunOff: [28, 72, 24], exp: 0.96, glow: 0 },
];
let todIdx = 0;
try {
  const savedTod = localStorage.getItem("neondrift_tod");
  const found = TOD_PRESETS.findIndex((p) => p.id === savedTod);
  if (found >= 0) todIdx = found;
} catch (e) { /* ignore */ }

function applyTimeOfDay() {
  const p = TOD_PRESETS[todIdx];
  scene.background.setHex(p.bg);
  scene.fog.color.setHex(p.fog);
  hemiLight.color.setHex(p.hemiSky);
  hemiLight.groundColor.setHex(p.hemiGnd);
  hemiLight.intensity = p.hemiI;
  sun.color.setHex(p.sunCol);
  sun.intensity = p.sunI;
  renderer.toneMappingExposure = p.exp;
  // Tone down emissive windows & night halos in daylight
  if (gfx.mats && gfx.mats.bldgVariants) {
    for (const bm of gfx.mats.bldgVariants) {
      if (bm && bm.emissiveIntensity !== undefined) bm.emissiveIntensity = p.glow > 0 ? (p.id === "dusk" ? 0.55 : 1.0) : 0.08;
    }
  }
  const nightGlow = p.glow > 0;
  player.glow.visible = highGfx && nightGlow;
  player.headLights.forEach((sp, i) => { sp.visible = highGfx && nightGlow && i === 0; });
  for (const hm of haloMats) hm.opacity = p.id === "night" ? 0.2 : p.id === "dusk" ? 0.12 : 0;
  const tb = byId("tod-btn");
  if (tb) {
    tb.textContent = p.label;
    tb.title = `Time of day: ${p.id} (T)`;
  }
}
function cycleTimeOfDay() {
  todIdx = (todIdx + 1) % TOD_PRESETS.length;
  try { localStorage.setItem("neondrift_tod", TOD_PRESETS[todIdx].id); } catch (e) { /* ignore */ }
  applyTimeOfDay();
}

function applyGraphics() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.75 : 2));
  renderer.shadowMap.enabled = highGfx;
  renderer.shadowMap.autoUpdate = false;
  if (highGfx) renderer.shadowMap.needsUpdate = true;
  sun.castShadow = highGfx;
  camera.far = highGfx ? 420 : 220;
  camera.updateProjectionMatrix();
  scene.environment = highGfx ? gfx.skyTex : null;
  scene.fog.density = highGfx ? 0.0042 : 0.0062;

  gfx.mats.road.roughnessMap = highGfx ? gfx.asphalt.roughnessMap : null;
  gfx.mats.road.roughness = highGfx ? 0.82 : 0.94;
  gfx.mats.road.envMapIntensity = highGfx ? 1.45 : 0;
  gfx.mats.road.needsUpdate = true;

  gfx.mats.lot.roughnessMap = highGfx ? gfx.asphalt.roughnessMap : null;
  gfx.mats.lot.roughness = highGfx ? 0.84 : 0.94;
  gfx.mats.lot.envMapIntensity = highGfx ? 1.35 : 0;
  gfx.mats.lot.needsUpdate = true;

  for (const m of bodyMats.values()) {
    m.envMap = highGfx ? gfx.skyTex : null;
    m.envMapIntensity = 1.55;
    m.needsUpdate = true;
  }
  roadReflector.mesh.visible = highGfx;
  player.glow.visible = highGfx;
  player.headLights.forEach((sp, i) => { sp.visible = highGfx && i === 0; });
  drivingFx.setHighGfx(highGfx);
  cockpit.setHighGfx(highGfx);

  scene.traverse((o) => {
    if (o.userData && o.userData.halo) {
      o.visible = highGfx;
    } else if (o.isMesh) {
      if (o.userData && o.userData.castShadow) o.castShadow = highGfx;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const mt of mats) {
        if (mt && mt.isMeshStandardMaterial) mt.needsUpdate = true;
      }
    }
  });

  applyTimeOfDay();
  const b = byId("gfx-btn");
  b.textContent = highGfx ? "HI" : "LO";
  b.title = `Graphics: ${highGfx ? "High" : "Low"}`;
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

function buildWorldScene(wd) {
  const g = new THREE.Group();
  const ox = -wd.w / 2;
  const oz = -wd.d / 2;
  targetFx = null;

  const span = Math.max(wd.w, wd.d) + 90;
  tiledGroundRect(g, 0, 0, span, span, 0, M.ground, 10, true);
  const grid = new THREE.GridHelper(span, Math.round(span / 4), 0x1e1d3f, 0x131228);
  grid.position.y = 0.008;
  grid.userData.isGround = true;
  g.add(grid);

  // Roads with textured asphalt & intersection-aware markings
  const hRoads = wd.roads.filter((r) => r.dir === "h");
  const vRoads = wd.roads.filter((r) => r.dir === "v");
  const inVIntersection = (x) => vRoads.some((vr) => x > vr.x - 1.5 && x < vr.x + vr.w + 1.5);
  const inHIntersection = (z) => hRoads.some((hr) => z > hr.z - 1.5 && z < hr.z + hr.d + 1.5);

  const dashRects = [];
  for (const r of wd.roads) {
    const cx = r.x + r.w / 2 + ox;
    const cz = r.z + r.d / 2 + oz;
    tiledGroundRect(g, cx, cz, r.w, r.d, 0.02, M.road, 8, true);
    if (r.dir === "h") {
      // Split glowing edge lines around perpendicular roads so intersections stay clean
      let segStart = r.x;
      const cuts = vRoads.map((vr) => [vr.x, vr.x + vr.w]).sort((a, b) => a[0] - b[0]);
      for (const [c0, c1] of [...cuts, [r.x + r.w, r.x + r.w]]) {
        if (c0 > segStart + 0.5) {
          const sw = c0 - segStart;
          const scx = segStart + sw / 2 + ox;
          groundRect(g, scx, r.z + 0.14 + oz, sw, 0.22, 0.035, M.edgeCyan);
          groundRect(g, scx, r.z + r.d - 0.14 + oz, sw, 0.22, 0.035, M.edgePurple);
        }
        segStart = Math.max(segStart, c1);
      }
      for (let x = r.x + 1.5; x < r.x + r.w - 2.5; x += 4.5) {
        if (!inVIntersection(x + 0.8)) dashRects.push({ x: x + 0.8 + ox, z: cz, w: 2.2, d: 0.16 });
      }
    } else {
      let segStart = r.z;
      const cuts = hRoads.map((hr) => [hr.z, hr.z + hr.d]).sort((a, b) => a[0] - b[0]);
      for (const [c0, c1] of [...cuts, [r.z + r.d, r.z + r.d]]) {
        if (c0 > segStart + 0.5) {
          const sd = c0 - segStart;
          const scz = segStart + sd / 2 + oz;
          groundRect(g, r.x + 0.14 + ox, scz, 0.22, sd, 0.035, M.edgeCyan);
          groundRect(g, r.x + r.w - 0.14 + ox, scz, 0.22, sd, 0.035, M.edgePurple);
        }
        segStart = Math.max(segStart, c1);
      }
      for (let z = r.z + 1.5; z < r.z + r.d - 2.5; z += 4.5) {
        if (!inHIntersection(z + 0.8)) dashRects.push({ x: cx, z: z + 0.8 + oz, w: 0.16, d: 2.2 });
      }
    }
  }
  if (dashRects.length) {
    const im = new THREE.InstancedMesh(UNIT_PLANE, M.dash, dashRects.length);
    im.userData.isGround = true;
    const dummy = new THREE.Object3D();
    dashRects.forEach((q, i) => {
      dummy.position.set(q.x, 0.04, q.z);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.scale.set(q.w, q.d, 1);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true;
    g.add(im);
  }

  // Parking lots with textured asphalt
  for (const l of wd.lots) {
    tiledGroundRect(g, l.x + l.w / 2 + ox, l.z + l.d / 2 + oz, l.w, l.d, 0.022, M.lot, 8, true);
  }
  // Crisp bay outlines
  for (const b of wd.bays) {
    if (wd.target && b.x === wd.target.x && b.z === wd.target.z && b.w === wd.target.w) continue;
    bayLines(g, b, ox, oz, M.bay, 0.045);
  }

  // Curbs, sidewalks, crosswalks, street lamps & trees
  addWorldDetails(g, wd, ox, oz, gfx, M);

  // Glowing target bay
  if (wd.target) {
    const t = wd.target;
    const tx = t.x + ox, tz = t.z + oz;
    const fill = groundRect(g, tx + t.w / 2, tz + t.d / 2, t.w - 0.12, t.d - 0.12, 0.05, M.targetFill);
    const lineMat = M.targetLine;
    const lines = new THREE.Group();
    bayLines(lines, t, ox, oz, lineMat, 0.06);
    g.add(lines);
    // Low corner posts mark the closed corners.
    const postMat = lineMat;
    const cornersFor = t.open === "south" ? [0, 1] : t.open === "north" ? [2, 3] : t.open === "west" ? [1, 2] : [0, 3];
    const cs = [[tx, tz], [tx + t.w, tz], [tx + t.w, tz + t.d], [tx, tz + t.d]];
    for (const ci of cornersFor) {
      const post = new THREE.Mesh(UNIT_BOX, postMat);
      post.scale.set(0.1, 0.55, 0.1);
      post.position.set(cs[ci][0], 0.28, cs[ci][1]);
      g.add(post);
    }
    const pm = new THREE.Mesh(UNIT_PLANE, M.pmark);
    pm.rotation.x = -Math.PI / 2;
    pm.scale.set(2.2, 2.2, 1);
    pm.position.set(tx + t.w / 2, 0.07, tz + t.d / 2);
    pm.userData.isGround = true;
    g.add(pm);
    targetFx = { fill, lineMat, pm, baseColor: new THREE.Color(0.4, 2.0, 2.4), onColor: new THREE.Color(0.5, 2.3, 1.4) };
  }

  // Obstacles: lit-window buildings, striped barriers, rounded parked cars
  const lineCyan = M.lineCyan;
  let bldgIdx = 0;
  for (const o of wd.obstacles) {
    if (o.kind === "bound") continue;
    const cx = o.x + o.w / 2 + ox;
    const cz = o.z + o.d / 2 + oz;
    if (o.kind === "building") {
      const h = o.height || 10;
      const wallMat = gfx.mats.bldgVariants[bldgIdx++ % gfx.mats.bldgVariants.length];
      const bm = makeTexturedBuildingMesh(o.w, h, o.d, wallMat, gfx.mats.bldgRoof);
      bm.position.set(cx, h / 2, cz);
      g.add(bm);
      const low = heightAt(o.x + ox), rise = heightAt(o.x + o.w + ox) - low;
      if (rise > 0.05) { // terrace wall under a building on a slope
        const base = box(g, o.w, rise, o.d, cx, -rise / 2, cz, M.barrier);
        base.userData.isPlinth = true;
      }

      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(o.w, h, o.d)), lineCyan);
      edges.position.set(cx, h / 2, cz);
      g.add(edges);

      const odd = (Math.round(o.x + o.z) & 1);
      const bandMat = odd ? M.trimCyan : M.trimPurple;
      const band = box(g, o.w + 0.08, 0.24, o.d + 0.08, cx, h * 0.72, cz, bandMat);
      band.renderOrder = 1;
      const crown = box(g, o.w + 0.06, 0.14, o.d + 0.06, cx, h - 0.08, cz, bandMat);
      crown.renderOrder = 1;

      const trim = odd ? 0 : 1;
      box(g, o.w + 0.75, 0.95, o.d + 0.75, cx, h * 0.72, cz, haloMats[trim]).userData.halo = true;
      const roof = box(g, o.w * 0.28, 0.55, o.d * 0.28, cx, h + 0.275, cz, M.darkTrim);
      roof.userData.castShadow = true;
      box(g, o.w * 0.14, 0.38, o.d * 0.16, cx + o.w * 0.22, h + 0.19, cz - o.d * 0.18, M.darkTrim);
    } else if (o.kind === "barrier") {
      const h = o.height || 0.8;
      const br = box(g, o.w, h, o.d, cx, h / 2, cz, M.barrier);
      br.userData.castShadow = true;
      br.receiveShadow = true;
    } else if (o.kind === "car") {
      const cg = makeCarMesh(new THREE.Color(o.color || "#4fc3ff").getHex(), false);
      cg.group.position.set(cx, 0, cz);
      cg.group.rotation.y = o.rotY || 0;
      g.add(cg.group);
    }
  }
  return g;
}

function bayLines(parent, bay, ox, oz, mat, y) {
  const x = bay.x + ox, z = bay.z + oz, w = bay.w, d = bay.d, t = 0.14;
  const seg = (cx, cz, sw, sd) => groundRect(parent, cx, cz, sw, sd, y, mat);
  if (bay.open !== "west") seg(x, z + d / 2, t, d);
  if (bay.open !== "east") seg(x + w, z + d / 2, t, d);
  if (bay.open !== "north") seg(x + w / 2, z, w + t, t);
  if (bay.open !== "south") seg(x + w / 2, z + d, w + t, t);
}

let cull = null, mapAcc = 0, trafficCars = [], trafficTick = 0;
function buildTraffic(wd) {
  trafficCars = [];
  if (!wd.trafficLanes || wd.kind !== "roam") return;
  const cols = [0xff5f7e, 0x4fc3ff, 0xffb84d, 0xd0d8e8, 0x7dffb2, 0xb388ff];
  wd.trafficLanes.forEach((lane, i) => {
    const cg = makeCarMesh(cols[i % cols.length], false);
    const pos = lane.min + ((i * 115) % (lane.max - lane.min));
    const tc = { lane, pos, mesh: cg.group, x: lane.axis === "x" ? pos : lane.fixed, z: lane.axis === "x" ? lane.fixed : pos };
    tc.mesh.position.set(tc.x - wd.w / 2, 0, tc.z - wd.d / 2);
    tc.mesh.rotation.y = lane.axis === "x" ? (lane.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : (lane.dir > 0 ? 0 : Math.PI);
    worldGroup.add(tc.mesh);
    trafficCars.push(tc);
  });
}
function updateTraffic(dt) {
  if (!trafficCars.length || !world) return;
  trafficTick++;
  const ox = -world.w / 2, oz = -world.d / 2;
  const farLim = highGfx ? 175 : 110;
  const farLim2 = farLim * farLim;
  for (const tc of trafficCars) {
    const dx = tc.x - car.x, dz = tc.z - car.z;
    const d2 = dx * dx + dz * dz;
    // Simplified distant AI: cars >140m away update every 4th frame with 4x dt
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
      const wx = tc.x + ox, wz = tc.z + oz;
      tc.mesh.position.set(wx, heightAt(wx), wz);
    }
  }
}
const mapEl = byId("minimap"), mapCtx = mapEl.getContext("2d");
function updateMap(dt) {
  mapAcc += dt;
  if (mapAcc < 0.1 || !world) return;
  mapAcc = 0;
  const roam = mode === "roam" && state === "playing";
  mapEl.classList.toggle("hidden", !roam);
  if (roam) drawMinimap(mapCtx, world, car);
  if (cull) cull(player.group.position, state === "menu" ? 1e4 : highGfx ? 290 : 175);
}

function loadWorld(wd) {
  if (worldGroup) scene.remove(worldGroup);
  world = wd;
  enableHills(wd.kind === "roam");
  if (worldGroup) {
    worldGroup.traverse((obj) => {
      if (obj.geometry && typeof obj.geometry.dispose === "function") obj.geometry.dispose();
    });
  }
  worldGroup = buildWorldScene(wd);
  applyHills(worldGroup);
  if (wd.kind === "roam") { addDistrict(worldGroup, wd, M); buildTraffic(wd); } else { trafficCars = []; }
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
  player.group.position.set(wd.start.x - wd.w / 2, 0, wd.start.z - wd.d / 2);
  const maxSpan = Math.max(wd.w, wd.d);
  scene.fog.density = maxSpan < 120 ? 0.0055 : 0.0036;
}

// ---------- Sound (Real WAV RPM banks + Web Audio fallback) ----------
const SOUND_BANKS = {
  civic: {
    layers: [
      { rpm: 800, url: "./sounds/vios/rpm_800.wav" },
      { rpm: 2000, url: "./sounds/vios/rpm_2000.wav" },
      { rpm: 3500, url: "./sounds/vios/rpm_3500.wav" },
      { rpm: 5500, url: "./sounds/vios/rpm_5500.wav" },
    ],
    start: "./sounds/civic/start.wav",
    stop: "./sounds/civic/stop.wav",
    gain: 0.96,
    pitchMul: 1.10,
  },
  vios: {
    layers: [
      { rpm: 800, url: "./sounds/vios/rpm_800.wav" },
      { rpm: 2000, url: "./sounds/vios/rpm_2000.wav" },
      { rpm: 3500, url: "./sounds/vios/rpm_3500.wav" },
      { rpm: 5500, url: "./sounds/vios/rpm_5500.wav" },
    ],
    start: "./sounds/civic/start.wav",
    gain: 0.92,
    startPitch: 0.92,
  },
  innova: {
    layers: [
      { rpm: 800, url: "./sounds/innova/rpm_800.wav" },
      { rpm: 1600, url: "./sounds/innova/rpm_1600.wav" },
      { rpm: 2400, url: "./sounds/innova/rpm_2400.wav" },
      { rpm: 3400, url: "./sounds/innova/rpm_3400.wav" },
      { rpm: 4400, url: "./sounds/innova/rpm_4400.wav" },
    ],
    start: "./sounds/innova/start.wav",
    gain: 1.1,
  },
  hilux: {
    layers: [
      { rpm: 800, url: "./sounds/hilux/rpm_800.wav" },
      { rpm: 1500, url: "./sounds/hilux/rpm_1500.wav" },
      { rpm: 2300, url: "./sounds/hilux/rpm_2300.wav" },
      { rpm: 3500, url: "./sounds/hilux/rpm_3500.wav" },
      { rpm: 4100, url: "./sounds/hilux/rpm_4100.wav" },
    ],
    start: "./sounds/hilux/start.wav",
    gain: 1.12,
  },
};

const sound = (() => {
  let ac = null, master = null, noiseBuf = null;
  let muted = false;
  try { muted = localStorage.getItem("neondrift_mute") === "1"; } catch (e) { /* ignore */ }

  // Engine layer nodes. Built once in ensure().
  let engBus = null, engGain = null, engTone = null, engDrive = null, shaper = null;
  let sampleBus = null, sampleFilter = null;
  let activeBankId = null, activeNodes = [], starterUntil = 0;
  const bankCache = new Map();
  const rawCache = new Map();
  function prefetchUrl(url) {
    if (!url || rawCache.has(url)) return rawCache.get(url);
    const p = fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
    rawCache.set(url, p);
    return p;
  }
  for (const cfg of Object.values(SOUND_BANKS)) {
    prefetchUrl(cfg.start);
    prefetchUrl(cfg.stop);
  }
  let oscs = [];                       // firing-frequency layers (fallback synth)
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
    if (!ac || !SOUND_BANKS[vehicleId]) return null;
    if (bankCache.has(vehicleId)) return bankCache.get(vehicleId);
    const cfg = SOUND_BANKS[vehicleId];
    const state = { ready: false, failed: false, layers: [], startBuf: null, stopBuf: null, gain: cfg.gain || 1, pitchMul: cfg.pitchMul || 1, startPitch: cfg.startPitch || 1, promise: null };
    bankCache.set(vehicleId, state);
    state.promise = Promise.all([
      Promise.all(cfg.layers.map(async (l) => ({ rpm: l.rpm, buf: await decodeUrl(l.url) }))),
      cfg.start ? decodeUrl(cfg.start).catch(() => null) : Promise.resolve(null),
      cfg.stop ? decodeUrl(cfg.stop).catch(() => null) : Promise.resolve(null),
    ]).then(([layers, startBuf, stopBuf]) => {
      layers.sort((a, b) => a.rpm - b.rpm);
      state.layers = layers;
      state.startBuf = startBuf;
      state.stopBuf = stopBuf;
      state.ready = layers.length > 0;
    }).catch(() => {
      state.failed = true;
    });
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
      src.buffer = l.buf;
      src.loop = true;
      const gain = ac.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(sampleFilter);
      src.start();
      activeNodes.push({ rpm: l.rpm, src, gain });
    }
  }

  function makeNoise(sec) {
    const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * sec), ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  // Soft clipping curve. More drive = rougher note under throttle.
  function makeShaper() {
    const n = 1024, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(2.2 * x) * 0.85;
    }
    const ws = ac.createWaveShaper();
    ws.curve = curve;
    ws.oversample = "2x";
    return ws;
  }

  const LOOP_RPM = 3000;
  function makeEngineLoop() {
    const rate = ac.sampleRate;
    const fire = Math.round(rate / (LOOP_RPM / 30)); // samples between firings
    const count = 32; // 8 full engine cycles
    const buf = ac.createBuffer(1, fire * count, rate);
    const d = buf.getChannelData(0);
    const cyl = [1, 0.82, 0.93, 0.76]; // cylinders are never exactly equal
    for (let n = 0; n < count; n++) {
      const amp = cyl[n % 4] * (0.9 + Math.random() * 0.2);
      for (let i = 0; i < fire * 3; i++) {
        const x = i / rate;
        // Bright inline-4 Honda B16/D16 harmonic signature: crisp 2nd/3rd/4th overtones & stainless exhaust rasp
        const thump = Math.sin(2 * Math.PI * 122 * x) * Math.exp(-x * 185) * 0.85;
        const bark = Math.sin(2 * Math.PI * 315 * x) * Math.exp(-x * 290) * 0.65;
        const rasp = Math.sin(2 * Math.PI * 560 * x) * Math.exp(-x * 390) * 0.42;
        const zing = Math.sin(2 * Math.PI * 820 * x) * Math.exp(-x * 520) * 0.22;
        const crack = (Math.random() * 2 - 1) * Math.exp(-x * 520) * 0.32;
        d[(n * fire + i) % d.length] += amp * (thump + bark + rasp + zing + crack);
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
    master = ac.createGain();
    master.gain.value = muted ? 0 : 0.8;
    master.connect(ac.destination);

    // 4-cylinder 4-stroke firing frequency = RPM / 30 (800 rpm -> 27 Hz, 6500 -> 217 Hz).
    // Small speakers cannot play the low notes, so add layers at 1x, 2x, 4x and 6x.
    engBus = ac.createGain();
    engBus.gain.value = 0;
    engBus.connect(master);
    sampleBus = ac.createGain();
    sampleBus.gain.value = 0;
    sampleBus.connect(engBus);
    sampleFilter = ac.createBiquadFilter();
    sampleFilter.type = "lowpass";
    sampleFilter.frequency.value = 6500;
    sampleFilter.Q.value = 0.7;
    sampleFilter.connect(sampleBus);
    engGain = ac.createGain();
    engGain.gain.value = 0;
    engTone = ac.createBiquadFilter();
    engTone.type = "lowpass";
    engTone.frequency.value = 400;
    engTone.Q.value = 0.9;
    engDrive = ac.createGain();
    engDrive.gain.value = 1;
    shaper = makeShaper();
    // Looped firing pulses, one per cylinder, instead of steady tones.
    const src = ac.createBufferSource();
    src.buffer = makeEngineLoop();
    src.loop = true;
    src.playbackRate.value = 800 / LOOP_RPM;
    // Two fixed resonances act like the exhaust pipe and muffler.
    const pipe = ac.createBiquadFilter();
    pipe.type = "peaking";
    pipe.frequency.value = 110;
    pipe.Q.value = 1.4;
    pipe.gain.value = 7;
    const muffler = ac.createBiquadFilter();
    muffler.type = "peaking";
    muffler.frequency.value = 320;
    muffler.Q.value = 1.1;
    muffler.gain.value = 5;
    src.connect(pipe);
    pipe.connect(muffler);
    muffler.connect(engDrive);
    engDrive.connect(shaper);
    shaper.connect(engTone);
    engTone.connect(engGain);
    engGain.connect(engBus);
    src.start();
    oscs.push({ o: src });

    // Slightly uneven idle: slow pitch and level wobble, strong at idle only.
    lfo = ac.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 6.3;
    lfoPitch = ac.createGain();
    lfoPitch.gain.value = 0;
    lfoAmpGain = ac.createGain();
    lfoAmpGain.gain.value = 0;
    lfo.connect(lfoPitch);
    lfo.connect(lfoAmpGain);
    for (const { o } of oscs) lfoPitch.connect(o.detune);
    lfoAmpGain.connect(engGain.gain);
    lfo.start();
    const lfo2 = ac.createOscillator();
    lfo2.type = "sine";
    lfo2.frequency.value = 2.7;
    const lfo2g = ac.createGain();
    lfo2g.gain.value = 0.5;
    lfo2.connect(lfo2g);
    lfo2g.connect(lfoAmpGain);
    lfo2.start();

    noiseBuf = makeNoise(0.4);
    // Exhaust rumble: low-passed noise.
    exhSrc = ac.createBufferSource();
    exhSrc.buffer = noiseBuf;
    exhSrc.loop = true;
    exhFilt = ac.createBiquadFilter();
    exhFilt.type = "lowpass";
    exhFilt.frequency.value = 180;
    exhFilt.Q.value = 0.7;
    exhGain = ac.createGain();
    exhGain.gain.value = 0;
    exhSrc.connect(exhFilt);
    exhFilt.connect(exhGain);
    exhGain.connect(engBus);
    exhSrc.start();
    // Intake noise: band-passed noise, follows throttle.
    intakeSrc = ac.createBufferSource();
    intakeSrc.buffer = noiseBuf;
    intakeSrc.loop = true;
    intakeSrc.playbackRate.value = 1.31;
    intakeFilt = ac.createBiquadFilter();
    intakeFilt.type = "bandpass";
    intakeFilt.frequency.value = 900;
    intakeFilt.Q.value = 0.8;
    intakeGain = ac.createGain();
    intakeGain.gain.value = 0;
    intakeSrc.connect(intakeFilt);
    intakeFilt.connect(intakeGain);
    intakeGain.connect(engBus);
    intakeSrc.start();
    // Subtle turbo spool whistle for diesel engines (Innova / Hilux)
    turboOsc = ac.createOscillator();
    turboOsc.type = "sine";
    turboOsc.frequency.value = 1400;
    turboGain = ac.createGain();
    turboGain.gain.value = 0;
    turboOsc.connect(turboGain);
    turboGain.connect(master);
    turboOsc.start();
    for (const id of Object.keys(SOUND_BANKS)) loadBank(id);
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

  // Soft exhaust pop. Routed through engBus so pause stops it too.
  function pop(at, level) {
    const src = ac.createBufferSource();
    src.buffer = noiseBuf;
    src.playbackRate.value = 0.6 + Math.random() * 0.5;
    const f = ac.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 260 + Math.random() * 320;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(level, at + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
    src.connect(f);
    f.connect(g);
    g.connect(engBus);
    src.start(at);
    src.stop(at + 0.11);
    const o = ac.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(120, at);
    o.frequency.exponentialRampToValueAtTime(55, at + 0.07);
    const og = ac.createGain();
    og.gain.setValueAtTime(0.0001, at);
    og.gain.exponentialRampToValueAtTime(level * 0.8, at + 0.008);
    og.gain.exponentialRampToValueAtTime(0.0001, at + 0.1);
    o.connect(og);
    og.connect(engBus);
    o.start(at);
    o.stop(at + 0.12);
  }

  function setEngine(rpm, active, throttle, vehicleId = "civic", inCar = false) {
    if (!ac) return;
    const spec = getVehicle(vehicleId);
    const isDiesel = spec.fuel === "diesel";
    const t = ac.currentTime;
    const ratio = Math.min(1, Math.max(0, (rpm - spec.idleRpm) / (spec.redline - spec.idleRpm)));
    const thr = active ? Math.min(1, Math.max(0, throttle)) : 0;

    const bank = loadBank(vehicleId);
    const useReal = !!(bank && bank.ready);
    if (useReal) {
      activateBankNodes(vehicleId, bank);
      const n = activeNodes.length;
      let lo = 0, hi = 0, blend = 0;
      if (n > 1) {
        if (rpm <= activeNodes[0].rpm) {
          lo = hi = 0;
        } else if (rpm >= activeNodes[n - 1].rpm) {
          lo = hi = n - 1;
        } else {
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
      const pitchMul = (bank.pitchMul || 1) * (1 + vtecBoost * 0.07);
      for (let i = 0; i < n; i++) {
        const node = activeNodes[i];
        const rate = Math.min(2.15, Math.max(0.45, (rpm / node.rpm) * pitchMul));
        node.src.playbackRate.setTargetAtTime(rate, t, 0.02);
        let w = 0;
        if (lo === hi) w = i === lo ? 1 : 0;
        else if (i === lo) w = Math.cos(blend * Math.PI * 0.5);
        else if (i === hi) w = Math.sin(blend * Math.PI * 0.5);
        node.gain.gain.setTargetAtTime(w, t, 0.03);
      }
      let lvl = active ? (0.34 + ratio * 0.28 + thr * 0.34) * bank.gain : 0;
      if (t < starterUntil) {
        const fade = Math.max(0, Math.min(1, 1 - (starterUntil - t) / 0.6));
        lvl *= fade;
      }
      let tc = 0.04;
      if (active && rpm > spec.redline - 120) {
        const sq = Math.sin(t * Math.PI * 2 * 11) > 0 ? 1 : 0;
        lvl *= 0.55 + 0.45 * sq;
        tc = 0.012;
      }
      const maxFreq = inCar ? 2600 : 7500;
      sampleFilter.frequency.setTargetAtTime((inCar ? 1100 : 2200) + ratio * (maxFreq * 0.55) + thr * (maxFreq * 0.35), t, 0.04);
      sampleBus.gain.setTargetAtTime(lvl, t, tc);
    } else if (sampleBus) {
      sampleBus.gain.setTargetAtTime(0, t, 0.03);
    }

    // Diesel playback pitch is deeper & punchier than gas inline-4 (fallback synth when WAVs are loading)
    const pitchScale = isDiesel ? 0.72 : (spec.vtec ? 1.0 : 0.92);
    for (const { o } of oscs) o.playbackRate.setTargetAtTime(Math.max(0.2, (rpm / LOOP_RPM) * pitchScale), t, 0.018);

    const vtec = !isDiesel && spec.vtec && active && thr > 0.25 ? Math.min(1, Math.max(0, (rpm - 4700) / 550)) : 0;
    const synthMix = useReal ? 0 : 1;
    if (isDiesel) {
      // Deep turbodiesel knock + low-end growl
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
      if (spec.vtec && overrun && rpm > 3000 && t - lastPop > 0.22 && Math.random() < 0.06) {
        lastPop = t;
        pop(t + 0.02, 0.05 + Math.random() * 0.08);
      }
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

    let lvl = active ? (0.05 + ratio * 0.075 + thr * 0.075) * synthMix : 0;
    let tc = 0.06;
    if (active && rpm > spec.redline - 120) {
      const sq = Math.sin(t * Math.PI * 2 * 11) > 0 ? 1 : 0;
      lvl *= 0.55 + 0.45 * sq;
      tc = 0.012;
    }
    engGain.gain.setTargetAtTime(lvl * 2.5, t, tc);
    engBus.gain.setTargetAtTime(active ? 1 : 0, t, 0.03);

    // Soft exhaust pops when lifting off at high RPM.
    if (active && prevThrottle > 0.35 && thr < 0.05 && rpm > 4200 && t - lastPop > 0.7) {
      lastPop = t;
      const count = 1 + Math.floor(Math.random() * 3);
      let at = t + 0.05;
      for (let i = 0; i < count; i++) {
        at += 0.04 + Math.random() * 0.09;
        pop(at, 0.16 + Math.random() * 0.14);
      }
    }
    prevThrottle = thr;
  }

  // Stop all engine sounds at once (pause, hidden tab, menu).
  function stop() {
    if (!ac) return;
    const t = ac.currentTime;
    if (engBus) engBus.gain.setTargetAtTime(0, t, 0.02);
    if (engGain) engGain.gain.setTargetAtTime(0, t, 0.04);
    if (exhGain) exhGain.gain.setTargetAtTime(0, t, 0.04);
    if (intakeGain) intakeGain.gain.setTargetAtTime(0, t, 0.04);
    if (skidGain) skidGain.gain.setTargetAtTime(0, t, 0.04);
    if (windGain) windGain.gain.setTargetAtTime(0, t, 0.06);
    if (roadGain) roadGain.gain.setTargetAtTime(0, t, 0.05);
    prevThrottle = 0;
  }

  // Tyre squeal: looped noise through a narrow filter, made once.
  function setSkid(amount) {
    if (!ac) return;
    if (!skidGain) {
      if (amount <= 0) return;
      const src = ac.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;
      skidFilt = ac.createBiquadFilter();
      skidFilt.type = "bandpass";
      skidFilt.Q.value = 14;
      skidGain = ac.createGain();
      skidGain.gain.value = 0;
      src.connect(skidFilt);
      skidFilt.connect(skidGain);
      skidGain.connect(master);
      src.start();
    }
    const t = ac.currentTime;
    skidFilt.frequency.setTargetAtTime(1100 + amount * 350, t, 0.05);
    skidGain.gain.setTargetAtTime(amount > 0.02 ? 0.12 + amount * 0.3 : 0, t, 0.05);
  }

  function collision() {
    wake();
    if (!ac) return;
    const t = ac.currentTime;
    const src = ac.createBufferSource();
    src.buffer = noiseBuf;
    const f = ac.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(900, t);
    f.frequency.exponentialRampToValueAtTime(120, t + 0.22);
    const ng = ac.createGain();
    ng.gain.setValueAtTime(0.85, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    src.connect(f);
    f.connect(ng);
    ng.connect(master);
    src.start(t);
    src.stop(t + 0.3);

    const o = ac.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.2);
    const og = ac.createGain();
    og.gain.setValueAtTime(0.65, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    o.connect(og);
    og.connect(master);
    o.start(t);
    o.stop(t + 0.26);
  }

  function success() {
    wake();
    if (!ac) return;
    const t0 = ac.currentTime + 0.02;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const t = t0 + i * 0.09;
      const o = ac.createOscillator();
      o.type = "triangle";
      o.frequency.value = f;
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.26, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
      o.connect(g);
      g.connect(master);
      o.start(t);
      o.stop(t + 0.46);
    });
  }

  // One soft exhaust pop now (used for the launch control limiter pops).
  function popNow(level) {
    if (!ac || !engBus) return;
    pop(ac.currentTime + 0.01, level || 0.18);
  }

  function grind() {
    wake();
    if (!ac) return;
    const t = ac.currentTime;
    const o = ac.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(145, t);
    o.frequency.linearRampToValueAtTime(92, t + 0.16);
    const f = ac.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(540, t);
    f.Q.value = 3.2;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.connect(f);
    f.connect(g);
    g.connect(master);
    o.start(t);
    o.stop(t + 0.24);
    const ns = ac.createBufferSource();
    ns.buffer = noiseBuf;
    const nf = ac.createBiquadFilter();
    nf.type = "highpass";
    nf.frequency.value = 1100;
    const ng = ac.createGain();
    ng.gain.setValueAtTime(0.22, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    ns.connect(nf);
    nf.connect(ng);
    ng.connect(master);
    ns.start(t);
    ns.stop(t + 0.2);
  }
  function playStartBuf(bank) {
    const src = ac.createBufferSource();
    src.buffer = bank.startBuf;
    if (bank.startPitch && bank.startPitch !== 1) src.playbackRate.value = bank.startPitch;
    else if (bank.pitchMul && bank.pitchMul !== 1) src.playbackRate.value = 1 + (bank.pitchMul - 1) * 0.5;
    const g = ac.createGain();
    g.gain.value = 0.58;
    src.connect(g);
    g.connect(master);
    src.start();
    starterUntil = ac.currentTime + Math.min(1.6, bank.startBuf.duration * 0.45);
  }
  function starter(vehicleId = "civic") {
    wake();
    if (!ac) return;
    const bank = loadBank(vehicleId);
    if (bank && bank.startBuf) {
      playStartBuf(bank);
      return;
    }
    if (bank && bank.promise && !bank.failed) {
      bank.promise.then(() => { if (bank.startBuf) playStartBuf(bank); });
      return;
    }
    const t = ac.currentTime;
    // Starter motor cranking (~0.95s rhythmic chug-chug-chug)
    const o = ac.createOscillator();
    o.type = "sawtooth";
    const f = ac.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(340, t);
    f.Q.value = 2.4;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.001, t);
    for (let i = 0; i < 6; i++) {
      const s = t + i * 0.155;
      g.gain.setValueAtTime(0.24, s);
      g.gain.exponentialRampToValueAtTime(0.04, s + 0.11);
      o.frequency.setValueAtTime(98 + i * 4, s);
      o.frequency.linearRampToValueAtTime(126 + i * 6, s + 0.1);
    }
    // Catch flare thump at ~0.95s
    o.frequency.setValueAtTime(75, t + 0.94);
    o.frequency.exponentialRampToValueAtTime(165, t + 1.12);
    o.frequency.exponentialRampToValueAtTime(92, t + 1.42);
    g.gain.setValueAtTime(0.34, t + 0.94);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.45);
    o.connect(f);
    f.connect(g);
    g.connect(master);
    o.start(t);
    o.stop(t + 1.48);
  }
  function shutdown(vehicleId = "civic") {
    wake();
    if (!ac) return;
    const bank = loadBank(vehicleId);
    if (bank && bank.stopBuf) {
      const src = ac.createBufferSource();
      src.buffer = bank.stopBuf;
      const g = ac.createGain();
      g.gain.value = 0.72;
      src.connect(g);
      g.connect(master);
      src.start();
      return;
    }
    const t = ac.currentTime;
    const o = ac.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(28, t + 0.42);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.28, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    o.connect(g);
    g.connect(master);
    o.start(t);
    o.stop(t + 0.48);
  }
  function stall() {
    wake();
    if (!ac) return;
    const t = ac.currentTime;
    const o = ac.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(105, t);
    o.frequency.setValueAtTime(72, t + 0.08);
    o.frequency.exponentialRampToValueAtTime(24, t + 0.28);
    const f = ac.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 320;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.38, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(f);
    f.connect(g);
    g.connect(master);
    o.start(t);
    o.stop(t + 0.32);
  }
  // Wind rush & tyre/road hum (created lazily once; silenced automatically when paused or airborne).
  function setRoadWind(speedMs, inCar, onGround) {
    if (!ac || !noiseBuf) return;
    const spd = Math.max(0, Math.abs(speedMs));
    if (!windGain && spd > 2) {
      const ws = ac.createBufferSource();
      ws.buffer = noiseBuf; ws.loop = true;
      windFilt = ac.createBiquadFilter();
      windFilt.type = "bandpass"; windFilt.Q.value = 1.6;
      windGain = ac.createGain(); windGain.gain.value = 0;
      ws.connect(windFilt); windFilt.connect(windGain); windGain.connect(master);
      ws.start();

      const rs = ac.createBufferSource();
      rs.buffer = noiseBuf; rs.loop = true;
      roadFilt = ac.createBiquadFilter();
      roadFilt.type = "lowpass"; roadFilt.Q.value = 0.9;
      roadGain = ac.createGain(); roadGain.gain.value = 0;
      rs.connect(roadFilt); roadFilt.connect(roadGain); roadGain.connect(master);
      rs.start();
    }
    if (!windGain) return;
    const t = ac.currentTime;
    const k = Math.min(1, spd / 42);
    const cabin = inCar ? 0.62 : 1.0;
    windFilt.frequency.setTargetAtTime(240 + k * 920, t, 0.08);
    windGain.gain.setTargetAtTime(k * k * 0.24 * cabin, t, 0.08);
    roadFilt.frequency.setTargetAtTime(140 + k * 240, t, 0.08);
    roadGain.gain.setTargetAtTime(onGround ? k * 0.19 * (inCar ? 0.8 : 1.0) : 0, t, 0.06);
  }
  function shiftClunk() {
    wake();
    if (!ac) return;
    const t = ac.currentTime;
    const o = ac.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(165, t);
    o.frequency.exponentialRampToValueAtTime(52, t + 0.065);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.24, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + 0.09);
  }
  return { wake, setMuted, isMuted: () => muted, setEngine, setSkid, setRoadWind, shiftClunk, stop, collision, success, pop: popNow, grind, starter, shutdown, stall };
})();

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
const _fpEuler = new THREE.Euler(0, 0, 0, "YXZ");

function snapPose() {
  prevPose.x = renderPose.x = car.x;
  prevPose.z = renderPose.z = car.z;
  prevPose.h = renderPose.h = car.h;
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
  transBtn.classList.toggle("hidden", !inGame);
  const _tm = car.trans || (car.auto ? "auto" : "manual");
  transBtn.textContent = _tm === "cvt" ? "C" : _tm === "auto" ? "A" : _tm === "clutch" ? "H" : "M";
  transBtn.setAttribute("aria-label", `Gearbox: ${_tm}. Tap to cycle Auto / CVT / Manual Clutch`);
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

function showPaused() {
  showOverlay(`
    <p class="eyebrow">Paused</p>
    <h1>Take a break</h1>
    <p class="ov-text">${mode === "challenge" && CHALLENGES[levelIndex].ready ? CHALLENGES[levelIndex].name + " · the timer is stopped." : "Free roam · the engine is off."}</p>
    <div class="btn-stack">
      <button class="btn" type="button" data-action="resume">Resume</button>
      <button class="btn btn-ghost" type="button" data-action="restart">Restart</button>
      <label><input type="checkbox" data-view="mouse" ${view.mouse ? "checked" : ""}> Steer with mouse</label>
      <label>Mouse sensitivity <input type="range" data-view="sens" min="50" max="200" step="10" value="${view.sens}"></label>
      <label>Seat height <input type="range" data-view="seat" min="-8" max="10" value="${view.seat}"></label>
      <label>Field of view <input type="range" data-view="fov" min="-10" max="12" value="${view.fov}"></label>
      <button class="btn btn-ghost" type="button" data-action="camera">Camera: ${CAM_NAMES[camMode]}</button>
      <button class="btn btn-ghost" type="button" data-action="controls">Controls</button>
      <button class="btn btn-ghost" type="button" data-action="fpscap">FPS Cap: ${fpsCap ? fpsCap : "Unlimited"}</button>
      <button class="btn btn-ghost" type="button" data-action="trans">Gearbox: ${(car.trans || (car.auto ? "auto" : "manual")) === "cvt" ? "CVT" : (car.trans || (car.auto ? "auto" : "manual")) === "auto" ? "Automatic" : "Manual"}</button>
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
  if (state === "paused") showPaused();
}

function toggleTransmission() {
  const cur = car.baseTrans || (car.trans === "cvt" || car.trans === "clutch" ? car.trans : "auto");
  const next = cur === "auto" ? "cvt" : cur === "cvt" ? "clutch" : "auto";
  setGearboxType(car, next);
  if (next !== "clutch") input.clutch = false;
  syncUi();
  if (state === "paused") showPaused();
}

// ---------- Update ----------
function update(dt) {
  const flying = car.air;
  car.air = null; // read the real ground first
  const under = carGround();
  car.air = flying;
  if (world.kind === "roam" && !inGarage(car.x, car.z)) {
    const landed = fly(car, under, dt);
    if (landed > 1.2) { // the springs take the hit
      sus.heave.v -= Math.min(1.4, landed * 0.24);
      sus.pitch.v += Math.min(0.5, landed * 0.06);
      game.shake = Math.min(0.25, landed * 0.03);
      if (landed > 3) sound.collision();
    }
    if (car.air) under.y = car.air.y;
    under.sx = car.tilt;
  } else car.air = null;
  car.y = under.y;
  car.grade = under.sx * Math.sin(car.h);
  setCarLevel(world.kind === "roam" && inGarage(car.x, car.z) ? car.y : 0);
  game.hitCooldown = Math.max(0, game.hitCooldown - dt);
  game.sparkCooldown = Math.max(0, (game.sparkCooldown || 0) - dt);

  input.axis = tilt.on ? tilt.axis : (steerMode !== "buttons" && Math.abs(uiSteerAxis) > 0.01) ? uiSteerAxis : view.mouse ? mouseAxis : 0;
  const prevGrind = car.grindEvent || 0;
  const prevJerk = car.jerkEvent || 0;
  stepCar(car, input, dt);
  if ((car.grindEvent || 0) > prevGrind + 0.05) { sound.grind(); flashGrind(); }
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
  if ((car.jerkEvent || 0) > prevJerk + 0.1) {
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
  const hit = resolveCollisions(car, world);
  if (hit) {
    game.lastImpact = hit.impact;
    if (hit.impact > 0.4 && game.sparkCooldown <= 0) {
      game.sparkCooldown = 0.07;
      const wp = worldPos();
      drivingFx.onCollision(wp.x, wp.z, hit, car, highGfx);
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
  for (const o of queryObstacles(world, car.x, car.z, 20)) {
    if (o.kind !== "building" && o.kind !== "barrier" && o.kind !== "house") continue;
    const x0 = o.x - world.w / 2 - 0.55, z0 = o.z - world.d / 2 - 0.55;
    const t = rayBox(from.x, from.y, from.z, _dir.x, _dir.y, _dir.z,
      x0, 0, z0, x0 + o.w + 1.1, heightAt(x0 + o.w) + (o.height || 3) + 0.9, z0 + o.d + 1.1);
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
  const imp = game.shake > 0.002 ? game.shake * 0.22 : 0;
  const sx = Math.sin(clockT * 83) * imp, sy = Math.cos(clockT * 97) * imp * 0.7;

  if (camMode === "fp") {
    const targetFov = (camera.aspect < 1 ? 66 : 62) + view.fov;
    if (camera.fov !== targetFov) { camera.fov = targetFov; camera.updateProjectionMatrix(); }
    camera.up.set(0, 1, 0);
    if (look.id === null) { // ease back to the road after a drag
      look.yaw *= Math.exp(-5 * dt);
      look.pitch *= Math.exp(-5 * dt);
    }
    // Light idle vibration ONLY in first person when running slowly near idle (fades out at speed)
    const engLive = state === "playing" && car.engineOn !== false && !car.stalled && (car.cranking || 0) <= 0;
    const idleFade = Math.max(0, 1 - Math.abs(car.v) / 3.5);
    const idleVib = engLive ? 0.0011 * idleFade : 0;
    const ex = look.back ? 0.02 : 0.38;
    const ey = 1.34 + seatRise() + view.seat / 100 + Math.sin(clockT * 58) * idleVib;
    const ez = look.back ? -0.35 : -0.28;
    const gNow = carGround();
    const slope = world && world.kind === "roam" && !inGarage(renderPose.x, renderPose.z) ? car.tilt ?? gNow.sx : gNow.sx;
    _fpEuler.set(-Math.atan(slope * Math.sin(h)), h, Math.atan(slope * Math.cos(h)), "YXZ");
    _fpBodyQuat.setFromEuler(_fpEuler);
    // The driver rides on the springs with the cabin, so the road tips and leans.
    camera.position.set(ex + sx * 0.35, ey + sy * 0.35, ez).applyQuaternion(sprung.quaternion);
    camera.position.y += sprung.position.y;
    camera.position.applyQuaternion(_fpBodyQuat);
    _fpBodyQuat.multiply(sprung.quaternion);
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
  _desired.y = Math.max(_desired.y, heightAt(_desired.x) + 0.5);
  if (world.kind === "roam" && inGarage(renderPose.x, renderPose.z) && gy < 2 * G.h - 0.5) _desired.y = Math.min(_desired.y, gy + 2.7);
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
  const gNow = carGround();
  const h = renderPose.h;
  player.group.position.set(wp.x, gNow.y, wp.z);
  const slope = world && world.kind === "roam" && !inGarage(renderPose.x, renderPose.z) ? car.tilt ?? gNow.sx : gNow.sx;
  player.group.rotation.order = "YXZ";
  player.group.rotation.set(-Math.atan(slope * Math.sin(h)), h, Math.atan(slope * Math.cos(h)));
  updateSuspension();
  const steerVis = (car.steer / CAR.maxSteer) * 2.5 * Math.PI;
  for (const p of player.steerPivots) p.rotation.y = -car.steer;
  if (player.wheelSpin) player.wheelSpin.rotation.z = steerVis;

  // Working car lights (headlights, brake lights, reverse lights, indicators) & rolling wheels
  updatePlayerCarLights(player, { car, input, signal, now, dt: state === "playing" ? dt : 0, highGfx });
  updateLights(glb);
  if (state === "playing") {
    drivingFx.update(dt, wp.x, wp.z, car, input, highGfx);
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
    park: car.gear === "P" || input.hand,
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
  sound.setEngine(car.rpm, engineLive, engineLive ? car.throttle : 0, car.vehicleId, camMode === "fp");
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
const pfFps = byId("pf-fps"), pfMs = byId("pf-ms"), pfCalls = byId("pf-calls"), pfTris = byId("pf-tris"), pfTex = byId("pf-tex"), pfMode = byId("pf-mode");
let perfFrames = 0, perfAcc = 0, perfMsSum = 0;

function frame(now) {
  if (document.hidden) { last = now; requestAnimationFrame(frame); return; }
  if (fpsCap > 0 && now - lastRenderAt < (1000 / fpsCap) - 1.5) {
    requestAnimationFrame(frame);
    return;
  }
  const fStart = performance.now();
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

  if (state === "playing") { updateTraffic(dt); syncAutoShifter(); }
  updateVisuals(dt, now);
  if (state === "playing" || state === "paused" || state === "complete") {
    if (state === "playing") updateCamera(dt);
  } else {
    updateMenuCamera(clockT);
  }
  updateMap(dt);
  if (highGfx) { // shadows update only when car moves > 0.35m or TOD changes
    const p = player.group.position;
    const so = TOD_PRESETS[todIdx].sunOff;
    sun.position.set(p.x + so[0], p.y + so[1], p.z + so[2]);
    sun.target.position.copy(p);
    shadowTick++;
    const moved = Math.abs(p.x - lastShadowX) + Math.abs(p.z - lastShadowZ) + Math.abs(p.y - lastShadowY);
    if (todIdx !== lastShadowTod || (moved > 0.35 && shadowTick % 3 === 0)) {
      renderer.shadowMap.needsUpdate = true;
      lastShadowX = p.x; lastShadowZ = p.z; lastShadowY = p.y; lastShadowTod = todIdx;
    }
    roadReflector.mesh.position.set(p.x, 0.026, p.z);
    roadReflector.mesh.visible = highGfx && p.y < 0.02; // flat mirror: level ground only on HI
  } else {
    roadReflector.mesh.visible = false;
  }
  const inCar = camMode === "fp" && world && state !== "menu";
  cockpit.show(!!inCar);
  const activeId = car.vehicleId || "civic";
  const isCivic = activeId === "civic";
  for (const part of civicBodyParts) {
    if (part === player.hood) part.visible = !!inCar;
    else if (part === player.roof || part === player.body) part.visible = isCivic && !inCar;
    else part.visible = isCivic;
  }
  for (const [vid, vg] of Object.entries(variantGroups)) vg.visible = vid === activeId && !inCar;
  player.interior.visible = !!inCar;
  syncModel(inCar);
  if (inCar) {
    cockpit.update(car, player.wheelSpin.rotation.z, dt);
    cockpit.render(renderer, scene);
  }
  if (highGfx && roadReflector.mesh.visible && shadowTick % 3 === 1) {
    roadReflector.render(renderer, scene, camera, worldGroup, player);
  }
  if (picker?.open) picker.render(renderer);
  else renderer.render(scene, camera);
  if (perfHud && !perfHud.classList.contains("hidden")) {
    perfFrames++;
    perfMsSum += performance.now() - fStart;
    perfAcc += elapsed;
    if (perfAcc >= 0.25) {
      const fps = Math.round(perfFrames / perfAcc);
      const ms = (perfMsSum / perfFrames).toFixed(1);
      if (pfFps) pfFps.textContent = String(fps);
      if (pfMs) pfMs.textContent = `${ms} ms`;
      if (pfCalls) pfCalls.textContent = String(renderer.info.render.calls);
      if (pfTris) pfTris.textContent = String(renderer.info.render.triangles);
      if (pfTex) pfTex.textContent = String(renderer.info.memory.textures);
      if (pfMode) pfMode.textContent = `${highGfx ? "HI" : "LO"} · ${camMode === "fp" ? "FP" : "CH"}${fpsCap ? " · " + fpsCap : ""}`;
      perfFrames = 0; perfAcc = 0; perfMsSum = 0;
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

// Touch buttons: steering, gas, brake, handbrake
document.querySelectorAll(".tbtn[data-key]:not(.pedal)").forEach((btn) => {
  const key = btn.dataset.key;
  const on = (e) => {
    if (editingLayout) return;
    e.preventDefault();
    sound.wake();
    input[key] = true;
    btn.classList.add("active");
    if (btn.setPointerCapture && e.pointerId != null) {
      try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
  };
  const off = (e) => {
    if (e) e.preventDefault();
    input[key] = false;
    btn.classList.remove("active");
  };
  btn.addEventListener("pointerdown", on);
  btn.addEventListener("pointerup", off);
  btn.addEventListener("pointercancel", off);
  btn.addEventListener("lostpointercapture", off);
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
});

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
    if (editingLayout) return;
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
  else if (act === "level") startChallenge(Number(b.dataset.level));
  else if (act === "menu") showMenu();
  else if (act === "resume") resumeGame();
  else if (act === "restart") {
    if (mode === "challenge") startChallenge(levelIndex);
    else startFreeRoam();
  } else if (act === "next") startChallenge(levelIndex + 1);
  else if (act === "camera") cycleCamera();
  else if (act === "trans") toggleTransmission();
  else if (act === "controls") openControlsModal("keys");
  else if (act === "fpscap") {
    fpsCap = fpsCap === 0 ? 60 : fpsCap === 60 ? 30 : 0;
    try { localStorage.setItem("neondrift_fps_cap", String(fpsCap)); } catch (e) { /* ignore */ }
    if (state === "paused") showPaused();
  }
});

pauseBtn.addEventListener("click", () => {
  pauseBtn.blur();
  if (state === "playing") pauseGame();
  else if (state === "paused") resumeGame();
});
camBtn.addEventListener("click", () => { camBtn.blur(); if (state === "playing" || state === "paused") cycleCamera(); });
lcBtn.addEventListener("click", () => { lcBtn.blur(); sound.wake(); toggleLaunch(); });
transBtn.addEventListener("click", () => { transBtn.blur(); toggleTransmission(); });
if (ignBtn) {
  ignBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); ignBtn.blur(); beginIgnAction(); });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) ignBtn.addEventListener(ev, endIgnAction);
  ignBtn.addEventListener("contextmenu", (e) => e.preventDefault());
}
if (drvBtn) {
  try {
    const savedDrv = localStorage.getItem("neondrift_drv");
    if (savedDrv === "fwd" || savedDrv === "rwd" || savedDrv === "awd") car.drivetrain = savedDrv;
  } catch (e) { /* ignore */ }
  syncDrvBtn();
  drvBtn.addEventListener("click", () => {
    drvBtn.blur();
    const cur = car.drivetrain || "fwd";
    car.drivetrain = cur === "fwd" ? "rwd" : cur === "rwd" ? "awd" : "fwd";
    try { localStorage.setItem("neondrift_drv", car.drivetrain); } catch (e) { /* ignore */ }
    syncDrvBtn();
  });
}
if (antiStallBtn) {
  try { car.antiStall = localStorage.getItem("neondrift_antistall") === "1"; } catch (e) { /* ignore */ }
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
  const columns = [["1", "2"], ["3", "4"], ["5", "6"], [null, "R"]].map(([up, down]) => {
    const d = slotPos(down);
    return { x: d.x, top: up ? slotPos(up).y : n.y, bottom: d.y };
  });
  if (Math.abs(py - n.y) < 16) return { x: Math.max(columns[0].x, Math.min(columns[3].x, px)), y: n.y };
  const col = columns.reduce((best, c) => (Math.abs(c.x - px) < Math.abs(best.x - px) ? c : best));
  return { x: col.x, y: Math.max(col.top, Math.min(col.bottom, py)) };
}
function nearestSlot(p) {
  if (Math.abs(p.y - slotPos("N").y) < 16) return "N";
  const dist = (s) => Math.hypot(slotPos(s).x - p.x, slotPos(s).y - p.y);
  return ["1", "2", "3", "4", "5", "6", "R"].reduce((a, b) => (dist(b) < dist(a) ? b : a));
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
  leverPtr = e.pointerId;
  hsKnob.classList.add("dragging");
  try { hsGrid.setPointerCapture(leverPtr); } catch (err) { /* ignore */ }
  placeKnob(gatePoint(e));
});
hsGrid.addEventListener("pointermove", (e) => {
  if (e.pointerId === leverPtr) placeKnob(gatePoint(e));
});
for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) {
  hsGrid.addEventListener(ev, (e) => {
    if (e.pointerId !== leverPtr) return;
    leverPtr = null;
    hsKnob.classList.remove("dragging");
    if (ev === "pointerup") engageSlot(nearestSlot(gatePoint(e)));
    else syncUi();
  });
}
hsGrid.addEventListener("contextmenu", (e) => e.preventDefault());

function syncMuteBtn() {
  muteBtn.classList.toggle("muted", sound.isMuted());
  muteBtn.setAttribute("aria-label", sound.isMuted() ? "Unmute sound" : "Mute sound");
}
for (const [id, s] of [["sig-l", -1], ["sig-r", 1]]) {
  byId(id).addEventListener("click", (e) => { e.currentTarget.blur(); setSignal(s); });
}
byId("full-btn").addEventListener("click", (e) => { e.currentTarget.blur(); toggleFullscreen(); });
if (!document.documentElement.requestFullscreen) byId("full-btn").classList.add("hidden");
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
}
function setPaint(id, col) {
  try { localStorage.setItem(`neondrift_paint_${id}`, col); } catch (e) { /* ignore */ }
  paintCar();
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
  if (!MODELS[id]) return;
  const name = getVehicle(id).short, text = loadBox.firstChild, bar = loadBox.lastChild;
  text.textContent = `Loading ${name}`; bar.hidden = false; bar.value = 0; loadBox.hidden = false;
  loadCar(id, player, (f) => { bar.value = f; }).then((m) => {
    if (glbId !== id || glb) return;
    glb = m; loadBox.hidden = true;
    sprung.add(m.body); player.group.add(m.wheels);
    paintCar(); picker?.refresh();
  }).catch((err) => {
    console.warn(err);
    if (glbId !== id) return;
    text.textContent = `${name} model did not load. Showing the simple car.`; bar.hidden = true;
    setTimeout(() => { if (glbId === id && !glb) loadBox.hidden = true; }, 4000);
  });
}
// Taller cars seat the driver higher: cabin, hood and eye rise together.
function seatRise() { return { innova: 0.18, hilux: 0.26 }[car.vehicleId] || 0; }
const hoodY = player.hood.position.y;
const updateLights = makeLights({
  player, night: () => TOD_PRESETS[todIdx].glow > 0,
  typing: () => /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || ""),
});
function syncModel(inCar) {
  player.interior.position.y = seatRise();
  player.hood.position.y = hoodY + seatRise();
  Object.assign(CAR, glb ? { hw: glb.hw, hl: glb.hl } : BASE_SIZE);
  for (const w of wheelSet) w.visible = !glb;
  if (!glb) return;
  if (variantGroups[glbId]) variantGroups[glbId].visible = false;
  for (const part of civicBodyParts) part.visible = !!inCar && part === player.hood;
  glb.body.visible = !inCar;
  if (glb.interior) glb.interior.visible = false; // keep GLB interior hidden outside first-person
  for (const w of glb.parts) {
    w.pivot.rotation.order = "YXZ";
    w.pivot.rotation.x = (player.wheelAngle * 0.33) / w.r;
    w.pivot.rotation.y = w.front ? -car.steer : 0;
    w.pivot.position.y = w.y - droop;
    w.pivot.visible = !inCar;
  }
}
let picker = null, resumeAfterPick = false;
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
  for (const part of civicBodyParts) part.visible = isCivic && !(inCar && (part === player.body || part === player.roof));
  for (const [vid, vg] of Object.entries(variantGroups)) vg.visible = vid === spec.id && !inCar;
  const cb = byId("car-btn");
  if (cb) { cb.textContent = spec.short; cb.title = `${spec.name} (${spec.fuel.toUpperCase()}) · Press V to switch`; }
  cockpit?.setVehicle?.(spec.id);
  snapPose();
  try { localStorage.setItem("neondrift_car", spec.id); } catch (e) { /* ignore */ }
  if (glbId !== spec.id || (!glb && MODELS[spec.id])) useModel(spec.id);
  paintCar();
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
byId("car-btn").addEventListener("click", (e) => {
  e.currentTarget.blur();
  resumeAfterPick = state === "playing";
  if (resumeAfterPick) pauseGame();
  picker.show();
});
picker = makePicker({
  wrap: canvas.parentElement, specs: Object.fromEntries(VEHICLE_ORDER.map((v) => [v, getVehicle(v)])),
  order: VEHICLE_ORDER, current: () => car.vehicleId, choose: applyVehicle, paintOf, setPaint,
  preview: previewCar, env: scene.environment,
  onClose: () => { if (resumeAfterPick) resumeGame(); },
});
byId("tod-btn").addEventListener("click", (e) => {
  e.currentTarget.blur();
  cycleTimeOfDay();
});
byId("gfx-btn").addEventListener("click", (e) => {
  e.currentTarget.blur();
  highGfx = !highGfx;
  try { localStorage.setItem("neondrift_gfx", highGfx ? "high" : "low"); } catch (err) { /* ignore */ }
  applyGraphics();
});
applyGraphics();
muteBtn.addEventListener("click", () => {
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
  penetration() { return penetration(car, world); },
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
const tiltBtn = byId("tilt-btn");
async function setTilt(on) {
  const ok = await tilt.set(on);
  tiltBtn.title = on && !ok ? "Motion access was blocked" : "Tilt steering";
  if (on && !ok) { tiltBtn.textContent = "OFF"; setTimeout(() => { tiltBtn.textContent = "TILT"; }, 1500); }
  tiltBtn.classList.toggle("active", ok);
  tiltBtn.setAttribute("aria-pressed", String(ok));
  document.body.classList.toggle("tilting", ok);
}
tiltBtn.addEventListener("click", () => { tiltBtn.blur(); setTilt(!tilt.on); });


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
    if (editingLayout) return;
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
