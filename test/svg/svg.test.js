import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parsePath, serializePath, parseTransform, apply, invert, multiply, pathBBox, shapeToPath, transformPath, flatten, polyArea } from '../../src/svg/path.js';
import { sanitizeSvg, parseXml } from '../../src/svg/sanitize.js';
import { optimizeSvg, shortColor } from '../../src/svg/optimize.js';
import { traceImage, booleanPath, palette } from '../../src/svg/trace.js';
import { styleIcon, patternSvg, patternFromWords, chartSvg, chartFromText, parseFlow, flowSvg, parseList, promptFor, niceStep } from '../../src/svg/generate.js';
import { animateSvg, toLottie, lottieColor, lottieShapes } from '../../src/svg/animate.js';
import { zipStore, icoFromPngs, faviconFiles, svgToPdf, crc32 } from '../../src/svg/export.js';
import { createSvgEngine, cleanModelSvg } from '../../src/svg/plugin.js';

const areaOf = (d) => flatten(parsePath(d), 0.2).reduce((s, p) => s + Math.abs(polyArea(p)), 0);

describe('svg path', () => {
  it('parses, serializes and measures paths with arcs and relative commands', () => {
    const cmds = parsePath('m10 10h20v20h-20z');
    expect(serializePath(cmds)).toMatch(/^M10 10/);
    expect(pathBBox(cmds)).toEqual({ x: 10, y: 10, w: 20, h: 20 });
    const circle = shapeToPath('circle', { cx: 50, cy: 50, r: 10 });
    const b = pathBBox(parsePath(circle));
    expect(b.x).toBeCloseTo(40, 0); expect(b.w).toBeCloseTo(20, 0);
    expect(areaOf(circle)).toBeCloseTo(Math.PI * 100, -1);
    expect(parsePath('M0 0 1 1 2 2').length).toBe(3);
  });
  it('transforms points and paths', () => {
    const m = parseTransform('translate(10 5) rotate(90) scale(2)');
    const [x, y] = apply(m, 1, 0);
    expect(x).toBeCloseTo(10); expect(y).toBeCloseTo(7);
    const back = apply(invert(m), x, y);
    expect(back[0]).toBeCloseTo(1); expect(back[1]).toBeCloseTo(0);
    expect(multiply(m, invert(m)).map((v) => Math.round(v * 1e6) / 1e6)).toEqual([1, 0, 0, 1, 0, 0]);
    const moved = pathBBox(transformPath(parsePath('M0 0H10V10H0Z'), parseTransform('translate(5,5)')));
    expect(moved).toEqual({ x: 5, y: 5, w: 10, h: 10 });
  });
});

describe('svg sanitize and optimize', () => {
  it('drops scripts, handlers, outside links and foreign content, and adds a viewBox', () => {
    const dirty = 'Here you go:\n```svg\n<svg width="40" height="20" onload="alert(1)"><script>alert(1)</script><foreignObject><div/></foreignObject><a href="https://x.test"><rect width="10" height="10" onclick="x()"/></a><image href="https://evil.test/a.png"/><use href="#ok"/><style>@import url(https://x.test/a.css); rect{fill:red}</style></svg>\n```';
    const r = sanitizeSvg(dirty);
    expect(r.svg).not.toMatch(/script|onload|onclick|foreignObject|evil\.test|@import|https:\/\/x\.test/);
    expect(r.svg).toMatch(/viewBox="0 0 40 20"/);
    expect(r.svg).toMatch(/<rect/);
    expect(r.svg).toMatch(/href="#ok"/);
    expect(r.warnings.length).toBeGreaterThan(0);
    expect(() => sanitizeSvg('no drawing here')).toThrow();
    const sized = sanitizeSvg('<svg><rect x="100" y="50" width="20" height="10"/></svg>', { bbox: () => ({ x: 100, y: 50, w: 20, h: 10 }) });
    expect(sized.viewBox[0]).toBeLessThan(100);
  });
  it('makes SVG smaller and keeps the shapes', () => {
    const src = '<?xml version="1.0"?><!-- made by hand --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><metadata>x</metadata><g><g><path d="M 1.000000 2.000000 L 10.123456 2.000000 L 10.123456 12.000000 Z" fill="#ff0000"/></g></g><rect x="0" y="0" width="4" height="4" fill="rgb(0, 0, 255)"/></svg>';
    const r = optimizeSvg(src);
    expect(r.after).toBeLessThan(r.before);
    expect(r.svg).not.toMatch(/metadata|made by hand/);
    expect(r.svg).toMatch(/#f00/);
    expect(parseXml(r.svg).tag).toBe('svg');
    expect(shortColor('#AABBCC')).toBe('#abc');
  });
});

describe('svg trace and boolean', () => {
  it('traces a two color picture into a background and one layer', () => {
    const w = 40, h = 40, px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const q = (y * w + x) * 4, inside = (x - 20) ** 2 + (y - 20) ** 2 < 100;
      px.set(inside ? [200, 30, 30, 255] : [250, 250, 250, 255], q);
    }
    expect(palette(px, 2).length).toBe(2);
    const r = traceImage(px, w, h, { colors: 2 });
    expect(r.background).toMatch(/^#f/);
    expect(r.layers.length).toBe(1);
    expect(areaOf(r.layers[0].d)).toBeGreaterThan(250);
    expect(areaOf(r.layers[0].d)).toBeLessThan(380);
    expect(sanitizeSvg(r.svg).svg).toMatch(/<path/);
    const bw = traceImage(px, w, h, { mode: 'bw', threshold: 150 });
    expect(bw.layers.length).toBe(1);
  });
  it('combines two squares', () => {
    const a = 'M0 0H10V10H0Z', b = 'M5 0H15V10H5Z';
    expect(areaOf(booleanPath(a, b, 'union', { res: 200 }))).toBeCloseTo(150, -1);
    expect(areaOf(booleanPath(a, b, 'intersect', { res: 200 }))).toBeCloseTo(50, -1);
    expect(areaOf(booleanPath(a, b, 'subtract', { res: 200 }))).toBeCloseTo(50, -1);
    expect(booleanPath('M0 0H1V1H0Z', 'M5 5H6V6H5Z', 'intersect', { res: 100 })).toBe('');
  });
});

describe('svg generate', () => {
  it('puts model icons in one style', () => {
    const r = styleIcon('<svg viewBox="0 0 48 48"><path d="M4 4L44 44" stroke="red" stroke-width="5"/></svg>', { style: 'line', size: 24 });
    expect(r).toMatch(/stroke="currentColor"/);
    expect(r).toMatch(/stroke-width="1.5"/);
    expect(r).not.toMatch(/red/);
    const p = promptFor('icon', { subject: 'house', style: 'line' });
    expect(p.system).toMatch(/svg/i); expect(p.user).toMatch(/house/);
    expect(parseList('1. Home\n2. Search\n- Bell\n\n* Gear', 3)).toEqual(['Home', 'Search', 'Bell']);
  });
  it('makes patterns, charts and diagrams', () => {
    const pat = patternSvg({ kind: 'dots', size: 20 });
    expect(pat.svg).toMatch(/<pattern/);
    expect(patternFromWords('blue stripes').kind).toBe('stripes');
    expect(niceStep(100, 5)).toBe(20);
    const data = chartFromText('vendas: jan 10, fev 20, mar 15');
    expect(data.labels).toEqual(['jan', 'fev', 'mar']);
    expect(data.series[0].values).toEqual([10, 20, 15]);
    for (const type of ['bar', 'line', 'area', 'pie', 'donut']) expect(sanitizeSvg(chartSvg({ ...data, type })).svg).toMatch(/<(rect|path|circle)/);
    const g = parseFlow('start -> check\ncheck -> done\ncheck -> retry');
    expect(g.nodes.length).toBe(4); expect(g.edges.length).toBe(3);
    const f = flowSvg(g);
    expect(f).toMatch(/retry/);
    expect(sanitizeSvg(f).svg).toMatch(/marker|path/);
  });
});

describe('svg animate and lottie', () => {
  const art = '<svg viewBox="0 0 24 24"><circle id="dot" cx="12" cy="12" r="6" fill="#336699"/><path d="M2 2L22 22" stroke="#000" fill="none"/></svg>';
  it('adds css and smil motions without stacking them', () => {
    const css = animateSvg(art, { motion: 'spin', mode: 'css' });
    expect(css).toMatch(/@keyframes/);
    const again = animateSvg(css, { motion: 'pulse', mode: 'css' });
    expect((again.match(/@keyframes/g) || []).length).toBe(1);
    const smil = animateSvg(art, { motion: 'fade', mode: 'smil', target: 'dot' });
    expect(smil).toMatch(/<animate/);
    expect(animateSvg(art, { motion: 'draw', mode: 'css' })).toMatch(/stroke-dash/);
  });
  it('writes Lottie JSON', () => {
    expect(lottieColor('#f00')).toEqual([1, 0, 0, 1]);
    expect(lottieColor('none')).toBe(null);
    expect(lottieShapes(parsePath('M0 0L10 0L10 10Z'))[0].c).toBe(true);
    const l = toLottie(art, { motion: 'spin', seconds: 2, fps: 30 });
    expect(l.w).toBe(24); expect(l.op).toBe(60);
    expect(l.layers[0].shapes.length).toBe(2);
    expect(l.layers[0].ks.r.a).toBe(1);
    JSON.parse(JSON.stringify(l));
  });
});

describe('svg export', () => {
  it('packs zip, ico, favicon sets and a vector pdf', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const z = zipStore([{ name: 'a.txt', data: 'hi' }]);
    expect([...z.slice(0, 4)]).toEqual([0x50, 0x4b, 3, 4]);
    const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const ico = icoFromPngs([{ size: 32, png }, { size: 16, png }]);
    const dv = new DataView(ico.buffer);
    expect(dv.getUint16(2, true)).toBe(1); expect(dv.getUint16(4, true)).toBe(2);
    expect(ico[6]).toBe(16);
    expect(ico.length).toBe(6 + 32 + 14);
    const files = faviconFiles({ svg: '<svg/>', pngs: { 16: png, 32: png, 48: png, 180: png, 192: png, 512: png }, name: 'Shop' });
    expect(files.map((f) => f.name)).toEqual(['favicon.ico', 'favicon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'site.webmanifest', 'favicon.html']);
    const pdf = new TextDecoder('latin1').decode(svgToPdf('<svg viewBox="0 0 100 50"><rect width="100" height="50" fill="#fff" opacity=".5"/><text x="10" y="30" font-size="12">Hi (there)</text></svg>'));
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toMatch(/MediaBox \[0 0 75 37\.5\]/);
    expect(pdf).toMatch(/Hi \\\(there\\\)/);
    expect(pdf).toMatch(/ExtGState/);
    const xrefAt = Number(/startxref\n(\d+)/.exec(pdf)[1]);
    expect(new TextEncoder().encode(pdf).length).toBeGreaterThan(xrefAt);
  });
});

describe('svg engine', () => {
  it('cleans model answers, makes charts and diagrams, and saves drawings', async () => {
    expect(cleanModelSvg('Sure! <svg><path d="M0 0L5 5" onclick="x"/></svg> hope it helps').svg).not.toMatch(/onclick/);
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'svg-'));
    const events = [];
    const turn = async ({ messages }) => ({ text: /List/.test(messages[0].content) ? 'house\nbell' : '<svg viewBox="0 0 24 24"><path d="M3 3h18v18H3z" fill="red"/></svg>' });
    const e = createSvgEngine({ home, turn, bus: { live: (t, d) => events.push([t, d]) } });
    expect((await e.generate({ kind: 'chart', prompt: 'a: 1, b: 2, c: 3' })).svg).toMatch(/<svg/);
    expect((await e.generate({ kind: 'diagram', prompt: 'a -> b' })).svg).toMatch(/<svg/);
    expect((await e.generate({ kind: 'pattern', prompt: 'dots' })).svg).toMatch(/<pattern/);
    const job = await e.generate({ kind: 'icons', prompt: 'home things', count: 2 });
    expect(job.pending).toBe(true);
    for (let i = 0; i < 50 && !events.some(([t]) => t === 'svg.done'); i++) await new Promise((r) => setTimeout(r, 10));
    const done = events.find(([t]) => t === 'svg.done')[1];
    expect(done.items.map((x) => x.name)).toEqual(['house', 'bell']);
    expect(done.items[0].svg).toMatch(/currentColor/);
    const saved = e.save({ name: 'My icon', svg: done.items[0].svg });
    expect(e.list().items[0].id).toBe(saved.id);
    expect(e.open({ id: saved.id }).svg).toMatch(/<svg/);
    expect(e.remove({ id: saved.id }).removed).toBe(true);
    expect(e.list().items.length).toBe(0);
    fs.rmSync(home, { recursive: true, force: true });
  });
});
