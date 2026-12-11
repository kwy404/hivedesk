// Validity checks for generated files, used by the files tests: a strict PDF structure check (header,
// every xref offset points at its object, startxref points at the xref table, trailer has a Root, every
// content stream Length matches), a well-formedness check for XML parts, and the zip reader of the
// extract module for OOXML packages.
import { extractPdf } from '../../src/extract/pdf.js';
import { openZip } from '../../src/extract/zip.js';

const latin = (b) => Buffer.from(b).toString('latin1');

/** Throws when the PDF bytes are not a structurally valid PDF; returns { pages, text }. */
export async function checkPdf(bytes) {
  const s = latin(bytes);
  if (!s.startsWith('%PDF-1.')) throw new Error('pdf: no header');
  if (!/%%EOF\s*$/.test(s)) throw new Error('pdf: no %%EOF');
  const sx = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(s);
  if (!sx) throw new Error('pdf: no startxref');
  const xrefAt = Number(sx[1]);
  if (s.slice(xrefAt, xrefAt + 4) !== 'xref') throw new Error('pdf: startxref does not point at xref');
  const head = /^xref\n0 (\d+)\n/.exec(s.slice(xrefAt));
  if (!head) throw new Error('pdf: bad xref head');
  const n = Number(head[1]);
  const rows = s.slice(xrefAt + head[0].length).split('\n').slice(0, n);
  rows.forEach((row, i) => {
    if (i === 0) return;
    const off = Number(row.slice(0, 10));
    if (!s.startsWith(`${i} 0 obj`, off)) throw new Error(`pdf: xref entry ${i} points at the wrong place`);
  });
  if (!/trailer\s*<<[^>]*\/Root \d+ 0 R/.test(s.slice(xrefAt))) throw new Error('pdf: trailer without Root');
  const re = /<< \/Length (\d+)[^\n]*>>\nstream\n/g;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = start + Number(m[1]);
    if (s.slice(end, end + 10) !== '\nendstream') throw new Error('pdf: stream length mismatch');
  }
  const r = await extractPdf(Buffer.from(bytes), { pageMarkers: false });
  if (r.error && r.error.code !== 'no_text') throw new Error(`pdf: reader says ${r.error.code}`);
  if (!r.pages) throw new Error('pdf: no pages');
  return { pages: r.pages, text: r.text };
}

/** Throws when an XML string is not well formed (balanced tags, one root, quoted attributes). */
export function checkXml(xml, label = 'xml') {
  const s = String(xml).replace(/^﻿/, '');
  const stack = [];
  let roots = 0;
  const re = /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|<|&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g;
  let m;
  while ((m = re.exec(s))) {
    const tok = m[0];
    if (tok === '<') throw new Error(`${label}: stray < at ${m.index}`);
    if (tok.startsWith('&')) throw new Error(`${label}: bad entity at ${m.index}`);
    if (!m[2]) continue;
    if (m[1]) {
      const top = stack.pop();
      if (top !== m[2]) throw new Error(`${label}: </${m[2]}> closes <${top}>`);
    } else if (!m[4]) {
      if (!stack.length) roots++;
      stack.push(m[2]);
    } else if (!stack.length) roots++;
  }
  if (stack.length) throw new Error(`${label}: unclosed <${stack[stack.length - 1]}>`);
  if (roots !== 1) throw new Error(`${label}: ${roots} root elements`);
  return true;
}

/** Opens an OOXML package, checks every .xml and .rels part, and returns { names, text(name) }. */
export function checkOoxml(bytes, required = []) {
  const z = openZip(Buffer.from(bytes));
  const names = z.names;
  for (const r of ['[Content_Types].xml', ...required]) if (!names.includes(r)) throw new Error(`ooxml: missing ${r}`);
  const text = (name) => z.text(name);
  for (const n of names) if (/\.(xml|rels)$/.test(n)) checkXml(text(n), n);
  return { names, text };
}
