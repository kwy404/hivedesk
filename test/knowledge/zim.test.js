// The ZIM reader and its decoders: zstd and xz in plain JavaScript checked against bytes made by the reference
// tools (fixtures/), then tiny ZIM files written by the test writer, uncompressed, zlib, xz, zstd and with
// extended cluster offsets, opened, searched by title and read (redirects, metadata, main page).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe as group, it, expect, beforeAll, afterAll } from 'vitest';
import { zstdDecompress } from '../../src/knowledge/zstd.js';
import { xzDecompress } from '../../src/knowledge/xz.js';
import { openZim, decompressCluster } from '../../src/knowledge/zim.js';
import { writeZim } from './zim-writer.js';
import { salad, SAMPLE, sampleBody } from './sample.js';

const FIX = path.join(import.meta.dirname, 'fixtures');
const fix = (n) => new Uint8Array(fs.readFileSync(path.join(FIX, n)));
const same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

let dir;
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zim-')); });
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

group('decoders', () => {
  it('zstd: levels 1, 3 and 19, Huffman and FSE tables, repeat offsets, raw noise', () => {
    const big = salad(150000, 9, 3000);
    expect(same(zstdDecompress(fix('text-3.zst')), big)).toBe(true);
    expect(same(zstdDecompress(fix('text-19.zst')), big)).toBe(true);
    expect(same(zstdDecompress(fix('small-1.zst')), salad(700, 4))).toBe(true);
    // an empty frame, a raw block and an RLE block written by hand
    expect(zstdDecompress(Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0x20, 0x00, 0x01, 0x00, 0x00)).length).toBe(0);
    expect(Buffer.from(zstdDecompress(Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0x20, 0x03, 0x19, 0x00, 0x00, 0x61, 0x62, 0x63))).toString()).toBe('abc');
    expect(Buffer.from(zstdDecompress(Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0x20, 0x05, 0x2b, 0x00, 0x00, 0x7a))).toString()).toBe('zzzzz');
    expect(() => zstdDecompress(Uint8Array.of(1, 2, 3, 4, 5))).toThrow(/zstd/);
  });

  it('xz: LZMA2 at levels 0 and 6, CRC32 and CRC64 checks', () => {
    expect(same(xzDecompress(fix('text-6.xz')), salad(150000, 9, 3000))).toBe(true);
    expect(same(xzDecompress(fix('small-0.xz')), salad(700, 4))).toBe(true);
    expect(() => xzDecompress(Uint8Array.of(1, 2, 3))).toThrow(/xz/);
  });

  it('cluster bodies compressed by the reference tools come back byte for byte', () => {
    expect(same(decompressCluster(5, fix('sample.zst'), { js: true }), sampleBody())).toBe(true);
    expect(same(decompressCluster(4, fix('sample.xz')), sampleBody())).toBe(true);
    expect(() => decompressCluster(3, Uint8Array.of(0))).toThrow(/bzip2/);
  });
});

const KINDS = [
  ['uncompressed', { compression: 'none', perCluster: 3 }],
  ['zlib', { compression: 'zlib', perCluster: 4 }],
  ['extended offsets', { compression: 'none', perCluster: 2, extended: true }],
  ['newer file without a header title list', { compression: 'none', perCluster: 5, titleListing: true }],
  ['zstd', { compression: 'zstd', perCluster: 100, compress: () => Buffer.from(fix('sample.zst')) }],
  ['xz', { compression: 'xz', perCluster: 100, compress: () => Buffer.from(fix('sample.xz')) }]
];

group('ZIM files', () => {
  for (const [name, opts] of KINDS) {
    it(`${name}: header, metadata, title search, redirects and articles`, async () => {
      const file = path.join(dir, `${name.replace(/\W/g, '')}.zim`);
      fs.writeFileSync(file, writeZim({ entries: SAMPLE, mainPage: 'CIndex', ...opts }));
      const zim = await openZim(file, { js: true });
      try {
        expect(zim.header.major).toBe(6);
        expect(zim.entryCount).toBe(SAMPLE.length + (opts.titleListing ? 1 : 0));
        expect(zim.contentNs).toBe('C');
        expect(zim.meta).toMatchObject({ Title: 'Wikipédia de teste', Language: 'por', Creator: 'Wikipedia', Name: 'wikipedia_pt_test' });
        expect(zim.mimes).toEqual(expect.arrayContaining(['text/html', 'image/png', 'text/plain']));

        const a = await zim.article('C', 'Mitocôndria');
        expect(a.mime).toBe('text/html');
        expect(Buffer.from(a.content).toString()).toMatch(/respiração celular/);
        const r = await zim.article('C', 'Mitocondria'); // a redirect
        expect(r.title).toBe('Mitocôndria');
        expect((await zim.article('C', 'img/cell.png')).content.length).toBe(8);
        expect(await zim.article('C', 'Nada')).toBe(null);
        expect((await zim.mainPage()).title).toBe('Página principal');

        const hits = await zim.searchTitles('mito');
        expect(hits.map((x) => x.title)).toEqual(['Mitocôndria']); // the redirect leads to the same article
        expect((await zim.searchTitles('ciclo krebs'))[0].title).toBe('Ciclo de Krebs');
        expect((await zim.searchTitles('KREBS'))[0].url).toBe('Ciclo_de_Krebs');
        expect(await zim.searchTitles('cell.png')).toEqual([]); // images are not articles
        expect(await zim.searchTitles('')).toEqual([]);
      } finally { await zim.close(); }
    });
  }

  it('finds titles by prefix without the full scan in a big file', async () => {
    const file = path.join(dir, 'prefix.zim');
    fs.writeFileSync(file, writeZim({ entries: SAMPLE }));
    const zim = await openZim(file, { scanLimit: 0 });
    try {
      expect((await zim.searchTitles('fotos')).map((x) => x.title)).toEqual(['Fotossíntese']);
      expect(await zim.searchTitles('krebs')).toEqual([]); // not a prefix, and no scan
    } finally { await zim.close(); }
  });

  it('refuses files that are not ZIM or are cut short', async () => {
    const bad = path.join(dir, 'bad.zim');
    fs.writeFileSync(bad, Buffer.alloc(200));
    await expect(openZim(bad)).rejects.toMatchObject({ code: 'not_zim' });
    const full = writeZim({ entries: SAMPLE });
    const cut = path.join(dir, 'cut.zim');
    fs.writeFileSync(cut, full.subarray(0, 120));
    await expect(openZim(cut)).rejects.toMatchObject({ code: 'corrupt' });
  });
});
