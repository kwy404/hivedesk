// Smoke stage "ownerlibs": projects that really use the owner's own libraries (github.com/kwy404, MIT, on npm),
// written by the PACKAGED app (stacks.starter, src/stacks/starters.js) and run here:
//   1. stacks.starters lists the starters with the pinned versions the stacks offer;
//   2. Monsoon + Voodoo.js page: the copies come from the app (offline, pinned 0.2.1 and 1.1.1); in Chrome the page
//      is styled by Monsoon (the button's computed style is not a plain button's) and Voodoo renders the list and
//      the counter and reacts to a click;
//   3. envyak + edgegoat service: npm install (the two packages from the registry, bounded), npm test (edgegoat's
//      edge case numbers against the price code), npm start --once with the settings, and without the API key it
//      stops with envyak's one report that never prints the secret.
// The npm part is skipped (with the reason) only when this runner cannot reach the npm registry.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tools, openPage } from '../lib/stage.mjs';

const sh = (cmd, cwd, env = {}, timeout = 240000) => {
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8', timeout, env: { ...process.env, npm_config_update_notifier: 'false', ...env }, windowsHide: true });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, timedOut: r.error?.code === 'ETIMEDOUT' };
};

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const detail = { os: `${process.platform}-${process.arch}` };
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-ownerlibs-')));
  const pageDir = path.join(base, 'page');
  const svcDir = path.join(base, 'service');
  fs.mkdirSync(pageDir);
  fs.mkdirSync(svcDir);
  let tab = null;
  try {
    /* 1 */
    const list = (await cmd('stacks.starters', {})).starters || [];
    detail.starters = list.map((s) => `${s.id}: ${Object.entries(s.versions).map(([k, v]) => `${k}@${v}`).join(', ')}`);
    const page = list.find((s) => s.id === 'static-page');
    const svc = list.find((s) => s.id === 'node-service');
    if (page?.versions?.monsooncss !== '0.2.1' || page?.versions?.voodoojs !== '1.1.1' || !svc?.versions?.envyak || !svc?.versions?.edgegoat) fail('the starters do not list the owner libraries with their pinned versions', detail.starters);

    /* 2 */
    const wp = await cmd('stacks.starter', { id: 'static-page', root: pageDir, title: 'Cafe da Ana' });
    detail.page = { written: wp.written };
    for (const f of ['index.html', 'vendor/monsoon-0.2.1.min.css', 'vendor/voodoo-1.1.1.full.min.js']) if (!fs.existsSync(path.join(pageDir, f))) fail(`the page starter did not write ${f}`, wp);
    const { page: appPage, why } = await openPage(ctx);
    if (appPage) {
      tab = await appPage.context().newPage();
      await tab.goto(pathToFileURL(path.join(pageDir, 'index.html')).href, { waitUntil: 'load' });
      await tab.waitForFunction(() => document.querySelector('#count')?.textContent === 'Pedidos: 0', null, { timeout: 15000 });
      const look = await tab.evaluate(() => {
        const b = document.querySelector('#add');
        const plain = document.createElement('button');
        document.body.appendChild(plain);
        const a = getComputedStyle(b);
        const p = getComputedStyle(plain);
        const out = { bg: a.backgroundColor, plainBg: p.backgroundColor, radius: a.borderRadius, padding: a.padding, plainPadding: p.padding, items: [...document.querySelectorAll('#order li')].map((l) => l.textContent.trim()), font: getComputedStyle(document.body).fontFamily };
        plain.remove();
        return out;
      });
      await tab.click('#add');
      await tab.waitForFunction(() => document.querySelector('#count')?.textContent === 'Pedidos: 1', null, { timeout: 5000 }).catch(() => {});
      look.afterClick = await tab.evaluate(() => document.querySelector('#count')?.textContent);
      detail.page.browser = look;
      if (look.bg === look.plainBg || /rgba\(0, 0, 0, 0\)/.test(look.bg) || look.padding === look.plainPadding) fail('Monsoon did not style the page (the button looks like a plain button)', look);
      if (look.items.join(',') !== 'Cafe,Pao de queijo,Bolo') fail('Voodoo.js did not render the list', look);
      if (look.afterClick !== 'Pedidos: 1') fail('Voodoo.js did not react to the click', look);
    } else detail.page.browser = { notChecked: why };

    /* 3 */
    const ws = await cmd('stacks.starter', { id: 'node-service', root: svcDir, title: 'Cafe da Ana' });
    detail.service = { written: ws.written.length };
    const ping = sh('npm ping', svcDir, {}, 30000);
    if (ping.code !== 0) {
      detail.service.skipped = `the npm registry is not reachable from this runner: ${ping.out.trim().split('\n').pop()}`;
    } else {
      const t0 = Date.now();
      const inst = sh('npm install --no-audit --no-fund', svcDir);
      detail.service.install = { code: inst.code, seconds: Math.round((Date.now() - t0) / 1000) };
      if (inst.code !== 0) fail('npm install of envyak and edgegoat failed', { ...detail.service, out: inst.out.slice(-800) });
      const test = sh('npm test', svcDir, {}, 120000);
      const passed = /# pass (\d+)/.exec(test.out)?.[1];
      const failed = /# fail (\d+)/.exec(test.out)?.[1];
      detail.service.test = { code: test.code, pass: Number(passed), fail: Number(failed) };
      if (test.code !== 0 || !(Number(passed) >= 20) || Number(failed) !== 0) fail('the service tests with edgegoat did not pass', { ...detail.service, out: test.out.slice(-1200) });
      const run = sh('node src/index.js --once', svcDir, { API_KEY: 'smoke-secret-123', SHOP_NAME: 'Cafe da Ana', PORT: '4321' }, 30000);
      let json = null;
      try { json = JSON.parse(run.out.trim().split('\n').pop()); } catch { json = null; }
      detail.service.start = { code: run.code, shop: json?.shop, first: json?.menu?.[0]?.price };
      if (run.code !== 0 || json?.shop !== 'Cafe da Ana' || json?.menu?.[0]?.price !== 'R$ 6,50') fail('the service did not start with its envyak settings', { ...detail.service, out: run.out.slice(-600) });
      const bad = sh('node src/index.js --once', svcDir, { API_KEY: 'tiny', PORT: 'abc' }, 30000);
      detail.service.badEnv = { code: bad.code, report: bad.out.trim().split('\n')[0], leaked: bad.out.includes('tiny') };
      if (bad.code === 0 || !/2 environment variables are missing or invalid/.test(bad.out) || bad.out.includes('tiny')) fail('a bad setting did not stop the service with one report that hides the secret', { ...detail.service, out: bad.out.slice(-600) });
    }
    ctx.log(`ownerlibs: page ${detail.page.browser?.notChecked ? 'files only' : `styled by Monsoon (${detail.page.browser.bg}) and rendered by Voodoo`}, service ${detail.service.skipped ? 'skipped' : `npm test ${detail.service.test.pass} passed, start ok, bad settings refused`}`);
    return { ok: true, detail };
  } finally {
    await tab?.close().catch(() => {});
    fs.rmSync(base, { recursive: true, force: true });
  }
}
