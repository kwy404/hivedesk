// Pure geometry for the screenshot editor (no DOM, unit tested): rectangles drawn by dragging, pointer
// positions mapped to image pixels, the size a picture is scaled down to, arrow heads.

/** A rectangle from two corners, in any drag direction, clamped to the image. */
export function normRect(a, b, w = Infinity, h = Infinity) {
  const x0 = Math.max(0, Math.min(a.x, b.x));
  const y0 = Math.max(0, Math.min(a.y, b.y));
  const x1 = Math.min(w, Math.max(a.x, b.x));
  const y1 = Math.min(h, Math.max(a.y, b.y));
  return { x: Math.round(x0), y: Math.round(y0), w: Math.max(0, Math.round(x1 - x0)), h: Math.max(0, Math.round(y1 - y0)) };
}

/**
 * A pointer position inside a displayed element, in pixels of the image it shows.
 * @param {{ clientX: number, clientY: number }} e
 * @param {{ left: number, top: number, width: number, height: number }} box  getBoundingClientRect of the element
 * @param {number} imgW
 * @param {number} imgH
 */
export function toImage(e, box, imgW, imgH) {
  const x = ((e.clientX - box.left) / Math.max(1, box.width)) * imgW;
  const y = ((e.clientY - box.top) / Math.max(1, box.height)) * imgH;
  return { x: Math.max(0, Math.min(imgW, x)), y: Math.max(0, Math.min(imgH, y)) };
}

/** The size that fits maxSide on the longest side, never larger than the original. */
export function fitSize(w, h, maxSide) {
  const s = Math.min(1, maxSide / Math.max(1, w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)), scale: s };
}

/** The two points of an arrow head at `to`, for a line from `from`. */
export function arrowHead(from, to, size = 18) {
  const ang = Math.atan2(to.y - from.y, to.x - from.x);
  const a = Math.PI / 7;
  return [
    { x: to.x - size * Math.cos(ang - a), y: to.y - size * Math.sin(ang - a) },
    { x: to.x - size * Math.cos(ang + a), y: to.y - size * Math.sin(ang + a) }
  ];
}

/** A rectangle big enough to be a real choice (a click without a drag is not a region). */
export const isRegion = (r, min = 8) => !!r && r.w >= min && r.h >= min;

/** mm:ss for a recording time. */
export function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
