// The desktop packager copies the production dependencies (and only those) into the installers, and the
// APK build refuses npm imports it cannot carry.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prodPackages, keepInPackage, copyProdDeps } from '../../desktop/scripts/prod-deps.mjs';
import { bareImports } from '../../android/scripts/assemble.mjs';

const LOCK = {
  lockfileVersion: 3,
  packages: {
    '': { name: 'app', dependencies: { a: '1.0.0', '@s/b': '1.0.0' }, devDependencies: { vitest: '3' }, optionalDependencies: { pty: '1' } },
    'node_modules/a': { version: '1.0.0', dependencies: { c: '1' } },
    'node_modules/a/node_modules/c': { version: '1.0.0' },
    'node_modules/@s/b': { version: '1.0.0' },
    'node_modules/vitest': { version: '3.0.0', dev: true },
    'node_modules/tinypool': { version: '1.0.0', dev: true },
    'node_modules/pty': { version: '1.0.0', optional: true },
    'node_modules/both': { version: '1.0.0', devOptional: true },
    'node_modules/linked': { link: true, resolved: '../x' },
    'packages/x': { version: '0.0.0' }
  }
};

describe('production dependencies for the desktop package', () => {
  it('takes dependencies and their nested deps, never dev, optional or linked ones', () => {
    expect(prodPackages(LOCK)).toEqual(['node_modules/@s/b', 'node_modules/a', 'node_modules/a/node_modules/c']);
  });

  it('matches the real lock: every package.json dependency is packed and no devDependency is', () => {
    const root = path.resolve(__dirname, '..', '..');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const list = prodPackages(JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')));
    for (const name of Object.keys(pkg.dependencies || {})) expect(list).toContain(`node_modules/${name}`);
    for (const name of Object.keys(pkg.devDependencies || {})) expect(list).not.toContain(`node_modules/${name}`);
    expect(list).not.toContain('node_modules/node-pty');
  });

  it('keeps code and licenses, drops maps, types, markdown, tests and nested node_modules', () => {
    for (const keep of ['package.json', 'LICENSE', 'LICENSE.md', 'dist/index.js', 'src/core.js', 'dist/index.cjs', 'data/table.json', 'src']) expect(keepInPackage(keep), keep).toBe(true);
    for (const drop of ['README.md', 'CHANGELOG.md', 'i18n/README.pt.md', 'index.d.ts', 'dist/index.d.cts', 'dist/index.js.map', 'test/a.js', 'tests', 'src/__tests__/x.js', 'examples/demo.js', 'node_modules', 'node_modules/x/index.js', '.github/workflows/ci.yml']) {
      expect(keepInPackage(drop), drop).toBe(false);
    }
  });

  it('copies a fake tree and fails loudly when a dependency was not installed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-deps-'));
    const dest = path.join(root, 'out');
    try {
      const put = (rel, text = 'x') => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
      for (const p of ['node_modules/a', 'node_modules/a/node_modules/c', 'node_modules/@s/b', 'node_modules/vitest']) {
        put(`${p}/package.json`, '{}');
        put(`${p}/index.js`, 'export default 1;');
        put(`${p}/README.md`);
      }
      put('node_modules/a/index.d.ts');
      const r = copyProdDeps(root, dest, LOCK);
      expect(r.packages).toHaveLength(3);
      expect(fs.existsSync(path.join(dest, 'node_modules/a/index.js'))).toBe(true);
      expect(fs.existsSync(path.join(dest, 'node_modules/a/node_modules/c/index.js'))).toBe(true);
      expect(fs.existsSync(path.join(dest, 'node_modules/@s/b/package.json'))).toBe(true);
      expect(fs.existsSync(path.join(dest, 'node_modules/vitest'))).toBe(false);
      expect(fs.existsSync(path.join(dest, 'node_modules/a/README.md'))).toBe(false);
      expect(fs.existsSync(path.join(dest, 'node_modules/a/index.d.ts'))).toBe(false);
      fs.rmSync(path.join(root, 'node_modules/@s'), { recursive: true });
      expect(() => copyProdDeps(root, path.join(root, 'out2'), LOCK)).toThrow(/@s\/b is missing/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('the packager copies them (node_modules is no longer dropped silently)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '..', '..', 'desktop', 'scripts', 'package.mjs'), 'utf8');
    expect(src).toMatch(/copyProdDeps\(ROOT, appDir\)/);
  });
});

describe('APK web bundle', () => {
  it('finds npm imports that a phone could not load', () => {
    const text = [
      "import { a } from 'deadlynx';",
      "export { b } from '@kwy404/graphemely';",
      "const m = await import('numberparrot');",
      "import './local.js';",
      "import x from '../up.js';",
      "import fs from 'node:fs';",
      "// import 'commented';",
      "/* import 'block'; */"
    ].join('\n');
    expect(bareImports(text)).toEqual(['deadlynx', '@kwy404/graphemely', 'numberparrot']);
  });
});
