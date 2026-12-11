// Key frames of a screen recording, pure (no DOM) so it runs in node tests. Each frame is a small grayscale
// buffer (for example 64 x 36). A frame is kept when the screen changed a lot (a scene change, kept once the
// screen settles, or after settleMs when it keeps moving), or when a steady interval passed since the last kept frame; frames almost equal to the last
// kept one are dropped; the total is capped, scene changes first, steady frames spread evenly.

export const DEFAULTS = Object.freeze({
  max: 16,
  sceneThreshold: 0.12,
  settleThreshold: 0.03,
  dupThreshold: 0.015,
  steadyMs: 10000,
  settleMs: 2000,
  gridW: 64,
  gridH: 36
});

/**
 * Box-averaged grayscale of RGBA pixels (ImageData.data), at outW x outH.
 * @param {Uint8ClampedArray | Uint8Array} rgba
 * @param {number} w
 * @param {number} h
 * @param {number} [outW]
 * @param {number} [outH]
 * @returns {Uint8Array}
 */
export function toGray(rgba, w, h, outW = DEFAULTS.gridW, outH = DEFAULTS.gridH) {
  const out = new Uint8Array(outW * outH);
  for (let oy = 0; oy < outH; oy++) {
    const y0 = Math.floor((oy * h) / outH);
    const y1 = Math.max(y0 + 1, Math.floor(((oy + 1) * h) / outH));
    for (let ox = 0; ox < outW; ox++) {
      const x0 = Math.floor((ox * w) / outW);
      const x1 = Math.max(x0 + 1, Math.floor(((ox + 1) * w) / outW));
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1 && y < h; y++) {
        for (let x = x0; x < x1 && x < w; x++) {
          const i = (y * w + x) * 4;
          sum += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
          n++;
        }
      }
      out[oy * outW + ox] = n ? Math.round(sum / n) : 0;
    }
  }
  return out;
}

/**
 * How different two grayscale frames are, 0 (same) to 1 (black and white swapped).
 * @param {Uint8Array | number[]} a
 * @param {Uint8Array | number[]} b
 */
export function frameDiff(a, b) {
  if (!a || !b) return 1;
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) s += Math.abs(a[i] - b[i]);
  return s / (n * 255);
}

/**
 * Caps a list of kept frames: the first always, then scene changes (strongest first) and the last, then
 * steady frames evenly spread over what is left. Returns them in time order.
 * @template {{ reason: string, score: number, t: number }} T
 * @param {T[]} kept
 * @param {number} max
 * @returns {T[]}
 */
export function capFrames(kept, max) {
  if (kept.length <= max) return kept.slice();
  if (max <= 0) return [];
  const first = kept[0];
  const rest = kept.slice(1);
  const strong = rest.filter((k) => k.reason !== 'steady').sort((a, b) => b.score - a.score);
  const steady = rest.filter((k) => k.reason === 'steady');
  const out = [first];
  for (const k of strong) { if (out.length >= max) break; out.push(k); }
  const room = max - out.length;
  if (room > 0 && steady.length) {
    if (steady.length <= room) out.push(...steady);
    else for (let i = 0; i < room; i++) out.push(steady[Math.floor(((i + 0.5) * steady.length) / room)]);
  }
  return out.sort((a, b) => a.t - b.t);
}

/**
 * An online sampler for a recording: push every grabbed frame (oldest first), read the key frames at the end.
 * A pushed frame object is kept by reference, so the caller can attach its picture after the push says
 * keep or pending (a scene change waits for the screen to settle, then the settled frame is kept).
 * @param {Partial<typeof DEFAULTS>} [opts]
 */
export function createSampler(opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  o.max = Math.max(1, Math.min(24, Math.round(o.max)));
  /** @type {any[]} */
  let kept = [];
  let prev = null;
  let lastKept = null;
  let pending = null;
  let count = 0;

  const keep = (f, reason, score) => {
    f.reason = reason;
    f.score = score;
    kept.push(f);
    lastKept = f;
    // Long recordings: thin the list now and then so memory stays bounded.
    if (kept.length > o.max * 3) kept = capFrames(kept, o.max * 2);
  };

  return {
    /**
     * @param {{ t: number, gray: Uint8Array }} f
     * @param {{ last?: boolean }} [flags]  last: the final frame of the recording
     * @returns {{ keep: boolean, pending: boolean, reason?: string }}
     */
    push(f, flags = {}) {
      const index = count++;
      f.index = index;
      const dPrev = prev ? frameDiff(prev.gray, f.gray) : 1;
      prev = f;
      if (!lastKept) { keep(f, 'first', 3); return { keep: true, pending: false, reason: 'first' }; }
      const dKept = frameDiff(lastKept.gray, f.gray);
      if (pending) {
        // Settled, or still moving after settleMs (a video playing): keep this frame.
        if (dPrev <= o.settleThreshold || flags.last || f.t - pending.since >= o.settleMs) {
          const score = pending.score;
          pending = null;
          if (dKept < o.dupThreshold) return { keep: false, pending: false };
          keep(f, 'scene', score);
          return { keep: true, pending: false, reason: 'scene' };
        }
        pending = { frame: f, score: Math.max(pending.score, 1 + dPrev), since: pending.since };
        return { keep: false, pending: true };
      }
      if (dKept < o.dupThreshold) return { keep: false, pending: false };
      if (dPrev >= o.sceneThreshold || dKept >= o.sceneThreshold * 1.5) {
        if (flags.last) { keep(f, 'scene', 1 + Math.max(dPrev, dKept)); return { keep: true, pending: false, reason: 'scene' }; }
        pending = { frame: f, score: 1 + Math.max(dPrev, dKept), since: f.t };
        return { keep: false, pending: true };
      }
      if (flags.last) { keep(f, 'last', 2); return { keep: true, pending: false, reason: 'last' }; }
      if (f.t - lastKept.t >= o.steadyMs) { keep(f, 'steady', 0.5); return { keep: true, pending: false, reason: 'steady' }; }
      return { keep: false, pending: false };
    },
    /** The key frames in time order, capped. A scene change still waiting is kept as it is. */
    result() {
      if (pending) {
        const p = pending;
        pending = null;
        if (!lastKept || frameDiff(lastKept.gray, p.frame.gray) >= o.dupThreshold) keep(p.frame, 'scene', p.score);
      }
      return capFrames(kept, o.max);
    },
    get count() { return count; }
  };
}

/**
 * The key frames of a whole list of frames (oldest first).
 * @param {{ t: number, gray: Uint8Array }[]} frames
 * @param {Partial<typeof DEFAULTS>} [opts]
 * @returns {{ index: number, t: number, reason: string, score: number }[]}
 */
export function selectFrames(frames, opts = {}) {
  const s = createSampler(opts);
  const items = frames.map((f) => ({ t: f.t, gray: f.gray }));
  items.forEach((f, i) => s.push(f, { last: i === items.length - 1 && i > 0 }));
  return s.result().map((f) => ({ index: f.index, t: f.t, reason: f.reason, score: f.score }));
}
