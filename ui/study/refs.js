// Study > References: the person picks a citation style (ABNT, APA 7, MLA 9, Chicago, Harvard, Vancouver, IEEE,
// ISO 690 or the style of their university or journal, found in the open CSL style collection and kept on this
// computer), types or pastes their sources, and gets the reference list and the in-text citations ready to copy.
// Engine side: study.cite.styles, study.cite.search, study.cite.get, study.refs.format (src/study/plugin.js).
import { h, icon, clear, copyText } from '../js/dom.js';
import { t, locale } from '../js/i18n.js';
import { notify } from '../js/notify.js';
import { call } from '../js/panel.js';
import { renderMarkdown } from '../chat/markdown.js';

const KEY_LIST = 'hivedesk.refs.list';
const KEY_STYLE = 'hivedesk.refs.style';
const KEY_MINE = 'hivedesk.refs.mine';
const TYPES = ['book', 'article', 'web', 'chapter', 'thesis', 'report'];
export const CSL_LINK = 'https://github.com/citation-style-language/styles';

const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? d; } catch { return d; } };
const keep = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const plain = (s) => String(s || '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1');

/** A record of src/study/refs.js from the simple form. */
export function formRecord(f) {
  const authors = String(f.authors || '').split(/\s*;\s*/).map((a) => a.trim()).filter(Boolean);
  const r = { type: TYPES.includes(f.type) ? f.type : 'book', authors, title: String(f.title || '').trim(), year: String(f.year || '').trim() };
  if (f.where) r[f.type === 'article' ? 'container' : f.type === 'web' ? 'container' : 'publisher'] = String(f.where).trim();
  if (f.place) r.place = String(f.place).trim();
  if (f.url) r.url = String(f.url).trim();
  if (f.type === 'web') r.accessed = new Date().toISOString().slice(0, 10);
  r.key = `${(authors[0] || r.title || 'ref').split(/[,\s]/)[0].normalize('NFD').replace(/[^\w]/g, '').toLowerCase()}${r.year || ''}${Math.random().toString(36).slice(2, 5)}`;
  return r;
}

/**
 * The references tab, painted into `body`. `S` is the panel state (kept between paints).
 * @param {HTMLElement} body
 * @param {{ refs?: object }} S
 * @param {() => void} repaint
 */
export function paintRefs(body, S, repaint) {
  const R = (S.refs ||= { list: load(KEY_LIST, []), style: load(KEY_STYLE, 'abnt'), mine: load(KEY_MINE, []), picks: null, out: null, found: null, attribution: null, loading: false });
  if (!R.picks && !R.loading) {
    R.loading = true;
    call('study.cite.styles', {}, { quiet: true }).then((r) => { R.picks = r?.picks || []; R.attribution = r?.attribution || null; R.loading = false; format(); });
  }

  async function format() {
    if (!R.list.length) { R.out = null; repaint(); return; }
    const r = await call('study.refs.format', { refs: R.list, style: R.style, lang: locale() }, { timeout: 60000 });
    R.out = r || null;
    repaint();
  }
  const setStyle = (id) => { R.style = id; keep(KEY_STYLE, id); format(); };

  /* style picker */
  const sel = h('select', { class: 'wp-sel', 'aria-label': t('kn.refs.style'), on: { change: () => setStyle(sel.value) } });
  const picks = R.picks || [];
  for (const p of picks) sel.append(h('option', { value: p.short, text: p.label, selected: p.short === R.style || p.id === R.style }));
  if (R.mine.length) {
    const g = h('optgroup', { label: t('kn.refs.mine') });
    for (const m of R.mine) g.append(h('option', { value: m.id, text: m.title, selected: m.id === R.style }));
    sel.append(g);
  }
  body.append(h('div', { class: 'wp-card' }, h('h3', { tx: 'kn.refs.title' }), h('p', { class: 'wp-muted', tx: 'kn.refs.intro' }),
    h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'kn.refs.style' }), sel)));

  /* my university or journal */
  const q = h('input', { class: 'wp-in wp-grow', type: 'search', tp: 'kn.refs.searchPh', on: { keydown: (e) => { if (e.key === 'Enter') search(); } } });
  const found = h('div', { class: 'wp-list' });
  async function search() {
    if (!q.value.trim()) return;
    clear(found).append(h('div', { class: 'wp-empty', role: 'status', tx: 'wiring.working' }));
    const r = await call('study.cite.search', { query: q.value.trim(), limit: 20 }, { timeout: 90000 });
    clear(found);
    if (!r) return;
    if (!r.results?.length) { found.append(h('div', { class: 'wp-empty', tx: 'kn.refs.none' })); return; }
    if (!r.full) found.append(h('p', { class: 'wp-muted', tx: 'kn.refs.offline' }));
    for (const s of r.results) {
      found.append(h('div', { class: 'wp-item' }, icon('book'),
        h('div', { class: 'wp-grow' }, h('b', { text: s.title }), h('span', { class: 'wp-muted', text: s.dependent ? t('kn.refs.journal') : t('kn.refs.general') })),
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'kn.refs.use', on: { click: () => use(s) } })));
    }
  }
  async function use(s) {
    const r = await call('study.cite.get', { style: s.name }, { timeout: 60000 });
    if (!r) return;
    if (!R.mine.some((m) => m.id === s.name)) { R.mine.unshift({ id: s.name, title: s.title }); R.mine = R.mine.slice(0, 20); keep(KEY_MINE, R.mine); }
    notify({ title: t('kn.refs.saved', { name: s.title }), tone: 'ok' });
    setStyle(s.name);
  }
  body.append(h('div', { class: 'wp-card' }, h('h3', { tx: 'kn.refs.find' }), h('p', { class: 'wp-muted', tx: 'kn.refs.findText' }),
    h('div', { class: 'wp-row' }, q, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'kn.refs.search', on: { click: search } })), found));

  /* add a source */
  const f = {
    type: h('select', { class: 'wp-sel', 'aria-label': t('kn.refs.type') }, TYPES.map((x) => h('option', { value: x, text: t(`kn.refs.t.${x}`) }))),
    authors: h('input', { class: 'wp-in', tp: 'kn.refs.authors' }),
    title: h('input', { class: 'wp-in', tp: 'kn.refs.titleF' }),
    year: h('input', { class: 'wp-in', inputmode: 'numeric', tp: 'kn.refs.year' }),
    where: h('input', { class: 'wp-in', tp: 'kn.refs.where' }),
    place: h('input', { class: 'wp-in', tp: 'kn.refs.place' }),
    url: h('input', { class: 'wp-in', type: 'url', tp: 'kn.refs.url' })
  };
  const paste = h('textarea', { class: 'wp-area', rows: 4, tp: 'kn.refs.pastePh' });
  const add = (items) => { R.list = [...R.list, ...items]; keep(KEY_LIST, R.list); format(); };
  body.append(h('div', { class: 'wp-card' }, h('h3', { tx: 'kn.refs.add' }), f.type, f.authors, f.title, f.year, f.where, f.place, f.url,
    h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.add', on: { click: () => {
      const v = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]));
      if (!v.title.trim()) { notify({ title: t('kn.refs.needTitle'), tone: 'warn' }); return; }
      add([formRecord(v)]);
    } } })),
    h('details', {}, h('summary', { class: 'wp-muted', tx: 'kn.refs.paste' }), paste,
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'wiring.add', on: { click: async () => {
        if (!paste.value.trim()) return;
        // the engine reads BibTeX and RIS; the formatted answer carries the records back through refs
        const r = await call('study.refs.format', { text: paste.value, style: R.style, lang: locale() }, { timeout: 60000 });
        if (!r?.formatted?.length) { notify({ title: t('kn.refs.notRead'), tone: 'warn' }); return; }
        if (Array.isArray(r.records)) add(r.records);
      } } })))));

  /* the result */
  if (R.list.length && R.out) {
    const lines = R.out.formatted || [];
    const box = h('div', { class: 'wp-card' }, h('h3', { tx: 'kn.refs.list' }),
      h('div', { class: 'wp-md', 'data-refs': '', html: renderMarkdown(lines.join('\n\n')) }),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => { copyText(lines.map(plain).join('\n\n')); notify({ title: t('kn.copied'), tone: 'ok' }); } } }, icon('copy'), h('span', { tx: 'kn.refs.copyList' }))));
    body.append(box);
    const cites = h('div', { class: 'wp-card' }, h('h3', { tx: 'kn.refs.inText' }));
    R.list.forEach((x, i) => {
      cites.append(h('div', { class: 'wp-item' },
        h('div', { class: 'wp-grow' }, h('b', { text: plain(R.out.cites?.[i] || '') }),
          R.out.narrative?.[i] && R.out.narrative[i] !== R.out.cites?.[i] ? h('span', { class: 'wp-muted', text: t('kn.refs.narrative', { text: plain(R.out.narrative[i]) }) }) : null,
          h('span', { class: 'wp-muted', text: x.title })),
        h('button', { type: 'button', class: 'ibtn', ta: 'kn.refs.copy', title: t('kn.refs.copy'), on: { click: () => { copyText(plain(R.out.cites?.[i] || '')); notify({ title: t('kn.copied'), tone: 'ok' }); } } }, icon('copy')),
        h('button', { type: 'button', class: 'ibtn', ta: 'wiring.remove', title: t('wiring.remove'), on: { click: () => { R.list = R.list.filter((_, k) => k !== i); keep(KEY_LIST, R.list); format(); } } }, icon('x'))));
    });
    body.append(cites);
  } else if (!R.list.length) body.append(h('div', { class: 'wp-empty', tx: 'kn.refs.empty' }));

  body.append(attribution(R.attribution));
}

/** The credit line the CSL styles ask for (CC BY-SA 3.0). */
export function attribution() {
  return h('p', { class: 'wp-muted', 'data-csl-credit': '' }, h('span', { tx: 'kn.refs.credit' }), ' ',
    h('a', { href: CSL_LINK, target: '_blank', rel: 'noopener', text: 'citation-style-language/styles' }), ' (CC BY-SA 3.0)');
}
