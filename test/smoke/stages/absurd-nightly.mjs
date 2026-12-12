// Smoke stage "absurd-nightly": self improving at night in the packaged app, with the tiny real chat model.
//   rules     outside the chosen hours the night check refuses to start (reason "hours"); it is off by default
//   run       "Check now" measures the model with the real tuner (models.tune.*), saves the speed it found for this
//             computer, and checks the catalog for a better model that fits (models.analyze); the night is kept in
//             the history with what it measured
//   offer     an offered model is one the catalog says fits and is not the current one; downloading it needs a yes
//             (without yes the engine refuses and nothing is installed)
import fs from 'node:fs';
import path from 'node:path';
import { tools, sleep } from '../lib/stage.mjs';

export default async function stage(ctx) {
  const { log, out } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'absurd-nightly');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };
  const first = await cmd('nightly.status', {});
  if (first.settings.enabled !== false && !first.history.length) fail('the night check is on by default', detail);

  // a window that does not include now
  const d = new Date();
  const hh = (h) => `${String((h + 24) % 24).padStart(2, '0')}:00`;
  await cmd('nightly.settings', { from: hh(d.getHours() + 2), to: hh(d.getHours() + 3) });
  const refused = await cmd('nightly.run', {});
  if (refused.started || refused.reason !== 'hours') fail('the night check started outside its hours', { ...detail, refused });
  detail.outsideHours = refused.reason;

  const t0 = Date.now();
  const r = await cmd('nightly.run', { now: true });
  if (!r.started) fail('"Check now" did not start', { ...detail, r });
  let st;
  for (;;) {
    st = await cmd('nightly.status', {});
    if (!st.running) break;
    if (Date.now() - t0 > 25 * 60 * 1000) fail('the night check did not end in 25 minutes', detail);
    await sleep(3000);
  }
  detail.ms = Date.now() - t0;
  const e = st.last;
  fs.writeFileSync(path.join(dir, 'night.json'), JSON.stringify(st, null, 2));
  if (!e || !(e.at >= t0 - 5000)) fail('the night is not in the history', { ...detail, last: e });
  if (e.error) fail(`the night check failed: ${e.error}`, detail);
  detail.bench = e.bench;
  if (!(e.bench?.tps > 0)) fail(`the speed was not measured: ${e.bench?.skipped || 'no result'}`, detail);
  const tune = await cmd('models.tune.status', {});
  if (!(tune.profile?.tps > 0)) fail('the tuned settings were not saved for this computer', { ...detail, tune: tune.profile || null });
  if (!e.catalog?.checked) fail('the catalog was not checked', detail);
  detail.offer = e.offer || null;
  if (e.offer) {
    const an = await cmd('models.analyze', {});
    if (!(an.options || []).some((o) => o.id === e.offer.id)) fail('the offered model is not one the catalog says fits', detail);
    if (an.current && an.current.id === e.offer.id) fail('the offer is the model already in use', detail);
  }
  const noYes = await cmd('nightly.download', { id: e.offer?.id || 'any-model' }).then(() => null, (err) => err);
  if (!noYes || noYes.code !== 'bad_request') fail('a download started without a yes', { ...detail, code: noYes?.code });
  log(`absurd-nightly: ${e.bench.tps} tokens/s measured in ${Math.round(detail.ms / 1000)} s, offer: ${e.offer?.id || 'none'}`);
  return { ok: true, detail };
}
