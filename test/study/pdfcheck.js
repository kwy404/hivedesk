// A structural check of a PDF made by src/files/pdf.js: header, trailer, cross reference offsets that point
// at their objects, the page count and the text drawn on each page (content streams are not compressed).

/** @param {Uint8Array} bytes */
export function checkPdf(bytes) {
  const s = Buffer.from(bytes).toString('latin1');
  const problems = [];
  if (!s.startsWith('%PDF-1.')) problems.push('header');
  if (!/%%EOF\s*$/.test(s)) problems.push('eof');
  const sx = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(s);
  if (!sx || !s.startsWith('xref', +sx[1])) problems.push('startxref');
  else {
    const m = /xref\s+0 (\d+)\s+([\s\S]*?)trailer/.exec(s.slice(+sx[1]));
    const rows = m ? m[2].trim().split(/\s*\n\s*/) : [];
    rows.slice(1).forEach((row, i) => {
      const off = parseInt(row.slice(0, 10), 10);
      if (!s.startsWith(`${i + 1} 0 obj`, off)) problems.push(`xref ${i + 1}`);
    });
  }
  const count = +(/\/Type \/Pages[^>]*\/Count (\d+)/.exec(s)?.[1] || 0);
  const streams = [...s.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((x) => x[1]).filter((x) => /\bTj\b|\bTJ\b|\bTf\b/.test(x));
  const unesc = (t) => t.replace(/\\([()\\])/g, '$1');
  const pages = streams.map((st) => [...st.matchAll(/\((?:[^()\\]|\\.)*\)\s*Tj/g)].map((x) => unesc(x[0].replace(/\)\s*Tj$/, '').slice(1))).join(' '));
  return { ok: problems.length === 0 && count > 0, problems, count, pages, text: pages.join('\n') };
}
