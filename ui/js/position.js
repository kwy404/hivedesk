// Shared placement for every floating element (tooltips, popovers, menus, submenus).
// computePosition() is pure math with no DOM, so it is unit tested (test/ui/position.test.js);
// place() measures a real element against a real anchor and writes left, top, max-width and
// max-height (the content scrolls inside when it is taller than the room left on screen).
//
// Placement is "<side>" or "<side>-<align>": side top | bottom | left | right, align start | center | end.
//   flip   when the preferred side does not fit, try the fallbacks (the opposite side first by default);
//          when none fits, take the side with the most room and cap the size to it.
//   shift  slide along the cross axis so the box stays inside the viewport margin.

const SIDES = ['top', 'bottom', 'left', 'right'];
const OPPOSITE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 * @typedef {{ x: number, y: number, side: string, align: string, placement: string, maxWidth: number, maxHeight: number, arrowX: number, arrowY: number }} Position
 */

/** Splits "bottom-start" into { side, align }; unknown values fall back to bottom center. */
export function parsePlacement(p) {
  const [s, a] = String(p || 'bottom').split('-');
  return { side: SIDES.includes(s) ? s : 'bottom', align: a === 'start' || a === 'end' ? a : 'center' };
}

/** The room on each side of the anchor, inside the viewport margin, minus the offset. */
export function spaceAround(anchor, viewport, margin = 8, offset = 0) {
  return {
    top: anchor.y - offset - margin,
    bottom: viewport.height - margin - (anchor.y + anchor.height) - offset,
    left: anchor.x - offset - margin,
    right: viewport.width - margin - (anchor.x + anchor.width) - offset,
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
const vertical = (side) => side === 'top' || side === 'bottom';

function alignOn(start, length, size, align) {
  if (align === 'start') return start;
  if (align === 'end') return start + length - size;
  return start + length / 2 - size / 2;
}

/**
 * Where a floating box goes next to an anchor, kept inside the viewport.
 * @param {{
 *   anchor: Rect, floating: { width: number, height: number }, viewport: { width: number, height: number },
 *   placement?: string, fallbacks?: string[], offset?: number, margin?: number,
 *   flip?: boolean, shift?: boolean, maxWidth?: number, maxHeight?: number, arrowPad?: number
 * }} o
 * @returns {Position}
 */
export function computePosition(o) {
  const margin = o.margin ?? 8;
  const offset = o.offset ?? 0;
  const vw = Math.max(0, o.viewport.width);
  const vh = Math.max(0, o.viewport.height);
  const a = { x: o.anchor.x, y: o.anchor.y, width: o.anchor.width || 0, height: o.anchor.height || 0 };
  const pref = parsePlacement(o.placement);
  const room = spaceAround(a, { width: vw, height: vh }, margin, offset);

  // The box can never be wider or taller than the viewport minus its margins.
  const capW = Math.max(0, Math.min(o.maxWidth ?? Infinity, vw - margin * 2));
  const capH = Math.max(0, Math.min(o.maxHeight ?? Infinity, vh - margin * 2));
  const w = Math.min(o.floating.width, capW);
  const hgt = Math.min(o.floating.height, capH);
  const need = (side) => (vertical(side) ? hgt : w);

  let side = pref.side;
  if (o.flip !== false && room[side] < need(side)) {
    const order = (o.fallbacks && o.fallbacks.length ? o.fallbacks.map((p) => parsePlacement(p).side) : [OPPOSITE[side]]).filter((s) => s !== side);
    const fit = order.find((s) => room[s] >= need(s));
    if (fit) side = fit;
    else {
      // Nothing fits whole: the side (preferred or a fallback) with the most room, measured on its own axis.
      const ratio = (s) => room[s] / Math.max(1, need(s));
      side = [side, ...order].reduce((best, s) => (ratio(s) > ratio(best) ? s : best), side);
    }
  }

  // Size left for the box on the chosen side.
  let maxWidth = capW;
  let maxHeight = capH;
  if (vertical(side)) maxHeight = Math.max(0, Math.min(capH, room[side]));
  else maxWidth = Math.max(0, Math.min(capW, room[side]));
  const bw = Math.min(w, maxWidth);
  const bh = Math.min(hgt, maxHeight);

  let x;
  let y;
  if (vertical(side)) {
    y = side === 'top' ? a.y - offset - bh : a.y + a.height + offset;
    x = alignOn(a.x, a.width, bw, pref.align);
  } else {
    x = side === 'left' ? a.x - offset - bw : a.x + a.width + offset;
    y = alignOn(a.y, a.height, bh, pref.align);
  }

  if (o.shift !== false) {
    // Cross axis slides inside the margin; the main axis is clamped too, for the case where nothing fit.
    x = clamp(x, margin, Math.max(margin, vw - margin - bw));
    y = clamp(y, margin, Math.max(margin, vh - margin - bh));
  }

  const pad = o.arrowPad ?? 10;
  const arrowX = clamp(a.x + a.width / 2 - x, Math.min(pad, bw / 2), Math.max(bw - pad, bw / 2));
  const arrowY = clamp(a.y + a.height / 2 - y, Math.min(pad, bh / 2), Math.max(bh - pad, bh / 2));
  const placement = pref.align === 'center' ? side : `${side}-${pref.align}`;
  return {
    x: Math.round(x), y: Math.round(y), side, align: pref.align, placement,
    maxWidth: Math.floor(maxWidth), maxHeight: Math.floor(maxHeight),
    arrowX: Math.round(arrowX), arrowY: Math.round(arrowY),
  };
}

/** A point (a right click) as a zero size anchor rect. */
export const pointRect = (x, y) => ({ x, y, width: 0, height: 0 });

/** The visible viewport: the visual viewport when the on-screen keyboard or pinch zoom shrinks it. */
export function viewportSize() {
  const vv = globalThis.visualViewport;
  const de = globalThis.document?.documentElement;
  return {
    width: Math.min(de?.clientWidth || Infinity, vv?.width || Infinity, globalThis.innerWidth || Infinity),
    height: Math.min(de?.clientHeight || Infinity, vv?.height || Infinity, globalThis.innerHeight || Infinity),
  };
}

const toRect = (r) => ({ x: r.x ?? r.left, y: r.y ?? r.top, width: r.width || 0, height: r.height || 0 });

/**
 * Measures `el` and positions it (position: fixed) next to `anchor` (an element, a DOMRect or a point rect).
 * Writes data-side for CSS arrows and --ax / --ay for the arrow offset. Returns the computed position.
 * @param {HTMLElement} el
 * @param {Element|Rect|DOMRect} anchor
 * @param {object} [opts] same options as computePosition (placement, fallbacks, offset, margin, maxWidth, maxHeight)
 */
export function place(el, anchor, opts = {}) {
  const ar = anchor && typeof anchor.getBoundingClientRect === 'function' ? anchor.getBoundingClientRect() : anchor;
  const viewport = viewportSize();
  el.style.position = 'fixed';
  el.style.left = '0px';
  el.style.top = '0px';
  el.style.maxWidth = `${Math.max(0, Math.min(opts.maxWidth ?? Infinity, viewport.width - (opts.margin ?? 8) * 2))}px`;
  el.style.maxHeight = '';
  const fr = el.getBoundingClientRect();
  const p = computePosition({ ...opts, anchor: toRect(ar), floating: { width: fr.width, height: fr.height }, viewport });
  el.style.maxWidth = `${p.maxWidth}px`;
  if (fr.height > p.maxHeight) {
    el.style.maxHeight = `${p.maxHeight}px`;
    if (opts.scroll !== false) el.style.overflowY = 'auto';
  }
  el.style.left = `${p.x}px`;
  el.style.top = `${p.y}px`;
  el.dataset.side = p.side;
  el.style.setProperty('--ax', `${p.arrowX}px`);
  el.style.setProperty('--ay', `${p.arrowY}px`);
  return p;
}
