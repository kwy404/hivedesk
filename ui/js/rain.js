// The Matrix look (html[data-fx=matrix], off by default): a quiet digital rain drawn behind the mission
// control view and the terminals. It is decoration only, so it gives way to everything else:
//   - it never runs under prefers-reduced-motion or the minimal animation tier (ui/js/perf.js),
//   - the light tier draws half the columns at a lower frame rate,
//   - it pauses while the page is hidden and stops when its host leaves the page or the look is turned off,
//   - the canvas fades old glyphs with destination-out, so it stays transparent and the text above it
//     keeps its own background and contrast.
// Hosts: any element with [data-rain], the workbench terminal (.wb-term-host) and the crew run log window.
// mountRain(host) draws into one host; autoRain() watches the page and mounts or unmounts as needed.
// The math (columns, frame budget, drop steps) is pure and unit tested (test/ui/rain.test.js).

export const RAIN_SELECTOR = '[data-rain], .wb-term-host, .win[data-type="runlog"] .win-body';
export const GLYPHS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789:.=*+<>|';

/**
 * May the rain run at all?
 * @param {{ fx?: string, tier?: string, reducedMotion?: boolean }} s
 */
export function rainAllowed({ fx, tier, reducedMotion } = {}) {
  return fx === 'matrix' && !reducedMotion && tier !== 'minimal';
}

/**
 * Frame budget per animation tier: frames per second and the share of columns that carry a drop.
 * @param {string} tier full | light | minimal
 */
export function rainBudget(tier) {
  if (tier === 'light') return { fps: 12, density: 0.5 };
  if (tier === 'minimal') return { fps: 0, density: 0 };
  return { fps: 20, density: 1 };
}

/**
 * Column layout for a host size.
 * @param {number} width css pixels
 * @param {number} height css pixels
 * @param {{ font?: number, density?: number }} [o]
 * @returns {{ cols: number, rows: number, step: number, used: number }}
 */
export function rainGrid(width, height, { font = 14, density = 1 } = {}) {
  const w = Math.max(0, Math.floor(Number(width) || 0));
  const hgt = Math.max(0, Math.floor(Number(height) || 0));
  const f = Math.max(6, Math.round(font));
  const cols = Math.floor(w / f);
  const rows = Math.ceil(hgt / f);
  const d = Math.min(1, Math.max(0, Number(density) || 0));
  const used = Math.round(cols * d);
  // with fewer drops, spread them evenly across the width
  const step = used > 0 ? cols / used : 0;
  return { cols, rows, step, used };
}

/**
 * Advances the drops one frame. A drop past the bottom restarts at the top after a random pause
 * (negative row), so the columns never fall in step.
 * @param {number[]} drops row of each drop
 * @param {number} rows
 * @param {() => number} [rand]
 * @returns {number[]} the same array, updated
 */
export function stepDrops(drops, rows, rand = Math.random) {
  for (let i = 0; i < drops.length; i++) {
    const y = drops[i] + 1;
    drops[i] = y > rows && rand() > 0.975 ? -Math.floor(rand() * rows * 0.5) : (y > rows * 1.5 ? 0 : y);
  }
  return drops;
}

/** Starting rows: spread above the top so the first frames are not a wall of glyphs. */
export function seedDrops(n, rows, rand = Math.random) {
  return Array.from({ length: Math.max(0, n) }, () => -Math.floor(rand() * Math.max(1, rows)));
}

/* ---------- browser side ---------- */

const root = () => globalThis.document?.documentElement;
const reduced = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const current = () => ({ fx: root()?.dataset.fx, tier: root()?.dataset.motion || 'full', reducedMotion: reduced() });
const mounted = new Map();

/**
 * Draws the rain behind a host's content. Returns { stop() }; calling it twice on one host reuses the first.
 * @param {HTMLElement} host
 * @param {{ font?: number }} [o]
 */
export function mountRain(host, { font = 14 } = {}) {
  if (!host || !host.isConnected) return { stop() {} };
  if (mounted.has(host)) return mounted.get(host);
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  const canvas = doc.createElement('canvas');
  canvas.className = 'hd-rain';
  canvas.setAttribute('aria-hidden', 'true');
  host.classList.add('hd-rain-host');
  host.prepend(canvas);
  const ctx = canvas.getContext('2d');
  let drops = [];
  let grid = { cols: 0, rows: 0, step: 0, used: 0 };
  let raf = 0;
  let last = 0;
  let color = '#3BE38A';
  let stopped = false;

  const resize = () => {
    const r = host.getBoundingClientRect();
    const dpr = Math.min(2, win.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    const budget = rainBudget(current().tier);
    grid = rainGrid(r.width, r.height, { font, density: budget.density });
    drops = seedDrops(grid.used, grid.rows);
    color = win.getComputedStyle(host).getPropertyValue('--mx-rain').trim() || color;
  };
  const ro = win.ResizeObserver ? new win.ResizeObserver(resize) : null;
  ro?.observe(host);
  resize();

  const frame = (ts) => {
    if (stopped) return;
    raf = win.requestAnimationFrame(frame);
    const s = current();
    if (doc.hidden || !rainAllowed(s)) return;
    const { fps } = rainBudget(s.tier);
    if (ts - last < 1000 / fps) return;
    last = ts;
    if (!ctx) return;
    // fade what is there instead of painting a background: the canvas stays see-through
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.font = `${font}px ui-monospace, Menlo, Consolas, monospace`;
    ctx.fillStyle = color;
    for (let i = 0; i < drops.length; i++) {
      const y = drops[i];
      if (y < 0) continue;
      const x = Math.floor(i * grid.step) * font;
      ctx.fillText(GLYPHS[(Math.random() * GLYPHS.length) | 0], x, y * font);
    }
    stepDrops(drops, grid.rows);
  };
  raf = win.requestAnimationFrame(frame);

  const handle = {
    stop() {
      if (stopped) return;
      stopped = true;
      win.cancelAnimationFrame(raf);
      ro?.disconnect();
      canvas.remove();
      host.classList.remove('hd-rain-host');
      mounted.delete(host);
    },
  };
  mounted.set(host, handle);
  return handle;
}

let watcher = null;

/** Mounts the rain on every host while the Matrix look is on, and removes it when it goes off. */
export function syncRain(doc = globalThis.document) {
  if (!doc) return 0;
  const on = rainAllowed(current());
  for (const [host, handle] of mounted) if (!on || !host.isConnected) handle.stop();
  if (!on) return 0;
  for (const host of doc.querySelectorAll(RAIN_SELECTOR)) mountRain(/** @type {HTMLElement} */ (host));
  return mounted.size;
}

/** Watches the page: new terminals and mission control views get the rain, removed ones lose it. */
export function autoRain(doc = globalThis.document) {
  const MO = doc?.defaultView?.MutationObserver;
  if (!doc || !MO || watcher) return;
  let queued = false;
  let watching = false;
  const later = () => {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; syncRain(doc); }, 250);
  };
  // the page is watched only while the look is on, so the everyday chat pays nothing for it
  const body = new MO(later);
  const sync = () => {
    const on = rainAllowed(current());
    if (on && !watching) body.observe(doc.body, { childList: true, subtree: true });
    if (!on && watching) body.disconnect();
    watching = on;
    syncRain(doc);
  };
  watcher = new MO(sync);
  watcher.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-fx', 'data-motion'] });
  globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').addEventListener?.('change', sync);
  sync();
}
