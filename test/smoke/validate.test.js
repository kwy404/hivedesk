// The file checks of the real smoke test (test/smoke/lib/validate.mjs) against real files: PDFs and DOCX made by
// src/files, PNGs made here, a hand built MP4 box layout, and broken copies of each that must fail.
import { describe, it, expect } from 'vitest';
import zlib from 'node:zlib';
import { documentPdf } from '../../src/files/pdf.js';
import { documentDocx } from '../../src/files/docx.js';
import { toDocument } from '../../src/files/markdown.js';
import { makePng, checkPng, checkPdf, pdfText, checkDocx, checkMp4, languageOf, comparable, firstDiff } from './lib/validate.mjs';

const MD = '# HiveDesk smoke\n\nRelatório de teste: ação, coração e Paris. Código SMOKE-4821.\n\n- item um\n- item dois\n';
const NEEDLES = ['SMOKE-4821', 'Relatório'];

describe('PNG', () => {
  it('accepts a PNG it wrote and reads its size', () => {
    const r = checkPng(makePng(64, 48), { width: 64, height: 48 });
    expect(r).toMatchObject({ ok: true, width: 64, height: 48, bitDepth: 8, colorType: 2 });
  });
  it('the image data inflates to the right number of bytes', () => {
    const png = makePng(10, 7);
    const len = png.readUInt32BE(33);
    expect(png.toString('latin1', 37, 41)).toBe('IDAT');
    expect(zlib.inflateSync(png.subarray(41, 41 + len)).length).toBe((10 * 3 + 1) * 7);
  });
  it('refuses a wrong size, a truncated file, a bad CRC and other bytes', () => {
    const png = makePng(32, 32);
    expect(checkPng(png, { width: 256 }).ok).toBe(false);
    expect(checkPng(png.subarray(0, png.length - 12)).error).toMatch(/IEND/);
    const bad = Buffer.from(png); bad[20] ^= 1;
    expect(checkPng(bad).error).toMatch(/CRC/);
    expect(checkPng(Buffer.from('<html>not a picture</html>'.repeat(4))).error).toMatch(/signature/);
  });
});

describe('PDF', () => {
  const pdf = Buffer.from(documentPdf(toDocument(MD)).bytes);
  it('finds pages and the text, accents included, in a PDF from src/files', () => {
    const r = checkPdf(pdf, NEEDLES);
    expect(r.ok, r.error).toBe(true);
    expect(r.pages).toBeGreaterThanOrEqual(1);
  });
  it('reads text from a FlateDecode stream', () => {
    const content = zlib.deflateSync(Buffer.from('BT /F1 12 Tf 72 720 Td [(SMOKE-) -20 (77)] TJ ET', 'latin1'));
    const head = Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Length ${content.length} /Filter /FlateDecode >>\nstream\n`, 'latin1');
    const buf = Buffer.concat([head, content, Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')]);
    expect(pdfText(buf)).toContain('SMOKE-77');
    expect(checkPdf(buf, ['SMOKE-77']).ok).toBe(true);
  });
  it('fails on missing text, a cut file and a file that is not a PDF', () => {
    expect(checkPdf(pdf, ['NOT-THERE-9']).error).toMatch(/NOT-THERE-9/);
    expect(checkPdf(pdf.subarray(0, pdf.length - 40)).error).toMatch(/EOF/);
    expect(checkPdf(Buffer.from('{"error":"x"}'.repeat(8))).error).toMatch(/header/);
  });
});

describe('DOCX', () => {
  const docx = Buffer.from(documentDocx(toDocument(MD)).bytes);
  it('finds the text in word/document.xml of a DOCX from src/files', () => {
    const r = checkDocx(docx, NEEDLES);
    expect(r.ok, r.error).toBe(true);
    expect(r.entries).toBeGreaterThan(3);
  });
  it('fails on missing text and a truncated zip', () => {
    expect(checkDocx(docx, ['NOT-THERE-9']).ok).toBe(false);
    expect(checkDocx(docx.subarray(0, docx.length - 30)).ok).toBe(false);
  });
});

describe('MP4', () => {
  const box = (type, body) => { const b = Buffer.alloc(8); b.writeUInt32BE(8 + body.length); b.write(type, 4, 'latin1'); return Buffer.concat([b, body]); };
  const mp4 = Buffer.concat([box('ftyp', Buffer.from('isom\0\0\x02\0isomiso2', 'latin1')), box('moov', box('mvhd', Buffer.alloc(100))), box('mdat', Buffer.alloc(500, 7))]);
  it('accepts ftyp, moov and mdat', () => {
    expect(checkMp4(mp4)).toMatchObject({ ok: true, boxes: ['ftyp', 'moov', 'mdat'], brand: 'isom' });
  });
  it('fails without moov, when cut, and on other bytes', () => {
    expect(checkMp4(Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0', 'latin1')), box('mdat', Buffer.alloc(40))])).error).toMatch(/moov/);
    expect(checkMp4(mp4.subarray(0, mp4.length - 10)).error).toMatch(/past the end/);
    expect(checkMp4(makePng(8, 8)).ok).toBe(false);
  });
});

describe('language and text comparison', () => {
  it('tells Portuguese from English answers', () => {
    expect(languageOf('A capital da França é Paris.').lang).toBe('pt');
    expect(languageOf('Paris é a capital e a maior cidade da França.').lang).toBe('pt');
    expect(languageOf('The capital of Japan is Tokyo.').lang).toBe('en');
    expect(languageOf('Tokyo.').lang).toBe('unknown');
  });
  it('compares shown and stored text without markdown marks', () => {
    const stored = '**Paris** é a capital.\n\n1. um\n2. dois\n- três';
    const shown = 'Paris é a capital.\num\ndois\ntrês';
    expect(firstDiff(comparable(shown), comparable(stored.replace(/\*\*/g, ''), { markdown: true }))).toBeNull();
    expect(firstDiff(comparable('Paris é a'), comparable('Paris é a capital'))).toMatchObject({ at: 7 });
  });
});
