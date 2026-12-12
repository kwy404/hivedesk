// Animation quality that follows what the machine can handle.
// At startup it reads the device (CPU cores, memory, GPU renderer, battery saver, reduced motion) and
// measures real frames per second for a few seconds; it then keeps sampling now and then while the
// app is visible and drops to a lower tier live when the frame rate falls. The tier lands on
// html[data-motion] = full | light | minimal, which the CSS reads (ui/css/motion.css). The person can
// pin a tier in Settings (localStorage "hivedesk.motion": auto | full | light | minimal).
// Only transform and opacity animate, so a lower tier never makes answers slower; minimal turns
// decorative motion off. The decision functions are pure and unit tested (test/ui/perf.test.js).

export const TIERS = ['full', 'light', 'minimal'];
export const OVERRIDES = ['auto', ...TIERS];
export const STORAGE_KEY = 'hivedesk.motion';

const SOFTWARE_GPU = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen|virgl|vmware svga|parallels|virtualbox/i;
const WEAK_GPU = /intel\(r\) (hd|uhd) graphics [2-6]\d\d\b|intel hd graphics(?! [5-6]\d\d)|mali-[gt]?[2-7]\d\b|mali-4|adreno \(tm\) [2-5]\d\d|powervr|videocore|gc\d{3,4}/i;

/** Puts a renderer string from WEBGL_debug_renderer_info in a class: software | weak | normal | unknown. */
export function classifyRenderer(renderer) {
  const r = String(renderer || '').trim();
  if (!r) return 'unknown';
  if (SOFTWARE_GPU.test(r)) return 'software';
  if (WEAK_GPU.test(r)) return 'weak';
  return 'normal';
}

/** Maps a saved value (including the older "reduce") to an override. */
export function normalizeOverride(v) {
  if (v === 'reduce') return 'minimal';
  return OVERRIDES.includes(v) ? v : 'auto';
}

const lower = (tier, steps = 1) => TIERS[Math.min(TIERS.length - 1, TIERS.indexOf(tier) + steps)];
const minTier = (a, b) => (TIERS.indexOf(a) >= TIERS.indexOf(b) ? a : b);

/**
 * The tier the device allows before any frame is measured.
 * @param {{ reducedMotion?: boolean, saveData?: boolean, batterySaver?: boolean, cores?: number, memoryGB?: number, renderer?: string }} s
 * @returns {{ tier: string, reasons: string[] }}
 */
export function deviceTier(s = {}) {
  const reasons = [];
  let tier = 'full';
  const cap = (t, why) => { reasons.push(why); tier = minTier(tier, t); };
  if (s.reducedMotion) cap('minimal', 'reduced-motion');
  if (s.batterySaver) cap('light', 'battery-saver');
  if (s.saveData) cap('light', 'save-data');
  const gpu = classifyRenderer(s.renderer);
  if (gpu === 'software') cap('minimal', 'software-gpu');
  else if (gpu === 'weak') cap('light', 'weak-gpu');
  if (typeof s.cores === 'number' && s.cores > 0) {
    if (s.cores <= 2) cap('minimal', 'few-cores');
    else if (s.cores <= 4) cap('light', 'four-cores');
  }
  if (typeof s.memoryGB === 'number' && s.memoryGB > 0) {
    if (s.memoryGB <= 2) cap('minimal', 'low-memory');
    else if (s.memoryGB <= 4) cap('light', 'some-memory');
  }
  return { tier, reasons };
}

/** The tier a measured frame rate supports. 0 or no number means "not measured". */
export function fpsTier(fps, { full = 50, light = 30 } = {}) {
  if (!(fps > 0)) return 'full';
  if (fps >= full) return 'full';
  if (fps >= light) return 'light';
  return 'minimal';
}

/**
 * The final tier: a user override wins, except that reduced motion from the system is always honored
 * unless the person picked a tier by hand; otherwise the lower of what the device allows and the frames show.
 * @param {{ override?: string, device?: { tier: string }, fps?: number }} o
 */
export function pickTier({ override = 'auto', device = { tier: 'full' }, fps = 0 } = {}) {
  const ov = normalizeOverride(override);
  if (ov !== 'auto') return ov;
  return minTier(device.tier, fpsTier(fps));
}

/**
 * Live downgrade rule: one sample under the line is noise (a tab switch, a GC); `strikes` low samples in a
 * row drop one tier. It never climbs back up by itself during a session, so the look does not flicker.
 * @param {{ tier: string, strikes: number }} state
 * @param {number} fps the average of the last sample window
 * @param {{ need?: number }} [o]
 * @returns {{ tier: string, strikes: number, dropped: boolean }}
 */
export function nextLiveTier(state, fps, { need = 2 } = {}) {
  if (!(fps > 0) || state.tier === 'minimal') return { ...state, strikes: 0, dropped: false };
  const supported = fpsTier(fps);
  if (TIERS.indexOf(supported) <= TIERS.indexOf(state.tier)) return { tier: state.tier, strikes: 0, dropped: false };
  const strikes = state.strikes + 1;
  if (strikes < need) return { tier: state.tier, strikes, dropped: false };
  return { tier: lower(state.tier), strikes: 0, dropped: true };
}

/** Average frames per second from frame timestamps (ms). Gaps over 250 ms (a hidden tab) are skipped. */
export function fpsFromFrames(stamps) {
  let frames = 0;
  let time = 0;
  for (let i = 1; i < stamps.length; i++) {
    const d = stamps[i] - stamps[i - 1];
    if (d <= 0 || d > 250) continue;
    frames++;
    time += d;
  }
  return time > 0 ? Math.round((frames * 1000) / time * 10) / 10 : 0;
}

/* ---------- browser side ---------- */

/** Reads the device signals the browser exposes. Every one is optional. */
export async function readSignals(win = globalThis) {
  const nav = win.navigator || {};
  const s = {
    reducedMotion: !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    saveData: !!nav.connection?.saveData,
    cores: nav.hardwareConcurrency || undefined,
    memoryGB: nav.deviceMemory || undefined,
    renderer: '',
    batterySaver: false,
  };
  try {
    const c = win.document.createElement('canvas');
    const gl = c.getContext('webgl', { failIfMajorPerformanceCaveat: false }) || c.getContext('experimental-webgl');
    if (!gl) s.renderer = 'software (no webgl)';
    else {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      s.renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch { /* no GPU info: decide from frames */ }
  try {
    // Not every engine has the Battery API; on battery and under 20 percent counts as saver mode.
    const b = await nav.getBattery?.();
    if (b && !b.charging && b.level <= 0.2) s.batterySaver = true;
  } catch { /* not available */ }
  return s;
}

/** Samples requestAnimationFrame for `ms` and resolves with the average fps. */
export function sampleFps(ms = 2500, win = globalThis) {
  return new Promise((resolve) => {
    if (!win.requestAnimationFrame) { resolve(0); return; }
    const stamps = [];
    const end = (win.performance ? win.performance.now() : Date.now()) + ms;
    const step = (ts) => {
      stamps.push(ts);
      if (ts < end) win.requestAnimationFrame(step);
      else resolve(fpsFromFrames(stamps));
    };
    win.requestAnimationFrame(step);
  });
}

let state = { tier: 'full', strikes: 0, signals: {}, device: { tier: 'full', reasons: [] }, fps: 0, override: 'auto', started: false, cap: null };
const listeners = new Set();
let timer = null;

const store = {
  get() { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } },
  set(v) { try { localStorage.setItem(STORAGE_KEY, v); } catch { /* private mode */ } },
};

/** The tier shown: a cap (a theme without motion) lowers an automatic tier, never one picked by hand. */
export function cappedTier(tier, cap, override = 'auto') {
  if (normalizeOverride(override) !== 'auto' || !TIERS.includes(cap)) return tier;
  return minTier(tier, cap);
}

function apply(raw) {
  const root = globalThis.document?.documentElement;
  const tier = cappedTier(raw, state.cap, state.override);
  if (!root) return;
  if (root.dataset.motion !== tier) root.dataset.motion = tier;
  root.dataset.motionAuto = state.override === 'auto' ? 'on' : 'off';
  for (const fn of listeners) { try { fn(tier, info()); } catch { /* a listener never breaks the monitor */ } }
}

/** What the monitor knows, for the Settings row ("Automatic: light, 42 fps, 4 cores"). */
export function info() {
  return { tier: cappedTier(state.tier, state.cap, state.override), override: state.override, fps: state.fps, device: state.device, cap: state.cap };
}
export const tier = () => cappedTier(state.tier, state.cap, state.override);

/** Caps the automatic tier (a theme without motion passes 'minimal'), or removes the cap with null. */
export function setCap(cap) {
  state.cap = TIERS.includes(cap) ? cap : null;
  apply(state.tier);
}
export const onTier = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

/** Pins a tier, or "auto" to let the monitor decide again. */
export function setOverride(v) {
  state.override = normalizeOverride(v);
  store.set(state.override);
  state.strikes = 0;
  state.tier = pickTier({ override: state.override, device: state.device, fps: state.fps });
  apply(state.tier);
  return state.tier;
}

/**
 * Starts the monitor: device signals, a startup frame sample, then a short sample every `everyMs`
 * while the page is visible. Safe to call more than once.
 * @param {{ startupMs?: number, sampleMs?: number, everyMs?: number }} [o]
 */
export async function initPerf({ startupMs = 3000, sampleMs = 2000, everyMs = 20000 } = {}) {
  if (state.started) return info();
  state.started = true;
  state.override = normalizeOverride(store.get());
  // A first guess right away from the reduced motion query, before anything async.
  const quick = deviceTier({ reducedMotion: !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches });
  state.tier = pickTier({ override: state.override, device: quick });
  apply(state.tier);
  state.signals = await readSignals();
  state.device = deviceTier(state.signals);
  state.tier = pickTier({ override: state.override, device: state.device });
  apply(state.tier);
  state.fps = await sampleFps(startupMs);
  state.tier = pickTier({ override: state.override, device: state.device, fps: state.fps });
  apply(state.tier);
  globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').addEventListener?.('change', (e) => {
    state.signals = { ...state.signals, reducedMotion: e.matches };
    state.device = deviceTier(state.signals);
    state.tier = pickTier({ override: state.override, device: state.device, fps: state.fps });
    apply(state.tier);
  });
  watchFrames({ sampleMs, everyMs });
  return info();
}

/**
 * (Re)starts the live sampling: every `everyMs` a `sampleMs` frame sample, and one tier down after two slow
 * samples in a row (nextLiveTier). `from` restarts from an automatic tier (the release test starts from "full" on
 * a runner whose software GPU would start it at "minimal", then slows the CPU and expects the drop). Returns a
 * stop function. A person's pinned tier is never changed.
 * @param {{ sampleMs?: number, everyMs?: number, from?: string }} [o]
 */
export function watchFrames({ sampleMs = 2000, everyMs = 20000, from } = {}) {
  if (TIERS.includes(from) && state.override === 'auto') { state.tier = from; state.strikes = 0; apply(state.tier); }
  const tick = async () => {
    if (!globalThis.document?.hidden && state.override === 'auto' && state.tier !== 'minimal') {
      const fps = await sampleFps(sampleMs);
      if (fps > 0) state.fps = fps;
      const n = nextLiveTier(state, fps);
      state.strikes = n.strikes;
      if (n.dropped) { state.tier = n.tier; apply(state.tier); }
    }
    timer = setTimeout(tick, everyMs);
  };
  clearTimeout(timer);
  timer = setTimeout(tick, everyMs);
  return () => clearTimeout(timer);
}
