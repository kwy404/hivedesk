// @vitest-environment happy-dom
// h() from ui/js/dom.js skips absent props (null, undefined, false), but `translate: false` is not absent: it marks
// a model name, a file path or a code view as translate="no", which the language checks (smoke stages pseudo and
// i18nall) and page translators read. It used to be dropped with the other false values, so model names and paths
// were flagged as English app text.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let www = null;
let h = null;

/** A copy of ui/js and i18n/*.js where root imports ('/i18n/index.js') become relative, so the runner can load them. */
function copy() {
  const cache = path.join(ROOT, 'node_modules', '.cache');
  fs.mkdirSync(cache, { recursive: true });
  const dir = fs.mkdtempSync(path.join(cache, 'hd-dom-'));
  const files = [
    ...fs.readdirSync(path.join(ROOT, 'ui', 'js')).filter((f) => f.endsWith('.js')).map((f) => [path.join(ROOT, 'ui', 'js', f), path.join(dir, 'js', f)]),
    ...fs.readdirSync(path.join(ROOT, 'i18n')).filter((f) => f.endsWith('.js')).map((f) => [path.join(ROOT, 'i18n', f), path.join(dir, 'i18n', f)])
  ];
  for (const [from, to] of files) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, fs.readFileSync(from, 'utf8').replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])\/(?!\/)([^'"]+)\2/g, (_, pre, q, rest) => {
      let rel = path.relative(path.dirname(to), path.join(dir, rest)).split(path.sep).join('/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `${pre}${q}${rel}${q}`;
    }));
  }
  return dir;
}

beforeAll(async () => {
  www = copy();
  ({ h } = await import(pathToFileURL(path.join(www, 'js', 'dom.js')).href));
});
afterAll(() => { if (www) fs.rmSync(www, { recursive: true, force: true }); });

describe('h() translate prop', () => {
  it('writes translate="no" for translate: false', () => {
    expect(h('b', { translate: false, text: 'Qwen3 8B' }).getAttribute('translate')).toBe('no');
    expect(h('span', { class: 'ellipsis grow', translate: 'no' }).getAttribute('translate')).toBe('no');
  });
  it('writes translate="yes" for translate: true and nothing when absent', () => {
    expect(h('b', { translate: true }).getAttribute('translate')).toBe('yes');
    expect(h('b', { translate: null }).hasAttribute('translate')).toBe(false);
    expect(h('b', {}).hasAttribute('translate')).toBe(false);
  });
  it('still skips other false props', () => {
    const el = h('button', { hidden: false, disabled: false, title: false });
    expect(el.hasAttribute('hidden')).toBe(false);
    expect(el.hasAttribute('disabled')).toBe(false);
    expect(el.hasAttribute('title')).toBe(false);
  });
});
