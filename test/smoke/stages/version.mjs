// Smoke stage "version": one version everywhere, read from the PACKAGED app. The single source is the
// package.json of the package (src/version.js reads it). The stage asserts that the same string is what:
//   the engine hello      the version the UI received in the hello frame (ui.version in the page store);
//   About                 the About dialog of the app page shows it (and nothing that looks like another version);
//   the CLI               `node src/cli.js --version` of the package prints it;
//   the window            the native window config (desktop/native.js runtimeConfig: the runtime's application
//                         version and the window title "hivedesk") and the shell's About line
//                         (desktop/i18n.json "cli.desktop.about.version" filled with it);
//   the updater           the update service built the way the desktop controller builds it reports it as
//                         "current", and its status line in the shell strings carries it.
// The child script runs with the bundled Node.js inside the package, so it reads the packaged files.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tools, openPage, runChild, appFile } from '../lib/stage.mjs';

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const pkg = JSON.parse(fs.readFileSync(path.join(ctx.app, 'package.json'), 'utf8'));
  const want = pkg.version;
  const detail = { packageJson: want };
  const bad = [];
  const same = (name, got) => { detail[name] = got; if (got !== want) bad.push(`${name} says ${JSON.stringify(got)}, package.json says ${want}`); };

  /* the CLI */
  const cli = spawnSync(ctx.node, [path.join(ctx.app, 'src', 'cli.js'), '--version'], { cwd: ctx.app, encoding: 'utf8', timeout: 60000, windowsHide: true });
  same('cli', String(cli.stdout || '').trim().split('\n').pop().replace(/^hivedesk\s+/i, '').trim());

  /* the desktop side, as the controller wires it */
  const child = await runChild(ctx, {
    name: 'version-desktop',
    timeoutMs: 60000,
    code: `
      import fs from 'node:fs';
      import os from 'node:os';
      import path from 'node:path';
      const { VERSION } = await import(${JSON.stringify(appFile(ctx, 'src/version.js'))});
      const index = await import(${JSON.stringify(appFile(ctx, 'src/index.js'))});
      const { runtimeConfig } = await import(${JSON.stringify(appFile(ctx, 'desktop/native.js'))});
      const { UpdateService } = await import(${JSON.stringify(appFile(ctx, 'desktop/update/service.js'))});
      const strings = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'desktop', 'i18n.json'), 'utf8'));
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-version-'));
      const cfg = runtimeConfig({ url: 'http://127.0.0.1:1/', state: { width: 1200, height: 800 } });
      const svc = new UpdateService({ home, version: index.VERSION, install: { kind: 'npx', asset: null, stateFile: path.join(home, 'update', 'state.json') }, fetchImpl: async () => { throw new Error('offline'); } });
      const fill = (s, v) => String(s || '').replace(/\\{version\\}/g, v).replace(/\\{current\\}/g, v);
      const en = strings.en || strings[Object.keys(strings)[0]];
      const out = {
        versionJs: VERSION, indexVersion: index.VERSION,
        runtimeVersion: cfg.version, windowTitle: cfg.modes.window.title,
        updaterCurrent: svc.state().current,
        shellAbout: fill(en['cli.desktop.about.version'], index.VERSION),
        shellUpdateCurrent: fill(en['cli.desktop.update.current'], svc.state().current)
      };
      svc.stop();
      fs.rmSync(home, { recursive: true, force: true });
      console.log(JSON.stringify(out));
      process.exit(0);
    `
  });
  if (!child.json) fail(`the desktop version check did not run: ${(child.stderr || child.stdout).slice(-600)}`);
  const d = child.json;
  same('srcVersionJs', d.versionJs);
  same('engineIndex', d.indexVersion);
  same('nativeRuntimeConfig', d.runtimeVersion);
  same('updaterCurrent', d.updaterCurrent);
  detail.windowTitle = d.windowTitle;
  if (!/^hivedesk$/i.test(d.windowTitle)) bad.push(`the window title is ${JSON.stringify(d.windowTitle)}`);
  detail.shellAbout = d.shellAbout;
  if (!d.shellAbout.includes(want)) bad.push(`the shell About line is ${JSON.stringify(d.shellAbout)}`);
  detail.shellUpdateCurrent = d.shellUpdateCurrent;
  if (d.shellUpdateCurrent && !d.shellUpdateCurrent.includes(want)) bad.push(`the updater status line is ${JSON.stringify(d.shellUpdateCurrent)}`);

  /* the page: the hello frame and About */
  const { page, why } = await openPage(ctx);
  if (!page) fail(`the About check needs the app page in Chrome: ${why}`);
  const hello = await page.evaluate(async () => (await import('/js/store.js')).ui.version || null);
  same('engineHello', hello);
  const about = await page.evaluate(async () => {
    const { openAbout } = await import('/js/about.js');
    openAbout();
    await new Promise((r) => setTimeout(r, 500));
    const dlg = document.querySelector('.about-dlg') || [...document.querySelectorAll('[role=dialog]')].pop();
    const chip = dlg?.querySelector('.about-name .hchip');
    const text = (dlg?.innerText || '').replace(/\s+/g, ' ');
    return { chip: (chip?.innerText || '').trim(), versions: text.match(/\b\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?\b/g) || [] };
  });
  await page.keyboard.press('Escape').catch(() => {});
  detail.about = about;
  if (!about.chip.includes(want)) bad.push(`About shows ${JSON.stringify(about.chip)}`);
  const others = about.versions.filter((v) => v !== want);
  if (others.length) bad.push(`About also shows other versions: ${others.join(', ')}`);

  if (bad.length) fail(`${bad.length} places disagree on the version: ${bad.join(' | ')}`, detail);
  ctx.log(`${want} in package.json, CLI, engine hello, About, native window config, shell About and updater`);
  return { ok: true, detail };
}
