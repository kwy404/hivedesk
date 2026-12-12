// Smoke stage "wow-camera": the camera that explains, in the packaged app. CI machines have no camera, so a still
// picture goes through the same path a camera frame takes (the panel sends one JPEG or PNG frame as a data URL to
// wow.camera.explain): a road sign drawn in capital letters. The local picture reader (installed after the same yes
// the app asks for) must answer with an explanation; each label it places is inside the picture (0..1000). When the
// page is open, the panel itself is opened and checked too.
import fs from 'node:fs';
import path from 'node:path';
import { tools, openPage } from '../lib/stage.mjs';
import { textPng } from '../lib/validate.mjs';
import { ensureVision } from '../lib/wow.mjs';

export default async function stage(ctx) {
  const { log, out } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'wow-camera');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}`, camera: 'still picture (no camera on CI)' };
  detail.vision = await ensureVision(ctx, log);

  const png = textPng({ w: 640, h: 480, lines: [{ text: 'STOP', x: 200, y: 120, scale: 16 }, { text: 'SCHOOL ZONE', x: 120, y: 300, scale: 7 }], boxes: [{ x: 60, y: 60, w: 520, h: 360, t: 10 }] });
  fs.writeFileSync(path.join(dir, 'sign.png'), png);
  const t0 = Date.now();
  let r;
  try { r = await cmd('wow.camera.explain', { image: `data:image/png;base64,${png.toString('base64')}`, question: 'What does this sign say and what should I do?', lang: 'en' }, 600000); } catch (err) { fail(`the picture was not explained: ${err.code} ${err.engineMessage || err.message}`, detail); }
  detail.ms = Date.now() - t0;
  detail.answer = { title: r.title, summary: String(r.summary || '').slice(0, 300), labels: r.labels?.length || 0, steps: r.steps?.length || 0 };
  fs.writeFileSync(path.join(dir, 'answer.json'), JSON.stringify(r, null, 2));
  if (r.refused) fail('the explanation was refused', detail);
  if (String(r.summary || '').trim().length < 10) fail('the explanation is empty', detail);
  for (const l of r.labels || []) if (!(l.x >= 0 && l.x <= 1000 && l.y >= 0 && l.y <= 1000) || !String(l.text || '').trim()) fail('a label is outside the picture or empty', { ...detail, label: l });
  detail.readTheSign = /stop|school/i.test(`${r.title} ${r.summary} ${(r.labels || []).map((l) => l.text).join(' ')}`);

  // the panel, when the page is open: it builds with its buttons, no camera needed to show it
  const { page, why } = await openPage(ctx);
  if (page) {
    const ok = await page.evaluate(async () => {
      const m = await import('/wow/camera.js');
      m.open();
      await new Promise((res) => setTimeout(res, 800));
      return !!document.querySelector('.wow-stage') && !!document.querySelector('.wow-stage video');
    }).catch((err) => `error: ${err.message}`);
    detail.panel = ok;
    if (ok !== true) fail('the camera panel did not open', detail);
  } else detail.panel = why;
  log(`wow-camera: explained in ${Math.round(detail.ms / 1000)} s, ${detail.answer.labels} labels, read the sign: ${detail.readTheSign}`);
  return { ok: true, detail };
}
