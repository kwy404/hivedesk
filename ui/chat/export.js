// Turns an answer (markdown) into the content a file format wants: tables for CSV and XLSX, slides for PPTX,
// the markdown itself for PDF, DOCX, TXT, MD and HTML. Pure functions, tested in node.

/** Every markdown table of a text: [{ columns, rows }]. */
export function tablesOf(md) {
  const lines = String(md || '').split(/\r?\n/);
  const out = [];
  const sep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const cells = (l) => {
    let s = l.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim().replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1'));
  };
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].includes('|') || !sep(lines[i + 1])) continue;
    const columns = cells(lines[i]);
    const rows = [];
    let j = i + 2;
    while (j < lines.length && lines[j].includes('|') && lines[j].trim()) {
      const r = cells(lines[j++]);
      rows.push(columns.map((_, k) => typed(r[k] ?? '')));
    }
    out.push({ columns, rows });
    i = j - 1;
  }
  return out;
}

/** A cell as a number when it clearly is one (1.234,56 / 1,234.56 / 12% / R$ 10,00 stay readable). */
function typed(v) {
  const s = String(v).trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (/^-?\d{1,3}(\.\d{3})*,\d+$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
  if (/^-?\d+,\d+$/.test(s)) return Number(s.replace(',', '.'));
  return s;
}

/** Slides from "## Slide N: Title" blocks (or any ## heading), bullets and a "Notes:" line. */
export function slidesOf(md, fallbackTitle = '') {
  const slides = [];
  let cur = null;
  for (const raw of String(md || '').split(/\r?\n/)) {
    const line = raw.trim();
    const hd = /^#{1,3}\s+(?:(?:slide|slides|diapositivo|diapositiva|folie|diapo|слайд|スライド|슬라이드|幻灯片)\s*\d*\s*[:.)-]?\s*)?(.+)$/i.exec(line);
    if (hd) { cur = { title: hd[1].replace(/\*\*/g, '').trim(), bullets: [], notes: '' }; slides.push(cur); continue; }
    if (!cur) continue;
    const note = /^(?:\*\*)?(?:notes?|notas?|anotacoes|notizen|note|заметки|ノート|노트|备注)(?:\*\*)?\s*:\s*(.*)$/i.exec(line);
    if (note) { cur.notes = note[1].trim(); continue; }
    const b = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (b) cur.bullets.push(b[1].replace(/\*\*/g, '').trim());
    else if (line && cur.notes) cur.notes += ` ${line}`;
  }
  if (!slides.length) {
    const bullets = String(md || '').split(/\r?\n/).map((l) => /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(l.trim())?.[1]).filter(Boolean);
    slides.push({ title: fallbackTitle || 'hivedesk', bullets: bullets.slice(0, 8), notes: '' });
  }
  return slides;
}

/** Flashcards as CSV rows (front, back) from the first two column table. */
export function cardsOf(md) {
  const t = tablesOf(md).find((x) => x.columns.length >= 2);
  return t ? t.rows.map((r) => [String(r[0]), String(r[1])]) : [];
}

/** The content to send to files.make for a format. */
export function contentFor(format, md, title = '') {
  if (format === 'xlsx') {
    const tables = tablesOf(md);
    if (tables.length) return { sheets: tables.map((t, i) => ({ name: tables.length > 1 ? `${i + 1}` : (title || 'Sheet 1').slice(0, 31), columns: t.columns, rows: t.rows })) };
    return md;
  }
  if (format === 'csv') {
    const t = tablesOf(md)[0];
    if (!t) return md;
    return [t.columns, ...t.rows].map((r) => r.map((c) => { const s = String(c); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n') + '\n';
  }
  if (format === 'pptx') return { title, slides: slidesOf(md, title) };
  return md;
}

/** The formats offered under an answer: always PDF, DOCX, MD and TXT; tables add XLSX and CSV; slides add PPTX. */
export function formatsFor(md, task) {
  const list = ['pdf', 'docx'];
  if (tablesOf(md).length) list.push('xlsx', 'csv');
  if (task === 'slides' || /^#{1,3}\s+(?:slide|diapositiv|folie|слайд)/im.test(md)) list.push('pptx');
  list.push('md', 'txt');
  return [...new Set(list)];
}
