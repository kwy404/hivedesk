// Smoke stage "perf": the animation tiers of ui/js/perf.js in the real chat page of the PACKAGED app, in Chrome.
//   detection      html[data-motion] is set at startup, and the device tier the monitor kept is the one the
//                  module's own rule gives for the signals this browser exposes (cores, memory, GPU renderer,
//                  reduced motion); the renderer string is reported (headless Chrome without a GPU is
//                  SwiftShader, so "minimal" is the right answer there);
//   reduced motion the system setting (emulated) turns an automatic tier to minimal at once, and back;
//   pinned tier    a tier picked in Settings (setOverride) wins and the CSS durations follow it;
//   live drop      starting from "full", the CPU is slowed 8 times through the Chrome DevTools Protocol
//                  (Emulation.setCPUThrottlingRate) while a frame callback does a little work: the monitor's
//                  frame samples fall under 50 fps and it drops one tier live, with no reload. Without the
//                  throttle the same loop keeps "full" when the runner itself reaches 50 fps.
// Everything is put back (throttle off, override and sampling cadence as before).
import { tools, openPage, waitUntil } from '../lib/stage.mjs';

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const { page, why } = await openPage(ctx);
  if (!page) fail(`the animation tiers need the app page in Chrome: ${why}`);
  const detail = {};
  const bad = [];
  const perf = (fn, arg) => page.evaluate(async ({ fn, arg }) => {
    const P = await import('/js/perf.js');
    // eslint-disable-next-line no-new-func
    return new Function('P', 'arg', `return (async () => { ${fn} })()`)(P, arg);
  }, { fn, arg });
  const attr = () => page.evaluate(() => document.documentElement.dataset.motion || null);
  const before = await perf('return P.info();');
  let cdp = null;
  try {
    await page.evaluate(() => window.hivedeskChat?.setMode?.('chat')).catch(() => {});
    /* detection */
    const det = await perf(`
      const s = await P.readSignals();
      const want = P.deviceTier(s);
      return { signals: s, want, info: P.info(), attr: document.documentElement.dataset.motion, auto: document.documentElement.dataset.motionAuto };
    `);
    detail.detection = { renderer: det.signals.renderer, cores: det.signals.cores, memoryGB: det.signals.memoryGB, want: det.want, kept: det.info.device, attr: det.attr, fps: det.info.fps, override: det.info.override };
    if (!['full', 'light', 'minimal'].includes(det.attr)) bad.push(`html[data-motion] is "${det.attr}" after startup`);
    if (det.info.device.tier !== det.want.tier) bad.push(`the monitor kept device tier ${det.info.device.tier} but the signals give ${det.want.tier} (${det.want.reasons.join(', ')})`);
    if (det.info.override === 'auto' && !det.info.cap) {
      const expect = await perf('return P.pickTier({ override: "auto", device: arg.want, fps: arg.fps });', { want: det.want, fps: det.info.fps });
      if (det.attr !== expect) bad.push(`automatic tier is ${det.attr}, the rule gives ${expect} for ${det.info.fps} fps`);
    }

    /* the system's reduced motion */
    await perf('P.setOverride("auto"); P.setCap(null);');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reduced = await waitUntil(async () => (await attr()) === 'minimal' && 'minimal', 3000);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    detail.reducedMotion = reduced || await attr();
    if (!reduced) bad.push(`reduced motion did not turn the tier to minimal (${detail.reducedMotion})`);

    /* a tier picked by hand, and what the CSS does with it */
    const pinned = {};
    for (const t of ['full', 'light', 'minimal']) {
      pinned[t] = await perf(`P.setOverride(arg); await new Promise((r) => setTimeout(r, 100));
        const cs = getComputedStyle(document.documentElement);
        return { attr: document.documentElement.dataset.motion, t: cs.getPropertyValue('--t').trim(), auto: document.documentElement.dataset.motionAuto };`, t);
      if (pinned[t].attr !== t || pinned[t].auto !== 'off') bad.push(`pinned ${t}: data-motion ${pinned[t].attr}, auto ${pinned[t].auto}`);
    }
    detail.pinned = pinned;
    if (!(parseFloat(pinned.minimal.t) === 0 && parseFloat(pinned.light.t) < parseFloat(pinned.full.t))) bad.push(`transition time does not follow the tier: ${JSON.stringify(pinned)}`);
    await perf('P.setOverride("auto"); P.setCap(null);');

    /* control: no throttle, the loop keeps full when the runner reaches 50 fps */
    const busy = (ms) => page.evaluate((ms) => {
      window.__smkBusyMs = ms;
      if (window.__smkBusy) return;
      window.__smkBusy = true;
      const step = () => { if (!window.__smkBusy) return; const end = performance.now() + window.__smkBusyMs; while (performance.now() < end) { /* work */ } requestAnimationFrame(step); };
      requestAnimationFrame(step);
    }, ms);
    await perf('P.watchFrames({ sampleMs: 1500, everyMs: 200, from: "full" });');
    await page.waitForTimeout(4500);
    const control = await perf('return { info: P.info(), attr: document.documentElement.dataset.motion };');
    detail.control = { fps: control.info.fps, attr: control.attr };
    if (control.info.fps >= 52 && control.attr !== 'full') bad.push(`without a throttle (${control.info.fps} fps) the tier still dropped to ${control.attr}`);

    /* the live drop under a slow CPU */
    cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 8 });
    await busy(6);
    await perf('P.watchFrames({ sampleMs: 1500, everyMs: 200, from: "full" });');
    const t0 = Date.now();
    const dropped = await waitUntil(async () => { const a = await attr(); return a && a !== 'full' ? a : null; }, 45000, 500);
    const after = await perf('return P.info();');
    detail.drop = { to: dropped, fps: after.fps, seconds: Math.round((Date.now() - t0) / 100) / 10 };
    if (!dropped) bad.push(`with the CPU slowed 8 times the tier stayed full (last sample ${after.fps} fps)`);
    else if (!(after.fps > 0 && after.fps < 50)) bad.push(`the tier dropped but the measured rate was ${after.fps} fps`);
  } finally {
    await page.evaluate(() => { window.__smkBusy = false; }).catch(() => {});
    if (cdp) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {});
    if (cdp) await cdp.detach().catch(() => {});
    await page.emulateMedia({ reducedMotion: null }).catch(() => {});
    await perf('P.setOverride(arg.override); P.setCap(arg.cap); P.watchFrames({});', { override: before.override, cap: before.cap }).catch(() => {});
  }
  if (bad.length) fail(`${bad.length} animation tier checks failed: ${bad.join(' | ')}`, detail);
  ctx.log(`tier ${detail.detection.attr} on "${detail.detection.renderer}"; reduced motion -> minimal; pinned tiers ok; slow CPU ${detail.drop.fps} fps -> ${detail.drop.to} in ${detail.drop.seconds} s`);
  return { ok: true, detail };
}
