// The screenshot reader takes every non interlaced PNG a screenshot tool writes: palette, 16 bit and low depth gray.
import { describe, it, expect } from 'vitest';
import zlib from 'node:zlib';
import { decodePng, encodePng } from '../../src/control/png.js';

function chunk(type, body) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  return Buffer.concat([len, Buffer.from(type, 'latin1'), body, Buffer.alloc(4)]);
}

/** A PNG from rows of already packed bytes (filter 0 on every row). */
function png({ width, height, depth, color, rows, extra = [] }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = depth; ihdr[9] = color;
  const raw = Buffer.concat(rows.map((r) => Buffer.concat([Buffer.from([0]), Buffer.from(r)])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), ...extra, chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe('screenshot PNG reader', () => {
  it('reads a palette image with transparency', () => {
    const plte = chunk('PLTE', Buffer.from([255, 0, 0, 0, 0, 255]));
    const trns = chunk('tRNS', Buffer.from([128]));
    const img = decodePng(png({ width: 2, height: 1, depth: 8, color: 3, rows: [[0, 1]], extra: [plte, trns] }));
    expect(img.channels).toBe(4);
    expect([...img.data]).toEqual([255, 0, 0, 128, 0, 0, 255, 255]);
  });

  it('reads a 4 bit palette image without transparency as RGB', () => {
    const plte = chunk('PLTE', Buffer.from([10, 20, 30, 40, 50, 60]));
    const img = decodePng(png({ width: 3, height: 1, depth: 4, color: 3, rows: [[0x01, 0x00]], extra: [plte] }));
    expect(img.channels).toBe(3);
    expect([...img.data]).toEqual([10, 20, 30, 40, 50, 60, 10, 20, 30]);
  });

  it('reads 16 bit RGB by its high byte', () => {
    const img = decodePng(png({ width: 1, height: 2, depth: 16, color: 2, rows: [[0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc], [0xff, 0xff, 0, 0, 0x80, 0]] }));
    expect([...img.data]).toEqual([0x12, 0x56, 0x9a, 0xff, 0, 0x80]);
  });

  it('reads 1 bit gray as black and white', () => {
    const img = decodePng(png({ width: 3, height: 1, depth: 1, color: 0, rows: [[0b10100000]] }));
    expect([...img.data]).toEqual([255, 255, 255, 0, 0, 0, 255, 255, 255]);
  });

  it('still reads what it writes', () => {
    const data = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const back = decodePng(encodePng({ width: 2, height: 2, channels: 3, data }));
    expect([...back.data]).toEqual([...data]);
  });
});
