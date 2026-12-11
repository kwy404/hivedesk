import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { arrowHead, clock, fitSize, isRegion, normRect, toImage } from '../../ui/screen/geometry.js';
import { renderShapes } from '../../ui/screen/annotate.js';
import { CODES, placeholders } from '../../i18n/index.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('screenshot geometry', () => {
  it('normalizes a rectangle dragged in any direction and clamps it', () => {
    expect(normRect({ x: 50, y: 40 }, { x: 10, y: 5 })).toEqual({ x: 10, y: 5, w: 40, h: 35 });
    expect(normRect({ x: -5, y: 10 }, { x: 900, y: 20 }, 800, 600)).toEqual({ x: 0, y: 10, w: 800, h: 10 });
    expect(isRegion({ w: 3, h: 100 })).toBe(false);
    expect(isRegion({ w: 30, h: 100 })).toBe(true);
  });

  it('maps a pointer on a scaled canvas to image pixels', () => {
    const box = { left: 100, top: 50, width: 400, height: 200 };
    expect(toImage({ clientX: 300, clientY: 150 }, box, 1600, 800)).toEqual({ x: 800, y: 400 });
    expect(toImage({ clientX: 0, clientY: 9999 }, box, 1600, 800)).toEqual({ x: 0, y: 800 });
  });

  it('fits the longest side, never upscales', () => {
    expect(fitSize(3840, 2160, 768)).toMatchObject({ w: 768, h: 432 });
    expect(fitSize(640, 480, 1024)).toMatchObject({ w: 640, h: 480, scale: 1 });
  });

  it('draws an arrow head at the tip and formats the timer', () => {
    const [a, b] = arrowHead({ x: 0, y: 0 }, { x: 100, y: 0 }, 10);
    expect(a.x).toBeLessThan(100);
    expect(b.x).toBeLessThan(100);
    expect(Math.sign(a.y)).toBe(-Math.sign(b.y));
    expect(clock(0)).toBe('0:00');
    expect(clock(125_400)).toBe('2:05');
  });
});

describe('annotation drawing', () => {
  it('draws every kind of mark on a canvas context', () => {
    const calls = [];
    const ctx = new Proxy({ measureText: () => ({ width: 40 }) }, {
      get(target, k) { if (k in target) return target[k]; return (...args) => calls.push([k, ...args]); },
      set(target, k, v) { calls.push(['set', k, v]); return true; }
    });
    renderShapes(ctx, [
      { t: 'arrow', from: { x: 0, y: 0 }, to: { x: 50, y: 50 } },
      { t: 'box', x: 1, y: 2, w: 30, h: 40 },
      { t: 'pen', pts: [{ x: 0, y: 0 }, { x: 5, y: 5 }] },
      { t: 'text', x: 10, y: 30, text: 'here' }
    ], { color: '#ff0000' });
    const names = calls.map((c) => c[0]);
    expect(names).toContain('fill');
    expect(names).toContain('strokeRect');
    expect(calls.find((c) => c[0] === 'fillText')).toEqual(['fillText', 'here', 10, 27]);
    expect(calls.filter((c) => c[0] === 'set' && c[1] === 'strokeStyle')[0][2]).toBe('#ff0000');
  });
});

describe('screen strings', () => {
  const read = (code) => JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'parts', `screen.${code}.json`), 'utf8'));
  const en = read('en');

  it('has every key used by ui/screen in English', () => {
    const dir = path.join(ROOT, 'ui', 'screen');
    const used = new Set();
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const m of src.matchAll(/'(screen\.[a-z]+\.[A-Za-z_]+|screen\.[a-z]+)'/g)) if (m[1] !== 'screen.capture' && m[1] !== 'screen.css') used.add(m[1]);
    }
    for (const k of used) expect(en, k).toHaveProperty(k);
    for (const m of ['free', 'explain_error', 'step_help', 'summarize_lesson', 'find_ui_bug']) expect(en).toHaveProperty(`screen.mode.${m}`);
    for (const tool of ['arrow', 'box', 'pen', 'text']) expect(en).toHaveProperty(`screen.tool.${tool}`);
  });

  it('every locale has the same keys and placeholders', () => {
    for (const code of CODES) {
      const tr = read(code);
      expect(Object.keys(tr).sort(), code).toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en)) expect([...placeholders(tr[k])].sort(), `${code} ${k}`).toEqual([...placeholders(en[k])].sort());
    }
  });
});
