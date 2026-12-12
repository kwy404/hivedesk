// The pure helpers of the picture screens: selection masks, zoom, crop and rotate, the edit history, estimates
// in words, and the chat routing of follow-up edits.
import { describe, it, expect } from 'vitest';
import {
  newMask, maskRect, maskStroke, maskPolygon, maskMagic, maskInvert, maskGrow, maskCount, maskBounds, maskToRgba, maskResize,
  fitZoom, zoomAt, toImage, clampCrop, rotatedSize, createHistory, layer, withLayers, estimateWords, remaining,
  detectEdit, mentionsReference, lastPicture, contextOf, moveLayer, detailRegion, growBy, galleryInput, hasPhoto
} from '../../ui/imagine/logic.js';

const tr = (k, p) => `${k}:${Object.values(p || {}).join(',')}`;

describe('selection masks', () => {
  it('rectangle, brush and invert', () => {
    const m = newMask(10, 10);
    maskRect(m, 2, 2, 5, 4);
    expect(maskCount(m)).toBe(6);
    expect(maskBounds(m)).toEqual({ x: 2, y: 2, w: 3, h: 2 });
    maskRect(m, 2, 2, 5, 4, 0);
    expect(maskCount(m)).toBe(0);
    expect(maskBounds(m)).toBeNull();
    maskStroke(m, 1, 5, 8, 5, 1.5);
    const b = maskBounds(m);
    expect(b.x).toBeLessThanOrEqual(1);
    expect(b.x + b.w).toBeGreaterThanOrEqual(8);
    expect(b.h).toBeLessThanOrEqual(4);
    const n = maskCount(m);
    maskInvert(m);
    expect(maskCount(m)).toBe(100 - n);
  });

  it('lasso fills the inside of a polygon only', () => {
    const m = newMask(20, 20);
    maskPolygon(m, [[2, 2], [12, 2], [12, 12], [2, 12]]);
    expect(maskCount(m)).toBe(100);
    expect(m.data[5 * 20 + 5]).toBe(255);
    expect(m.data[15 * 20 + 15]).toBe(0);
    // a triangle is about half its box
    const t = maskPolygon(newMask(20, 20), [[0, 0], [20, 0], [0, 20]]);
    expect(maskCount(t)).toBeGreaterThan(180);
    expect(maskCount(t)).toBeLessThan(220);
    expect(maskCount(maskPolygon(newMask(5, 5), [[0, 0], [1, 1]]))).toBe(0);
  });

  it('magic select takes the connected area of a similar color', () => {
    const W = 6, H = 4;
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const red = x < 3;
      rgba[i] = red ? 250 : 10; rgba[i + 1] = red ? 5 : 10; rgba[i + 2] = red ? 5 + y : 240; rgba[i + 3] = 255;
    }
    const m = maskMagic(newMask(W, H), rgba, 0, 0, 20);
    expect(maskCount(m)).toBe(12);
    expect(maskBounds(m)).toEqual({ x: 0, y: 0, w: 3, h: 4 });
    // a tight tolerance stops at the slight gradient
    expect(maskCount(maskMagic(newMask(W, H), rgba, 0, 0, 0))).toBe(3);
    // outside the picture: nothing
    expect(maskCount(maskMagic(newMask(W, H), rgba, -1, 0, 20))).toBe(0);
  });

  it('grow, the RGBA export and resize', () => {
    const m = maskRect(newMask(20, 20), 8, 8, 12, 12);
    const before = maskCount(m);
    maskGrow(m, 2);
    expect(maskCount(m)).toBeGreaterThan(before);
    const rgba = maskToRgba(m);
    expect(rgba.length).toBe(20 * 20 * 4);
    expect([rgba[(10 * 20 + 10) * 4], rgba[(10 * 20 + 10) * 4 + 3]]).toEqual([255, 255]);
    expect([rgba[0], rgba[3]]).toEqual([0, 255]);
    const big = maskResize(maskRect(newMask(4, 4), 0, 0, 2, 4), 8, 8);
    expect(maskCount(big)).toBe(32);
  });
});

describe('view, crop and rotate', () => {
  it('fits without enlarging and zooms around the pointer', () => {
    expect(fitZoom(1000, 500, 548, 548)).toBeCloseTo(0.5);
    expect(fitZoom(100, 100, 1000, 1000)).toBe(1);
    const v = { zoom: 1, x: 0, y: 0 };
    const before = toImage(v, 100, 50);
    const z = zoomAt(v, 2, 100, 50);
    expect(z.zoom).toBe(2);
    expect(toImage(z, 100, 50)).toEqual(before);
    expect(zoomAt({ zoom: 30, x: 0, y: 0 }, 4, 0, 0).zoom).toBe(32);
  });

  it('crop boxes stay inside the picture; rotation swaps the sides', () => {
    expect(clampCrop({ x: -5, y: 10.4, w: 500, h: 2 }, 100, 50)).toEqual({ x: 0, y: 10, w: 100, h: 8 });
    expect(rotatedSize(300, 200, 90)).toEqual({ width: 200, height: 300 });
    expect(rotatedSize(300, 200, -90)).toEqual({ width: 200, height: 300 });
    expect(rotatedSize(300, 200, 180)).toEqual({ width: 300, height: 200 });
  });
});

describe('edit history with layers', () => {
  it('undo, redo, jump and a new step drops the redo branch', () => {
    const base = layer('Original', 'src0');
    const h = createHistory({ width: 10, height: 10, layers: [base], label: 'Original' });
    h.push(withLayers(h.state, (ls) => [...ls, layer('Blue sky', 'src1')], 'Blue sky'));
    h.push(withLayers(h.state, (ls) => ls.map((l) => (l.name === 'Blue sky' ? { ...l, visible: false } : l)), 'Hide layer'));
    expect(h.state.layers).toHaveLength(2);
    expect(h.state.layers[1].visible).toBe(false);
    // the earlier state was not changed in place
    h.undo();
    expect(h.state.layers[1].visible).toBe(true);
    expect(h.canRedo).toBe(true);
    h.redo();
    expect(h.state.label).toBe('Hide layer');
    expect(h.steps()).toEqual({ items: ['Original', 'Blue sky', 'Hide layer'], current: 2 });
    h.go(0);
    expect(h.state.layers).toHaveLength(1);
    h.push(withLayers(h.state, (ls) => ls, 'Crop', { width: 5, height: 5 }));
    expect(h.canRedo).toBe(false);
    expect(h.state.width).toBe(5);
    expect(h.steps().items).toEqual(['Original', 'Crop']);
  });

  it('keeps a limited number of steps', () => {
    const h = createHistory({ label: '0', layers: [] }, 3);
    for (let i = 1; i <= 6; i++) h.push({ label: String(i), layers: [] });
    expect(h.size).toBe(4);
    while (h.canUndo) h.undo();
    expect(h.state.label).toBe('3');
  });
});

describe('words and timing', () => {
  it('says the estimate plainly', () => {
    expect(estimateWords({ seconds: 40 }, tr)).toBe('im.est.sec:40');
    expect(estimateWords({ seconds: 40, low: 25, high: 70 }, tr)).toBe('im.est.secRange:25,70');
    expect(estimateWords({ seconds: 200, low: 120, high: 300 }, tr)).toBe('im.est.minRange:2,5');
    expect(estimateWords({ seconds: 600, low: 590, high: 610 }, tr)).toBe('im.est.min:10');
    expect(estimateWords(null, tr)).toBe('');
  });

  it('remaining time only once there is enough to say', () => {
    expect(remaining(0.01, 5000)).toBeNull();
    expect(remaining(0.5, 1000)).toBeNull();
    expect(remaining(0.5, 10000)).toBe(10);
  });
});

describe('chat routing', () => {
  it('follow-up edits in several languages; questions and new requests are not edits', () => {
    for (const s of ['agora deixa o fundo azul', 'coloca ele sorrindo', 'Tira o chapéu', 'make the sky purple', 'now add a hat', 'pon el fondo rojo', 'mets un chapeau', 'mach den Himmel blau', 'metti un cappello', 'сделай фон синим', '背景を青にして', '把背景换成蓝色']) {
      expect(detectEdit(s), s).toBe(true);
    }
    for (const s of ['deixa o fundo azul?', 'o que tem nessa imagem', 'qual a capital da franca', 'crie uma imagem de um gato', '', 'explain photosynthesis']) {
      expect(detectEdit(s), s).toBe(false);
    }
  });

  it('references to a person or product in an attached picture', () => {
    expect(mentionsReference('crie uma imagem dessa pessoa na praia')).toBe(true);
    expect(mentionsReference('put this product on a marble table')).toBe(true);
    expect(mentionsReference('um gato na praia')).toBe(false);
  });

  it('the picture an edit applies to is the newest answer, only when it is a picture', () => {
    const msgs = [
      { role: 'user', content: 'crie um gato' },
      { role: 'assistant', content: '', images: [{ id: 'img_a1b2c3', prompt: 'a cat' }, { id: 'img_d4e5f6', prompt: 'a cat', picked: true }] },
      { role: 'user', content: 'deixa azul' }
    ];
    expect(lastPicture(msgs)).toEqual({ id: 'img_d4e5f6', prompt: 'a cat', fromPhoto: false });
    expect(lastPicture([...msgs, { role: 'assistant', content: 'text answer' }])).toBeNull();
    expect(lastPicture([{ role: 'assistant', images: [{ pending: true, jobId: 'j' }] }])).toBeNull();
    expect(lastPicture([])).toBeNull();
    expect(contextOf(msgs, 2)).toBe('assistant: \nuser: deixa azul');
  });
});

describe('editor helpers', () => {
  it('moves a layer one place and leaves the list alone at the ends', () => {
    const ls = ['a', 'b', 'c'];
    expect(moveLayer(ls, 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveLayer(ls, 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveLayer(ls, 2, 1)).toEqual(['a', 'b', 'c']);
    expect(moveLayer(ls, 0, -1)).toEqual(['a', 'b', 'c']);
    expect(ls).toEqual(['a', 'b', 'c']);
  });

  it('the face pass region has a margin, stays inside the picture and is at least 64 pixels a side', () => {
    expect(detailRegion({ x: 100, y: 100, w: 100, h: 100 }, 512, 512)).toEqual({ x: 85, y: 85, w: 130, h: 130 });
    expect(detailRegion({ x0: 0, y0: 0, x1: 9, y1: 9 }, 512, 512)).toEqual({ x: 0, y: 0, w: 64, h: 64 });
    const edge = detailRegion({ x: 500, y: 500, w: 12, h: 12 }, 512, 512);
    expect(edge.x + edge.w).toBeLessThanOrEqual(512);
    expect(edge.w).toBe(64);
    expect(detailRegion({ x: 0, y: 0, w: 20, h: 20 }, 40, 30)).toEqual({ x: 0, y: 0, w: 40, h: 30 });
    expect(detailRegion(null, 10, 10)).toBeNull();
    expect(detailRegion({ x: 0, y: 0, w: 0, h: 5 }, 10, 10)).toBeNull();
  });

  it('expanding the canvas adds a share of the size on the picked sides, in steps of 8 pixels', () => {
    expect(growBy(512, 768, { left: true, bottom: true })).toEqual({ left: 128, right: 0, top: 0, bottom: 192 });
    expect(growBy(100, 100, { right: true })).toEqual({ left: 0, right: 24, top: 0, bottom: 0 });
    expect(growBy(8000, 20, { left: true, top: true })).toEqual({ left: 1024, right: 0, top: 8, bottom: 0 });
  });

  it('sends the gallery id only while the document is still that one untouched picture', () => {
    const base = { imageId: 'img_a1b2c3', visible: true, opacity: 1 };
    expect(galleryInput({ layers: [base] })).toEqual({ imageId: 'img_a1b2c3' });
    expect(galleryInput({ layers: [{ ...base, transformed: true }] })).toBeNull();
    expect(galleryInput({ layers: [{ ...base, opacity: 0.5 }] })).toBeNull();
    expect(galleryInput({ layers: [base, { visible: false, opacity: 1 }] })).toBeNull();
    expect(galleryInput({ layers: [{ visible: true, opacity: 1 }] })).toBeNull();
    expect(galleryInput(null)).toBeNull();
    expect(hasPhoto({ layers: [base, { photo: true }] })).toBe(true);
    expect(hasPhoto({ layers: [base] })).toBe(false);
  });
});
