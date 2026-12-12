// Site to app: the built folder is found, the site is copied without node_modules, a desktop app folder per
// computer has the runtime, its config, the site and a start file, the Android project has Capacitor and the
// GitHub workflow, and "Build on GitHub" needs gh signed in.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSiteApps, siteRoot, slugOf, appIdOf, neutralinoConfig, androidWorkflow, CAPACITOR } from '../../src/absurd/siteapp.js';
import { itemStore } from '../../src/absurd/common.js';
import { zipEntries } from '../smoke/lib/validate.mjs';

const homes = [];
afterEach(() => { while (homes.length) fs.rmSync(homes.pop(), { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-ap-')); homes.push(d); return d; };

function site() {
  const d = tmp();
  fs.mkdirSync(path.join(d, 'dist', 'img'), { recursive: true });
  fs.mkdirSync(path.join(d, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(d, 'package.json'), '{}');
  fs.writeFileSync(path.join(d, 'index.html'), '<p>source</p>');
  fs.writeFileSync(path.join(d, 'dist', 'index.html'), '<h1>Pizza Bella</h1>');
  fs.writeFileSync(path.join(d, 'dist', 'img', 'logo.png'), 'png');
  fs.writeFileSync(path.join(d, 'node_modules', 'x', 'a.js'), 'x');
  return d;
}

describe('site to app', () => {
  it('names and finds things', () => {
    expect(slugOf('Pizza Bella São Paulo!')).toBe('pizza-bella-sao-paulo');
    expect(appIdOf('9-lives')).toBe('app.local.a9lives');
    const d = site();
    expect(siteRoot(d)).toBe(path.join(d, 'dist'));
    expect(neutralinoConfig({ title: 'X', slug: 'x' })).toMatchObject({ documentRoot: '/resources/', url: '/', enableNativeAPI: false, cli: { binaryName: 'x' } });
    expect(androidWorkflow()).toContain('assembleDebug');
  });

  it('makes desktop apps for three computers and the Android project', async () => {
    const home = tmp();
    const bin = path.join(home, 'fake-runtime');
    fs.writeFileSync(bin, 'BIN');
    const asked = [];
    const apps = createSiteApps({ store: itemStore(home, 'apps', 'ap'), home, platform: 'linux', arch: 'x64', ensure: async (o) => { asked.push(o.key); return { path: bin, source: o.key === 'linux-x64' ? 'bundled' : 'download' }; }, sign: () => true, has: () => false });
    const r = await apps.make({ folder: site(), name: 'Pizza Bella', targets: ['here', 'windows', 'macos', 'android'] });
    const a = r.app;
    expect(asked).toEqual(['linux-x64', 'win-x64', 'mac-x64']);
    expect(a.site.files).toBe(2);
    const linux = a.desktop.find((d) => d.os === 'linux');
    expect(fs.readFileSync(path.join(linux.appDir, 'resources', 'index.html'), 'utf8')).toContain('Pizza Bella');
    expect(fs.existsSync(path.join(linux.appDir, 'resources', 'node_modules'))).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(linux.appDir, 'neutralino.config.json'), 'utf8')).modes.window.title).toBe('Pizza Bella');
    expect(fs.readFileSync(linux.launcher, 'utf8')).toContain('--load-dir-res');
    const win = a.desktop.find((d) => d.os === 'windows');
    expect(path.basename(win.binary)).toBe('pizza-bella.exe');
    expect(path.basename(win.launcher)).toBe('pizza-bella.cmd');
    const mac = a.desktop.find((d) => d.os === 'macos');
    expect(mac.binary).toContain(path.join('pizza-bella.app', 'Contents', 'Resources'));
    expect(mac.signed).toBe(false);
    const names = zipEntries(fs.readFileSync(path.join(home, 'absurd', 'apps', r.id, 'pizza-bella-windows.zip'))).map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(['pizza-bella/pizza-bella.exe', 'pizza-bella/neutralino.config.json', 'pizza-bella/resources/index.html', 'pizza-bella/pizza-bella.cmd']));
    const andr = zipEntries(fs.readFileSync(path.join(home, 'absurd', 'apps', r.id, 'pizza-bella-android.zip'))).map((e) => e.name);
    expect(andr).toEqual(expect.arrayContaining(['pizza-bella-android/capacitor.config.json', 'pizza-bella-android/package.json', 'pizza-bella-android/.github/workflows/build-app.yml', 'pizza-bella-android/www/index.html']));
    const pkg = JSON.parse(fs.readFileSync(path.join(a.android.folder, 'package.json'), 'utf8'));
    expect(pkg.dependencies['@capacitor/android']).toBe(CAPACITOR);
    await expect(apps.github({ id: r.id })).rejects.toMatchObject({ code: 'needs_install' });
    await expect(apps.androidLocal({ id: r.id })).rejects.toMatchObject({ code: 'needs_install' });
  });

  it('pushes to GitHub with gh when signed in', async () => {
    const home = tmp();
    const bin = path.join(home, 'rt');
    fs.writeFileSync(bin, 'B');
    const cmds = [];
    const apps = createSiteApps({ store: itemStore(home, 'apps', 'ap'), home, platform: 'linux', arch: 'x64', ensure: async () => ({ path: bin, source: 'bundled' }), has: () => true,
      exec: async (cmd, args) => { cmds.push([cmd, ...args].join(' ')); return { code: 0, stdout: cmd === 'gh' && args[0] === 'repo' ? 'https://github.com/ana/pizza-bella-app\n' : '', stderr: '' }; } });
    const r = await apps.make({ folder: site(), name: 'Pizza Bella', targets: ['android'] });
    const g = await apps.github({ id: r.id });
    expect(g).toMatchObject({ repo: 'pizza-bella-app', url: 'https://github.com/ana/pizza-bella-app', actions: 'https://github.com/ana/pizza-bella-app/actions' });
    expect(cmds.find((c) => c.startsWith('gh repo create'))).toContain('--private');
  });

  it('refuses a folder without a site', async () => {
    const home = tmp();
    const empty = tmp();
    fs.writeFileSync(path.join(empty, 'package.json'), '{}');
    const apps = createSiteApps({ store: itemStore(home, 'apps', 'ap'), home });
    await expect(apps.make({ folder: empty })).rejects.toThrow(/build the site first/);
    await expect(apps.make({ folder: '/nope/nothing' })).rejects.toMatchObject({ code: 'bad_request' });
  });
});
