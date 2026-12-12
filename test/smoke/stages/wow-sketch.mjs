// Smoke stage "wow-sketch": sketch to app in the packaged app. A picture of a screen drawn with boxes and capital
// letters (a title, a text field, an Add button, a list) goes to the local picture reader (installed after the same
// yes the app asks for, the smallest model when none is there); the parts it reads become a working app in the
// project folder. Checks: at least one part read, index.html, style.css and app.js served by the preview route,
// app.js valid JavaScript, every part kind present in the page, and the builder team's job created (then cancelled
// so the next stages have the model).
import fs from 'node:fs';
import path from 'node:path';
import { tools } from '../lib/stage.mjs';
import { textPng } from '../lib/validate.mjs';
import { ensureVision } from '../lib/wow.mjs';

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'wow-sketch');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };
  detail.vision = await ensureVision(ctx, log);

  // 1. the drawing
  const png = textPng({
    w: 640, h: 800,
    lines: [{ text: 'SHOPPING LIST', x: 60, y: 40, scale: 7 }, { text: 'NEW ITEM', x: 70, y: 170, scale: 5 }, { text: 'ADD', x: 470, y: 170, scale: 6 },
      { text: '- MILK', x: 70, y: 300, scale: 5 }, { text: '- BREAD', x: 70, y: 370, scale: 5 }, { text: '- APPLES', x: 70, y: 440, scale: 5 }],
    boxes: [{ x: 50, y: 150, w: 360, h: 80 }, { x: 440, y: 150, w: 150, h: 80, t: 6 }, { x: 50, y: 280, w: 540, h: 230 }]
  });
  fs.writeFileSync(path.join(dir, 'sketch.png'), png);
  const image = `data:image/png;base64,${png.toString('base64')}`;

  // 2. read it
  const t0 = Date.now();
  let read;
  try { read = await cmd('wow.sketch.read', { image }, 600000); } catch (err) { fail(`the sketch was not read: ${err.code} ${err.engineMessage || err.message}`, detail); }
  detail.readMs = Date.now() - t0;
  detail.parts = read.spec.parts.map((p) => `${p.kind}${p.text ? `:${p.text}` : ''}`);
  detail.said = String(read.said || '').slice(0, 300);
  if (!read.spec.parts.length) fail('no part was read from the sketch', detail);

  // 3. build it (the builder team on, as the panel does by default)
  const built = await cmd('wow.sketch.build', { spec: read.spec, lang: 'en', crew: true }, 120000);
  detail.built = { folder: built.folder, files: built.files, jobId: built.jobId || null };
  const get = async (rel) => {
    const r = await client.request('GET', `/preview/${rel.split('/').map(encodeURIComponent).join('/')}`);
    if (r.status !== 200) fail(`the preview did not serve ${rel} (HTTP ${r.status})`, detail);
    return r.body.toString('utf8');
  };
  const html = await get(built.entry);
  const css = await get(`${built.folder}/style.css`);
  const js = await get(`${built.folder}/app.js`);
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  fs.writeFileSync(path.join(dir, 'app.js'), js);
  if (!/<script[^>]+app\.js/.test(html) || !/style\.css/.test(html)) fail('index.html does not load app.js and style.css', detail);
  if (css.length < 50) fail('style.css is empty', detail);
  try { new Function(js); } catch (err) { fail(`app.js is not valid JavaScript: ${err.message}`, detail); }
  const tags = { button: /<button/, input: /<input/, list: /<(ul|ol)/, checkbox: /type="checkbox"/, heading: /<h1|<h2/, image: /<(img|figure|svg)|class="[^"]*pic/ };
  const lacking = [...new Set(read.spec.parts.map((p) => p.kind))].filter((k) => tags[k] && !tags[k].test(html));
  if (lacking.length) fail(`the page has no element for: ${lacking.join(', ')}`, detail);
  if (!built.jobId) fail('the builder team job was not created', detail);
  await cmd('job.cancel', { jobId: built.jobId }).catch(() => {});
  log(`wow-sketch: ${detail.parts.length} parts read in ${Math.round(detail.readMs / 1000)} s, app at ${built.folder}`);
  return { ok: true, detail };
}
