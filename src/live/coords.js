// Coordinates of live mode. The vision model answers in 0..1000 normalized to the image it was given;
// the capture (src/control/screen.js captureScreen) says which physical pixel rectangle of the virtual
// desktop that image covers. The overlay helpers take their own units:
//   Windows: physical pixels (the helper is per monitor DPI aware, like the input helper), used as is.
//   macOS and Linux: points / logical pixels. Each display has a scale (2 on a Retina screen, 1.5 at
//   150 percent), so a physical point is mapped through the display that contains it.
// The logical layout of the displays is rebuilt from the physical one: the primary display keeps its
// origin, and every other display is placed against the edge of a neighbor it touches, so a 150 percent
// monitor to the right of a 100 percent one starts where the first one ends in points too.

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * One normalized point (0..1000 of the captured image) in physical pixels of the virtual desktop.
 * @param {{ x: number, y: number }} p
 * @param {{ width: number, height: number, display?: { x: number, y: number, w: number, h: number } }} frame
 */
export function normToPhysical(p, frame) {
  const d = frame?.display && Number.isFinite(frame.display.w) ? frame.display : { x: 0, y: 0, w: num(frame?.width, 1), h: num(frame?.height, 1) };
  return {
    x: Math.round(d.x + (clamp(num(p.x, 500), 0, 1000) / 1000) * d.w),
    y: Math.round(d.y + (clamp(num(p.y, 500), 0, 1000) / 1000) * d.h)
  };
}

/** A normalized box ({ x, y, w, h } in 0..1000) in physical pixels. */
export function normBoxToPhysical(b, frame) {
  const a = normToPhysical({ x: b.x, y: b.y }, frame);
  const c = normToPhysical({ x: num(b.x) + num(b.w), y: num(b.y) + num(b.h) }, frame);
  return { x: a.x, y: a.y, w: Math.max(1, c.x - a.x), h: Math.max(1, c.y - a.y) };
}

/** The display that contains a physical point, else the nearest one, else the primary one. */
export function displayAt(displays, x, y) {
  if (!displays?.length) return null;
  const inside = displays.find((d) => x >= d.x && x < d.x + d.width && y >= d.y && y < d.y + d.height);
  if (inside) return inside;
  let best = null;
  let bestD = Infinity;
  for (const d of displays) {
    const dx = Math.max(d.x - x, 0, x - (d.x + d.width));
    const dy = Math.max(d.y - y, 0, y - (d.y + d.height));
    const dist = dx * dx + dy * dy;
    if (dist < bestD) { bestD = dist; best = d; }
  }
  return best || displays.find((d) => d.primary) || displays[0];
}

/**
 * The logical rectangle of every display (lx, ly, lw, lh), from physical rectangles and scales.
 * A display that already carries a logical origin (lx, ly) keeps it.
 */
export function logicalLayout(displays) {
  const list = (displays || []).map((d) => ({ ...d, scale: d.scale > 0 ? d.scale : 1 }));
  if (!list.length) return [];
  for (const d of list) { d.lw = d.width / d.scale; d.lh = d.height / d.scale; }
  const placed = new Set();
  for (const d of list) if (Number.isFinite(d.lx) && Number.isFinite(d.ly)) placed.add(d);
  if (!placed.size) {
    const p = list.find((d) => d.primary) || list[0];
    p.lx = p.x / p.scale; p.ly = p.y / p.scale;
    placed.add(p);
  }
  // place against touching neighbors until nothing changes; leftovers fall back to x / scale
  let progress = true;
  while (progress && placed.size < list.length) {
    progress = false;
    for (const d of list) {
      if (placed.has(d)) continue;
      for (const n of placed) {
        const offY = (v) => n.ly + (v - n.y) / n.scale;
        const offX = (v) => n.lx + (v - n.x) / n.scale;
        if (d.x === n.x + n.width) { d.lx = n.lx + n.lw; d.ly = offY(d.y); }
        else if (d.x + d.width === n.x) { d.lx = n.lx - d.lw; d.ly = offY(d.y); }
        else if (d.y === n.y + n.height) { d.ly = n.ly + n.lh; d.lx = offX(d.x); }
        else if (d.y + d.height === n.y) { d.ly = n.ly - d.lh; d.lx = offX(d.x); }
        else continue;
        placed.add(d);
        progress = true;
        break;
      }
    }
  }
  for (const d of list) if (!placed.has(d)) { d.lx = d.x / d.scale; d.ly = d.y / d.scale; }
  return list;
}

/**
 * Maps a physical point into the units of an overlay helper.
 * @param {{ x: number, y: number }} p
 * @param {any[]} layout from logicalLayout()
 * @param {'physical' | 'logical'} units
 * @returns {{ x: number, y: number, scale: number }}
 */
export function toOverlayPoint(p, layout, units) {
  if (units !== 'logical' || !layout?.length) return { x: Math.round(p.x), y: Math.round(p.y), scale: 1 };
  const d = displayAt(layout, p.x, p.y);
  return { x: Math.round(d.lx + (p.x - d.x) / d.scale), y: Math.round(d.ly + (p.y - d.y) / d.scale), scale: d.scale };
}

/**
 * Overlay commands in physical pixels turned into the helper's units: points through their display,
 * sizes divided by the scale of the display they are on.
 */
export function cmdsToOverlayUnits(cmds, layout, units) {
  if (units !== 'logical') return cmds;
  const pt = (x, y) => toOverlayPoint({ x, y }, layout, units);
  return cmds.map((c) => {
    switch (c.t) {
      case 'arrow': { const a = pt(c.from[0], c.from[1]); const b = pt(c.to[0], c.to[1]); return { ...c, from: [a.x, a.y], to: [b.x, b.y] }; }
      case 'circle': { const a = pt(c.x, c.y); return { ...c, x: a.x, y: a.y, r: Math.max(1, Math.round(c.r / a.scale)) }; }
      case 'rect': { const a = pt(c.x, c.y); return { ...c, x: a.x, y: a.y, w: Math.max(1, Math.round(c.w / a.scale)), h: Math.max(1, Math.round(c.h / a.scale)) }; }
      case 'step': case 'label': { const a = pt(c.x, c.y); return { ...c, x: a.x, y: a.y }; }
      default: return c;
    }
  });
}
