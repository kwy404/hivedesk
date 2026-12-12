// The SVG studio's engine side: drawings from words through the local chat model (an icon, a set of icons in one
// style, a logo, an illustration, an edit of a drawing), charts and flow diagrams from numbers or words (the model
// only fills in the data), patterns, and the saved drawings. Every SVG a model writes is cleaned (sanitize.js) and
// made small (optimize.js) before the window sees it.
//   svg.status {} -> { model }
//   svg.generate { kind: icon|icons|logo|art|pattern|chart|diagram, prompt, style?, count?, size? } -> { svg, ... } | { jobId, pending }
//     model work runs as a job: live svg.progress { jobId, done, count, item }, svg.done { jobId, items: [{ name, svg }] }, svg.error
//   svg.edit { svg, request } -> { jobId, pending } (svg.done items[0] is the edited drawing)
//   svg.save { id?, name, svg } -> { id }   svg.list {} -> { items }   svg.open { id } -> { name, svg }   svg.remove { id }
// Routes: GET /api/svg/file?id=[&download=1], GET /api/svg/lib/<module>.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { checkContent, refusalKey } from '../policy/content.js';
import { sanitizeSvg } from './sanitize.js';
import { optimizeSvg } from './optimize.js';
import { promptFor, parseList, styleIcon, patternSvg, patternFromWords, chartSvg, chartFromText, parseFlow, flowSvg, ICON_STYLES } from './generate.js';
import { pathBBox, parsePath, shapeToPath, transformPath, parseTransform, multiply, IDENTITY } from './path.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIBS = ['path', 'sanitize', 'optimize', 'trace', 'generate', 'animate', 'export'];
const ID_RE = /^svg_[a-z0-9]{6,24}$/;

export class SvgError extends Error {
  constructor(code, message, extra) { super(message); this.code = code; if (extra) Object.assign(this, extra); }
}

/** The drawing's extent, for a root with no size at all. */
export function treeBox(tree) {
  const all = [];
  const walk = (n, m) => {
    const mm = n.attrs?.transform ? multiply(m, parseTransform(n.attrs.transform)) : m;
    const d = n.tag && shapeToPath(n.tag, n.attrs || {});
    if (d) all.push(...transformPath(parsePath(d), mm));
    for (const c of n.children || []) if (c.tag && c.tag !== 'defs') walk(c, mm);
  };
  walk(tree, IDENTITY);
  return pathBBox(all);
}

/** Model SVG to clean, small SVG (throws bad_svg when there is none). */
export function cleanModelSvg(text, { icon = null } = {}) {
  const s = sanitizeSvg(text, { bbox: treeBox });
  const styled = icon ? styleIcon(s.svg, icon) : s.svg;
  return { svg: optimizeSvg(styled, { keepIds: true }).svg, warnings: s.warnings };
}

/**
 * @param {{ home: string, bus?: object, turn?: Function }} o turn: the chat model ({ messages, options }) => { text }
 */
export function createSvgEngine(o) {
  const dir = path.join(o.home, 'svg', 'files');
  const jobs = new Map();
  const live = (type, data) => o.bus?.live?.(type, data);
  const newId = (p) => `${p}_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;

  async function ask(system, user, maxTokens = 2400) {
    if (!o.turn) throw new SvgError('no_model', 'no chat model is loaded');
    const r = await o.turn({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], options: { maxTokens, temperature: 0.3 } });
    return String(r?.text || '');
  }
  /** One drawing from the model, retried once when the answer has no usable SVG. */
  async function draw(kind, subject, extra = {}) {
    const p = promptFor(kind, { subject, ...extra });
    let last = null;
    for (let tries = 0; tries < 2; tries++) {
      const text = await ask(p.system, tries ? `${p.user}\n\nAnswer with the <svg> element only.` : p.user, kind === 'art' ? 3600 : 2000);
      try { return cleanModelSvg(text, { icon: kind === 'icon' ? { style: extra.style || 'line', size: extra.size || 24 } : null }); } catch (err) { last = err; }
    }
    throw new SvgError('bad_svg', String(last?.message || 'the model did not write an SVG'));
  }

  function runJob(fn) {
    const jobId = newId('sj');
    jobs.set(jobId, { state: 'running' });
    Promise.resolve().then(() => fn(jobId))
      .then((items) => { jobs.set(jobId, { state: 'done', items }); live('svg.done', { jobId, items }); })
      .catch((err) => { jobs.set(jobId, { state: 'error' }); live('svg.error', { jobId, code: err.code || 'failed', message: String(err.message || err) }); })
      .finally(() => setTimeout(() => jobs.delete(jobId), 30 * 60000).unref?.());
    return { jobId, pending: true };
  }

  async function generate(d = {}) {
    const kind = String(d.kind || 'icon');
    const prompt = String(d.prompt || '').trim().slice(0, 1500);
    const c = checkContent(prompt, { kind: 'image' });
    if (c.blocked) return { refused: true, rule: c.rule, message: c.message, key: refusalKey(c.rule) };
    if (kind === 'pattern') {
      const w = patternFromWords(prompt);
      return { ...patternSvg({ ...w, ...(d.pattern || {}) }), source: 'rules' };
    }
    if (kind === 'chart') {
      let data = d.data || chartFromText(prompt);
      let source = 'rules';
      if (!data && o.turn) {
        const text = await ask('You turn requests into chart data. Answer with JSON only: {"type":"bar|line|area|pie|donut","title":"...","labels":["..."],"series":[{"name":"...","values":[numbers]}]}. Use the numbers the user gives; when none are given, make plausible example numbers and keep the title honest about that.', prompt, 800).catch(() => '');
        try { const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); if (Array.isArray(j.labels) && Array.isArray(j.series)) { data = j; source = 'model'; } } catch { /* rules below */ }
      }
      if (!data) return { needsData: true };
      const type = d.type || data.type || (/pizza|pie|torta|camembert|kuchen|круг/i.test(prompt) ? 'pie' : /linha|line|linea|ligne|linie|линия|tend/i.test(prompt) ? 'line' : 'bar');
      return { svg: chartSvg({ ...data, type, title: d.title ?? data.title ?? '' }), data: { ...data, type }, source };
    }
    if (kind === 'diagram') {
      let g = parseFlow(prompt);
      let source = 'rules';
      if (g.edges.length < 1 && o.turn) {
        const text = await ask('You turn requests into flow diagrams. Answer only with lines "step -> next step", one arrow per line, short step names (at most 4 words), at most 14 steps, in the language of the request.', prompt, 600).catch(() => '');
        const m = parseFlow(text);
        if (m.edges.length) { g = m; source = 'model'; }
      }
      if (!g.edges.length) return { needsData: true };
      return { svg: flowSvg({ ...g, dir: d.dir }), flow: g, source };
    }
    if (!o.turn) return { needsModel: true };
    const style = ICON_STYLES[d.style] ? d.style : 'line';
    const size = [16, 20, 24, 32, 48].includes(Number(d.size)) ? Number(d.size) : 24;
    if (kind === 'icons') {
      const count = Math.max(2, Math.min(16, Math.round(Number(d.count) || 8)));
      return runJob(async (jobId) => {
        let names = Array.isArray(d.names) && d.names.length ? d.names.slice(0, count) : null;
        if (!names) {
          const text = await ask(`List ${count} distinct icon subjects for the theme the user gives, one per line, 1 to 3 words each, in the language of the request, nothing else.`, prompt, 300);
          names = parseList(text, count);
          if (!names.length) names = [prompt];
        }
        const items = [];
        for (const [i, name] of names.entries()) {
          try { items.push({ name, ...(await draw('icon', `${name} (part of a set: ${prompt})`, { style, size })) }); } catch (err) { items.push({ name, error: err.code || 'failed' }); }
          live('svg.progress', { jobId, done: i + 1, count: names.length, item: items[items.length - 1] });
        }
        return items;
      });
    }
    const k = ['icon', 'logo', 'art'].includes(kind) ? kind : 'icon';
    return runJob(async () => [{ name: prompt.slice(0, 40), ...(await draw(k, prompt, { style, size, palette: d.palette || [] })) }]);
  }

  async function edit(d = {}) {
    const request = String(d.request || '').trim().slice(0, 1000);
    if (!request) throw new SvgError('bad_request', 'say what to change');
    const c = checkContent(request, { kind: 'image' });
    if (c.blocked) return { refused: true, rule: c.rule, message: c.message, key: refusalKey(c.rule) };
    if (!o.turn) return { needsModel: true };
    const before = sanitizeSvg(String(d.svg || ''), { bbox: treeBox }).svg;
    return runJob(async () => {
      const p = promptFor('edit', { subject: request, svg: before });
      const text = await ask(p.system, p.user, 4000);
      return [{ name: 'edit', ...cleanModelSvg(text) }];
    });
  }

  const metaOf = (id) => { if (!ID_RE.test(String(id || ''))) return null; try { return JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8')); } catch { return null; } };
  function save(d = {}) {
    const s = sanitizeSvg(String(d.svg || ''), { bbox: treeBox });
    fs.mkdirSync(dir, { recursive: true });
    const id = metaOf(d.id) ? d.id : newId('svg');
    const name = String(d.name || 'drawing').replace(/[^\p{L}\p{N} ._()-]+/gu, '').trim().slice(0, 80) || 'drawing';
    fs.writeFileSync(path.join(dir, `${id}.svg`), s.svg);
    const meta = { id, name, bytes: Buffer.byteLength(s.svg), viewBox: s.viewBox, updatedAt: new Date().toISOString(), createdAt: metaOf(id)?.createdAt || new Date().toISOString() };
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(meta));
    return { ...meta, url: `/api/svg/file?id=${id}` };
  }
  function list() {
    let names = [];
    try { names = fs.readdirSync(dir).filter((x) => /^svg_[a-z0-9]+\.json$/.test(x)); } catch { return { items: [] }; }
    return { items: names.map((x) => metaOf(x.slice(0, -5))).filter(Boolean).map((m) => ({ ...m, url: `/api/svg/file?id=${m.id}` })).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 300) };
  }
  function open(d = {}) {
    const m = metaOf(d.id);
    if (!m) throw new SvgError('not_found', 'that drawing is gone');
    return { ...m, svg: fs.readFileSync(path.join(dir, `${m.id}.svg`), 'utf8') };
  }
  function remove(d = {}) {
    const m = metaOf(d.id);
    if (!m) return { removed: false };
    for (const ext of ['svg', 'json']) fs.rmSync(path.join(dir, `${m.id}.${ext}`), { force: true });
    return { removed: true };
  }
  const filePath = (id) => (metaOf(id) ? path.join(dir, `${id}.svg`) : null);

  return { status: () => ({ model: !!o.turn, styles: Object.keys(ICON_STYLES) }), generate, edit, job: (d = {}) => jobs.get(String(d.jobId || '')) || { state: 'unknown' }, save, list, open, remove, filePath, meta: metaOf };
}

export default function svgPlugin({ bus, server, config = {}, turn }) {
  if (!config.home) return null;
  const engine = createSvgEngine({ home: config.home, bus, turn });
  const PASS = ['bad_request', 'not_found', 'forbidden', 'bad_svg', 'no_model'];
  const wrap = (fn) => async (d) => {
    if (d && typeof d === 'object' && d.as) throw Object.assign(new Error('the SVG studio is for the person at this computer'), { code: 'forbidden' });
    try { return await fn(d || {}); } catch (err) { throw Object.assign(new Error(String(err.message || err)), { code: PASS.includes(err.code) ? err.code : 'internal' }); }
  };
  for (const name of ['status', 'generate', 'edit', 'job', 'save', 'list', 'open', 'remove']) server.command(`svg.${name}`, wrap(engine[name]));
  server.route('GET', '/api/svg/file', (req, res, url) => {
    const id = url.searchParams.get('id') || '';
    const f = engine.filePath(id);
    if (!f || !fs.existsSync(f)) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"error":{"code":"not_found"}}'); }
    const m = engine.meta(id);
    const head = { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox" };
    if (url.searchParams.get('download') === '1') head['content-disposition'] = `attachment; filename="${String(m?.name || id).replace(/[^\w.-]+/g, '_')}.svg"`;
    res.writeHead(200, head);
    fs.createReadStream(f).pipe(res);
  });
  for (const name of LIBS) {
    server.route('GET', `/api/svg/lib/${name}.js`, (req, res) => {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(path.join(HERE, `${name}.js`)));
    });
  }
  return engine;
}
