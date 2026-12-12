// Helpers shared by the Chirp smoke stages (test/smoke/stages/chirp-*.mjs): the world is one per engine, so each
// stage sets it up the way it needs, leaves it paused and calm for the stages after it (no world ticking in the
// background, no pictures queued), and reads the same live frames.
//   prepare(cmd, settings)  settings first (light: true before the first chirp.state means no portraits), then the
//                           world wakes (chirp.state seeds the cast on a new home)
//   rest(cmd)               paused, real time speed, no pictures, the model allowed again
//   until(what, fn, ms)     polls fn (async) until it returns something truthy; throws "timed out: what"
//   step(detail, log)       a step logger that keeps { name, ...extra } in detail.steps

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function prepare(cmd, settings = {}) {
  await cmd('chirp.settings', settings);
  const st = await cmd('chirp.state');
  if (!Array.isArray(st.cast) || st.cast.length < 3) throw new Error(`the Chirp world has no cast (${st.cast?.length || 0} characters)`);
  return st;
}

export async function rest(cmd) {
  try { await cmd('chirp.stop'); } catch { /* the stage already failed */ }
  try { await cmd('chirp.settings', { speed: 1, light: true, brain: 'auto' }); } catch { /* same */ }
}

export async function until(what, fn, ms = 60000, every = 500) {
  const end = Date.now() + ms;
  let last = null;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (err) { if (err?.hard) throw err; last = err?.message || String(err); }
    await sleep(every);
  }
  throw Object.assign(new Error(`timed out after ${Math.round(ms / 1000)} s: ${what}${last ? ` (last error: ${last})` : ''}`), { code: 'timeout' });
}

export function stepper(detail, log) {
  detail.steps = detail.steps || [];
  return (name, extra = {}) => {
    detail.steps.push({ name, ...extra });
    log(`${name}${Object.keys(extra).length ? ` ${JSON.stringify(extra).slice(0, 300)}` : ''}`);
  };
}

/** Money compare in cents. */
export const sameMoney = (a, b) => Math.round(Number(a) * 100) === Math.round(Number(b) * 100);
/** Cents, rounded the way the Favo engine rounds (src/chirp/econ/util.js). */
export const round2 = (x) => Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9) / 100;
