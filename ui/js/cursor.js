// Realistic motion shared by the agent browser (ui/browser), computer control (ui/live) and the live build
// canvas (ui/canvas): a visible pointer that glides to each target along a natural eased curve, click ripples,
// hover and target frames, and typing that appears character by character with a visible caret.
//
// Two layers in one file:
// - Pure math, no DOM, also imported by the engine (src/browser/motion.js) so the real mouse events of the
//   agent browser follow the same curve the person sees: cursorPath, moveDuration, typingDelays, easing.
// - DOM helpers, used only when called: createCursor(host) draws one pointer (several can live in one host,
//   for the named colored cursors of the canvas), typeInto(el, text) types into a real field.
//
// Speeds: 'slow' | 'normal' | 'fast' | 'instant'. 'instant' (and html[data-motion=minimal] or
// prefers-reduced-motion) jumps straight to the end state with no animation.

export const SPEEDS = ['slow', 'normal', 'fast', 'instant'];
const FACTOR = { slow: 1.6, normal: 1, fast: 0.5, instant: 0 };
/** Characters per minute for typing at each speed (people type about 200 to 300). */
const CPM = { slow: 160, normal: 300, fast: 700, instant: Infinity };

/** Clamps a speed name to a known one. */
export function normalizeSpeed(s) {
  return SPEEDS.includes(s) ? s : 'normal';
}

/** A small seeded random generator (mulberry32), so paths are natural but repeatable in tests. */
export function rng(seed = 1) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Minimum jerk easing: how a hand moves (slow start, fast middle, soft landing). */
export function easeHand(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x * (10 - 15 * x + 6 * x * x);
}

/** Ease in and out (cubic), for UI transitions. */
export function easeInOut(t) {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * How long a move takes, after Fitts's law: longer for far and small targets. Milliseconds.
 * @param {number} distance pixels
 * @param {number} [width] target width in pixels
 * @param {string} [speed]
 */
export function moveDuration(distance, width = 40, speed = 'normal') {
  const f = FACTOR[normalizeSpeed(speed)];
  if (!f || distance < 1) return 0;
  const id = Math.log2(distance / Math.max(8, width) + 1);
  return Math.round(Math.min(1400, 180 + 140 * id) * f);
}

function bezier(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

/**
 * The points of a natural move from one point to another: a cubic curve that bows a little to one side,
 * eased like a hand, with a small overshoot and correction on long moves. Each point has t (ms from start).
 * @param {{x:number,y:number}} from
 * @param {{x:number,y:number}} to
 * @param {{ speed?: string, seed?: number, width?: number, fps?: number, duration?: number }} [o]
 * @returns {Array<{ x: number, y: number, t: number }>}
 */
export function cursorPath(from, to, o = {}) {
  const speed = normalizeSpeed(o.speed);
  const a = { x: Number(from?.x) || 0, y: Number(from?.y) || 0 };
  const b = { x: Number(to?.x) || 0, y: Number(to?.y) || 0 };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  const duration = o.duration ?? moveDuration(dist, o.width, speed);
  if (!duration || dist < 1) return [{ x: b.x, y: b.y, t: 0 }];
  const r = rng(o.seed ?? Math.round(a.x * 31 + a.y * 17 + b.x * 7 + b.y));
  // The bow: a sideways offset of up to 12% of the distance, to a random side.
  const nx = -dy / dist;
  const ny = dx / dist;
  const bow = (r() * 0.16 - 0.08) * dist + (r() < 0.5 ? -1 : 1) * Math.min(30, dist * 0.04);
  const c1 = { x: a.x + dx * 0.3 + nx * bow, y: a.y + dy * 0.3 + ny * bow };
  const c2 = { x: a.x + dx * 0.75 + nx * bow * 0.5, y: a.y + dy * 0.75 + ny * bow * 0.5 };
  // Long moves land a few pixels past the target and come back.
  const over = dist > 300 ? Math.min(10, dist * 0.015) : 0;
  const end = over ? { x: b.x + (dx / dist) * over, y: b.y + (dy / dist) * over } : b;
  const fps = o.fps || 60;
  const main = over ? duration * 0.88 : duration;
  const n = Math.max(2, Math.round((main / 1000) * fps));
  const pts = [];
  for (let i = 1; i <= n; i++) {
    const k = easeHand(i / n);
    pts.push({ x: bezier(a.x, c1.x, c2.x, end.x, k), y: bezier(a.y, c1.y, c2.y, end.y, k), t: Math.round((i / n) * main) });
  }
  if (over) {
    const m = Math.max(2, Math.round(((duration - main) / 1000) * fps));
    for (let i = 1; i <= m; i++) {
      const k = easeInOut(i / m);
      pts.push({ x: end.x + (b.x - end.x) * k, y: end.y + (b.y - end.y) * k, t: Math.round(main + (i / m) * (duration - main)) });
    }
  }
  const last = pts[pts.length - 1];
  last.x = b.x;
  last.y = b.y;
  return pts.map((p) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, t: p.t }));
}

/**
 * The pause before each character when typing like a person: a little longer after spaces and much longer
 * after punctuation, with some jitter. Instant gives all zeros.
 * @param {string} text
 * @param {{ speed?: string, seed?: number }} [o]
 * @returns {number[]} milliseconds, one per character (code point)
 */
export function typingDelays(text, o = {}) {
  const chars = Array.from(String(text ?? ''));
  const cpm = CPM[normalizeSpeed(o.speed)];
  if (!Number.isFinite(cpm)) return chars.map(() => 0);
  const base = 60000 / cpm;
  const r = rng(o.seed ?? chars.length * 13 + 7);
  return chars.map((c, i) => {
    const prev = chars[i - 1] || '';
    let d = base * (0.6 + r() * 0.8);
    if (prev === ' ') d *= 1.3;
    if (/[.,;:!?]/.test(prev)) d *= 2.2;
    if (prev === '\n') d *= 2.5;
    return Math.round(d);
  });
}

/** Whether motion should be skipped on this page (minimal tier or reduced motion). */
export function motionOff() {
  try {
    if (typeof document === 'undefined') return false;
    if (document.documentElement.dataset.motion === 'minimal') return true;
    return !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  } catch { return false; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise((r) => (globalThis.requestAnimationFrame ? requestAnimationFrame(() => r()) : setTimeout(r, 16)));

const CSS = `
.hd-cur-layer{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:5}
.hd-cur{position:absolute;left:0;top:0;width:22px;height:22px;transform:translate(-100px,-100px);will-change:transform;filter:drop-shadow(0 1px 2px rgb(0 0 0 / .35));transition:opacity var(--t-fast,.12s)}
.hd-cur svg{display:block;width:22px;height:22px}
.hd-cur-arrow{fill:var(--hd-cur-color,var(--ink,#111));stroke:var(--panel,#fff);stroke-width:1.4;stroke-linejoin:round}
.hd-cur.hidden{opacity:0}
.hd-cur.down svg{transform:scale(.88);transform-origin:3px 3px}
.hd-cur-tag{position:absolute;left:18px;top:18px;padding:1px 7px;border-radius:4px;font:600 11px/18px var(--font,system-ui,sans-serif);white-space:nowrap;color:#fff;background:var(--hd-cur-color,var(--accent,#2563eb))}
.hd-cur-ripple{position:absolute;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;border:2px solid var(--hd-cur-color,var(--accent,#2563eb));opacity:.9;animation:hd-cur-rip .5s ease-out forwards}
@keyframes hd-cur-rip{from{transform:scale(.3);opacity:.9}to{transform:scale(1.6);opacity:0}}
.hd-cur-box{position:absolute;border:2px solid var(--hd-cur-color,var(--accent,#2563eb));border-radius:4px;background:color-mix(in srgb,var(--hd-cur-color,var(--accent,#2563eb)) 10%,transparent);transition:left var(--t,.2s),top var(--t,.2s),width var(--t,.2s),height var(--t,.2s),opacity var(--t-fast,.12s)}
.hd-cur-box.hover{border-style:dashed;background:transparent}
.hd-cur-box-l{position:absolute;left:-2px;bottom:100%;margin-bottom:3px;padding:1px 6px;border-radius:4px;font:600 11px/17px var(--font,system-ui,sans-serif);color:#fff;background:var(--hd-cur-color,var(--accent,#2563eb));white-space:nowrap;max-width:260px;overflow:hidden;text-overflow:ellipsis}
.hd-cur-type{position:absolute;font:14px/1.3 var(--font,system-ui,sans-serif);color:var(--ink,#111);background:var(--panel,#fff);border:1px solid var(--hd-cur-color,var(--accent,#2563eb));border-radius:4px;padding:2px 6px;white-space:pre;max-width:60%;overflow:hidden}
.hd-cur-caret{display:inline-block;width:1.5px;height:1.1em;vertical-align:text-bottom;margin-left:1px;background:var(--hd-cur-color,var(--accent,#2563eb));animation:hd-cur-blink 1s steps(1) infinite}
@keyframes hd-cur-blink{50%{opacity:0}}
:root[data-motion=minimal] .hd-cur-ripple,:root[data-motion=minimal] .hd-cur-caret{animation:none}
:root[data-motion=minimal] .hd-cur-box{transition:none}
@media (prefers-reduced-motion:reduce){.hd-cur-ripple,.hd-cur-caret{animation:none}.hd-cur-box{transition:none}}
`;

function ensureCss() {
  if (typeof document === 'undefined' || document.getElementById('hd-cursor-css')) return;
  const s = document.createElement('style');
  s.id = 'hd-cursor-css';
  s.textContent = CSS;
  document.head.append(s);
}

const ARROW = '<svg viewBox="0 0 22 22" aria-hidden="true"><path class="hd-cur-arrow" d="M3 2.5v15.2l4.1-3.9 2.7 6.1 2.7-1.2-2.7-6h5.7z"/></svg>';

function layerOf(host) {
  let layer = host.querySelector(':scope > .hd-cur-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'hd-cur-layer';
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    host.append(layer);
  }
  return layer;
}

/**
 * One visible pointer inside a host element (coordinates are CSS pixels of the host, from its top left).
 * @param {HTMLElement} host
 * @param {{ label?: string, color?: string, speed?: string, x?: number, y?: number, hidden?: boolean }} [o]
 */
export function createCursor(host, o = {}) {
  ensureCss();
  const layer = layerOf(host);
  const el = document.createElement('div');
  el.className = 'hd-cur' + (o.hidden ? ' hidden' : '');
  el.innerHTML = ARROW;
  el.setAttribute('aria-hidden', 'true');
  if (o.color) el.style.setProperty('--hd-cur-color', o.color);
  const tag = document.createElement('span');
  tag.className = 'hd-cur-tag';
  if (o.label) { tag.textContent = o.label; el.append(tag); }
  layer.append(el);
  let speed = normalizeSpeed(o.speed);
  let pos = { x: o.x ?? 0, y: o.y ?? 0 };
  let moveId = 0;
  let box = null;
  let typer = null;
  const place = (p) => { el.style.transform = `translate(${p.x - 3}px,${p.y - 2}px)`; };
  place(pos);
  const color = () => o.color || '';
  const instant = () => speed === 'instant' || motionOff();

  function makeBox(kind) {
    const b = document.createElement('div');
    b.className = 'hd-cur-box' + (kind === 'hover' ? ' hover' : '');
    if (color()) b.style.setProperty('--hd-cur-color', color());
    layer.append(b);
    return b;
  }

  const api = {
    el,
    get position() { return { ...pos }; },
    get speed() { return speed; },
    setSpeed(s) { speed = normalizeSpeed(s); },
    setLabel(text) { tag.textContent = text || ''; if (text && !tag.isConnected) el.append(tag); if (!text) tag.remove(); },
    show() { el.classList.remove('hidden'); },
    hide() { el.classList.add('hidden'); },
    /** Jumps without animation. */
    set(x, y) { moveId++; pos = { x, y }; place(pos); },
    /**
     * Glides to a point along a natural curve. Resolves when it arrives (or when a newer move replaced it).
     * @param {number} x
     * @param {number} y
     * @param {{ width?: number, duration?: number, path?: Array<{x:number,y:number,t:number}> }} [m]
     */
    async moveTo(x, y, m = {}) {
      const id = ++moveId;
      api.show();
      if (instant()) { pos = { x, y }; place(pos); return; }
      const pts = m.path || cursorPath(pos, { x, y }, { speed, width: m.width, duration: m.duration });
      const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let i = 0;
      while (i < pts.length) {
        await frame();
        if (id !== moveId) return;
        const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - start;
        while (i < pts.length - 1 && pts[i].t <= now) i++;
        pos = { x: pts[i].x, y: pts[i].y };
        place(pos);
        if (i === pts.length - 1) break;
      }
      pos = { x, y };
      place(pos);
    },
    /** A click where the pointer is (or after moving to x, y): a press and a ripple. */
    async click(x, y, c = {}) {
      if (Number.isFinite(x) && Number.isFinite(y)) await api.moveTo(x, y, c);
      api.ripple(pos.x, pos.y);
      if (instant()) return;
      el.classList.add('down');
      await sleep(Math.round(90 * (FACTOR[speed] || 1)));
      el.classList.remove('down');
      if (c.double) { await sleep(60); api.ripple(pos.x, pos.y); }
    },
    ripple(x, y) {
      const r = document.createElement('div');
      r.className = 'hd-cur-ripple';
      if (color()) r.style.setProperty('--hd-cur-color', color());
      r.style.left = `${x}px`;
      r.style.top = `${y}px`;
      layer.append(r);
      setTimeout(() => r.remove(), 600);
    },
    /**
     * Frames a target box ({ x, y, w, h } in host pixels) with an optional label; kind 'hover' is dashed.
     * Null removes it.
     */
    highlight(b, label = '', kind = 'target') {
      if (!b) { box?.remove(); box = null; return; }
      if (!box || box.classList.contains('hover') !== (kind === 'hover')) { box?.remove(); box = makeBox(kind); }
      box.style.left = `${b.x}px`;
      box.style.top = `${b.y}px`;
      box.style.width = `${Math.max(2, b.w)}px`;
      box.style.height = `${Math.max(2, b.h)}px`;
      box.textContent = '';
      if (label) {
        const l = document.createElement('span');
        l.className = 'hd-cur-box-l';
        l.textContent = label;
        box.append(l);
      }
    },
    hover(b) { api.highlight(b, '', 'hover'); },
    /**
     * Shows text being typed character by character with a blinking caret at a point (a drawn field, for
     * a picture of a page like the browser's live view). Resolves when done; signal stops it.
     * @param {string} text
     * @param {{ x?: number, y?: number, signal?: AbortSignal, onChar?: (typed: string) => void }} [t]
     */
    async typeAt(text, t = {}) {
      typer?.remove();
      const bubble = document.createElement('div');
      bubble.className = 'hd-cur-type';
      if (color()) bubble.style.setProperty('--hd-cur-color', color());
      bubble.style.left = `${t.x ?? pos.x + 16}px`;
      bubble.style.top = `${t.y ?? pos.y + 16}px`;
      const span = document.createElement('span');
      const caret = document.createElement('span');
      caret.className = 'hd-cur-caret';
      bubble.append(span, caret);
      layer.append(bubble);
      typer = bubble;
      const chars = Array.from(String(text ?? ''));
      const delays = instant() ? chars.map(() => 0) : typingDelays(text, { speed });
      let typed = '';
      for (let i = 0; i < chars.length; i++) {
        if (t.signal?.aborted) break;
        if (delays[i]) await sleep(delays[i]);
        typed += chars[i];
        span.textContent = typed;
        t.onChar?.(typed);
      }
      return typed;
    },
    /** Removes the typing bubble. */
    endTyping() { typer?.remove(); typer = null; },
    destroy() { moveId++; box?.remove(); typer?.remove(); el.remove(); if (!layer.children.length) layer.remove(); }
  };
  return api;
}

/**
 * Types into a real input or textarea of this page character by character (the caret stays visible because
 * the field has focus), firing input events like a person would. Resolves with the final value.
 * @param {HTMLInputElement|HTMLTextAreaElement} field
 * @param {string} text
 * @param {{ speed?: string, append?: boolean, signal?: AbortSignal }} [o]
 */
export async function typeInto(field, text, o = {}) {
  const speed = motionOff() ? 'instant' : normalizeSpeed(o.speed);
  field.focus?.();
  if (!o.append) field.value = '';
  const chars = Array.from(String(text ?? ''));
  const delays = typingDelays(text, { speed });
  for (let i = 0; i < chars.length; i++) {
    if (o.signal?.aborted) break;
    if (delays[i]) await sleep(delays[i]);
    field.value += chars[i];
    field.dispatchEvent?.(new Event('input', { bubbles: true }));
  }
  field.dispatchEvent?.(new Event('change', { bubbles: true }));
  return field.value;
}
