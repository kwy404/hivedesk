// Word documents (.docx): word/document.xml paragraphs in order, headings as "#" lines, lists as
// "- " items, tables as tab separated rows, then footnotes and endnotes. The title comes from
// docProps/core.xml.
import { openZip } from './zip.js';
import { walk, attr, decodeEntities, localName, innerText } from './xml.js';
import { cleanText } from './text.js';

const HEADING_STYLE = /^(heading|titre|titulo|título|ttulo|titolo|berschrift|überschrift|kop|rubrik|otsikko|nagłówek)\s*(\d)$/i;

/**
 * The text of a WordprocessingML body.
 * @param {string} xml word/document.xml (or footnotes.xml)
 */
export function wordXmlToText(xml) {
  const blocks = [];
  const tables = [];
  const paras = [];
  let para = null;
  let inText = false;
  let fallback = 0;
  let deleted = 0;
  let tabDefs = 0;
  const target = () => {
    const t = tables[tables.length - 1];
    return t && t.cell ? t.cell : blocks;
  };
  walk(xml, {
    open(name, attrs, self) {
      const n = localName(name);
      if (name === 'mc:Fallback') { if (!self) fallback++; return; }
      if (fallback) return;
      switch (n) {
        case 'p': if (!self) { para = { text: '', heading: 0, list: -1 }; paras.push(para); } break;
        case 'tabs': if (!self) tabDefs++; break;
        case 'pStyle': {
          const v = attr(attrs, 'val') || '';
          const m = HEADING_STYLE.exec(v);
          if (para && m) para.heading = Number(m[2]);
          else if (para && /^(title|titel|titre|título)$/i.test(v)) para.heading = 1;
          else if (para && /^subtitle$/i.test(v)) para.heading = 2;
          else if (para && /^list/i.test(v) && para.list < 0) para.list = 0;
          break;
        }
        case 'outlineLvl': { const v = Number(attr(attrs, 'val')); if (para && v >= 0 && v < 9 && !para.heading) para.heading = v + 1; break; }
        case 'ilvl': if (para) para.list = Math.max(0, Number(attr(attrs, 'val')) || 0); break;
        case 'numPr': if (para && para.list < 0) para.list = 0; break;
        case 't': if (!self) inText = true; break;
        case 'delText': if (!self) deleted++; break;
        case 'tab': if (para && !tabDefs) para.text += tables.length ? ' ' : '\t'; break;
        case 'br': case 'cr': if (para) para.text += '\n'; break;
        case 'noBreakHyphen': if (para) para.text += '-'; break;
        case 'softHyphen': break;
        case 'sym': { const c = parseInt(attr(attrs, 'char') || '', 16); if (para && c >= 32 && !(c >= 0xf000 && c <= 0xf0ff)) para.text += String.fromCharCode(c); break; }
        case 'footnoteReference': case 'endnoteReference': { const id = attr(attrs, 'id'); if (para && id) para.text += `[${id}]`; break; }
        case 'tbl': tables.push({ rows: [], row: null, cell: null }); break;
        case 'tr': if (tables.length) tables[tables.length - 1].row = []; break;
        case 'tc': if (tables.length) tables[tables.length - 1].cell = []; break;
        default: break;
      }
    },
    close(name) {
      const n = localName(name);
      if (name === 'mc:Fallback') { if (fallback) fallback--; return; }
      if (fallback) return;
      switch (n) {
        case 't': inText = false; break;
        case 'tabs': if (tabDefs) tabDefs--; break;
        case 'delText': if (deleted) deleted--; break;
        case 'p': {
          if (!para) break;
          let s = para.text.replace(/[  ]+/g, ' ').trim();
          if (s) {
            if (para.heading) s = `${'#'.repeat(Math.min(6, para.heading))} ${s}`;
            else if (para.list >= 0) s = `${'  '.repeat(para.list)}- ${s}`;
            target().push(s);
          }
          paras.pop();
          para = paras[paras.length - 1] || null;
          break;
        }
        case 'tc': { const t = tables[tables.length - 1]; if (t && t.cell) { t.row?.push(t.cell.join(' ').replace(/\s+/g, ' ').trim()); t.cell = null; } break; }
        case 'tr': { const t = tables[tables.length - 1]; if (t && t.row) { if (t.row.some(Boolean)) t.rows.push(t.row.join('\t').replace(/\t+$/, '')); t.row = null; } break; }
        case 'tbl': {
          const t = tables.pop();
          if (!t) break;
          const text = t.rows.join('\n');
          if (!text) break;
          const parent = tables[tables.length - 1];
          if (parent && parent.cell) parent.cell.push(t.rows.join('; '));
          else blocks.push(text);
          break;
        }
        default: break;
      }
    },
    text(raw) {
      if (fallback || deleted || !inText || !para) return;
      para.text += decodeEntities(raw);
    }
  });
  return blocks;
}

const ITEM = /^\s*(- |\d+\. )/;

/** Joins blocks with blank lines, keeping consecutive list items together. */
export function joinBlocks(blocks) {
  let out = '';
  blocks.forEach((b, i) => { out += i === 0 ? b : (ITEM.test(b) && ITEM.test(blocks[i - 1]) ? '\n' : '\n\n') + b; });
  return out;
}

// Footnotes or endnotes: each note with its id, separators skipped.
function notesText(xml, kind) {
  const out = [];
  const re = new RegExp(`<w:${kind}\\b([^>]*)>([\\s\\S]*?)</w:${kind}>`, 'g');
  let m;
  while ((m = re.exec(xml))) {
    const type = attr(m[1], 'type');
    if (type === 'separator' || type === 'continuationSeparator' || type === 'continuationNotice') continue;
    const body = wordXmlToText(m[2]).join(' ').trim();
    if (body) out.push(`[${attr(m[1], 'id')}] ${body}`);
  }
  return out;
}

/** Title from docProps/core.xml (dc:title). */
export function coreTitle(zip) {
  const core = zip.text('docProps/core.xml');
  const m = core && /<dc:title[^>]*>([\s\S]*?)<\/dc:title>/.exec(core);
  return m ? innerText(m[1]).trim() : '';
}

/**
 * Extracts a .docx.
 * @param {Buffer|ReturnType<typeof openZip>} input
 * @returns {{ text: string, title: string, warnings: string[] }}
 */
export function extractDocx(input) {
  const zip = Buffer.isBuffer(input) ? openZip(input) : input;
  const warnings = [];
  // The main part is usually word/document.xml; [Content_Types].xml names it otherwise.
  let main = 'word/document.xml';
  if (!zip.has(main)) {
    const ct = zip.text('[Content_Types].xml') || '';
    const m = /PartName="\/([^"]+)"[^>]*ContentType="application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document\.main\+xml"/.exec(ct);
    if (m) main = m[1];
  }
  const xml = zip.text(main);
  if (xml === null) return { text: '', title: '', warnings: ['missing_main_part'] };
  const parts = wordXmlToText(xml);
  for (const [file, kind, label] of [['word/footnotes.xml', 'footnote', 'Footnotes'], ['word/endnotes.xml', 'endnote', 'Endnotes']]) {
    try {
      const x = zip.text(file);
      const notes = x ? notesText(x, kind) : [];
      if (notes.length) parts.push(`${label}:\n${notes.join('\n')}`);
    } catch { warnings.push('notes_unreadable'); }
  }
  return { text: cleanText(joinBlocks(parts)), title: coreTitle(zip), warnings };
}
