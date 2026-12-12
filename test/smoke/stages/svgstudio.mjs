// Smoke stage "svgstudio": the SVG studio in the packaged app (owner's test: prompt to SVG passes validation and
// renders), with the drawing code the window runs (src/svg/*.js served at /api/svg/lib, ui/svg/app.js svgToPng).
//   1. Prompt to SVG through the tiny chat model (svg.generate icon, a job with live svg.done): the answer is a
//      clean SVG, or the engine's plain bad_svg error when the tiny model wrote no drawing at all (recorded; the
//      rules below still prove the path). Charts, flow diagrams and patterns from words (no model needed).
//   2. Every SVG passes validation: Chrome's XML parser reads it without a parsererror, the root is <svg> with the
//      SVG namespace and a viewBox of four numbers with a positive size, and there is no script, event handler,
//      javascript: link, foreignObject or outside reference. Saved (svg.save), served by /api/svg/file as
//      image/svg+xml with a sandboxing CSP, listed and opened again. A hostile SVG (script, onload, onclick,
//      foreignObject, outside link and picture) is stored clean.
//   3. Every SVG renders: drawn by Chrome into a 256x256 PNG (svgToPng), a valid PNG with ink on it.
//   4. Trace: a picture of a red disc and a blue square on white, traced in color (traceImage) to an SVG that passes
//      validation; rendered back, the disc is red, the square blue and the corner white. Black and white mode too.
//   5. Exports: an ICO (16, 32, 48, 256, each a PNG of its size), the favicon ZIP (favicon.ico, favicon.svg, the
//      apple and android PNGs at their sizes, site.webmanifest JSON, favicon.html) and a vector PDF with the
//      diagram's words in its text.
import fs from 'node:fs';
import path from 'node:path';
import { openPage } from '../lib/stage.mjs';
import { checkPng, checkPdf, zipEntries, zipRead } from '../lib/validate.mjs';
import { checkIco } from '../lib/studios.mjs';

export const DIAGRAM = 'ideia -> rascunho -> revisar -> publicar';
export const HOSTILE = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="40" height="40" onload="alert(1)"><script>alert(1)</script><a href="javascript:alert(2)"><rect width="10" height="10" onclick="x()" fill="red"/></a><foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject><image href="https://example.com/a.png" width="5" height="5"/><use xlink:href="https://example.com/s.svg#a"/></svg>';

/** The static checks (Node side): { ok, problems, viewBox }. */
export function svgProblems(text) {
  const s = String(text || '');
  const problems = [];
  const root = /^\s*(?:<\?xml[^>]*>\s*)?<svg\b([^>]*)>/.exec(s);
  if (!root) problems.push('does not start with <svg>');
  const attrs = root ? root[1] : '';
  if (!/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(attrs)) problems.push('no SVG namespace on the root');
  const vb = /\bviewBox="([^"]*)"/.exec(attrs)?.[1]?.trim().split(/[\s,]+/).map(Number);
  if (!vb || vb.length !== 4 || vb.some((x) => !Number.isFinite(x)) || !(vb[2] > 0 && vb[3] > 0)) problems.push(`bad viewBox ${JSON.stringify(vb)}`);
  if (!/<\/svg>\s*$/.test(s)) problems.push('does not end with </svg>');
  if (/<script\b/i.test(s)) problems.push('has a script');
  if (/\son[a-z]+\s*=/i.test(s)) problems.push('has an event handler');
  if (/javascript:/i.test(s)) problems.push('has a javascript: link');
  if (/<foreignObject\b/i.test(s)) problems.push('has a foreignObject');
  if (/(?:href|src)\s*=\s*"(?:https?:)?\/\//i.test(s) || /url\(\s*['"]?(?:https?:)?\/\//i.test(s)) problems.push('points outside');
  return { ok: !problems.length, problems, viewBox: vb };
}

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, d) => { const e = ctx.fail ? ctx.fail(msg, d) : new Error(msg); throw e instanceof Error ? e : new Error(msg); };
  const dir = path.join(out, 'svgstudio');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { ms: {}, svgs: {} };
  const cmd = (type, data = {}, ms = 120000) => client.command(type, data, { timeoutMs: ms });
  const timed = async (name, fn) => { const t0 = Date.now(); try { return await fn(); } finally { detail.ms[name] = Date.now() - t0; } };
  const { page, why } = await openPage(ctx);
  if (!page) fail(`the SVG studio test renders in Chrome: ${why}`);

  const st = await cmd('svg.status', {});
  detail.status = st;
  const svgs = {};

  // 1. prompt to SVG with the model
  if (st.model) {
    await client.connect();
    for (const [kind, prompt] of [['icon', 'a simple house icon'], ['logo', 'a minimal logo with a circle and the letter H']]) {
      const r = await timed(`model_${kind}`, async () => {
        const g = await cmd('svg.generate', { kind, prompt, style: 'line' });
        if (!g?.jobId) return { error: 'no_job', reply: g };
        return client.waitFor({
          label: `svg ${kind}`, ms: 8 * 60 * 1000, pollMs: 5000,
          test: (type, d) => (d?.jobId !== g.jobId ? null : type === 'svg.done' ? { items: d.items } : type === 'svg.error' ? { error: d.code, message: d.message } : null),
          poll: async () => { const j = await cmd('svg.job', { jobId: g.jobId }); return j.state === 'done' ? { items: j.items } : j.state === 'error' ? { error: 'failed' } : null; }
        });
      });
      detail.model = { ...(detail.model || {}), [kind]: r.items ? { ok: true } : r };
      if (r.items?.[0]?.svg) { svgs[`model_${kind}`] = r.items[0].svg; break; }
      if (r.error && r.error !== 'bad_svg') fail(`svg.generate ${kind} failed: ${r.error} ${r.message || ''}`, detail.model);
    }
    if (!Object.keys(svgs).length) detail.model.note = 'the tiny model wrote no SVG twice: the engine answered bad_svg (no broken drawing reached the window)';
  } else detail.model = { notChecked: 'no chat model loaded' };

  // 1b. from words by the rules
  const rule = async (kind, prompt) => {
    const r = await timed(kind, () => cmd('svg.generate', { kind, prompt }));
    if (!r?.svg) fail(`svg.generate ${kind} gave no SVG`, r);
    svgs[kind] = r.svg;
  };
  await rule('chart', 'vendas por mes: jan 10, fev 20, mar 15, abr 30');
  await rule('diagram', DIAGRAM);
  await rule('pattern', 'bolinhas azuis');

  // 2. validation, saving and serving
  for (const [name, svg] of Object.entries(svgs)) {
    fs.writeFileSync(path.join(dir, `${name}.svg`), svg);
    const p = svgProblems(svg);
    detail.svgs[name] = { bytes: svg.length, viewBox: p.viewBox };
    if (!p.ok) fail(`the ${name} SVG does not pass validation: ${p.problems.join(', ')}`, { svg: svg.slice(0, 600) });
  }
  const parsed = await page.evaluate((list) => list.map(([n, s]) => {
    const doc = new DOMParser().parseFromString(s, 'image/svg+xml');
    const err = doc.querySelector('parsererror');
    return [n, err ? err.textContent.slice(0, 200) : null, doc.documentElement.localName, doc.documentElement.namespaceURI];
  }), Object.entries(svgs));
  for (const [n, err, tag, ns] of parsed) if (err || tag !== 'svg' || ns !== 'http://www.w3.org/2000/svg') fail(`Chrome does not read the ${n} SVG as SVG: ${err || `${tag} ${ns}`}`);
  const saved = await cmd('svg.save', { name: 'Smoke diagram', svg: svgs.diagram });
  const file = await client.request('GET', `/api/svg/file?id=${encodeURIComponent(saved.id)}`);
  const csp = String(file.headers['content-security-policy'] || '');
  detail.saved = { id: saved.id, status: file.status, type: file.headers['content-type'], csp };
  if (file.status !== 200 || !/^image\/svg\+xml/.test(file.headers['content-type'] || '')) fail('the saved SVG is not served as image/svg+xml', detail.saved);
  if (!/sandbox/.test(csp) || !/default-src 'none'/.test(csp)) fail('the saved SVG is served without a sandboxing CSP', detail.saved);
  if (!svgProblems(file.body.toString('utf8')).ok) fail('the served SVG does not pass validation', detail.saved);
  const opened = await cmd('svg.open', { id: saved.id });
  if (!opened.svg || !(await cmd('svg.list', {})).items.some((x) => x.id === saved.id)) fail('the saved SVG is not listed or does not open', detail.saved);
  const hostile = await cmd('svg.save', { name: 'Smoke hostile', svg: HOSTILE });
  const clean = (await cmd('svg.open', { id: hostile.id })).svg;
  const hp = svgProblems(clean);
  detail.hostile = { stored: clean, problems: hp.problems };
  if (!hp.ok) fail(`a hostile SVG was stored with: ${hp.problems.join(', ')}`, detail.hostile);
  if (!/<rect\b/.test(clean)) fail('cleaning the hostile SVG also dropped its drawing', detail.hostile);
  for (const id of [saved.id, hostile.id]) await cmd('svg.remove', { id });

  // 3. render, 4. trace, 5. exports: in Chrome with the window's own code
  const res = await page.evaluate(async ({ svgs, diagram }) => {
    const app = await import('/svg/app.js');
    const L = await app.lib();
    const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
    const ink = async (png, w, h) => {
      const img = await createImageBitmap(new Blob([png], { type: 'image/png' }));
      const c = new OffscreenCanvas(w, h); const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, w, h).data;
      let n = 0, first = null, varied = 0;
      for (let i = 0; i < d.length; i += 4) { if (d[i + 3] > 20) { n++; const k = `${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`; if (first === null) first = k; else if (k !== first) varied++; } }
      return { opaque: n / (w * h), varied: varied / (w * h) };
    };
    const out = { renders: {} };
    for (const [n, s] of Object.entries(svgs)) {
      try { const png = await app.svgToPng(s, 256, 256); out.renders[n] = { png: b64(png), ...(await ink(png, 256, 256)) }; } catch (err) { out.renders[n] = { error: String(err?.message || err) }; }
    }
    // a picture to trace: a red disc and a blue square on white
    const c = new OffscreenCanvas(200, 200); const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 200, 200);
    g.fillStyle = '#d02020'; g.beginPath(); g.arc(60, 60, 40, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#2040d0'; g.fillRect(110, 110, 70, 70);
    const px = g.getImageData(0, 0, 200, 200).data;
    const tr = L.trace.traceImage(px, 200, 200, { mode: 'color', colors: 3 });
    const bw = L.trace.traceImage(px, 200, 200, { mode: 'bw', threshold: 160 });
    const back = await app.svgToPng(tr.svg, 200, 200);
    const bimg = await createImageBitmap(new Blob([back], { type: 'image/png' }));
    const c2 = new OffscreenCanvas(200, 200); const g2 = c2.getContext('2d'); g2.drawImage(bimg, 0, 0);
    const at = (x, y) => [...g2.getImageData(x, y, 1, 1).data.slice(0, 3)];
    out.trace = { svg: tr.svg, layers: tr.layers.length, background: tr.background, bwSvg: bw.svg, bwLayers: bw.layers.length, disc: at(60, 60), square: at(145, 145), corner: at(5, 195), png: b64(back) };
    // exports of the diagram
    const square = (s) => { const vb = /viewBox="([^"]*)"/.exec(s)[1].split(/[\s,]+/).map(Number); const k = Math.max(vb[2], vb[3]); return s.replace(/viewBox="[^"]*"/, `viewBox="${vb[0] - (k - vb[2]) / 2} ${vb[1] - (k - vb[3]) / 2} ${k} ${k}"`); };
    const sq = square(diagram);
    const icoList = [];
    for (const size of [16, 32, 48, 256]) icoList.push({ size, png: await app.svgToPng(sq, size, size) });
    const pngs = {};
    for (const size of L.export.FAVICON_SIZES) pngs[size] = await app.svgToPng(sq, size, size);
    const files = L.export.faviconFiles({ svg: diagram, pngs, name: 'Smoke' });
    out.ico = b64(L.export.icoFromPngs(icoList));
    out.zip = b64(L.export.zipStore(files));
    out.pdf = b64(L.export.svgToPdf(diagram));
    return out;
  }, { svgs, diagram: svgs.diagram });

  detail.renders = {};
  for (const [n, r] of Object.entries(res.renders)) {
    if (r.error) fail(`Chrome could not render the ${n} SVG: ${r.error}`);
    const buf = Buffer.from(r.png, 'base64');
    fs.writeFileSync(path.join(dir, `${n}.png`), buf);
    const v = checkPng(buf);
    detail.renders[n] = { ...v, opaque: r.opaque, varied: r.varied };
    if (!v.ok || v.width !== 256 || v.height !== 256) fail(`the ${n} render is not a 256x256 PNG: ${v.error || `${v.width}x${v.height}`}`, detail.renders[n]);
    if (!n.startsWith('model_') && !(r.opaque > 0.05 && r.varied > 0.005)) fail(`the ${n} render is blank`, detail.renders[n]);
  }

  const T = res.trace;
  fs.writeFileSync(path.join(dir, 'trace.svg'), T.svg);
  fs.writeFileSync(path.join(dir, 'trace.png'), Buffer.from(T.png, 'base64'));
  detail.trace = { layers: T.layers, background: T.background, bwLayers: T.bwLayers, disc: T.disc, square: T.square, corner: T.corner, bytes: T.svg.length };
  for (const [n, s] of [['color trace', T.svg], ['black and white trace', T.bwSvg]]) { const p = svgProblems(s); if (!p.ok) fail(`the ${n} does not pass validation: ${p.problems.join(', ')}`, detail.trace); }
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 60;
  if (T.layers < 2) fail(`the color trace has ${T.layers} shapes, the disc and the square expected`, detail.trace);
  if (!near(T.disc, [208, 32, 32]) || !near(T.square, [32, 64, 208]) || !near(T.corner, [255, 255, 255])) fail('the traced SVG does not look like the picture (disc red, square blue, corner white)', detail.trace);
  if (T.bwLayers < 1) fail('the black and white trace has no shape', detail.trace);

  const ico = Buffer.from(res.ico, 'base64');
  fs.writeFileSync(path.join(dir, 'diagram.ico'), ico);
  const iv = checkIco(ico);
  detail.ico = iv;
  if (!iv.ok || iv.sizes.join(',') !== '16,32,48,256') fail(`the ICO is not valid with 16, 32, 48 and 256: ${iv.error || iv.sizes}`, iv);

  const zip = Buffer.from(res.zip, 'base64');
  fs.writeFileSync(path.join(dir, 'favicon.zip'), zip);
  const names = zipEntries(zip).map((e) => e.name).sort();
  detail.favicon = { names, bytes: zip.length };
  const need = ['apple-touch-icon.png', 'favicon.html', 'favicon.ico', 'favicon.svg', 'icon-192.png', 'icon-512.png', 'site.webmanifest'];
  if (need.some((n) => !names.includes(n))) fail(`the favicon ZIP lacks ${need.filter((n) => !names.includes(n)).join(', ')}`, detail.favicon);
  for (const [n, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) {
    const v = checkPng(zipRead(zip, n));
    if (!v.ok || v.width !== size || v.height !== size) fail(`${n} in the favicon ZIP is not a ${size}x${size} PNG: ${v.error || `${v.width}x${v.height}`}`, v);
  }
  const fico = checkIco(zipRead(zip, 'favicon.ico'));
  if (!fico.ok || fico.sizes.join(',') !== '16,32,48') fail(`favicon.ico is not valid with 16, 32 and 48: ${fico.error || fico.sizes}`, fico);
  if (!svgProblems(zipRead(zip, 'favicon.svg').toString('utf8')).ok) fail('favicon.svg in the ZIP does not pass validation');
  let manifest;
  try { manifest = JSON.parse(zipRead(zip, 'site.webmanifest').toString('utf8')); } catch (err) { fail(`site.webmanifest is not JSON: ${err.message}`); }
  if (!manifest?.icons?.some((i) => i.sizes === '512x512')) fail('the web manifest does not list the 512 icon', manifest);
  if (!/rel="icon"/.test(zipRead(zip, 'favicon.html').toString('utf8'))) fail('favicon.html has no icon link');

  const pdf = Buffer.from(res.pdf, 'base64');
  fs.writeFileSync(path.join(dir, 'diagram.pdf'), pdf);
  const pv = checkPdf(pdf, ['rascunho', 'publicar']);
  detail.pdf = pv;
  if (!pv.ok) fail(`the PDF is not valid: ${pv.error}`, pv);

  log(`svgstudio: ${Object.keys(svgs).join(', ')} valid and rendered; model ${Object.keys(svgs).some((k) => k.startsWith('model_')) ? 'drew' : 'no drawing'}; trace ${T.layers} shapes; ICO ${iv.sizes.join('/')}; favicon ${names.length} files; PDF ${pv.pages} page`);
  return { ok: true, detail };
}
