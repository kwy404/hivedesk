// The society screen of Chirp (src/chirp/society): five tabs in one side section. Lado sombrio (scam offers,
// "Denunciar", what the moderators did, scam awareness cards), Justica (cases, lawyers, hearings as chat scenes
// with the judge, verdicts and appeals, suing someone), Fe (the holy book reader of the Kaway faith, prayers,
// hymns, tithes, services, the god's identity and miracles), Teorias (truther evidence and conspiracy groups)
// and Vicios (the characters' arcs and the BetLua betting app). Everything is fiction inside the simulation and
// the screen says so; nothing here is legal, health or financial advice.
// Also adds "Denunciar" to chirp cards (globalThis.hivedeskChirp.postActions) and to profiles.
import { h, icon } from '../../js/dom.js';
import { t, has, fmtDate } from '../../js/i18n.js';
import { notify } from '../../js/notify.js';
import { ensureCss } from '../../js/panel.js';
import { cmd, person, avatar, onLive, simNow, ME } from '../feed/kit.js';

const TABS = ['dark', 'justice', 'faith', 'truth', 'vices'];
const CIVIL = ['consumer', 'labor', 'rent', 'defamation', 'broken_contract'];
let current = 'dark';

const msg = (err) => { const m = String(err?.message || err || ''); return has(m) ? t(m) : m; };
/** Runs a command; a failure shows a short notice and gives null. */
async function run(type, data = {}) {
  try { return await cmd(type, data); } catch (err) { notify({ title: t('society.title'), body: msg(err), tone: 'warn', timeout: 6000 }); return null; }
}
const money = (n) => `F$ ${Math.round(Number(n) || 0).toLocaleString()}`;
const nameOf = (id) => (id === ME ? t('society.you') : id === 'state' ? t('society.state') : person(id).name || id);
const btn = (key, fn, cls = 'chp-btn chp-btn-q', args) => h('button', { type: 'button', class: cls, tx: key, txArgs: args, on: { click: (e) => { e.stopPropagation(); fn(e); } } });
const box = (...kids) => h('div', { class: 'chp-box soc-box' }, ...kids);
const h3 = (key, glyph) => h('h3', { class: 'chp-h3' }, glyph ? icon(glyph) : null, h('span', { tx: key }));
const muted = (key, args) => h('p', { class: 'chp-muted soc-small', tx: key, txArgs: args });

/** @param {HTMLElement} host @param {any} api */
export async function renderSociety(host, api = {}) {
  ensureCss('/chirp/society/society.css');
  if (api.tab && TABS.includes(api.tab)) current = api.tab;
  const root = h('div', { class: 'soc' });
  const head = h('div', { class: 'soc-head' });
  const tabs = h('div', { class: 'chp-modes', role: 'tablist' });
  const body = h('div', { class: 'soc-body' });
  root.append(head, tabs, body);
  host.append(root);
  let alive = true;
  let paintTimer = null;

  for (const id of TABS) {
    const b = h('button', { type: 'button', role: 'tab', class: 'chp-mode', tx: `society.tab.${id}`, on: { click: () => { current = id; paint(); } } });
    b.dataset.id = id;
    tabs.append(b);
  }

  async function paintHead() {
    const st = await run('society.state', {});
    if (!alive || !st) return;
    const r = st.restriction;
    // filtered, so a missing banner or record line is skipped instead of becoming "null" text
    head.replaceChildren(...[
      h('p', { class: 'soc-note' }, icon('book'), h('span', { tx: 'society.note' })),
      r ? h('div', { class: 'soc-banner' }, icon('lock'), h('span', { tx: `society.restrict.${r.kind}`, txArgs: { date: fmtDate(r.until, { dateStyle: 'medium', timeStyle: 'short' }) } })) : null,
      st.record?.length ? h('p', { class: 'soc-warn', tx: 'society.record', txArgs: { n: st.record.length } }) : null].filter(Boolean));
  }

  async function paint() {
    for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.id === current));
    body.replaceChildren(h('p', { class: 'chp-muted soc-pad', tx: 'society.loading' }));
    const views = { dark: darkView, justice: justiceView, faith: faithView, truth: truthView, vices: vicesView };
    const el = h('div');
    try { await views[current](el, { repaint: paint }); } catch (err) { console.error(err); el.append(h('p', { class: 'soc-pad', text: msg(err) })); }
    if (alive) body.replaceChildren(el);
    paintHead();
  }

  const off = onLive((type, d) => {
    if (!alive) return;
    if ((type === 'chirp.event' && String(d?.kind || '').startsWith('society.')) || (type === 'chirp.notify' && d?.kind === 'society')) {
      clearTimeout(paintTimer);
      paintTimer = setTimeout(() => { if (current !== 'justice' || !root.querySelector('.soc-hearing')) paint(); }, 400);
    }
  });
  api.onLeave?.(() => { alive = false; off?.(); clearTimeout(paintTimer); });
  await paint();
}

/* ---------- Lado sombrio ---------- */
async function darkView(el, { repaint }) {
  const d = await run('society.dark.state', {});
  if (!d) return;
  if (d.cardBlockedUntil && d.cardBlockedUntil > simNow()) el.append(h('div', { class: 'soc-banner' }, icon('lock'), h('span', { tx: 'society.dark.cardBlocked', txArgs: { date: fmtDate(d.cardBlockedUntil, { dateStyle: 'medium' }) } })));
  for (const k of d.awareness || []) el.append(awareCard(k));
  el.append(h3('society.dark.offers', 'eye'), muted('society.dark.offersHelp'));
  if (!d.offers.length) el.append(muted('society.dark.none'));
  for (const o of d.offers) {
    const text = o.post?.text || o.text || '';
    el.append(box(
      h('div', { class: 'soc-row' }, avatar(o.by, 'sm'), h('b', { text: o.byName || nameOf(o.by) }), h('span', { class: 'chp-chip', tx: `society.kind.${o.kind}` }), h('span', { class: 'grow' }), o.price ? h('b', { text: money(o.price) }) : null),
      h('p', { class: 'soc-text', text }),
      h('div', { class: 'soc-acts' },
        o.price ? btn('society.dark.pay', async () => { const r = await run('society.dark.buy', { id: o.id }); if (r) { notify({ title: t('society.title'), body: t(r.scam ? 'society.dark.lost' : 'society.dark.paid', { amount: money(r.paid) }), tone: r.scam ? 'warn' : 'info' }); repaint(); } }) : null,
        o.post ? btn('society.report', async () => { const r = await run('society.report', { postId: o.id }); if (r) { notify({ title: t('society.title'), body: t('society.reported'), tone: 'info' }); repaint(); } }) : null)));
  }
  el.append(h3('society.dark.myReports', 'check'));
  if (!d.reports.length) el.append(muted('society.dark.noReports'));
  for (const r of d.reports) el.append(h('div', { class: 'soc-line' }, h('span', { text: `@${r.handle}` }), h('span', { class: `soc-st soc-st-${r.status}`, tx: `society.rep.${r.status}` })));
  if (d.banned.length || d.suspended.length) {
    el.append(h3('society.dark.mods', 'people'));
    for (const b of d.banned) el.append(h('div', { class: 'soc-line' }, h('span', { text: `@${b.handle}` }), h('span', { class: 'soc-st soc-st-banned', tx: 'society.rep.banned' })));
    for (const s of d.suspended) el.append(h('div', { class: 'soc-line' }, h('span', { text: `@${s.handle}` }), h('span', { class: 'soc-st soc-st-suspended', tx: 'society.rep.suspended' })));
  }
}

function awareCard(kind) {
  return h('div', { class: 'soc-aware', role: 'note' }, h('div', { class: 'soc-row' }, icon('key'), h('b', { tx: `society.aware.${kind}.t` })), h('p', { tx: `society.aware.${kind}.b` }), h('p', { class: 'chp-muted soc-small', tx: 'society.aware.all' }));
}

/* ---------- Justica ---------- */
async function justiceView(el, { repaint }) {
  const d = await run('society.justice.list', {});
  if (!d) return;
  el.append(h3('society.justice.cases', 'doc'));
  if (!d.cases.length) el.append(muted('society.justice.none'));
  const detail = h('div');
  for (const c of d.cases) {
    el.append(h('button', { type: 'button', class: 'soc-case', on: { click: () => openCase(detail, c.id, d.lawyers, repaint) } },
      h('span', { class: 'chp-chip', tx: `society.crime.${c.crime}` }),
      h('span', { class: 'soc-case-p', tx: 'society.justice.vs', txArgs: { a: c.plaintiff === ME || c.plaintiff === 'state' ? nameOf(c.plaintiff) : c.names.plaintiff, b: c.defendant === ME ? nameOf(ME) : c.names.defendant } }),
      h('span', { class: 'grow' }),
      h('span', { class: `soc-st soc-st-${c.stage}`, tx: `society.stage.${c.stage}` }),
      c.verdict ? h('span', { class: 'soc-st', tx: c.verdict.guilty ? 'society.justice.guilty' : 'society.justice.innocent' }) : null));
  }
  el.append(detail);
  // suing someone
  const who = h('select', { class: 'soc-in', 'aria-label': t('society.justice.who') });
  try { const r = await cmd('chirp.characters', {}); for (const c of r?.cast || []) who.append(h('option', { value: c.id, text: c.name })); } catch { /* no list */ }
  const crime = h('select', { class: 'soc-in', 'aria-label': t('society.justice.what') }, ...CIVIL.map((c) => h('option', { value: c, text: t(`society.crime.${c}`) })));
  const amount = h('input', { class: 'soc-in', type: 'number', min: '50', step: '50', value: '500', 'aria-label': t('society.amount') });
  el.append(h3('society.justice.sue', 'pen'), box(h('div', { class: 'soc-form' }, who, crime, amount, btn('society.justice.file', async () => { const c = await run('society.justice.sue', { defendant: who.value, crime: crime.value, amount: Number(amount.value) }); if (c) repaint(); }, 'chp-btn chp-btn-p')), muted('society.justice.fee')));
  el.append(muted('society.justice.notAdvice'));
}

async function openCase(host, id, lawyers, repaint) {
  const c = await run('society.justice.get', { id });
  if (!c) return;
  const ev = h('ul', { class: 'soc-ev' }, ...(c.evidence || []).map((e) => h('li', {}, h('b', { tx: `society.ev.${e.kind}` }), e.text ? h('span', { text: ` ${e.text}` }) : null)));
  const parts = [
    h('div', { class: 'soc-row' }, h('b', { tx: `society.crime.${c.crime}` }), h('span', { class: `soc-st soc-st-${c.stage}`, tx: `society.stage.${c.stage}` })),
    h('p', { tx: 'society.justice.vs', txArgs: { a: c.plaintiff === ME || c.plaintiff === 'state' ? nameOf(c.plaintiff) : c.names.plaintiff, b: c.defendant === ME ? nameOf(ME) : c.names.defendant } }),
    c.amount ? h('p', { class: 'chp-muted', text: money(c.amount) }) : null,
    h3('society.justice.evidence', 'doc'), c.evidence?.length ? ev : muted('society.justice.noEvidence'),
  ];
  if (c.userSide === 'defendant' && c.stage !== 'closed' && c.stage !== 'verdict') {
    parts.push(h3('society.justice.lawyer', 'user'));
    if (c.lawyer) parts.push(h('p', { tx: 'society.justice.hasLawyer', txArgs: { name: c.names.lawyer || nameOf(c.lawyer.id) } }));
    parts.push(h('div', { class: 'soc-lawyers' }, ...lawyers.map((l) => h('div', { class: `soc-lawyer ${c.lawyer?.role === l.role ? 'on' : ''}` },
      avatar(l.id, 'sm'), h('div', { class: 'grow' }, h('b', { text: l.name }), h('p', { class: 'chp-muted soc-small', tx: `society.lawyer.${l.role}` })),
      h('span', { text: l.fee ? money(l.fee) : t('society.free') }),
      c.lawyer?.role === l.role ? null : btn('society.justice.hire', async () => { if (await run('society.justice.hire', { id, role: l.role })) openCase(host, id, lawyers, repaint); })))));
  }
  if (['charged', 'filed', 'hearing'].includes(c.stage) && c.userSide) parts.push(btn(c.hearing?.open ? 'society.justice.backHearing' : 'society.justice.attend', () => hearingScene(host, id, lawyers, repaint), 'chp-btn chp-btn-p'));
  if (c.verdict) parts.push(h('div', { class: 'soc-verdict' }, h('b', { tx: c.verdict.guilty ? 'society.justice.guilty' : 'society.justice.innocent' }), h('p', { text: c.verdict.text || '' })));
  if (c.stage === 'verdict' && c.verdict?.guilty && c.userSide === 'defendant' && !c.appealed) parts.push(btn('society.justice.appeal', async () => { if (await run('society.justice.appeal', { id })) { repaint(); } }));
  host.replaceChildren(box(...parts));
  host.scrollIntoView?.({ block: 'nearest' });
}

/** The hearing as a chat scene with the judge. */
async function hearingScene(host, id, lawyers, repaint) {
  const c = await run('society.justice.hearing', { id });
  if (!c) return;
  const lines = h('div', { class: 'soc-chat', 'aria-live': 'polite' });
  const draw = (x) => {
    lines.replaceChildren(...x.hearing.lines.map((l) => h('div', { class: `soc-msg ${l.who === ME ? 'me' : ''}` }, avatar(l.who, 'xs'), h('div', {}, h('b', { text: l.who === ME ? nameOf(ME) : x.who?.[l.who] || nameOf(l.who) }), h('p', { text: l.text })))));
    lines.scrollTop = lines.scrollHeight;
    odds.textContent = x.odds !== null && x.odds !== undefined ? t('society.justice.odds', { n: x.odds }) : '';
  };
  const odds = h('p', { class: 'chp-muted soc-small' });
  const input = h('textarea', { class: 'soc-in soc-say', rows: 2, tp: 'society.justice.sayHint', maxLength: 500 });
  const send = btn('society.justice.say', async () => { const v = input.value.trim(); if (!v) return; input.value = ''; send.disabled = true; const x = await run('society.justice.say', { id, text: v }); send.disabled = false; if (x) draw(x); });
  const rest = btn('society.justice.rest', async () => { const x = await run('society.justice.rest', { id }); if (x) { draw(x); repaint(); } }, 'chp-btn chp-btn-p');
  host.replaceChildren(box(h('div', { class: 'soc-hearing' }, h3('society.justice.hearing', 'mic'), lines, odds, input, h('div', { class: 'soc-acts' }, send, rest), muted('society.justice.notAdvice'))));
  draw(c);
  input.focus?.();
}

/* ---------- Fe: the holy book of Kaway ---------- */
let reading = { book: 'kaway', chapter: 1 };
async function faithView(el, { repaint }) {
  const f = await run('society.faith.state', {});
  if (!f) return;
  const reader = h('div', { class: 'soc-reader' });
  const showChapter = async () => {
    const ch = await run('society.faith.chapter', reading);
    if (!ch) return;
    reader.replaceChildren(
      h('div', { class: 'soc-row' }, btn('society.faith.prev', () => { if (reading.chapter > 1) { reading.chapter--; showChapter(); } }), h('b', { class: 'grow soc-center', text: `${ch.name} ${ch.chapter}` }), btn('society.faith.next', () => { if (reading.chapter < ch.chapters) { reading.chapter++; showChapter(); } })),
      h('div', { class: 'soc-verses' }, ...ch.verses.map((v) => h('p', {}, h('sup', { text: String(v.n) }), h('span', { text: ` ${v.text}` })))));
  };
  el.append(h('h2', { class: 'chp-h2 soc-pad', tx: 'society.faith.bible', txArgs: { g: f.godName } }),
    muted('society.faith.counts', { b: f.counts.believer, s: f.counts.sect, a: f.counts.atheist, n: f.counts.agnostic }),
    h('p', { class: 'soc-daily' }, h('b', { text: `${f.daily.ref} ` }), h('span', { text: f.daily.text })),
    h('div', { class: 'soc-books' }, ...f.books.map((b) => h('button', { type: 'button', class: `chp-btn chp-btn-q ${reading.book === b.id ? 'on' : ''}`, text: b.name, on: { click: (e) => { reading = { book: b.id, chapter: 1 }; for (const x of e.currentTarget.parentNode.children) x.classList.remove('on'); e.currentTarget.classList.add('on'); showChapter(); } } }))),
    reader);
  showChapter();
  const out = h('pre', { class: 'soc-out' });
  const amount = h('input', { class: 'soc-in', type: 'number', min: '1', value: '50', 'aria-label': t('society.amount') });
  el.append(h3('society.faith.church', 'people'), box(
    h('div', { class: 'soc-acts' },
      btn('society.faith.prayer', async () => { const r = await run('society.faith.prayer', {}); if (r) out.textContent = r.text; }),
      btn('society.faith.hymn', async () => { const r = await run('society.faith.hymn', {}); if (r) out.textContent = r.text; }),
      btn('society.faith.service', async () => { const r = await run('society.faith.service', {}); if (r) notify({ title: t('society.title'), body: t('society.faith.serviceOn', { topic: r.topic }), tone: 'info', actions: r.roomId ? [{ label: t('society.open'), primary: true, run: () => globalThis.hivedeskChirp?.open?.('room', { id: r.roomId }) }] : undefined }); })),
    out,
    h('div', { class: 'soc-form' }, amount, btn('society.faith.tithe', async () => { const r = await run('society.faith.tithe', { amount: Number(amount.value) }); if (r) notify({ title: t('society.title'), body: t('society.faith.thanks', { amount: money(r.paid) }), tone: 'info' }); })),
    muted('society.faith.tithes', { amount: money(f.tithes) })));
  // the god: name, identity, miracles
  const name = h('input', { class: 'soc-in', value: f.godName, maxLength: 24, 'aria-label': t('society.faith.name') });
  const godText = h('textarea', { class: 'soc-in', rows: 2, tp: 'society.faith.godHint', maxLength: 1000 });
  const who = h('select', { class: 'soc-in', 'aria-label': t('society.justice.who') }, ...f.members.filter((m) => m.b === 'believer' || m.b === 'agnostic').map((m) => h('option', { value: m.id, text: m.name })));
  const gift = h('input', { class: 'soc-in', type: 'number', min: '1', value: '200', 'aria-label': t('society.amount') });
  el.append(h3('society.faith.god', 'sparkle'), box(
    muted('society.faith.godHelp'),
    h('div', { class: 'soc-form' }, name, btn('society.faith.rename', async () => { if (await run('society.faith.name', { name: name.value })) repaint(); })),
    h('div', { class: 'soc-acts' },
      btn('society.faith.reveal', async () => { if (await run('society.faith.reveal', {})) notify({ title: t('society.title'), body: t('society.faith.revealed'), tone: 'info' }); }),
      btn(f.godProfile ? 'society.faith.profileOff' : 'society.faith.profileOn', async () => { if (await run('society.faith.godProfile', { on: !f.godProfile })) repaint(); })),
    f.godProfile ? h('div', { class: 'soc-form' }, godText, btn('society.faith.godPost', async () => { if (await run('society.faith.godPost', { text: godText.value })) { godText.value = ''; notify({ title: t('society.title'), body: t('society.faith.posted'), tone: 'info' }); } }, 'chp-btn chp-btn-p')) : null,
    h('div', { class: 'soc-form' }, who, gift, btn('society.faith.bless', async () => { if (await run('society.faith.bless', { id: who.value, amount: Number(gift.value) })) notify({ title: t('society.title'), body: t('society.faith.blessed'), tone: 'info' }); })),
    muted('society.faith.miracles', { n: f.miracles.length })));
}

/* ---------- Teorias ---------- */
async function truthView(el, { repaint }) {
  const d = await run('society.truth.state', {});
  if (!d) return;
  el.append(h3('society.truth.evidence', 'search'), muted('society.truth.evidenceHelp'));
  if (!d.evidence.length) el.append(muted('society.truth.noEvidence'));
  for (const e of d.evidence) el.append(h('div', { class: 'soc-line' }, h('span', { class: 'chp-chip', tx: `society.truth.ev.${e.kind}` }), h('span', { text: e.text })));
  el.append(h('div', { class: 'soc-acts soc-pad' }, btn('society.truth.post', async () => { await run('society.truth.thread', {}); repaint(); })));
  el.append(h3('society.truth.groups', 'people'), muted('society.truth.groupsHelp'));
  if (d.mine.length >= 3) el.append(h('p', { class: 'soc-warn', tx: 'society.truth.tooMany' }));
  for (const g of d.groups) {
    el.append(box(h('div', { class: 'soc-row' }, h('b', { tx: `society.group.${g.id}` }), h('span', { class: 'chp-muted soc-small', tx: 'society.truth.members', txArgs: { n: g.members.length } }), h('span', { class: 'grow' }),
      btn(g.joined ? 'society.truth.leave' : 'society.truth.join', async () => { if (await run('society.truth.join', { id: g.id, on: !g.joined })) repaint(); })),
    g.claim ? h('p', { class: 'soc-text', text: g.claim }) : null));
  }
}

/* ---------- Vicios ---------- */
async function vicesView(el, { repaint }) {
  const d = await run('society.vices.state', {});
  if (!d) return;
  el.append(h3('society.vices.people', 'people'), muted('society.vices.help'));
  for (const p of d.people) {
    el.append(h('div', { class: 'soc-line' }, avatar(p.id, 'xs'), h('b', { text: p.name }), h('span', { class: 'chp-chip', tx: `society.vice.${p.vice}` }), h('span', { class: `soc-st soc-st-${p.stage}`, tx: `society.vstage.${p.stage}` }), h('span', { class: 'grow' }),
      h('span', { class: 'soc-meter', title: t('society.vices.health'), 'aria-label': t('society.vices.health') }, h('i', { style: { width: `${p.health}%` } })), h('span', { class: 'chp-muted soc-small', text: money(p.spent) })));
  }
  const m = d.match;
  const amount = h('input', { class: 'soc-in', type: 'number', min: '1', max: '5000', value: '20', 'aria-label': t('society.amount') });
  const out = h('p', { class: 'soc-small', 'aria-live': 'polite' });
  const bet = (pick) => async () => {
    const r = await run('society.vices.bet', { pick, amount: Number(amount.value) });
    if (!r) return;
    out.textContent = t(r.win ? 'society.bet.won' : 'society.bet.lost', { amount: money(r.win ? r.prize : Number(amount.value)), net: money(r.net) });
    if (r.warn) notify({ title: t('society.bet.warnT'), body: t('society.bet.warn'), tone: 'warn', timeout: 9000 });
    setTimeout(repaint, 1500);
  };
  el.append(h3('society.bet.title', 'chart'), box(
    h('p', { class: 'soc-row' }, h('b', { text: `${m.a} x ${m.b}` })),
    h('div', { class: 'soc-acts' },
      h('button', { type: 'button', class: 'chp-btn chp-btn-q', text: `${m.a} ${m.odds.a}`, on: { click: bet('a') } }),
      h('button', { type: 'button', class: 'chp-btn chp-btn-q', text: `${t('society.bet.draw')} ${m.odds.draw}`, on: { click: bet('draw') } }),
      h('button', { type: 'button', class: 'chp-btn chp-btn-q', text: `${m.b} ${m.odds.b}`, on: { click: bet('b') } })),
    h('div', { class: 'soc-form' }, amount), out,
    muted('society.bet.stats', { won: money(d.me.won), lost: money(d.me.lost), n: d.me.today }),
    muted('society.bet.house')));
}

/* ---------- "Denunciar" on cards and profiles, and the scam awareness toast ---------- */
function reportButton(data) {
  return h('button', { type: 'button', class: 'chp-act soc-report', ta: 'society.report', title: t('society.report'), on: { click: async (e) => { e.stopPropagation(); const r = await run('society.report', data); if (r) notify({ title: t('society.title'), body: t(r.already ? 'society.already' : 'society.reported'), tone: 'info' }); } } }, icon('eye'));
}

let installed = false;
export function install() {
  if (installed) return;
  installed = true;
  const g = (globalThis.hivedeskChirp ||= {});
  const def = { icon: 'book', labelKey: 'society.title', render: renderSociety };
  if (g.registerSection) g.registerSection('society', def);
  else (g.pendingSections ||= {}).society = def;
  (g.postActions ||= []).push((p) => (p && p.authorId !== ME && !p.deleted ? reportButton({ postId: p.id }) : null));
  g.addProfileExtra?.((id) => (id && id !== ME ? h('div', { class: 'soc-profx' }, h('button', { type: 'button', class: 'chp-btn chp-btn-q', on: { click: async () => { const r = await run('society.report', { profileId: id }); if (r) notify({ title: t('society.title'), body: t(r.already ? 'society.already' : 'society.reported'), tone: 'info' }); } } }, icon('eye'), h('span', { tx: 'society.reportProfile' }))) : null));
  const open = (tab) => () => g.open?.('section:society', { tab });
  (globalThis.hivedeskPalette ||= []).push(() => [
    { group: t('chirp.title'), label: t('society.tab.justice'), icon: 'doc', chat: true, run: open('justice') },
    { group: t('chirp.title'), label: t('society.faith.bible', { g: 'Kaway' }), icon: 'book', chat: true, run: open('faith') },
    { group: t('chirp.title'), label: t('society.tab.dark'), icon: 'eye', chat: true, run: open('dark') },
  ]);
  onLive((type, n) => {
    if (type !== 'chirp.notify' || n?.kind !== 'society') return;
    const s = n.society || {};
    if (s.kind === 'awareness') notify({ title: t('society.aware.toast'), body: t(`society.aware.${s.scam}.t`), tone: 'warn', timeout: 12000, actions: [{ label: t('society.open'), primary: true, run: open('dark') }] });
    else if (s.kind === 'case') notify({ title: t('society.tab.justice'), body: t(`society.stage.${s.stage}`), tone: s.guilty ? 'warn' : 'info', actions: [{ label: t('society.open'), primary: true, run: open('justice') }] });
    else if (s.kind === 'report') notify({ title: t('society.title'), body: t(`society.rep.${s.status}`), tone: 'info' });
    else if (s.kind === 'gambling') notify({ title: t('society.bet.warnT'), body: t('society.bet.warn'), tone: 'warn' });
  });
}

if (typeof window !== 'undefined' && globalThis.hivedeskChirp?.registerSection) install();
