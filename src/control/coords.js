// Coordinates for computer control. The vision model answers in 0..1000 relative to the screenshot it saw;
// input works in physical pixels of the virtual desktop. A screenshot carries the physical rectangle of
// the display it shows ({ x, y, w, h }) and its DPI scale (physical pixels per logical point).

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Maps a normalized point (0..1000) on a screenshot to physical pixels of the virtual desktop.
 * The screenshot may have been downscaled for the model: only its display rectangle matters.
 * @param {{ x: number, y: number }} p
 * @param {{ width: number, height: number, display?: { x: number, y: number, w: number, h: number } }} shot
 * @returns {{ x: number, y: number }}
 */
export function toPixels(p, shot) {
  const d = shot?.display && shot.display.w > 0 ? shot.display : { x: 0, y: 0, w: shot?.width || 0, h: shot?.height || 0 };
  const nx = clamp(Number(p?.x) || 0, 0, 1000) / 1000;
  const ny = clamp(Number(p?.y) || 0, 0, 1000) / 1000;
  return {
    x: Math.round(d.x + nx * Math.max(0, d.w - 1)),
    y: Math.round(d.y + ny * Math.max(0, d.h - 1))
  };
}

/** The other way: physical pixels to 0..1000 on a screenshot of that display. */
export function toNormalized(p, shot) {
  const d = shot?.display && shot.display.w > 0 ? shot.display : { x: 0, y: 0, w: shot?.width || 1, h: shot?.height || 1 };
  return {
    x: Math.round(clamp((p.x - d.x) / Math.max(1, d.w - 1), 0, 1) * 1000),
    y: Math.round(clamp((p.y - d.y) / Math.max(1, d.h - 1), 0, 1) * 1000)
  };
}

/**
 * Physical pixels to logical points (macOS CGEvent works in points). Each display of the list has its
 * physical rectangle (x, y, width, height), its scale, and its rectangle in points (points: { x, y, w, h }).
 * @param {{ x: number, y: number }} p
 * @param {Array<{ x: number, y: number, width: number, height: number, scale: number, points?: { x: number, y: number } }>} displays
 */
export function toPoints(p, displays) {
  const list = Array.isArray(displays) && displays.length ? displays : [{ x: 0, y: 0, width: Infinity, height: Infinity, scale: 1, points: { x: 0, y: 0 } }];
  const d = list.find((m) => p.x >= m.x && p.x < m.x + m.width && p.y >= m.y && p.y < m.y + m.height) || list[0];
  const s = d.scale > 0 ? d.scale : 1;
  const origin = d.points || { x: d.x / s, y: d.y / s };
  return { x: origin.x + (p.x - d.x) / s, y: origin.y + (p.y - d.y) / s };
}

/** Logical points back to physical pixels (the inverse of toPoints, for the cursor position on macOS). */
export function fromPoints(p, displays) {
  const list = Array.isArray(displays) && displays.length ? displays : [];
  for (const d of list) {
    const s = d.scale > 0 ? d.scale : 1;
    const o = d.points || { x: d.x / s, y: d.y / s };
    const w = d.width / s, h = d.height / s;
    if (p.x >= o.x && p.x < o.x + w && p.y >= o.y && p.y < o.y + h) return { x: Math.round(d.x + (p.x - o.x) * s), y: Math.round(d.y + (p.y - o.y) * s) };
  }
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

/** Distance in pixels between two points. */
export const distance = (a, b) => Math.hypot((a?.x || 0) - (b?.x || 0), (a?.y || 0) - (b?.y || 0));
