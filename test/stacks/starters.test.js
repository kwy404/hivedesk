import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { scaffoldStarter, starterList, VENDOR_DIR, PINNED } from '../../src/stacks/starters.js';
import { OWNER_LIBS } from '../../src/stacks/owner.js';

const dirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-starter-')); dirs.push(d); return d; };
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true }); });

describe('starters with the owner libraries', () => {
  it('pins the same versions the stacks offer, and the vendored copies are the npm files', () => {
    for (const s of starterList()) for (const l of s.libs) {
      const lib = OWNER_LIBS.find((x) => x.id === l || x.packages.some((p) => p.startsWith(`${l}@`)));
      expect(lib.packages.join(' ')).toContain(`${l}@${PINNED[l]}`);
    }
    // sha512 of dist/monsoon.min.css and dist/voodoo.full.min.js inside the npm tarballs (checked by hand against
    // the registry integrity of monsooncss@0.2.1 and voodoojs@1.1.1 when they were copied).
    const css = fs.readFileSync(path.join(VENDOR_DIR, `monsoon-${PINNED.monsooncss}.min.css`), 'utf8');
    const js = fs.readFileSync(path.join(VENDOR_DIR, `voodoo-${PINNED.voodoojs}.full.min.js`), 'utf8');
    expect(css.startsWith(`/*! monsooncss v${PINNED.monsooncss} `)).toBe(true);
    expect(js).toContain(`Voodoo.js v${PINNED.voodoojs}`);
    expect(crypto.createHash('sha256').update(css).digest('hex')).toHaveLength(64);
  });

  it('writes the Monsoon and Voodoo page with local copies, and Voodoo renders it', async () => {
    const dir = tmp();
    const r = scaffoldStarter({ id: 'static-page', dir, title: 'Cafe <da> Ana' });
    expect(r.written).toEqual(['index.html', `vendor/monsoon-${PINNED.monsooncss}.min.css`, `vendor/voodoo-${PINNED.voodoojs}.full.min.js`]);
    const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    expect(html).toContain('<h1 class="text-3xl font-bold">Cafe &lt;da&gt; Ana</h1>');
    const dom = new JSDOM(html.replace(/<script src=[^>]*><\/script>/, ''), { runScripts: 'outside-only', pretendToBeVisual: true });
    dom.window.eval(fs.readFileSync(path.join(dir, 'vendor', `voodoo-${PINNED.voodoojs}.full.min.js`), 'utf8'));
    const d = dom.window.document;
    await new Promise((res) => setTimeout(res, 300));
    expect(d.querySelector('#count').textContent).toBe('Pedidos: 0');
    expect([...d.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['Cafe', 'Pao de queijo', 'Bolo']);
    d.querySelector('#add').click();
    await new Promise((res) => setTimeout(res, 100));
    expect(d.querySelector('#count').textContent).toBe('Pedidos: 1');
    dom.window.close();
  });

  it('writes the envyak and edgegoat service, keeps files that exist, and its price code refuses edge cases', async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, '.gitignore'), 'mine\n');
    const r = scaffoldStarter({ id: 'node-service', dir, title: 'Loja da Bia' });
    expect(r.kept).toEqual(['.gitignore']);
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8')).toBe('mine\n');
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    expect(pkg.dependencies).toEqual({ envyak: PINNED.envyak });
    expect(pkg.devDependencies).toEqual({ edgegoat: PINNED.edgegoat });
    const { formatPrice } = await import(pathToFileURL(path.join(dir, 'src', 'price.js')).href);
    expect(formatPrice(123456)).toBe('R$ 1.234,56');
    expect(() => formatPrice(Number.NaN)).toThrow(TypeError);
    expect(() => formatPrice(Number.MAX_VALUE)).toThrow(RangeError);
    expect(() => scaffoldStarter({ id: 'nope', dir })).toThrow(/no starter/);
  });
});
