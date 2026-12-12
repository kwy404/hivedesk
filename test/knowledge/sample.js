// Test data for the knowledge packs: a tiny encyclopedia (articles, a redirect, an image, metadata) and a
// deterministic text generator. The compressed fixtures in fixtures/ were made from exactly these bytes with the
// reference xz and zstd tools, so the plain JavaScript decoders are checked against real encoder output.
import { clusterBody } from './zim-writer.js';

/** Deterministic text (words and line breaks) and, with noise, bytes that do not compress. */
export function salad(n, seed = 1, noise = 0) {
  const words = 'a mitocondria produz energia celular por meio da respiracao the quick brown fox jumps over lazy dog enzima proteina acido nucleico membrana 1234 5678 <p> </p> &amp; zeta'.split(' ');
  let x = seed >>> 0;
  const next = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x; };
  const out = [];
  let len = 0;
  while (len < n) { const r = next(); const w = words[r % words.length] + ((r >>> 8) % 7 === 0 ? '\n' : ' '); out.push(w); len += w.length; }
  const text = Buffer.from(out.join('')).subarray(0, n);
  if (!noise) return text;
  const junk = Buffer.alloc(noise);
  for (let i = 0; i < noise; i++) junk[i] = next() >>> 24;
  return Buffer.concat([text, junk, text.subarray(0, n >> 1)]);
}

const page = (title, body) => `<html><head><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;

export const SAMPLE = [
  { ns: 'C', url: 'Mitocôndria', title: 'Mitocôndria', mime: 'text/html', content: page('Mitocôndria', '<p>A <b>mitocôndria</b> é uma organela celular responsável pela respiração celular e pela produção de ATP.</p><p>Ela tem DNA próprio.</p>') },
  { ns: 'C', url: 'Ribossomo', title: 'Ribossomo', mime: 'text/html', content: page('Ribossomo', '<p>O ribossomo produz proteínas a partir do RNA mensageiro.</p>') },
  { ns: 'C', url: 'Fotossíntese', title: 'Fotossíntese', mime: 'text/html', content: page('Fotossíntese', '<p>A fotossíntese transforma luz em energia química nos cloroplastos.</p>') },
  { ns: 'C', url: 'Ciclo_de_Krebs', title: 'Ciclo de Krebs', mime: 'text/html', content: page('Ciclo de Krebs', '<p>O ciclo de Krebs acontece na matriz da mitocôndria.</p>') },
  { ns: 'C', url: 'Mitocondria', title: 'Mitocondria', redirect: 'CMitocôndria' },
  { ns: 'C', url: 'img/cell.png', title: 'img/cell.png', mime: 'image/png', content: Buffer.from('89504e470d0a1a0a', 'hex') },
  { ns: 'C', url: 'Index', title: 'Página principal', mime: 'text/html', content: page('Página principal', '<p>Bem-vindo.</p>') },
  { ns: 'M', url: 'Title', mime: 'text/plain', content: 'Wikipédia de teste' },
  { ns: 'M', url: 'Language', mime: 'text/plain', content: 'por' },
  { ns: 'M', url: 'Creator', mime: 'text/plain', content: 'Wikipedia' },
  { ns: 'M', url: 'Publisher', mime: 'text/plain', content: 'HiveDesk tests' },
  { ns: 'M', url: 'Description', mime: 'text/plain', content: 'Uma enciclopédia minúscula' },
  { ns: 'M', url: 'Name', mime: 'text/plain', content: 'wikipedia_pt_test' },
  { ns: 'W', url: 'mainPage', title: 'mainPage', redirect: 'CIndex' }
];

/** The body of the single cluster the writer makes from SAMPLE with perCluster 100 (the fixture input). */
export function sampleBody() {
  const items = SAMPLE.filter((e) => e.redirect == null).map((e) => ({ key: Buffer.from(e.ns + e.url), c: Buffer.isBuffer(e.content) ? e.content : Buffer.from(e.content) }));
  items.sort((a, b) => Buffer.compare(a.key, b.key));
  return clusterBody(items.map((x) => x.c));
}
