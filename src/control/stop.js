// The "hands off" rule of computer control: when the person grabs the mouse and moves it far from where
// the loop last put it, control stops at once. A short quiet window after each of our own moves keeps a
// late cursor reading from looking like the person.
import { distance } from './coords.js';

export const HARD_MOVE_PX = 160;

/**
 * @param {{ readCursor: () => Promise<{ x: number, y: number } | null>, onStop: (reason: string) => void,
 *           thresholdPx?: number, intervalMs?: number, quietMs?: number, now?: () => number,
 *           setInterval?: typeof setInterval, clearInterval?: typeof clearInterval }} o
 */
export function createStopWatch(o) {
  const threshold = o.thresholdPx ?? HARD_MOVE_PX;
  const quietMs = o.quietMs ?? 350;
  const now = o.now || Date.now;
  const si = o.setInterval || setInterval;
  const ci = o.clearInterval || clearInterval;
  let expected = null;
  let quietUntil = 0;
  let timer = null;
  let busy = false;
  let fired = false;

  async function check() {
    if (fired || !expected || busy || now() < quietUntil) return false;
    busy = true;
    try {
      const at = await o.readCursor();
      if (!at || fired || now() < quietUntil || !expected) return false;
      if (distance(at, expected) > threshold) {
        fired = true;
        o.onStop('mouse');
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      busy = false;
    }
  }

  return {
    /** Our own move: where the pointer should be now. */
    noteMove(x, y) { expected = { x, y }; quietUntil = now() + quietMs; },
    check,
    start(intervalMs = o.intervalMs ?? 250) {
      if (timer) return;
      fired = false;
      timer = si(() => { check(); }, intervalMs);
      timer?.unref?.();
    },
    stop() { if (timer) ci(timer); timer = null; expected = null; },
    get expected() { return expected; }
  };
}
