// Site to app: anything made in Dev mode (a folder with an index.html, or its built dist/ build/ out/ public/)
// becomes a desktop app and an Android app project in one click.
//   Desktop (made here, no tools needed): the same small runtime the app itself uses (Neutralinojs, MIT, pinned by
//     SHA-256 in desktop/platform.js; bundled in the package for this computer, downloaded once for the others)
//     shows the site in the system web view. One folder per computer (Windows, macOS, Linux) with a start file,
//     zipped. On a Mac the runtime is signed on the spot; a Mac app made on Windows or Linux carries the unsigned
//     Intel runtime, which macOS opens after one "Open anyway" (Apple Silicon through Rosetta).
//   Android: a ready Capacitor project (the web view shell the HiveDesk Android app is made with) with a GitHub
//     Actions workflow that builds the APK on GitHub's machines, because building an APK needs the Android SDK and
//     Java. With the GitHub command line (gh) signed in, "Build on GitHub" creates a private repository, pushes
//     the project and GitHub builds the APK; without it the window explains the two steps. When the Android SDK,
//     Java and Node are on this computer, the project can also be built here (wrap.android.local).
// Item: <home>/absurd/apps/<ap_id>/ (item.json, site/, desktop-<key>/<slug>/, android/, <slug>-<os>.zip, <slug>-android.zip).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { AbsurdError, str } from './common.js';
import { zip } from '../files/zip.js';
import { ensureRuntime, adhocSign } from '../../desktop/runtime.js';
import { platformKey, TARGETS } from '../../desktop/platform.js';
import { hasProgram } from '../control/screen.js';

export const CAPACITOR = '8.7.1';
const SKIP = new Set(['node_modules', '.git', '.hivedesk', '.cache', '.next', '.svelte-kit', '.vercel']);
const MAX_BYTES = 200 * 1024 * 1024;

export const slugOf = (s) => String(s || 'app').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app';
export const appIdOf = (slug) => `app.local.${slug.replace(/-/g, '').replace(/^(\d)/, 'a$1').slice(0, 30) || 'site'}`;

/** The folder with the site to ship: the built output when there is one, else the folder itself. */
export function siteRoot(folder) {
  for (const sub of ['dist', 'build', 'out', 'public', 'www', '.']) {
    const dir = path.resolve(folder, sub);
    if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
  }
  return null;
}

/** Copies the site (no node_modules, no hidden folders), at most MAX_BYTES. */
export function copySite(from, to) {
  let bytes = 0, files = 0;
  const walk = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      if (SKIP.has(e.name) || (e.name.startsWith('.') && e.name !== '.well-known')) continue;
      const s = path.join(src, e.name), d = path.join(dst, e.name);
      if (e.isDirectory()) walk(s, d);
      else if (e.isFile()) {
        bytes += fs.statSync(s).size;
        if (bytes > MAX_BYTES) throw new AbsurdError('too_large', 'the site is larger than 200 MB');
        fs.copyFileSync(s, d);
        files++;
      }
    }
  };
  walk(from, to);
  return { bytes, files };
}

/** Every file under dir as zip entries under prefix. */
function entries(dir, prefix, out = [], mode = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) entries(p, `${prefix}${e.name}/`, out, mode);
    else out.push({ name: `${prefix}${e.name}`, data: new Uint8Array(fs.readFileSync(p)) });
  }
  return out;
}

export function neutralinoConfig({ title, slug, version = '1.0.0' }) {
  return {
    applicationId: appIdOf(slug), version, defaultMode: 'window', port: 0,
    documentRoot: '/resources/', url: '/', enableServer: true, enableNativeAPI: false,
    tokenSecurity: 'one-time', logging: { enabled: false, writeToLogFile: false },
    modes: { window: { title, width: 1100, height: 760, minWidth: 360, minHeight: 480, center: true, resizable: true, exitProcessOnClose: true, enableInspector: false } },
    cli: { binaryName: slug, resourcesPath: '/resources/' }
  };
}

const LAUNCH = {
  windows: (slug) => ({ name: `${slug}.cmd`, text: `@echo off\r\nstart "" "%~dp0${slug}.exe" --load-dir-res --path="%~dp0."\r\n` }),
  linux: (slug) => ({ name: slug, text: `#!/bin/sh\nHERE="$(cd "$(dirname "$0")" && pwd)"\nexec "$HERE/${slug}-bin" --load-dir-res --path="$HERE" "$@"\n`, mode: 0o755 }),
  macos: (slug) => ({ name: 'start.command', text: `#!/bin/sh\nHERE="$(cd "$(dirname "$0")" && pwd)"\nexec "$HERE/${slug}.app/Contents/MacOS/${slug}"\n`, mode: 0o755 })
};

/** The workflow that builds the APK on GitHub's machines. */
export function androidWorkflow() {
  return `name: Build the Android app
on:
  push:
  workflow_dispatch:
jobs:
  apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: 21
      - run: npm install
      - run: npx cap add android
      - run: npx cap sync android
      - run: chmod +x android/gradlew && cd android && ./gradlew --no-daemon assembleDebug
      - uses: actions/upload-artifact@v4
        with:
          name: android-app
          path: android/app/build/outputs/apk/debug/*.apk
`;
}

/**
 * @param {{ store: any, home: string, ensure?: typeof ensureRuntime, sign?: typeof adhocSign, platform?: string, arch?: string,
 *   exec?: (cmd: string, args: string[], opts?: object) => Promise<{ code: number, stdout: string, stderr: string }>, has?: (name: string) => boolean, live?: Function }} o
 */
export function createSiteApps(o) {
  const live = o.live || (() => {});
  const ensure = o.ensure || ensureRuntime;
  const sign = o.sign || adhocSign;
  const has = o.has || ((n) => hasProgram(n));
  const exec = o.exec || ((cmd, args, opts = {}) => new Promise((resolve) => {
    let stdout = '', stderr = '';
    let p;
    try { p = spawn(cmd, args, { ...opts, windowsHide: true }); } catch (err) { resolve({ code: -1, stdout, stderr: String(err.message) }); return; }
    p.stdout?.on('data', (d) => { stdout += d; if (stdout.length > 200000) stdout = stdout.slice(-100000); opts.onLine?.(String(d)); });
    p.stderr?.on('data', (d) => { stderr += d; if (stderr.length > 200000) stderr = stderr.slice(-100000); opts.onLine?.(String(d)); });
    p.on('error', (err) => resolve({ code: -1, stdout, stderr: String(err.message) }));
    p.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  }));
  const hereKey = platformKey(o.platform, o.arch);

  async function desktop(item, site, key) {
    const t = TARGETS[key];
    if (!t) throw new AbsurdError('unsupported', `no desktop runtime for ${key}`);
    // The runtime for this computer comes from the package; the others are cached in their own folder each.
    const rt = await ensure({ home: key === hereKey ? o.home : path.join(o.home, 'absurd', 'runtimes', key), key, ...(key === hereKey ? {} : { bundledDir: path.join(o.home, 'absurd', 'runtimes', key, 'none') }), onProgress: (got, total) => live('wrap.progress', { id: item.id, phase: 'runtime', key, got, total }) });
    const slug = item.slug;
    const base = o.store.file(item.id, `desktop-${key}`);
    fs.rmSync(base, { recursive: true, force: true });
    const dir = path.join(base, slug);
    const cfg = neutralinoConfig({ title: item.title, slug });
    let appDir = dir, binPath;
    if (t.os === 'macos') {
      appDir = path.join(dir, `${slug}.app`, 'Contents', 'Resources');
      fs.mkdirSync(path.join(dir, `${slug}.app`, 'Contents', 'MacOS'), { recursive: true });
      binPath = path.join(appDir, `${slug}-bin`);
      fs.writeFileSync(path.join(dir, `${slug}.app`, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleName</key><string>${item.title.replace(/[<&]/g, '')}</string><key>CFBundleIdentifier</key><string>${cfg.applicationId}</string><key>CFBundleExecutable</key><string>${slug}</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1.0.0</string></dict></plist>\n`);
      const mac = path.join(dir, `${slug}.app`, 'Contents', 'MacOS', slug);
      fs.writeFileSync(mac, `#!/bin/sh\nHERE="$(cd "$(dirname "$0")/../Resources" && pwd)"\nexec "$HERE/${slug}-bin" --load-dir-res --path="$HERE"\n`, { mode: 0o755 });
    } else binPath = path.join(dir, t.os === 'windows' ? `${slug}.exe` : `${slug}-bin`);
    fs.mkdirSync(appDir, { recursive: true });
    fs.copyFileSync(rt.path, binPath);
    try { fs.chmodSync(binPath, 0o755); } catch { /* Windows */ }
    const signed = t.os === 'macos' ? sign(binPath, { platform: o.platform }) && (o.platform || process.platform) === 'darwin' : null;
    fs.writeFileSync(path.join(appDir, 'neutralino.config.json'), JSON.stringify(cfg, null, 2));
    fs.cpSync(site, path.join(appDir, 'resources'), { recursive: true });
    const l = LAUNCH[t.os](slug);
    fs.writeFileSync(path.join(dir, l.name), l.text, l.mode ? { mode: l.mode } : undefined);
    const zipName = `${slug}-${t.os}.zip`;
    fs.writeFileSync(o.store.file(item.id, zipName), zip(entries(base, '')));
    return { key, os: t.os, folder: dir, launcher: path.join(dir, l.name), binary: binPath, appDir, zip: zipName, runtime: rt.source, signed };
  }

  function android(item, site) {
    const dir = o.store.file(item.id, 'android');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
    fs.cpSync(site, path.join(dir, 'www'), { recursive: true });
    const appId = appIdOf(item.slug);
    fs.writeFileSync(path.join(dir, 'capacitor.config.json'), JSON.stringify({ appId, appName: item.title, webDir: 'www', android: { allowMixedContent: false } }, null, 2));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: item.slug, version: '1.0.0', private: true, dependencies: { '@capacitor/android': CAPACITOR, '@capacitor/core': CAPACITOR }, devDependencies: { '@capacitor/cli': CAPACITOR } }, null, 2));
    fs.writeFileSync(path.join(dir, '.github', 'workflows', 'build-app.yml'), androidWorkflow());
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\nandroid/\n');
    fs.writeFileSync(path.join(dir, 'README.md'), `# ${item.title}\n\nThe Android app of this site. Push this folder to a GitHub repository: GitHub builds the APK (Actions tab, "Build the Android app", the android-app download).\n\nOn a computer with the Android SDK, Java 21 and Node 22: npm install, npx cap add android, then android/gradlew assembleDebug.\n`);
    const zipName = `${item.slug}-android.zip`;
    fs.writeFileSync(o.store.file(item.id, zipName), zip(entries(dir, `${item.slug}-android/`)));
    return { folder: dir, appId, zip: zipName };
  }

  async function make({ folder, name, targets } = {}) {
    const f = str(folder, 2000);
    if (!f || !fs.existsSync(f) || !fs.statSync(f).isDirectory()) throw new AbsurdError('bad_request', 'pick the folder of your site');
    const root = siteRoot(f);
    if (!root) {
      const pkg = fs.existsSync(path.join(f, 'package.json'));
      throw new AbsurdError('bad_request', pkg ? 'build the site first: no index.html in the folder or in dist, build or out' : 'the folder has no index.html');
    }
    const title = str(name, 80).trim() || path.basename(path.resolve(f));
    const item = o.store.create({ folder: path.resolve(f), title, slug: slugOf(title), state: 'making' });
    try {
      const site = o.store.file(item.id, 'site');
      item.site = copySite(root, site);
      const want = Array.isArray(targets) && targets.length ? targets : ['here', 'android'];
      const keys = new Set();
      for (const t of want) {
        if (t === 'here' && hereKey) keys.add(hereKey);
        else if (t === 'windows') keys.add('win-x64');
        // made on a Mac: that Mac's own runtime, signed; made elsewhere: the Intel build, which an unsigned app can
        // still run (Apple Silicon runs it through Rosetta after one "Open anyway")
        else if (t === 'macos') keys.add(hereKey?.startsWith('mac-') ? hereKey : 'mac-x64');
        else if (t === 'linux') keys.add('linux-x64');
      }
      item.desktop = [];
      for (const k of keys) {
        live('wrap.progress', { id: item.id, phase: 'desktop', key: k });
        try { item.desktop.push(await desktop(item, site, k)); } catch (err) { item.desktop.push({ key: k, error: err.code || 'failed', message: String(err.message || err).slice(0, 200) }); }
      }
      if (want.includes('android')) { live('wrap.progress', { id: item.id, phase: 'android' }); item.android = android(item, site); }
      item.tools = { gh: has('gh'), git: has('git'), androidSdk: !!(process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT), java: has('java'), npx: has('npx') };
      item.state = 'done';
      o.store.save(item);
      return { id: item.id, app: item };
    } catch (err) {
      item.state = 'failed'; item.error = String(err.message || err).slice(0, 300); o.store.save(item);
      throw err;
    }
  }

  /** Starts the desktop app for this computer and checks the runtime came up (it writes its auth file). */
  async function tryDesktop({ id, ms = 15000 } = {}) {
    const item = o.store.must(id, 'app');
    const d = (item.desktop || []).find((x) => x.key === hereKey && !x.error);
    if (!d) throw new AbsurdError('not_found', 'no desktop app for this computer');
    const tmp = path.join(d.appDir, '.tmp');
    fs.rmSync(tmp, { recursive: true, force: true });
    const child = spawn(d.binary, ['--load-dir-res', `--path=${d.appDir}`, '--export-auth-info'], { cwd: d.appDir, stdio: 'ignore', windowsHide: false });
    let exited = null;
    child.on('exit', (code) => { exited = code; });
    child.on('error', () => { exited = -1; });
    const t0 = Date.now();
    let info = null;
    while (!info && exited === null && Date.now() - t0 < ms) {
      await new Promise((r) => setTimeout(r, 200));
      try { info = JSON.parse(fs.readFileSync(path.join(tmp, 'auth_info.json'), 'utf8')); } catch { info = null; }
    }
    let page = null;
    if (info?.nlPort) {
      try { const r = await fetch(`http://127.0.0.1:${info.nlPort}/`); page = { status: r.status, text: (await r.text()).slice(0, 2000) }; } catch { page = null; }
    }
    try { child.kill(); } catch { /* gone */ }
    fs.rmSync(tmp, { recursive: true, force: true });
    return { started: !!info, exited, port: info?.nlPort || null, page };
  }

  /** Creates a private GitHub repository with the Android project and pushes it (GitHub then builds the APK). */
  async function github({ id, repo } = {}) {
    const item = o.store.must(id, 'app');
    if (!item.android) throw new AbsurdError('bad_request', 'make the Android project first');
    if (!has('gh') || !has('git')) throw new AbsurdError('needs_install', 'the GitHub command line (gh) and git are needed', { what: 'gh' });
    const auth = await exec('gh', ['auth', 'status']);
    if (auth.code !== 0) throw new AbsurdError('not_allowed', 'sign in to GitHub first: gh auth login');
    const dir = item.android.folder;
    const name = slugOf(repo || `${item.slug}-app`);
    for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=HiveDesk', '-c', 'user.email=app@localhost', 'commit', '-q', '-m', 'Android app of the site']]) {
      const r = await exec('git', args, { cwd: dir });
      if (r.code !== 0 && !/nothing to commit/.test(r.stdout + r.stderr)) throw new AbsurdError('unavailable', `git ${args[0]} failed: ${(r.stderr || r.stdout).slice(0, 200)}`);
    }
    const r = await exec('gh', ['repo', 'create', name, '--private', '--source', dir, '--push'], { cwd: dir });
    if (r.code !== 0) throw new AbsurdError('unavailable', (r.stderr || r.stdout).slice(0, 300));
    const url = (/(https:\/\/github\.com\/[^\s]+)/.exec(r.stdout + r.stderr) || [])[1] || null;
    item.github = { repo: name, url, actions: url ? `${url.replace(/\.git$/, '')}/actions` : null, at: Date.now() };
    o.store.save(item);
    return item.github;
  }

  /** Builds the APK here when the Android SDK, Java and Node are installed (long; live log lines). */
  async function androidLocal({ id } = {}) {
    const item = o.store.must(id, 'app');
    if (!item.android) throw new AbsurdError('bad_request', 'make the Android project first');
    if (!(process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT) || !has('java') || !has('npx')) throw new AbsurdError('needs_install', 'building here needs the Android SDK, Java 21 and Node', { what: 'android_sdk' });
    const dir = item.android.folder;
    const onLine = (text) => live('wrap.log', { id, text: text.slice(-400) });
    const win = process.platform === 'win32';
    for (const [cmd, args, cwd] of [[win ? 'npm.cmd' : 'npm', ['install'], dir], [win ? 'npx.cmd' : 'npx', ['cap', 'add', 'android'], dir], [win ? 'npx.cmd' : 'npx', ['cap', 'sync', 'android'], dir], [path.join(dir, 'android', win ? 'gradlew.bat' : 'gradlew'), ['--no-daemon', 'assembleDebug'], path.join(dir, 'android')]]) {
      const r = await exec(cmd, args, { cwd, onLine });
      if (r.code !== 0) throw new AbsurdError('unavailable', `${path.basename(cmd)} ${args.join(' ')} failed`);
    }
    const apkDir = path.join(dir, 'android', 'app', 'build', 'outputs', 'apk', 'debug');
    const apk = fs.existsSync(apkDir) ? fs.readdirSync(apkDir).find((f) => f.endsWith('.apk')) : null;
    if (!apk) throw new AbsurdError('unavailable', 'the build ended without an APK');
    fs.copyFileSync(path.join(apkDir, apk), o.store.file(id, `${item.slug}.apk`));
    item.apk = `${item.slug}.apk`;
    o.store.save(item);
    return { apk: item.apk };
  }

  return { make, tryDesktop, github, androidLocal, hereKey };
}
