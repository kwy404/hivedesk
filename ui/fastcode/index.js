// Fast code (Dev): how fast the coding models write (tokens per second of every coding turn), the time saved by
// search and replace edits, scaffolds and ghost text, the speed plan (draft model or n-gram lookup, KV cache
// reuse, parallel helpers), the ghost text switch, one-click scaffolds for common stacks, and the file the
// assistant is writing right now, streamed as it is written. The engine is src/fastcode.
import { h, clear, fmtDuration } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale } from '../js/i18n.js';
import { definePanel, openPanel, call } from '../js/panel.js';
import { setGhost, ghostOn } from './ghost.js';

const SCAFFOLD_IDS = ['static-site', 'vite-react', 'node-api', 'node-cli', 'python-cli', 'flask-api'];
let draft = null;
const drafts = new Set();

/** A tiny line of the recent tokens per second. */
export function sparkline(values, { width = 240, height = 40 } = {}) {
  const v = values.filter((x) => Number.isFinite(x));
  const svg = h('svg:svg', { attrs: { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none' }, class: 'fc-spark', 'aria-hidden': 'true' });
  if (v.length < 2) return svg;
  const max = Math.max(...v, 1);
  const step = width / (v.length - 1);
  const d = v.map((x, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)},${(height - 2 - (x / max) * (height - 4)).toFixed(1)}`).join(' ');
  svg.append(h('svg:path', { attrs: { d }, class: 'fc-spark-line' }));
  return svg;
}

const fmtTps = (x) => (Number.isFinite(x) && x > 0 ? (x >= 10 ? Math.round(x) : Math.round(x * 10) / 10) : '-');

function build(host, ctx) {
  const root = h('div', { class: 'wp fc' });
  host.append(root);
  let s = null;
  let lastScaffold = null;

  async function refresh() {
    const r = await call('fastcode.status', {}, { quiet: true });
    if (r) s = r;
    paint();
  }

  const stat = (key, value, sub) => h('div', { class: 'fc-stat' }, h('span', { tx: key }), h('b', { text: String(value) }), sub ? h('small', { text: sub }) : null);

  function speed() {
    const sp = s.speed || {};
    const saved = sp.saved || {};
    return h('section', { class: 'fc-sec' },
      h('div', { class: 'fc-stats' },
        stat('fastcode.tps', fmtTps(sp.tps), t('fastcode.tpsSub')),
        stat('fastcode.last', fmtTps(sp.last?.tps), sp.last ? t('fastcode.tokens', { n: sp.last.tokens || 0 }) : ''),
        stat('fastcode.saved', fmtDuration(saved.ms || 0), sp.estimated ? t('fastcode.estimated') : t('fastcode.turns', { n: sp.turns || 0 }))),
      sparkline((sp.recent || []).map((x) => x.tps)),
      h('ul', { class: 'fc-saved' },
        h('li', {}, h('span', { tx: 'fastcode.saved.diff' }), h('b', { text: fmtDuration(saved.diff || 0) })),
        h('li', {}, h('span', { tx: 'fastcode.saved.scaffold' }), h('b', { text: fmtDuration(saved.scaffold || 0) })),
        h('li', {}, h('span', { tx: 'fastcode.saved.fim' }), h('b', { text: fmtDuration(saved.fim || 0) }))),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'fastcode.reset', on: { click: async () => { await call('fastcode.stats.reset'); refresh(); } } })));
  }

  function plan() {
    const p = s.plan || {};
    const c = p.code;
    const par = s.parallel || {};
    const row = (key, value) => h('li', {}, h('span', { tx: key }), h('b', { text: value }));
    return h('section', { class: 'fc-sec' }, h('h3', { class: 'fc-h', tx: 'fastcode.plan' }),
      h('ul', { class: 'fc-plan' },
        row('fastcode.plan.model', p.model || t('fastcode.none')),
        row('fastcode.plan.spec', c ? (c.draftId ? t('fastcode.plan.draft', { id: c.draftId }) : c.ngram ? t('fastcode.plan.ngram') : t('fastcode.none')) : t('fastcode.none')),
        row('fastcode.plan.cache', c ? t('fastcode.plan.cacheOn', { n: c.cacheReuse, slots: c.slots }) : t('fastcode.plan.cacheOn', { n: 256, slots: 1 })),
        row('fastcode.plan.edit', p.coder?.edit?.id || t('fastcode.none')),
        row('fastcode.plan.think', p.coder?.think?.id || t('fastcode.none')),
        row('fastcode.plan.parallel', t(`fastcode.par.${['max', 'slots', 'ram'].includes(par.why) ? par.why : 'max'}`, { n: par.limit ?? 1 }))),
      c?.why?.includes('draft_no_ram') ? h('p', { class: 'wp-muted', tx: 'fastcode.plan.noRam' }) : null);
  }

  function ghost() {
    const f = s.fim || {};
    const sw = h('input', { type: 'checkbox', id: 'fc-ghost', role: 'switch', checked: ghostOn(), on: { change: (e) => setGhost(e.target.checked) } });
    return h('section', { class: 'fc-sec' }, h('h3', { class: 'fc-h', tx: 'fastcode.ghost' }),
      h('div', { class: 'wp-row' }, sw, h('label', { for: 'fc-ghost', tx: 'fastcode.ghost.on' })),
      h('p', { class: 'wp-muted', text: f.available ? t('fastcode.ghost.ready', { model: f.model || '' }) : t(`fastcode.ghost.${f.reason === 'no_server' ? 'noServer' : 'noCoder'}`) }),
      f.available ? h('p', { class: 'wp-muted', text: t('fastcode.ghost.count', { n: f.accepted || 0 }) }) : null);
  }

  function scaffolds() {
    const folder = h('input', { class: 'wp-in', id: 'fc-folder', type: 'text', tp: 'fastcode.sc.folder.ph', 'aria-label': t('fastcode.sc.folder') });
    const go = (id) => async () => {
      const r = await call('fastcode.scaffold', { id, folder: folder.value.trim() || id });
      if (r) { lastScaffold = r; paint(); }
    };
    return h('section', { class: 'fc-sec' }, h('h3', { class: 'fc-h', tx: 'fastcode.sc' }),
      h('p', { class: 'wp-muted', tx: 'fastcode.sc.intro' }),
      h('label', { class: 'fc-label', for: 'fc-folder', tx: 'fastcode.sc.folder' }), folder,
      h('div', { class: 'fc-scs' }, SCAFFOLD_IDS.map((id) => h('button', { type: 'button', class: 'btn btn-sm', tx: `fastcode.sc.${id}`, on: { click: go(id) } }))),
      lastScaffold ? h('p', { class: 'fc-done', role: 'status', text: t('fastcode.sc.done', { n: lastScaffold.written.length, dir: lastScaffold.dir, skipped: lastScaffold.skipped.length }) }) : null,
      lastScaffold?.run ? h('pre', { class: 'wp-pre', text: [...(lastScaffold.needs || []).map((n) => `# ${n}`), lastScaffold.run].join('\n') }) : null);
  }

  function writing() {
    return h('section', { class: 'fc-sec' }, h('h3', { class: 'fc-h', tx: 'fastcode.writing' }),
      draft ? [
        h('p', { class: 'fc-draft-path' }, h('b', { text: draft.path || '' }), ' ', h('span', { class: 'wp-muted', tx: draft.closed ? 'fastcode.writing.done' : 'fastcode.writing.now' })),
        h('pre', { class: 'wp-pre fc-draft', text: String(draft.text || '').slice(-6000) })
      ] : h('p', { class: 'wp-empty', tx: 'fastcode.writing.none' }));
  }

  function paint() {
    clear(root);
    if (!s) { root.append(h('p', { class: 'wp-empty', tx: 'fastcode.loading' })); return; }
    root.append(h('p', { class: 'wp-muted', tx: 'fastcode.intro' }), speed(), writing(), plan(), ghost(), scaffolds());
  }
  const paintDraft = () => {
    const old = root.querySelector('.fc-draft');
    if (old && draft) { old.textContent = String(draft.text || '').slice(-6000); old.scrollTop = old.scrollHeight; } else paint();
  };

  paint();
  refresh();
  drafts.add(paintDraft);
  const off = net.on('live', (f) => { if (f?.type === 'fastcode.stats' && s) { s.speed = f.data; paint(); } });
  const offL = onLocale(paint);
  ctx.onDispose?.(() => { off(); offL(); drafts.delete(paintDraft); });
}

definePanel({ id: 'fastcode', titleKey: 'fastcode.title', icon: 'code', size: [560, 640], min: [300, 360], css: '/fastcode/fastcode.css', build });

export const open = () => openPanel('fastcode');

let installed = false;
export function install() {
  if (installed) return;
  installed = true;
  // the file the assistant is writing streams here while the model types it, so a preview can follow along
  net.on('live', (f) => {
    if (f?.type !== 'code.event' || f.data?.type !== 'draft') return;
    draft = f.data;
    for (const fn of drafts) { try { fn(); } catch (err) { console.error(err); } }
    try { window.dispatchEvent(new CustomEvent('hivedesk:draft', { detail: f.data })); } catch { /* no window */ }
  });
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('fastcode.title'), label: t('fastcode.open'), icon: 'code', run: open },
    { group: t('fastcode.title'), label: t(ghostOn() ? 'fastcode.ghost.turnOff' : 'fastcode.ghost.turnOn'), icon: 'code', run: () => setGhost(!ghostOn()) }
  ]);
}
