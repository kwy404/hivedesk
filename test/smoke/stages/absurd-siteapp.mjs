// Smoke stage "absurd-siteapp": site to app in the packaged app. A small Dev mode project (index.html, a stylesheet
// and a script) is wrapped in one call for this computer, for Windows and for Android.
//   desktop   the ZIP for this computer holds the runtime binary, neutralino.config.json and the site under
//             resources/, the same bytes as the project; the Windows ZIP holds an .exe
//   runs      the app made for this computer is started: its runtime comes up and serves the project's page
//             (skipped only on a Linux runner with no display, a real hardware limit)
//   android   the Android ZIP is a Capacitor project (package.json with @capacitor/android, capacitor.config.json
//             with the app id and webDir www, the site under www/) with the GitHub Actions workflow that builds the APK
// Pushing to GitHub needs the person's own GitHub sign in, so the stage only checks the workflow file, not a cloud build.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tools } from '../lib/stage.mjs';
import { zipEntries, zipRead } from '../lib/validate.mjs';

const PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>Lemonade stand</title><link rel="stylesheet" href="style.css"></head><body><h1>Lemonade stand</h1><p id="price">Price: 2</p><script src="app.js"></script></body></html>';

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'absurd-siteapp');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-site-'));
  fs.writeFileSync(path.join(site, 'index.html'), PAGE);
  fs.writeFileSync(path.join(site, 'style.css'), 'body { font-family: sans-serif; }');
  fs.writeFileSync(path.join(site, 'app.js'), "document.getElementById('price').textContent += ' coins';");

  const t0 = Date.now();
  let r;
  try { r = await cmd('wrap.make', { folder: site, name: 'Lemonade stand', targets: ['here', 'windows', 'android'] }, 1800000); } catch (err) { fail(`the apps were not made: ${err.code} ${err.engineMessage || err.message}`, detail); }
  detail.ms = Date.now() - t0;
  const a = r.app;
  detail.desktop = a.desktop;
  const get = (name) => client.getBytes(`/api/absurd/file?kind=app&id=${encodeURIComponent(r.id)}&name=${encodeURIComponent(name)}&download=1`).then((x) => x.bytes);

  const here = a.desktop.find((d) => !String(d.key).startsWith('win') || process.platform === 'win32');
  const win = a.desktop.find((d) => String(d.key).startsWith('win'));
  for (const d of [here, win]) {
    if (!d || d.error || !d.zip) fail(`a desktop app was not made: ${d?.key || 'missing'} ${d?.error || ''}`, detail);
    const zip = await get(d.zip);
    fs.writeFileSync(path.join(dir, d.zip), zip);
    const names = zipEntries(zip).map((e) => e.name);
    const index = names.find((n) => n.endsWith('resources/index.html'));
    const cfg = names.find((n) => n.endsWith('neutralino.config.json'));
    if (!index || !cfg) fail(`${d.zip} has no site or no app settings`, { ...detail, names: names.slice(0, 40) });
    if (zipRead(zip, index).toString('utf8') !== PAGE) fail(`${d.zip} does not hold the project's page as it is`, detail);
    if (!names.some((n) => n.endsWith('resources/app.js')) || !names.some((n) => n.endsWith('resources/style.css'))) fail(`${d.zip} misses the project's files`, detail);
    const bin = names.find((n) => /lemonade-stand(\.exe|-bin)$/.test(n));
    if (!bin) fail(`${d.zip} has no app program`, { ...detail, names: names.slice(0, 40) });
    if (d === win && !bin.endsWith('.exe')) fail('the Windows app has no .exe', detail);
    const size = zipEntries(zip).find((e) => e.name === bin).size;
    if (size < 500000) fail(`the app program in ${d.zip} is too small (${size} bytes)`, detail);
  }

  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) detail.run = 'skipped: this Linux runner has no display to open a window';
  else {
    const tried = await cmd('wrap.try', { id: r.id, ms: 30000 }, 90000);
    detail.run = tried;
    if (!tried.started) fail('the desktop app did not start on this computer', detail);
    if (tried.page && !/Lemonade stand/.test(tried.page.text || '')) fail('the desktop app does not serve the project page', detail);
  }

  if (!a.android?.zip) fail('the Android project was not made', detail);
  const az = await get(a.android.zip);
  fs.writeFileSync(path.join(dir, a.android.zip), az);
  const an = zipEntries(az).map((e) => e.name);
  const f = (end) => an.find((n) => n.endsWith(end));
  for (const want of ['package.json', 'capacitor.config.json', 'www/index.html', '.github/workflows/build-app.yml']) if (!f(want)) fail(`the Android project has no ${want}`, { ...detail, an });
  const pkg = JSON.parse(zipRead(az, f('package.json')).toString('utf8'));
  if (!pkg.dependencies?.['@capacitor/android']) fail('the Android project does not use Capacitor', detail);
  const cap = JSON.parse(zipRead(az, f('capacitor.config.json')).toString('utf8'));
  if (cap.webDir !== 'www' || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(cap.appId)) fail('the Capacitor settings are wrong', { ...detail, cap });
  const wf = zipRead(az, f('.github/workflows/build-app.yml')).toString('utf8');
  if (!/assembleDebug/.test(wf) || !/upload-artifact/.test(wf)) fail('the GitHub workflow does not build and keep the APK', detail);
  detail.android = { appId: cap.appId, capacitor: pkg.dependencies['@capacitor/android'], files: an.length };
  log(`absurd-siteapp: ${a.desktop.length} desktop apps and an Android project in ${Math.round(detail.ms / 1000)} s, run: ${detail.run?.started ?? detail.run}`);
  return { ok: true, detail };
}
