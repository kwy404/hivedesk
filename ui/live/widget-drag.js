// Dragging the floating assistant by its orb. The page cannot move its own window, so it tells the desktop
// shell where the pointer went (screen pixels relative to where the drag started) and the shell moves the
// window (desktop/widget.js). Moves are throttled to one in flight at a time, so a slow shell never piles
// up requests; the last position always wins. Pure apart from the calls it is given (unit tested).

/** Pointer moves shorter than this (CSS pixels) are a click, not a drag. */
export const CLICK_SLOP = 4;

/** 'click' when the pointer barely moved, 'drag' when it moved, null when nothing was pressed. */
export function clickOrDrag(r) {
  if (!r) return null;
  return r.moved ? 'drag' : 'click';
}

/**
 * @param {{ start: () => any, move: (dx: number, dy: number) => any, end: () => any, slop?: number }} o
 */
export function widgetDrag(o) {
  const slop = o.slop ?? CLICK_SLOP;
  let from = null;
  let moved = false;
  let inFlight = null;
  let next = null;
  let started = null;

  function flush() {
    if (inFlight || !next) return;
    const [dx, dy] = next;
    next = null;
    inFlight = Promise.resolve(started).then(() => o.move(dx, dy)).catch(() => {}).finally(() => { inFlight = null; flush(); });
  }

  return {
    get dragging() { return !!from; },
    down(x, y) {
      from = { x, y };
      moved = false;
      next = null;
      started = null;
    },
    move(x, y) {
      if (!from || !Number.isFinite(x) || !Number.isFinite(y)) return;
      const dx = x - from.x;
      const dy = y - from.y;
      if (!moved && Math.hypot(dx, dy) < slop) return;
      if (!moved) { moved = true; started = Promise.resolve(o.start()).catch(() => {}); }
      next = [dx, dy];
      flush();
    },
    /** Ends the press: { moved } (and the shell snaps the window to an edge when it moved). */
    up(x, y) {
      if (!from) return null;
      if (moved && Number.isFinite(x) && Number.isFinite(y)) next = [x - from.x, y - from.y];
      const wasMoved = moved;
      from = null;
      moved = false;
      if (wasMoved) {
        flush();
        const wait = () => (inFlight ? inFlight.then(wait) : Promise.resolve());
        Promise.resolve(started).then(wait).then(() => o.end()).catch(() => {});
      }
      return { moved: wasMoved };
    }
  };
}
