// NEON DRIFT — Editable PC Key Bindings & Touch Layout Editor state/logic.
// Pure helpers work in both Node (for automated testing) and the browser.

export const KEY_ACTIONS = [
  { id: "gas",        label: "Gas",              defaultKey: "w",     altKey: "arrowup" },
  { id: "brake",      label: "Brake",            defaultKey: "s",     altKey: "arrowdown" },
  { id: "left",       label: "Steer Left",       defaultKey: "a",     altKey: "arrowleft" },
  { id: "right",      label: "Steer Right",      defaultKey: "d",     altKey: "arrowright" },
  { id: "hand",       label: "Handbrake",        defaultKey: " ",     altKey: null },
  { id: "clutch",     label: "Clutch",           defaultKey: "shift", altKey: null },
  { id: "shiftUp",    label: "Shift Up",         defaultKey: "e",     altKey: null },
  { id: "shiftDown",  label: "Shift Down",       defaultKey: "q",     altKey: null },
  { id: "gearP",      label: "Park (P)",         defaultKey: "p",     altKey: null },
  { id: "gearR",      label: "Reverse (R)",      defaultKey: "r",     altKey: null },
  { id: "gearN",      label: "Neutral (N)",      defaultKey: "n",     altKey: null },
  { id: "gearD",      label: "Drive (G)",        defaultKey: "g",     altKey: null },
  { id: "gearM",      label: "Semi-Auto (M)",    defaultKey: "m",     altKey: null },
  { id: "ignition",   label: "Ignition",         defaultKey: "i",     altKey: null },
  { id: "launch",     label: "Launch Control",   defaultKey: "l",     altKey: null },
  { id: "camera",     label: "Camera",           defaultKey: "c",     altKey: null },
  { id: "lookBack",   label: "Look Back",        defaultKey: "b",     altKey: null },
  { id: "fullscreen", label: "Fullscreen",       defaultKey: "f",     altKey: null },
  { id: "pause",      label: "Pause (Reserved)", defaultKey: "escape", reserved: true },
];

export const DEFAULT_KEYS = Object.fromEntries(
  KEY_ACTIONS.map((a) => [a.id, a.defaultKey])
);

export const KEYS_STORAGE_KEY = "neondrift_keys";
export const STEER_MODE_STORAGE_KEY = "neondrift_steer_mode";
export const LAYOUT_STORAGE_PREFIX = "neondrift_layout_";
export const GRID_SIZE = 10;

export const LAYOUT_ITEMS = [
  { id: "steer",       label: "Steering" },
  { id: "gas",         label: "Gas Pedal" },
  { id: "brake",       label: "Brake Pedal" },
  { id: "clutch",      label: "Clutch Pedal" },
  { id: "hand",        label: "Handbrake" },
  { id: "shiftRow",    label: "Q / E Shifts" },
  { id: "autoShifter", label: "Auto Shifter" },
  { id: "hShifter",    label: "H-Pattern Shifter" },
  { id: "pause-btn", label: "Pause Button" },
  { id: "cam-btn", label: "Camera Button" },
  { id: "lc-btn", label: "Launch Control Button" },
  { id: "trans-btn", label: "Gearbox Button" },
  { id: "ign-btn", label: "Engine Button" },
  { id: "drv-btn", label: "Wheel Drive Button" },
  { id: "antistall-btn", label: "Anti-Stall Button" },
  { id: "mute-btn", label: "Sound Button" },
  { id: "sig-l", label: "Left Signal Button" },
  { id: "sig-r", label: "Right Signal Button" },
  { id: "full-btn", label: "Fullscreen Button" },
  { id: "tilt-btn", label: "Tilt Button" },
  { id: "car-btn", label: "Car Button" },
  { id: "tod-btn", label: "Day/Night Button" },
  { id: "gfx-btn", label: "Graphics Button" },
];

export function formatKey(k) {
  if (!k) return "—";
  const lower = String(k).toLowerCase();
  if (lower === " ") return "Space";
  if (lower === "escape") return "Esc";
  if (lower === "shift") return "Shift";
  if (lower === "control") return "Ctrl";
  if (lower === "alt") return "Alt";
  if (lower === "arrowup") return "↑";
  if (lower === "arrowdown") return "↓";
  if (lower === "arrowleft") return "←";
  if (lower === "arrowright") return "→";
  return lower.length === 1 ? lower.toUpperCase() : lower;
}

export function normalizeKey(raw) {
  return String(raw || "").toLowerCase();
}

export function findKeyOwner(keys, candidateKey, ignoreAction = null) {
  const k = normalizeKey(candidateKey);
  if (!k) return null;
  for (const a of KEY_ACTIONS) {
    if (a.id === ignoreAction) continue;
    if (normalizeKey(keys[a.id]) === k) return a.id;
  }
  return null;
}

export function actionLabel(actionId) {
  const found = KEY_ACTIONS.find((a) => a.id === actionId);
  return found ? found.label : actionId;
}

// Rebind an action to newKey.
// Returns { ok, keys, conflict?, swappedWith?, reason? }
export function rebindKey(keys, actionId, rawNewKey, swap = false) {
  const meta = KEY_ACTIONS.find((a) => a.id === actionId);
  if (!meta) return { ok: false, keys, reason: "unknown_action" };
  if (meta.reserved) return { ok: false, keys, reason: "reserved_action" };

  const newKey = normalizeKey(rawNewKey);
  if (!newKey) return { ok: false, keys, reason: "empty" };
  if (newKey === "escape") return { ok: false, keys, reason: "reserved_key" };

  const next = { ...keys };
  const curKey = normalizeKey(next[actionId]);
  if (curKey === newKey) return { ok: true, keys: next };

  const owner = findKeyOwner(next, newKey, actionId);
  if (owner) {
    if (!swap) {
      return { ok: false, keys, reason: "conflict", conflict: owner, conflictLabel: actionLabel(owner) };
    }
    const ownerMeta = KEY_ACTIONS.find((a) => a.id === owner);
    if (ownerMeta && ownerMeta.reserved) {
      return { ok: false, keys, reason: "reserved_key" };
    }
    next[owner] = curKey;
    next[actionId] = newKey;
    return { ok: true, keys: next, swappedWith: owner };
  }

  next[actionId] = newKey;
  return { ok: true, keys: next };
}

export function resetKeys() {
  return { ...DEFAULT_KEYS };
}

export function loadKeys(storage = (typeof localStorage !== "undefined" ? localStorage : null)) {
  const fallback = { ...DEFAULT_KEYS };
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(KEYS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fallback;
    const merged = { ...DEFAULT_KEYS };
    for (const a of KEY_ACTIONS) {
      if (a.reserved) { merged[a.id] = "escape"; continue; }
      const v = parsed[a.id];
      if (typeof v === "string" && v.length > 0 && normalizeKey(v) !== "escape") {
        merged[a.id] = normalizeKey(v);
      }
    }
    return merged;
  } catch (e) {
    return fallback;
  }
}

export function saveKeys(keys, storage = (typeof localStorage !== "undefined" ? localStorage : null)) {
  if (!storage) return false;
  try {
    storage.setItem(KEYS_STORAGE_KEY, JSON.stringify(keys));
    return true;
  } catch (e) {
    return false;
  }
}

export function matchActionKey(keys, actionId, eventKey) {
  const k = normalizeKey(eventKey);
  if (!k) return false;
  if (normalizeKey(keys[actionId]) === k) return true;
  const meta = KEY_ACTIONS.find((a) => a.id === actionId);
  // Keep arrow keys as secondary defaults for WASD driving
  if (meta && meta.altKey && normalizeKey(keys[actionId]) === meta.defaultKey && k === meta.altKey) {
    return true;
  }
  return false;
}

// ---------- Steering Mode ----------
export function loadSteerMode(storage = (typeof localStorage !== "undefined" ? localStorage : null)) {
  if (!storage) return "buttons";
  try {
    const m = storage.getItem(STEER_MODE_STORAGE_KEY);
    return (m === "wheel" || m === "slider" || m === "buttons") ? m : "buttons";
  } catch (e) {
    return "buttons";
  }
}

export function saveSteerMode(mode, storage = (typeof localStorage !== "undefined" ? localStorage : null)) {
  if (!storage) return false;
  try {
    storage.setItem(STEER_MODE_STORAGE_KEY, mode);
    return true;
  } catch (e) {
    return false;
  }
}

// ---------- Touch Layout Persistence & Geometry ----------
export function defaultLayoutEntry() {
  return { dx: 0, dy: 0, scale: 1, opacity: 1 };
}

export function defaultLayout() {
  return Object.fromEntries(LAYOUT_ITEMS.map((i) => [i.id, defaultLayoutEntry()]));
}

export function layoutKey(orient) {
  return LAYOUT_STORAGE_PREFIX + (orient === "portrait" ? "portrait" : "landscape");
}

export function loadLayout(orient, storage = (typeof localStorage !== "undefined" ? localStorage : null)) {
  const fallback = defaultLayout();
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(layoutKey(orient));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fallback;
    const out = defaultLayout();
    for (const item of LAYOUT_ITEMS) {
      const e = parsed[item.id];
      if (!e || typeof e !== "object") continue;
      const dx = Number.isFinite(e.dx) ? e.dx : 0;
      const dy = Number.isFinite(e.dy) ? e.dy : 0;
      const scale = Number.isFinite(e.scale) ? Math.max(0.6, Math.min(1.6, e.scale)) : 1;
      const opacity = Number.isFinite(e.opacity) ? Math.max(0.25, Math.min(1, e.opacity)) : 1;
      out[item.id] = { dx, dy, scale, opacity };
    }
    return out;
  } catch (e) {
    return fallback;
  }
}

export function saveLayout(orient, layout, storage = (typeof localStorage !== "undefined" ? localStorage : null)) {
  if (!storage) return false;
  try {
    storage.setItem(layoutKey(orient), JSON.stringify(layout));
    return true;
  } catch (e) {
    return false;
  }
}

export function snapToGrid(value, grid = GRID_SIZE) {
  return Math.round(value / grid) * grid;
}

export function clampOffset(dx, dy, baseRect, vw, vh) {
  const minDx = -baseRect.left;
  const maxDx = vw - baseRect.right;
  const minDy = -baseRect.top;
  const maxDy = vh - baseRect.bottom;
  return {
    dx: Math.max(minDx, Math.min(maxDx, dx)),
    dy: Math.max(minDy, Math.min(maxDy, dy)),
  };
}

export function rectsOverlap(a, b, pad = 2) {
  return (
    a.left + pad < b.right - pad &&
    a.right - pad > b.left + pad &&
    a.top + pad < b.bottom - pad &&
    a.bottom - pad > b.top + pad
  );
}

export function findOverlaps(items) {
  const pairs = [];
  const collidingIds = new Set();
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (rectsOverlap(items[i].rect, items[j].rect)) {
        pairs.push([items[i].id, items[j].id]);
        collidingIds.add(items[i].id);
        collidingIds.add(items[j].id);
      }
    }
  }
  return { pairs, collidingIds };
}
