// The simulation clock: real time (1x) by default, faster modes 5x, 20x and 60x, and pause (0). Simulated time
// is anchored on a real moment, so changing speed never jumps the clock.
export const SPEEDS = [0, 1, 5, 20, 60];

/**
 * @param {{ now?: () => number, state?: { anchorReal: number, anchorSim: number, speed: number } }} o
 */
export function createClock({ now = Date.now, state = null } = {}) {
  let anchorReal = state?.anchorReal ?? now();
  let anchorSim = state?.anchorSim ?? anchorReal;
  let speed = SPEEDS.includes(state?.speed) ? state.speed : 1;

  const simNow = () => anchorSim + (now() - anchorReal) * speed;
  function setSpeed(s) {
    const n = Number(s);
    if (!SPEEDS.includes(n)) throw Object.assign(new Error('speed must be 0, 1, 5, 20 or 60'), { code: 'bad_request' });
    anchorSim = simNow();
    anchorReal = now();
    speed = n;
    return speed;
  }
  /** Jumps simulated time (a branch starts at a past moment, a fast forward skips hours). */
  function setSim(at) { anchorSim = Number(at); anchorReal = now(); }
  return {
    now: simNow,
    speed: () => speed,
    setSpeed,
    setSim,
    /** Real milliseconds for a span of simulated milliseconds at the current speed (Infinity when paused). */
    realMs: (simMs) => (speed ? simMs / speed : Infinity),
    day: (at = simNow()) => dayOf(at),
    state: () => ({ anchorReal, anchorSim, speed, now: simNow(), day: dayOf(simNow()) })
  };
}

/** YYYY-MM-DD of a moment in the local zone of this computer. */
export function dayOf(at) {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
