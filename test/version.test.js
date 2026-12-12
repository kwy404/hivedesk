// One version everywhere: the "version" of package.json. The engine sends it in the hello frame and
// /api/health (the About dialog, the top bar and Settings show that), the CLI and the desktop entry print
// it for --version, the Android build reads it (assemble writes android/build.json, gradle reads
// package.json for versionName and versionCode), and no code shows a made up or stale number.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { startHive } from '../src/index.js';
import { VERSION } from '../src/version.js';
import { connect } from '../src/ws.js';
import { createFakeBrain } from '../src/brain/fake.js';
import { target } from '../desktop/platform.js';
import { runtimeConfig } from '../desktop/native.js';
import { widgetConfig } from '../desktop/widget.js';
import { assemble } from '../android/scripts/assemble.mjs';
import { tmpDir, waitFor, frames } from './helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
// Pinned third party versions, not hivedesk's.
const THIRD_PARTY = new Set(['desktop/platform.js: 5.6.0']); // the Neutralino runtime
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** Version-looking string literals in code (comments removed). */
function versionLiterals(src) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  return [...code.matchAll(/(['"`])v?(\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?)\1/g)].map((m) => m[2]);
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/^(vendor|vs|node_modules|screenshots|www|native)$/.test(e.name)) walk(p, out); } else if (/\.(js|mjs|html)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('one version: package.json', () => {
  it('package.json has a semantic version and src/version.js reads it', () => {
    expect(PKG).toMatch(/^\d+\.\d+\.\d+(-[a-z]+\.\d+)?$/);
    expect(VERSION).toBe(PKG);
  });

  it('a started engine sends it in the hello frame and in /api/health', async () => {
    const app = await startHive({ dir: tmpDir(), home: tmpDir(), brain: createFakeBrain({ respond: () => 'x' }) });
    try {
      const { port, token } = app.server;
      const c = await connect(`ws://127.0.0.1:${port}/ws?t=${token}`, { headers: { Origin: `http://127.0.0.1:${port}` } });
      const got = frames(c);
      await waitFor(() => got[0]);
      expect(got[0]).toMatchObject({ kind: 'hello', version: PKG });
      c.close();
      const r = await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { authorization: `Bearer ${token}` } });
      expect((await r.json()).version).toBe(PKG);
    } finally { await app.close(); }
  });

  it('the CLI and the desktop entry print it for --version', () => {
    for (const entry of ['src/cli.js', 'desktop/main.js']) {
      const r = spawnSync(process.execPath, [path.join(ROOT, entry), '--version'], { encoding: 'utf8', timeout: 30000, env: { ...process.env, HIVEDESK_HOME: tmpDir() } });
      expect(r.stdout.trim(), entry).toBe(PKG);
    }
  });

  it('the desktop shell, the mini widget and the runtime download default to it', () => {
    expect(target('linux-x64').sources[0].url).toContain(`/download/v${PKG}/`);
    expect(JSON.stringify(runtimeConfig({ url: 'http://127.0.0.1:1/', state: { width: 800, height: 600 } }))).toContain(PKG);
    expect(JSON.stringify(widgetConfig({ url: 'http://127.0.0.1:1/', pos: { x: 0, y: 0 } }))).toContain(PKG);
  });

  it('the Android build carries it: build.json from assemble, versionName and versionCode from package.json', () => {
    const www = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-ver-'));
    try {
      const r = assemble({ www, vendor: false, log: () => {} });
      expect(r.version).toBe(PKG);
      expect(JSON.parse(fs.readFileSync(path.join(www, 'android', 'build.json'), 'utf8')).version).toBe(PKG);
    } finally { fs.rmSync(www, { recursive: true, force: true }); }
    const gradle = read('android/overlay/app/build.gradle');
    expect(gradle).toMatch(/JsonSlurper\(\)\.parse\(rootProject\.file\('\.\.\/\.\.\/package\.json'\)\)/);
    expect(gradle).toMatch(/versionName appVersion/);
    expect(gradle).toMatch(/versionCode appVersionCode/);
    expect(gradle).not.toMatch(/versionName\s+["']\d/);
    expect(gradle).not.toMatch(/versionCode\s+\d/);
    expect(JSON.parse(read('android/package.json')).version, 'android/package.json').toBe(PKG);
    // The app shows build.json, then the installed versionName: no number of its own.
    expect(read('android/web/app.js')).toMatch(/fetch\('\/android\/build\.json'\)/);
  });

  it('no code that shows a version carries a number of its own', () => {
    const files = [
      ...walk(path.join(ROOT, 'ui', 'js')), ...walk(path.join(ROOT, 'ui', 'chat')), ...walk(path.join(ROOT, 'ui', 'phone')),
      ...walk(path.join(ROOT, 'android', 'web')), ...walk(path.join(ROOT, 'android', 'scripts')),
      ...walk(path.join(ROOT, 'docs', 'remote', 'js')),
      ...fs.readdirSync(path.join(ROOT, 'desktop')).filter((f) => /\.(js|html)$/.test(f)).map((f) => path.join(ROOT, 'desktop', f)),
      ...walk(path.join(ROOT, 'desktop', 'update')),
      ...['src/cli.js', 'src/index.js', 'src/server.js', 'ui/index.html', 'ui/widget.html'].map((f) => path.join(ROOT, f))
    ];
    const found = [];
    for (const f of files) for (const v of versionLiterals(fs.readFileSync(f, 'utf8'))) {
      const at = `${path.relative(ROOT, f).split(path.sep).join('/')}: ${v}`;
      if (!THIRD_PARTY.has(at)) found.push(at);
    }
    expect(found).toEqual([]);
  });

  it('the About dialog shows the engine version, never a fallback number', () => {
    const about = read('ui/js/about.js');
    expect(about).toMatch(/version: ui\.version \}/);
    expect(about).not.toMatch(/ui\.version \|\|/);
  });

  it('the site never announces a version newer than package.json', () => {
    const parse = (v) => v.split(/[.-]/).slice(0, 3).map(Number);
    const newer = (a, b) => { const x = parse(a); const y = parse(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
    for (const f of ['docs/index.html', 'docs/404.html']) {
      for (const m of read(f).matchAll(/(?:softwareVersion": "|hivedesk )(\d+\.\d+\.\d+)/g)) expect(newer(m[1], PKG), `${f}: ${m[1]}`).toBe(false);
    }
  });
});
