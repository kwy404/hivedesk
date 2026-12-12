// The CSS variable check (scripts/check-css-vars.mjs): no var(--x) without a fallback whose --x is defined
// nowhere, since such a var() drops its whole declaration and the color falls back to black or transparent.
// The last test runs it over the real stylesheets and scripts, so `npm test` fails when one comes back.
import { describe, it, expect } from 'vitest';
import { varUses, varDefs, templateDefs, checkVars } from '../../scripts/check-css-vars.mjs';

describe('varUses', () => {
  it('lists every var() and whether it has a fallback', () => {
    const u = varUses('a{color:var(--a);background:var(--b, var(--c));border:1px solid var(--d,)}');
    expect(u.map((x) => [x.name, x.fallback])).toEqual([['--a', false], ['--b', true], ['--c', false], ['--d', true]]);
  });
});

describe('varDefs', () => {
  it('reads CSS declarations, setProperty and quoted object keys', () => {
    const d = varDefs(".a{--x: 1px}\nel.style.setProperty('--y', v);\nconst s = { '--z': 1 };");
    expect([...d].sort()).toEqual(['--x', '--y', '--z']);
  });
  it('does not count a variable a call only reads', () => {
    expect([...varDefs("const v = cs.getPropertyValue('--read'); css('--also', '#fff');")]).toEqual([]);
  });
});

describe('templateDefs', () => {
  it('reads the names a module writes from the keys of an object', () => {
    const src = "const c = { bg: '#fff', 'ac': f(1, 2), ...(o.colors || {}) };\nconst vars = Object.entries(c).map(([k, v]) => `--${k}:${v}`).join(';');";
    expect([...templateDefs(src)].sort()).toEqual(['--ac', '--bg']);
  });
  it('needs the template that writes them', () => {
    expect([...templateDefs('const c = { bg: 1 }; Object.entries(c).map(([k]) => k);')]).toEqual([]);
  });
});

describe('the real stylesheets and scripts', () => {
  it('read only defined variables', async () => {
    const { problems } = await checkVars();
    expect(problems.map((p) => `${p.file}:${p.line} ${p.name}`)).toEqual([]);
  });
});
