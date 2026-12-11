// Reads the console output of stable-diffusion.cpp and turns it into progress: the phase (loading the
// weights, sampling, decoding, upscaling), the step, and one overall fraction for the progress bar.
// sd prints bars like "|=====>     | 3/20 - 1.50s/it" (or "2.10it/s") and rewrites them with "\r";
// loading bars end in a byte rate ("1.2GB/s"). Log lines start with "[I]", "[W]" or "[E]".

const BAR = /(\d+)\s*\/\s*(\d+)\s*(?:-\s*([\d.]+)\s*(s\/it|it\/s|[KMGT]?B\/s))?/;

/** Where each phase sits in the overall bar. */
const SPAN = {
  generate: { loading: [0, 0.12], sampling: [0.12, 0.92], decoding: [0.92, 1], upscaling: [0, 1] },
  upscale: { loading: [0, 0.05], sampling: [0.05, 1], decoding: [0.05, 1], upscaling: [0.05, 1] }
};

/**
 * A stateful parser: feed it raw chunks of stdout and stderr, it calls onProgress with
 * { phase, step, steps, fraction, secondsPerStep? } and remembers the last error line.
 * @param {{ kind?: 'generate' | 'upscale', onProgress?: (p: object) => void, steps?: number }} [o]
 */
export function createProgressParser(o = {}) {
  const span = SPAN[o.kind || 'generate'];
  let buf = '';
  let phase = 'loading';
  let fraction = 0;
  let lastError = '';
  const log = [];

  function phaseFrom(line) {
    const l = line.toLowerCase();
    if (/upscal/.test(l)) return 'upscaling';
    if (/decod|vae.*(compute|decode)|decode_first_stage/.test(l)) return 'decoding';
    if (/sampl|denois|generating image|start sampling/.test(l)) return 'sampling';
    if (/load|reading|tensor/.test(l)) return phase === 'loading' ? 'loading' : phase;
    return null;
  }

  function line(text) {
    const s = text.replace(/\u001b\[[0-9;]*m/g, '').trim();
    if (!s) return;
    if (log.length > 200) log.shift();
    log.push(s);
    if (/^\[E\]|\berror\b/i.test(s) && !/error_?rate/i.test(s)) lastError = s.replace(/^\[E\]\s*/, '').replace(/\s+---\s+\S+:\d+$/, '');
    const isBar = /\|/.test(s) && BAR.test(s);
    if (!isBar) {
      const p = phaseFrom(s);
      if (p) phase = p;
      return;
    }
    const m = BAR.exec(s);
    const step = Number(m[1]);
    const steps = Number(m[2]);
    if (!steps || step > steps) return;
    const unit = m[4] || '';
    let ph = phase;
    if (/B\/s$/.test(unit)) ph = 'loading';
    else if (ph === 'loading') ph = o.kind === 'upscale' ? 'upscaling' : 'sampling';
    phase = ph;
    const [a, b] = span[ph] || span.sampling;
    const f = a + (b - a) * (step / steps);
    fraction = Math.max(fraction, Math.min(0.995, f));
    const out = { phase: ph, step, steps, fraction: Number(fraction.toFixed(4)) };
    if (unit === 's/it') out.secondsPerStep = Number(m[3]);
    else if (unit === 'it/s' && Number(m[3]) > 0) out.secondsPerStep = Number((1 / Number(m[3])).toFixed(3));
    o.onProgress?.(out);
  }

  return {
    push(chunk) {
      buf += String(chunk);
      const parts = buf.split(/\r\n|\r|\n/);
      buf = parts.pop();
      for (const p of parts) line(p);
      if (buf.length > 4096) { line(buf); buf = ''; }
    },
    end() { if (buf) line(buf); buf = ''; },
    get phase() { return phase; },
    get fraction() { return fraction; },
    get lastError() { return lastError; },
    tail(n = 20) { return log.slice(-n).join('\n'); }
  };
}
