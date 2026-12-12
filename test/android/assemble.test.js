// The APK's web folder (android/www) is assembled from the repository at build time. These tests build it
// in a temporary folder and follow every module and stylesheet import from the entry page, so a file the
// app needs but the build does not copy fails here and not on a phone.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assemble } from '../../android/scripts/assemble.mjs';

let www;
let result;

beforeAll(() => {
  www = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-www-'));
  result = assemble({ www, vendor: false, log: () => {} });
});
afterAll(() => fs.rmSync(www, { recursive: true, force: true }));

const STATIC = /(?:^|[\s;])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const CSS_IMPORT = /@import\s+(?:url\()?\s*["']([^"']+)["']/g;

/** Follows imports from the entry files; returns the list of [from, spec] that do not resolve. */
function missingImports(entries) {
  const seen = new Set();
  const missing = [];
  const queue = [...entries];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '');
    const re = file.endsWith('.css') ? CSS_IMPORT : STATIC;
    for (const m of text.matchAll(re)) {
      const spec = m[1] || m[2] || m[3];
      if (!spec || /^(node:|https?:|data:)/.test(spec)) continue;
      if (!spec.startsWith('.') && !spec.startsWith('/')) { missing.push([path.relative(www, file), spec]); continue; }
      const target = spec.startsWith('/') ? path.join(www, spec) : path.resolve(path.dirname(file), spec);
      if (spec === './vendor/capacitor-core.js') continue; // copied from android/node_modules in CI
      if (!fs.existsSync(target)) missing.push([path.relative(www, file), spec]);
      else queue.push(target);
    }
  }
  return { missing, seen };
}

describe('android assemble (android/www)', () => {
  it('puts the entry page at the root and writes build.json with the repository version', () => {
    expect(fs.existsSync(path.join(www, 'index.html'))).toBe(true);
    const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    expect(result.version).toBe(pkg.version);
    expect(JSON.parse(fs.readFileSync(path.join(www, 'android', 'build.json'), 'utf8')).version).toBe(pkg.version);
  });

  it('every module and stylesheet the app loads is in the build', () => {
    const html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g)].map((m) => path.join(www, m[1]));
    expect(refs.length).toBeGreaterThanOrEqual(2);
    // The file generators are imported by a computed path (files.js), so they are entries too.
    const { missing, seen } = missingImports([...refs, path.join(www, 'src', 'files', 'index.js')].filter((f) => fs.existsSync(f)));
    expect(missing).toEqual([]);
    const rel = [...seen].map((f) => path.relative(www, f).split(path.sep).join('/'));
    expect(rel).toContain('chat/chat.css');
    expect(rel).toContain('css/tokens.css');
    expect(rel).toContain('src/chat/prompts.js');
  });

  it('the app stylesheet is not empty and styles the phone parts', () => {
    const css = fs.readFileSync(path.join(www, 'android', 'app.css'), 'utf8');
    for (const cls of ['.ad-sheet', '.vm-orb', '.ed-stage', '.ad-file', 'safe-t']) expect(css).toContain(cls);
  });

  it('merges the android strings into every locale', () => {
    const en = JSON.parse(fs.readFileSync(path.join(www, 'i18n', 'en.json'), 'utf8'));
    const pt = JSON.parse(fs.readFileSync(path.join(www, 'i18n', 'pt-BR.json'), 'utf8'));
    expect(en['android.settings.title']).toBeTruthy();
    expect(pt['android.settings.title']).toBeTruthy();
    expect(pt['android.settings.title']).not.toBe(en['android.settings.title']);
  });
});
