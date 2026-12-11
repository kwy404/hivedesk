// PNG reading and writing, image sizes, and the outpainting canvas with its mask.
import { describe, it, expect } from 'vitest';
import { decodePng, encodePng, expandCanvas, imageSize, isPng } from '../../src/image/png.js';
import { tinyPng } from './helpers.js';

describe('png', () => {
  it('round trips RGBA and reads the size of PNG and JPEG', () => {
    const png = tinyPng(70, 30, [1, 2, 3, 255]);
    expect(isPng(png)).toBe(true);
    const d = decodePng(png);
    expect([d.width, d.height]).toEqual([70, 30]);
    expect([...d.data.subarray(0, 4)]).toEqual([1, 2, 3, 255]);
    expect(imageSize(png)).toEqual({ width: 70, height: 30, type: 'png' });
    // a JPEG header with an SOF0 marker for 40 x 20
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x14, 0x00, 0x28, 0x03, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(imageSize(jpg)).toEqual({ width: 40, height: 20, type: 'jpeg' });
    expect(() => decodePng(Buffer.from('nope'))).toThrow(/PNG/);
  });

  it('decodes gray and RGB PNGs too', () => {
    const gray = decodePng(encodePng({ width: 2, height: 2, data: Buffer.from([0, 255, 128, 64]), channels: 1 }));
    expect([...gray.data.subarray(4, 8)]).toEqual([255, 255, 255, 255]);
    const rgb = decodePng(encodePng({ width: 1, height: 1, data: Buffer.from([9, 8, 7]), channels: 3 }));
    expect([...rgb.data]).toEqual([9, 8, 7, 255]);
  });

  it('expands the canvas on the chosen sides to multiples of 64, with a white mask on the new area', () => {
    const img = decodePng(tinyPng(64, 64, [50, 60, 70, 255]));
    const ex = expandCanvas(img, { right: 100 }, 0);
    expect([ex.width, ex.height]).toEqual([192, 64]);
    expect(ex.offsetX).toBe(0);
    const mask = decodePng(ex.mask);
    const at = (x, y) => mask.data[(y * mask.width + x) * 4];
    expect(at(10, 10)).toBe(0);
    expect(at(100, 10)).toBe(255);
    const canvas = decodePng(ex.image);
    expect([...canvas.data.subarray((10 * 192 + 150) * 4, (10 * 192 + 150) * 4 + 3)]).toEqual([50, 60, 70]);
    const both = expandCanvas(img, { left: 32, top: 10, bottom: 10 }, 8);
    expect(both.width % 64 + both.height % 64).toBe(0);
    expect(both.offsetX).toBe(64); // the left side also takes the rounding to 64
    const m2 = decodePng(both.mask);
    // feathered seam: inside the old picture, near the grown edge, the mask is partly on
    const v = m2.data[((both.offsetY + 30) * m2.width + both.offsetX + 2) * 4];
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(255);
  });
});
