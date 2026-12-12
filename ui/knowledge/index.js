// Offline knowledge: encyclopedias, dictionaries and books (Kiwix ZIM files: Wikipedia, Wiktionary, Wikibooks,
// Gutenberg and more) to download once and read and search without internet. Tabs: My library (search, read,
// remove) and Get more (collections by language, the size picker mini / no pictures / full with the free disk
// space, download progress). The chat cites these packs offline. Engine side: knowledge.* (src/knowledge).
import { h, icon, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale, fmtBytes, fmtNumber, locale } from '../js/i18n.js';
import { notify } from '../js/notify.js';
import { definePanel, openPanel, call, ask } from '../js/panel.js';

const COLLECTIONS = ['wikipedia', 'wiktionary', 'wikibooks', 'wikiquote', 'wikivoyage', 'wikisource', 'gutenberg', 'stack_exchange'];
const LANGS = ['por', 'eng', 'spa', 'fra', 'deu', 'ita', 'jpn', 'kor', 'zho', 'rus'];
const LANG_OF = { pt: 'por', en: 'eng', es: 'spa', fr: 'fra', de: 'deu', it: 'ita', ja: 'jpn', ko: 'kor', zh: 'zho', ru: 'rus' };
const flavourKey = (f) => (['mini', 'nopic', 'maxi'].includes(f) ? f : 'maxi');

function build(host, ctx, opts = {}) {
  host.classList.add('wp');
  const S = { tab: opts.tab === 'get' ? 'get' : 'mine', st: null, hits: null, article: null, query: '', cat: null, collection: 'wikipedia', lang: LANG_OF[locale().slice(0, 2)] || 'eng', loading: false };
  const tabs = h('div', { class: 'wp-tabs', role: 'tablist' });
  const body = h('div', { class: 'wp-list' });
  host.append(tabs, body);

  async function load() {
    S.st = await call('knowledge.state', {}, { quiet: true });
    paint();
  }

  function paint() {
    clear(tabs);
    for (const id of ['mine', 'get']) tabs.append(h('button', { type: 'button', role: 'tab', class: 'wp-tab', 'aria-selected': String(S.tab === id), tx: `kn.zim.tab.${id}`, on: { click: () => { S.tab = id; S.article = null; if (id === 'get' && !S.cat) loadCatalog(); else paint(); } } }));
    clear(body);
    ctx.setSub?.(S.st ? t('kn.zim.sub', { n: S.st.packs.length }) : '');
    if (S.tab === 'get') paintGet(); else if (S.article) paintArticle(); else paintMine();
    body.append(h('p', { class: 'wp-muted', tx: 'kn.zim.credit' }));
  }

  /* ---------- my library ---------- */
  function paintMine() {
    const packs = S.st?.packs || [];
    body.append(h('p', { class: 'wp-muted', tx: 'kn.zim.intro' }));
    if (!packs.length) {
      body.append(h('div', { class: 'wp-empty' }, h('p', { tx: 'kn.zim.empty' }),
        h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'kn.zim.getFirst', on: { click: () => { S.tab = 'get'; loadCatalog(); } } })));
      paintDownloads();
      return;
    }
    const q = h('input', { class: 'wp-in wp-grow', type: 'search', value: S.query, tp: 'kn.zim.searchPh', on: { keydown: (e) => { if (e.key === 'Enter') search(q.value); } } });
    body.append(h('div', { class: 'wp-row' }, q, h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: () => search(q.value) } }, icon('search'), h('span', { tx: 'kn.zim.search' }))));
    if (S.hits) {
      if (!S.hits.length) body.append(h('div', { class: 'wp-empty', tx: 'kn.zim.noHits' }));
      for (const x of S.hits) {
        body.append(h('div', { class: 'wp-item' }, icon('book'),
          h('div', { class: 'wp-grow' }, h('b', { text: x.title }), h('span', { class: 'wp-muted', text: x.packTitle })),
          h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'kn.zim.read', on: { click: () => read(x.pack, x.url) } })));
      }
    }
    body.append(h('h3', { tx: 'kn.zim.packs' }));
    for (const p of packs) {
      body.append(h('div', { class: 'wp-item' }, icon('offline'),
        h('div', { class: 'wp-grow' }, h('b', { text: p.title }),
          h('span', { class: 'wp-muted', text: t('kn.zim.packLine', { lang: p.lang || '-', size: fmtBytes(p.bytes || 0), n: fmtNumber(p.articles || 0) }) }),
          p.license ? h('span', { class: 'wp-muted', text: t('kn.zim.license', { who: p.creator || p.publisher || p.title, license: p.license }) }) : null),
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'kn.zim.open', on: { click: () => read(p.id, '') } }),
        h('button', { type: 'button', class: 'ibtn', ta: 'wiring.remove', title: t('wiring.remove'), on: { click: async () => {
          if (!(await ask({ title: t('wiring.remove'), text: t('kn.zim.removeAsk', { title: p.title }), yes: t('wiring.remove') }))) return;
          if (await call('knowledge.remove', { id: p.id })) load();
        } } }, icon('trash'))));
    }
    paintDownloads();
  }

  function paintDownloads() {
    for (const j of S.st?.downloads || []) {
      if (j.state === 'done') continue;
      const pct = j.total ? Math.round((j.received / j.total) * 100) : 0;
      body.append(h('div', { class: 'wp-item', role: 'status' }, icon('download'),
        h('div', { class: 'wp-grow' }, h('b', { text: j.title }),
          h('span', { class: 'wp-muted', text: j.state === 'running' ? t('kn.zim.progress', { pct, got: fmtBytes(j.received), total: fmtBytes(j.total) }) : j.error?.message || t(`kn.zim.state.${j.state}`) }),
          j.state === 'running' ? h('div', { class: 'wp-bar' }, h('i', { style: `width:${pct}%` })) : null),
        j.state === 'running' ? h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'kn.zim.stop', on: { click: () => call('knowledge.cancel', { id: j.id }) } }) : null));
    }
  }

  async function search(query) {
    S.query = String(query || '').trim();
    if (!S.query) return;
    const r = await call('knowledge.search', { query: S.query, limit: 12 });
    S.hits = r?.hits || [];
    paint();
  }

  async function read(pack, url) {
    const r = await call('knowledge.read', { pack, url }, { timeout: 60000 });
    if (r) { S.article = r; paint(); }
  }

  function paintArticle() {
    const a = S.article;
    body.append(h('div', { class: 'wp-row' },
      h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => { S.article = null; paint(); } } }, icon('arrow'), h('span', { tx: 'wiring.back' })),
      h('h3', { class: 'wp-grow', text: a.title })));
    body.append(h('p', { class: 'wp-muted', text: t('kn.zim.from', { pack: a.packTitle, who: a.creator || a.packTitle, license: a.license || '-' }) }));
    const text = h('div', { class: 'wp-card wp-md', 'data-article': '' });
    for (const para of String(a.text || '').split(/\n{2,}/).slice(0, 400)) text.append(h('p', { text: para }));
    body.append(text);
  }

  /* ---------- get more ---------- */
  async function loadCatalog() {
    S.loading = true;
    paint();
    S.cat = await call('knowledge.catalog', { lang: S.lang, category: S.collection, count: 60 }, { timeout: 60000 });
    S.loading = false;
    paint();
  }

  function paintGet() {
    const lang = h('select', { class: 'wp-sel', 'aria-label': t('kn.zim.lang'), on: { change: () => { S.lang = lang.value; loadCatalog(); } } },
      [...LANGS.map((c) => h('option', { value: c, text: t(`kn.zim.l.${c}`), selected: c === S.lang })), h('option', { value: 'all', text: t('kn.zim.l.all'), selected: S.lang === 'all' })]);
    const coll = h('select', { class: 'wp-sel', 'aria-label': t('kn.zim.collection'), on: { change: () => { S.collection = coll.value; loadCatalog(); } } },
      COLLECTIONS.map((c) => h('option', { value: c, text: t(`kn.zim.c.${c}`), selected: c === S.collection })));
    body.append(h('p', { class: 'wp-muted', tx: 'kn.zim.getIntro' }), h('div', { class: 'wp-row' }, coll, lang));
    if (S.cat?.free != null) body.append(h('p', { class: 'wp-muted', text: t('kn.zim.free', { size: fmtBytes(S.cat.free) }) }));
    paintDownloads();
    if (S.loading) { body.append(h('div', { class: 'wp-empty', role: 'status', tx: 'wiring.working' })); return; }
    if (!S.cat) { body.append(h('div', { class: 'wp-empty', tx: 'kn.zim.noCatalog' })); return; }
    if (!S.cat.items?.length) { body.append(h('div', { class: 'wp-empty', tx: 'kn.zim.nothing' })); return; }
    for (const g of S.cat.items) {
      const sizes = h('div', { class: 'wp-row' });
      for (const f of g.flavours) {
        const label = `${t(`kn.zim.f.${flavourKey(f.flavour)}`)} · ${fmtBytes(f.size)}`;
        sizes.append(h('button', { type: 'button', class: `btn btn-xs ${f.installed ? 'btn-quiet' : f.fits ? 'btn-primary' : 'btn-quiet'}`, disabled: f.installed || !f.fits,
          title: f.installed ? t('kn.zim.have') : f.fits ? t('kn.zim.sizeHelp', { n: fmtNumber(f.articles || 0) }) : t('kn.zim.noRoom'),
          on: { click: () => get(g, f) } }, icon(f.installed ? 'check' : 'download'), h('span', { text: label })));
      }
      body.append(h('div', { class: 'wp-card' }, h('b', { text: g.title }), g.summary ? h('p', { class: 'wp-muted', text: g.summary }) : null,
        g.license ? h('p', { class: 'wp-muted', text: t('kn.zim.license', { who: g.author || g.title, license: g.license }) }) : null, sizes));
    }
  }

  async function get(g, f) {
    const r = await call('knowledge.download', { url: f.meta4, title: `${g.title} (${t(`kn.zim.f.${flavourKey(f.flavour)}`)})`, category: g.category, flavour: f.flavour, lang: g.lang }, { timeout: 60000 });
    if (r?.job) { notify({ title: t('kn.zim.started', { title: g.title }), tone: 'ok' }); load(); }
  }

  const off = net.on('live', (f) => {
    if (f.type !== 'knowledge.progress' || !S.st) return;
    const j = f.data || {};
    const list = S.st.downloads || (S.st.downloads = []);
    const i = list.findIndex((x) => x.id === j.id);
    if (i >= 0) list[i] = j; else list.push(j);
    if (j.state === 'done') { notify({ title: t('kn.zim.ready', { title: j.title }), tone: 'ok' }); load(); return; }
    if (j.state === 'failed') notify({ title: j.error?.message || t('wiring.failed'), tone: 'warn' });
    if (!S.article) paint();
  });
  const offL = onLocale(paint);
  ctx.onDispose?.(() => { off(); offL(); });
  load().then(() => { if (S.tab === 'get') loadCatalog(); });
}

definePanel({ id: 'knowledge', titleKey: 'kn.zim.title', icon: 'offline', size: [720, 620], build });

/** Opens Offline knowledge: mine | get. */
export const open = (tab) => openPanel('knowledge', { tab });

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('kn.zim.title'), label: t('kn.zim.title'), icon: 'offline', chat: true, run: () => open('mine') },
    { group: t('kn.zim.title'), label: t('kn.zim.pal.get'), icon: 'download', chat: true, run: () => open('get') }
  ]);
  window.hivedeskChat?.addFeatures?.({ knowledge: () => open() });
  window.hivedeskKnowledge = { open };
}
