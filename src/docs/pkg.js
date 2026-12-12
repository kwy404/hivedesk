// Package helpers shared by the office readers and writers: a ZIP package opened by part name, OPC
// relationships, images as data URLs and unit conversions. Isomorphic (no node: imports).
import { unzipAsync, zipAsync, zip } from '../files/zip.js';
import { fromUtf8, utf8, toBase64, fromDataUrl, imageInfo } from '../files/util.js';
import { parseXml, kids, at, esc } from './xml.js';

export { toBase64, fromDataUrl, imageInfo, utf8, fromUtf8, esc };

/** Units: EMU per point, twips per point, twips per cm. */
export const EMU_PT = 12700;
export const TWIP_CM = 1440 / 2.54;

/**
 * Opens a ZIP package (OOXML or OpenDocument).
 * @param {Uint8Array|ArrayBuffer} input
 */
export async function openPackage(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let entries;
  try { entries = await unzipAsync(bytes); } catch (e) { throw Object.assign(new Error(`not a valid office file: ${e.message}`), { code: 'bad_file' }); }
  const map = new Map();
  for (const e of entries) if (e.data) map.set(e.name.replace(/^\//, ''), e.data);
  const xmlCache = new Map();
  const pkg = {
    names: () => [...map.keys()],
    has: (n) => map.has(norm(n)),
    bytes: (n) => map.get(norm(n)) || null,
    text: (n) => { const b = map.get(norm(n)); return b ? fromUtf8(b) : null; },
    /** The parsed XML of a part (cached), or null. */
    xml(n) {
      const k = norm(n);
      if (!xmlCache.has(k)) { const t = pkg.text(k); xmlCache.set(k, t == null ? null : parseXml(t, { keepSpace: true })); }
      return xmlCache.get(k);
    },
    /** The relationships of a part: id to { target (resolved part name or URL), type, external }. */
    rels(part) {
      const k = norm(part);
      const slash = k.lastIndexOf('/');
      const dir = slash < 0 ? '' : k.slice(0, slash);
      const relsName = `${dir ? `${dir}/` : ''}_rels/${k.slice(slash + 1)}.rels`;
      const out = {};
      const root = pkg.xml(relsName);
      for (const r of kids(kids(root, 'Relationships')[0], 'Relationship')) {
        const external = at(r, 'TargetMode') === 'External';
        const t = at(r, 'Target') || '';
        out[at(r, 'Id')] = { target: external ? t : resolvePart(dir, t), type: (at(r, 'Type') || '').split('/').pop(), external };
      }
      return out;
    },
    /** An image part as a data URL, or null. */
    dataUrl(n) {
      const b = pkg.bytes(n);
      return b ? toDataUrl(b, mimeOf(n, b)) : null;
    }
  };
  return pkg;
}

const norm = (n) => String(n || '').replace(/^\//, '');

/** A part name from a relationship target relative to a folder. */
export function resolvePart(dir, target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = dir ? dir.split('/') : [];
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

/** The mime type of an image by its bytes or file name. */
export function mimeOf(name, bytes) {
  const info = bytes ? imageInfo(bytes) : null;
  if (info) return `image/${info.type}`;
  const ext = String(name).split('.').pop().toLowerCase();
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp', emf: 'image/emf', wmf: 'image/wmf' }[ext] || 'application/octet-stream';
}

/** A data URL of bytes. */
export const toDataUrl = (bytes, mime) => `data:${mime};base64,${toBase64(bytes)}`;

/** The file extension for an image mime type. */
export const extOf = (mime) => ({ 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/webp': 'webp', 'image/bmp': 'bmp' }[mime] || 'bin');

/**
 * Image bytes and pixel size of a data URL (PNG and JPEG sizes are read from the bytes).
 * @returns {{ data: Uint8Array, mime: string, ext: string, width: number, height: number } | null}
 */
export function imageOf(src) {
  const d = fromDataUrl(src);
  if (!d) return null;
  const info = imageInfo(d.data);
  const mime = info ? `image/${info.type}` : d.mime;
  return { data: d.data, mime, ext: extOf(mime), width: info?.width || 0, height: info?.height || 0 };
}

/**
 * Writes a ZIP package. Entries: { name, data: string|Uint8Array }. The first entry stays first (ODF needs
 * "mimetype" first and stored). Deflates where the runtime can, unless opts.store.
 */
export async function writePackage(entries, opts = {}) {
  const list = entries.map((e) => ({ name: e.name, data: typeof e.data === 'string' ? utf8(e.data) : e.data }));
  if (opts.store) return zip(list);
  return zipAsync(list);
}

/** An OPC relationships part. */
export function relsXml(rels) {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + rels.map((r) => `<Relationship Id="${esc(r.id)}" Type="${r.type.includes('://') ? r.type : `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${r.type}`}" Target="${esc(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('')
    + '</Relationships>';
}

/** A [Content_Types].xml part. */
export function contentTypesXml(overrides, defaults = {}) {
  const d = { rels: 'application/vnd.openxmlformats-package.relationships+xml', xml: 'application/xml', png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp', ...defaults };
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + Object.entries(d).map(([e, t]) => `<Default Extension="${e}" ContentType="${t}"/>`).join('')
    + Object.entries(overrides).map(([p, t]) => `<Override PartName="/${p}" ContentType="${t}"/>`).join('')
    + '</Types>';
}

/** docProps/core.xml with a title. */
export function coreXml(title = '', when = new Date()) {
  const iso = when.toISOString().replace(/\.\d+Z$/, 'Z');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + `<dc:title>${esc(title)}</dc:title><dc:creator>hivedesk</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`;
}

/** The title in docProps/core.xml, or ''. */
export function coreTitle(pkg) {
  const root = pkg.xml('docProps/core.xml');
  if (!root) return '';
  const find = (n) => { for (const c of kids(kids(root)[0])) if (c.name.endsWith(':title') || c.name === 'title') return c; return n; };
  const t = find(null);
  return t ? t.children.filter((x) => typeof x === 'string').join('').trim() : '';
}

/** #rrggbb of an OOXML hex color ("FF0000", "auto" gives undefined). */
export const hexColor = (v) => (typeof v === 'string' && /^[0-9a-fA-F]{6}$/.test(v) ? `#${v.toLowerCase()}` : undefined);

/** An OOXML hex color of #rrggbb. */
export const ooColor = (c) => String(c || '#000000').replace('#', '').toUpperCase();
