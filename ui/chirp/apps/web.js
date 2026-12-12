// The .hive web in the Chirp window: a small sandboxed browser (address bar, back, reload, bookmarks) that only
// opens fictional name.hive addresses rendered by the engine (never real DNS, never the network: the frame has
// a sandbox and a CSP with no connections), the directory of characters' sites, and the user's own sites: buy a
// domain, build from a template, host files or a Dev mode folder, post the link on Chirp and read the
// analytics (visits, clicks, time on page, design comments, roasts, purchases, shares, viral spikes). Scam
// pages never get what was typed: the frame sends only which fields were filled, and the browser then shows the
// warning signs of a real phishing page. Optional "publish for real" hands the folder to Dev mode publishing.
import { h, icon, clear } from '../../js/dom.js';
import { t, fmtNumber } from '../../js/i18n.js';
import { run, cmd, frame, load, btn, empty, note, pill, sec, field, input, select, sheet, row, money, toast } from './kit.js';

const TABS = [{ id: 'browser', key: 'apps.web.browser', icon: 'globe' }, { id: 'directory', key: 'apps.web.directory', icon: 'compass' }, { id: 'mine', key: 'apps.web.mine', icon: 'code' }];
const META_CSP = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data:; font-src data:; connect-src \'none\'; form-action \'none\'; base-uri \'none\'">';
const SIGNS = ['domain', 'urgency', 'asksPassword', 'asksCard', 'noBrandSite', 'typos'];

/** Parses what the person typed or a page linked: { domain, path } or { outside: true } for anything else. */
export function parseAddress(raw, current = null) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (/^(https?:|mailto:|javascript:|data:|file:)/.test(s)) return { outside: true };
  if (s.startsWith('/') && current) return { domain: current, path: s };
  const m = /^(?:hive:\/\/|hivedesk:\/\/web\/)?([a-z0-9-]{1,30})(\.hive)?(\/[^\s]*)?$/.exec(s);
  if (!m) return { outside: true };
  if (!m[2] && current && !s.includes('/') && s.includes('.')) return { outside: true };
  return { domain: `${m[1]}.hive`, path: m[3] || '/' };
}

export function renderWeb(host, o = {}) {
  let st = null;
  const f = frame('web', TABS, (id) => show(id));
  clear(host).append(f.el);
  const refresh = async () => { st = await cmd('hiveweb.state', {}); f.setBalance(st.balance); return st; };

  /* ---------- the browser ---------- */
  const hist = [];
  let cur = null;
  let pending = null;
  const openTab = (domain) => { pending = domain; f.setTab('browser'); };
  const addr = h('input', { class: 'input ap-addr', type: 'text', spellcheck: false, autocapitalize: 'off', tp: 'apps.web.addrPh', ta: 'apps.web.addr' });
  const star = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'apps.web.bookmark' }, icon('star'));
  const marks = h('div', { class: 'ap-marks' });
  // the frame is made only when a page opens (with its srcdoc set first), never with an empty or about:blank src
  let frameEl = null;
  const frameWrap = h('div', { class: 'ap-frame-wrap' });
  const alertBox = h('div', { class: 'ap-alert-host' });
  const lockTag = h('span', { class: 'ap-lock' });
  const browser = h('div', { class: 'ap-browser' },
    h('div', { class: 'ap-bbar' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'apps.back', on: { click: back } }, icon('chevronL')), h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'apps.web.reload', on: { click: () => cur && open(cur.domain, cur.path, false) } }, icon('loop')), lockTag, addr, star,
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'apps.web.report', on: { click: report } }, icon('approval'))),
    marks, alertBox, frameWrap);
  addr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(addr.value); });
  star.addEventListener('click', async () => { if (!cur) return; const on = !(st?.bookmarks || []).includes(cur.domain); const r = await run('hiveweb.bookmark', { domain: cur.domain, on }); if (r) { st.bookmarks = r.bookmarks; paintMarks(); } });
  function paintMarks() {
    clear(marks).append(...(st?.bookmarks?.length ? st.bookmarks.map((d) => h('button', { type: 'button', class: 'ap-chip', text: d, on: { click: () => open(d, '/') } })) : [h('span', { class: 'ap-muted', tx: 'apps.web.noMarks' })]));
    star.classList.toggle('is-on', !!(cur && st?.bookmarks?.includes(cur.domain)));
  }
  function go(raw) {
    const a = parseAddress(raw, cur?.domain);
    if (!a) return;
    if (a.outside) { toast(t('apps.web.outside'), 'warn'); return; }
    open(a.domain, a.path);
  }
  async function open(domain, p = '/', push = true) {
    clear(alertBox);
    let r;
    try { r = await cmd('hiveweb.open', { domain, path: p }); } catch (err) { toast(t('apps.err.generic'), 'warn'); return; }
    if (push && cur) hist.push(cur);
    cur = { domain, path: p, info: r.info };
    addr.value = `${domain}${p === '/' ? '' : p}`;
    lockTag.replaceChildren(icon(r.info?.scam ? 'approval' : 'lock'));
    lockTag.title = t(r.info?.scam ? 'apps.web.notSecure' : 'apps.web.inWorld');
    const html = String(r.html || '');
    const doc = html.includes('<head>') ? html.replace('<head>', `<head>${META_CSP}`) : META_CSP + html;
    if (!frameEl) {
      frameEl = h('iframe', { class: 'ap-frame', title: t('apps.web.frame'), attrs: { sandbox: 'allow-scripts allow-forms', referrerpolicy: 'no-referrer' } });
      frameEl.srcdoc = doc;
      frameWrap.replaceChildren(frameEl);
    } else frameEl.srcdoc = doc;
    paintMarks();
  }
  /** Before any page: the bookmarks and the directory as a start page (no frame yet). */
  function startPage() {
    frameWrap.replaceChildren(h('div', { class: 'ap-start' }, h('p', { class: 'ap-muted', tx: 'apps.web.dirNote' }),
      h('div', { class: 'ap-chips' }, (st?.directory || []).slice(0, 12).map((x) => h('button', { type: 'button', class: 'ap-chip', text: x.domain, on: { click: () => open(x.domain, '/') } })))));
  }
  function back() { const prev = hist.pop(); if (prev) open(prev.domain, prev.path, false); }
  async function report() { if (!cur) return; const r = await run('hiveweb.report', { domain: cur.domain }); if (r) { toast(t(r.down ? 'apps.web.takenDown' : 'apps.web.reportedOk')); open(cur.domain, cur.path, false); } }
  function phished(r) {
    clear(alertBox).append(h('div', { class: 'ap-alert', role: 'alert' },
      h('div', { class: 'ap-alert-h' }, icon('approval'), h('b', { tx: 'apps.web.phishTitle' })),
      h('p', { tx: r.loss ? 'apps.web.phishLoss' : 'apps.web.phishNoLoss', txArgs: { amount: money(r.loss), brand: r.brand || '' } }),
      h('p', { class: 'ap-muted', tx: 'apps.web.phishSafe' }),
      h('h4', { tx: 'apps.web.signsTitle' }),
      h('ul', { class: 'ap-signs' }, (r.signs || SIGNS).map((k) => h('li', { tx: `apps.web.sign.${k}`, txArgs: { domain: r.domain, brand: r.brand || '' } }))),
      h('div', { class: 'ap-actions' }, btn('apps.web.reportSite', report, { kind: 'danger' }), btn('apps.web.leave', () => back()))));
  }
  const onMsg = async (e) => {
    if (!frameEl || e.source !== frameEl.contentWindow || !e.data?.hiveweb || !cur) return;
    const d = e.data;
    if (d.type === 'nav') go(String(d.href || ''));
    else if (d.type === 'buy') {
      sheet('apps.web.buyTitle', (body, close) => {
        body.append(note('apps.web.buyNote', { domain: cur.domain }), btn('apps.web.buyNow', async () => { const r = await run('hiveweb.buy', { domain: cur.domain, id: String(d.id) }); if (r) { close(); toast(t('apps.web.bought', { item: r.bought.name, price: money(r.bought.price) })); f.setBalance(r.balance); } }, { kind: 'primary' }));
      });
    } else if (d.type === 'form') {
      const fields = (Array.isArray(d.fields) ? d.fields : []).slice(0, 20).map((x) => ({ name: String(x?.name || ''), type: String(x?.type || ''), filled: !!x?.filled }));
      const r = await run('hiveweb.form', { domain: cur.domain, fields });
      if (r?.phished) phished(r); else if (r) toast(t('apps.web.formSent'));
    } else if (d.type === 'time') run('hiveweb.time', { domain: cur.domain, ms: Number(d.ms) || 0 });
  };
  window.addEventListener('message', onMsg);

  /* ---------- views ---------- */
  async function show(tab, arg) {
    const b = f.body;
    if (tab === 'browser') {
      clear(b).append(browser);
      await refresh().catch(() => null);
      paintMarks();
      const target = arg || pending;
      pending = null;
      if (target) go(target);
      else if (!cur) startPage();
      return null;
    }
    if (tab === 'directory') return load(b, async () => { await refresh(); return [note('apps.web.dirNote'), h('div', { class: 'ap-grid' }, st.directory.map((s) => h('button', { type: 'button', class: 'ap-card ap-site', on: { click: () => openTab(s.domain) } }, h('b', { text: s.title }), h('span', { class: 'ap-mono', text: s.domain }), h('span', { class: 'ap-muted', text: s.tagline || '' }), pill(`apps.web.tpl.${s.template}`)))) ]; }, 4);
    if (tab === 'mine') return load(b, async () => { await refresh(); return mine(); });
    if (tab === 'site') return load(b, () => siteView(arg), 3);
    return null;
  }

  function mine() {
    const dom = input('', { tp: 'apps.web.domainPh', max: 30 });
    return [
      sec('apps.web.buyDomain', note('apps.web.domainNote', { price: money(st.price) }), h('div', { class: 'ap-send' }, dom, h('span', { class: 'ap-mono', text: '.hive' }),
        btn('apps.web.buyDomainBtn', async () => { const r = await run('hiveweb.domain.buy', { domain: dom.value }); if (r) { toast(t('apps.web.domainOk', { domain: r.domain })); show('site', r.domain); } }, { kind: 'primary' }))),
      sec('apps.web.mySites', ...(st.mine.length ? st.mine.map((s) => row({ title: s.domain, sub: s.down ? t('apps.web.down') : t(`apps.web.tpl.${s.template}`), value: t('apps.web.visitsN', { n: fmtNumber(s.stats.visits) }), on: () => show('site', s.domain) })) : [empty('apps.web.noSites')]))
    ];
  }

  async function siteView(domain) {
    const a = await cmd('hiveweb.analytics', { domain });
    const s = a.stats;
    const tpl = select(st.templates.map((x) => ({ value: x, key: `apps.web.tpl.${x}` })), a.template === 'files' ? 'portfolio' : a.template);
    const title = input(a.title, { max: 60 });
    const tagline = input(a.tagline || '', { max: 120 });
    const files = h('input', { type: 'file', multiple: true, class: 'input', attrs: { accept: '.html,.htm,.css,.js,.json,.txt,.svg,.png,.jpg,.jpeg,.gif,.webp' } });
    const folderIn = input('', { tp: 'apps.web.folderPh', max: 400 });
    const shareText = input('', { tp: 'apps.web.sharePh', max: 200 });
    const upload = async () => {
      const list = [];
      for (const fl of [...files.files].slice(0, 80)) list.push({ name: fl.webkitRelativePath || fl.name, data: await toB64(fl) });
      const r = await run('hiveweb.host', { domain, files: list });
      if (r) { toast(t(r.down ? 'apps.web.takenDown' : 'apps.web.hosted')); show('site', domain); }
    };
    return [
      btn('apps.back', () => f.setTab('mine'), { ic: 'chevronL' }),
      h('div', { class: 'ap-hero' }, h('div', { class: 'ap-row-main' }, h('h2', { class: 'ap-h2 ap-mono', text: a.domain }), a.down ? h('p', { class: 'ap-warn', text: `${t('apps.web.down')} ${a.reason || ''}` }) : null),
        btn('apps.web.visit', () => openTab(domain), { ic: 'globe' }), a.down ? btn('apps.web.appeal', async () => { if (await run('hiveweb.appeal', { domain })) show('site', domain); }) : null),
      h('div', { class: 'ap-stats' }, stat('apps.web.visits', fmtNumber(s.visits)), stat('apps.web.clicks', `${fmtNumber(s.clicks)} (${fmtNumber(s.ctr)}%)`), stat('apps.web.time', t('apps.web.secs', { n: s.avgSecs })), stat('apps.web.sales', `${s.purchases} · ${money(s.revenue)}`), stat('apps.web.shares', fmtNumber(s.shares))),
      s.wave?.viral ? note('apps.web.viral') : null,
      sec('apps.web.chart', spark(s.series)),
      sec('apps.web.comments', ...(s.comments.length ? s.comments.slice().reverse().slice(0, 20).map((c) => row({ title: c.text, sub: c.name, extra: pill(c.kind === 'roast' ? 'apps.web.roast' : 'apps.web.design', c.kind === 'roast' ? 'ap-pill-bad' : 'ap-pill-on') })) : [empty('apps.web.noComments')])),
      sec('apps.web.share', h('div', { class: 'ap-send' }, shareText, btn('apps.web.shareBtn', async () => { const r = await run('hiveweb.share', { domain, text: shareText.value }); if (r) { toast(t('apps.web.shared')); show('site', domain); } }, { kind: 'primary', ic: 'share' }))),
      sec('apps.web.build', field('apps.web.template', tpl), field('apps.web.siteTitle', title), field('apps.web.tagline', tagline),
        btn('apps.web.apply', async () => { if (await run('hiveweb.template', { domain, template: tpl.value, title: title.value, tagline: tagline.value })) { toast(t('apps.web.saved')); show('site', domain); } }, { kind: 'primary' })),
      sec('apps.web.host', note('apps.web.hostNote'), field('apps.web.files', files), btn('apps.web.upload', upload, { ic: 'upload' }), field('apps.web.folder', folderIn),
        btn('apps.web.useFolder', async () => { const r = await run('hiveweb.host', { domain, folder: folderIn.value.trim() }); if (r) { toast(t(r.down ? 'apps.web.takenDown' : 'apps.web.hosted')); show('site', domain); } }, { ic: 'folder' })),
      sec('apps.web.real', note('apps.web.realNote'), btn('apps.web.realBtn', () => publishReal(a.dir), { ic: 'upload', disabled: !a.dir }))
    ];
  }
  const stat = (key, value) => h('div', { class: 'ap-stat' }, h('span', { class: 'ap-stat-l', tx: key }), h('b', { class: 'ap-stat-v', text: value }));
  function spark(series) {
    if (!series?.length) return empty('apps.web.noVisits');
    const w = 320; const hh = 80;
    const max = Math.max(...series.map((x) => x.visits), 1);
    const pts = series.map((x, i) => `${(i / Math.max(1, series.length - 1)) * w},${hh - (x.visits / max) * (hh - 6) - 3}`).join(' ');
    return h('svg', { class: 'ap-spark', attrs: { viewBox: `0 0 ${w} ${hh}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': t('apps.web.chart') } }, h('svg:polyline', { attrs: { points: pts } }));
  }
  function publishReal(dir) {
    sheet('apps.web.realTitle', (body, close) => {
      const target = select(['folder', 'github', 'netlify', 'cloudflare'].map((x) => ({ value: x, key: `apps.web.target.${x}` })), 'folder');
      const out = h('div', { class: 'ap-muted' });
      body.append(note('apps.web.realWarn'), field('apps.web.target', target), btn('apps.web.realGo', async () => {
        try { const r = await cmd('wow.publish', { root: dir, target: target.value }); out.textContent = r.url || r.command || r.dir || ''; toast(t('apps.web.realOk')); } catch (err) { out.textContent = String(err?.message || ''); toast(t('apps.web.realNo'), 'warn'); }
      }, { kind: 'primary' }), out, btn('apps.close', close));
    });
  }

  openTab(o.target || null);
  return { dispose: () => { window.removeEventListener('message', onMsg); f.el.remove(); }, open: (d) => openTab(d) };
}

function toB64(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(file); });
}
