// The Favo bank screens: home (balance, card, quick actions, inbox, latest movements), statement, card and
// invoices, Pix, the savings box, loans with their tables and the credit score explained.
import { h, icon, clear } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { cmd, run, money, pct, day, date, monthName, tone, nameOf, avatar, remember, people, section, stat, btn, empty, note, pill, simLine, field, numInput, textInput, select, sheet, row, load, bar, toast, oops, joinDot } from './kit.js';
import { pendingBlock } from './pix.js';

/** The flat ring of the score gauge: a track and the filled part as SVG strokes (no gradients). */
function gaugeRing(frac) {
  const ns = 'http://www.w3.org/2000/svg';
  const el = (n, a) => { const e = document.createElementNS(ns, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v)); return e; };
  const r = 45.5;
  const len = 2 * Math.PI * r;
  const f = Math.max(0, Math.min(1, Number(frac) || 0));
  const g = el('svg', { class: 'fv-gauge-ring', viewBox: '0 0 100 100', 'aria-hidden': 'true' });
  g.append(el('circle', { class: 't', cx: 50, cy: 50, r }), el('circle', { class: 'v', cx: 50, cy: 50, r, 'stroke-dasharray': `${(len * f).toFixed(2)} ${len.toFixed(2)}` }));
  return g;
}

/** Words for a bill id of the engine (rent, sub:stream, tax:car, surprise ids...). */
export function billName(id = '') {
  const [a, b] = String(id).split(':');
  if (b && ['sub', 'tax', 'insurance', 'maint'].includes(a)) return t(`favo.bill.${a}`, { what: t(a === 'sub' ? `favo.sub.${b}` : `favo.kind.${b}`) });
  return t(`favo.bill.${a}`);
}

/** Text of a Favo notification (also used by the Chirp notifications list). */
export function noteText(n) {
  const p = { ...(n.params || {}) };
  for (const k of ['amount', 'fee', 'saved', 'price']) if (p[k] != null) p[k] = money(p[k]);
  if (p.who) p.who = nameOf(p.who);
  if (p.tier) p.tier = t(`favo.tier.${p.tier}`);
  if (p.bill) p.bill = billName(p.bill);
  if (p.due) p.due = date(p.due);
  if (p.month) p.month = monthName(p.month);
  if (p.id && n.key === 'favo.n.achievement') p.id = t(`favo.ach.${p.id}`);
  if (p.until) p.until = date(p.until);
  if (p.outcome) p.outcome = t(`favo.pix.disp.${p.outcome}`);
  return t(n.key, p);
}

/** One statement line. */
export function entryRow(e) {
  const bits = [];
  if (e.other) bits.push(nameOf(e.other));
  if (e.who) bits.push(nameOf(e.who));
  if (e.symbol) bits.push(String(e.symbol).replace(/^W:/, '').replace(/\.SA$/, ''));
  if (e.company) bits.push(e.company);
  if (e.bill) bits.push(billName(e.bill));
  if (e.note) bits.push(e.note);
  if (e.fee) bits.push(t('favo.st.fee', { fee: money(e.fee) }));
  return row({
    lead: e.other && people.has(e.other) ? avatar(e.other, 30) : h('span', { class: 'fv-cat' }, icon(catIcon(e.cat))),
    title: t(`favo.cat.${e.cat}`),
    sub: [day(e.at), ...bits].filter(Boolean).join(' . '),
    value: money(e.amount, { sign: true }), valueCls: tone(e.amount)
  });
}
const catIcon = (c) => (/pix/.test(c) ? 'arrow' : /invest|dividend/.test(c) ? 'chart' : /salary|thirteenth|vacation|invoice_pj|severance|fgts|unemployment/.test(c) ? 'office' : /card|cashback/.test(c) ? 'key' : /tax|fee/.test(c) ? 'doc' : /asset|rent|insurance|maintenance/.test(c) ? 'folder' : /savings/.test(c) ? 'lock' : /service|refund/.test(c) ? 'hire' : /loan/.test(c) ? 'clock' : 'list');

/* ---------- home ---------- */
export function homeView(host, go) {
  return load(host, 'bank', async () => {
    const s = await cmd('favo.state', {});
    remember(s.people);
    const unread = s.notes.filter((n) => !n.read);
    const inv = s.card.invoices.find((i) => i.status === 'open' || i.status === 'late');
    return [
      h('div', { class: ['fv-hero', `fv-tier-${s.tier}`] },
        h('div', { class: 'fv-hero-top' }, h('span', { class: 'fv-hero-l', tx: 'favo.balance' }), pill(`favo.tier.${s.tier}`, `fv-pill-${s.tier}`)),
        h('b', { class: 'fv-hero-v', text: money(s.balance) }),
        h('div', { class: 'fv-hero-row' },
          stat('favo.savings', money(s.savings)),
          stat('favo.worth', money(s.worth.total)),
          stat('favo.score.title', String(s.score), { cls: 'fv-stat-score' }))),
      h('div', { class: 'fv-actions' },
        action('arrow', 'favo.act.pix', () => pixSheet(s, () => go('home'))),
        action('qr', 'favo.pix.area', () => go('pix')),
        action('bell', 'favo.debt.title', () => go('debt')),
        action('key', 'favo.act.payInvoice', () => paySheet(s, () => go('home'))),
        action('lock', 'favo.act.save', () => savingsSheet(s, () => go('home'))),
        action('clock', 'favo.act.loan', () => go('loans')),
        action('star', 'favo.act.score', () => go('score')),
        action('list', 'favo.act.statement', () => go('statement'))),
      s.card.blocked ? h('div', { class: 'fv-alert fv-alert-bad' }, icon('lock'), h('span', { tx: s.card.collections ? 'favo.card.collectionsNote' : 'favo.card.blockedNote' })) : null,
      s.debts > 0 ? h('div', { class: 'fv-alert fv-alert-warn' }, icon('bell'), h('span', { tx: 'favo.bills.lateNote', txArgs: { amount: money(s.debts) } }), btn('favo.bills.payNow', async () => { if (await run('favo.bills.pay')) go('home'); })) : null,
      section('favo.card.title', cardBlock(s, inv, go)),
      unread.length ? section('favo.inbox', h('div', { class: 'fv-list' }, unread.slice(0, 6).map((n) => row({ lead: h('span', { class: 'fv-cat' }, icon('bell')), title: noteText(n), sub: day(n.at) }))),
        btn('favo.inbox.read', async () => { await run('favo.notes.read'); go('home'); })) : null,
      s.job ? section('favo.work.current', row({ lead: h('span', { class: 'fv-cat' }, icon('office')), title: joinDot(s.job.title, s.job.company), sub: t(`favo.work.regime.${s.job.regime}`), value: money(s.job.salary), on: () => go('work') })) : null,
      section('favo.latest', s.statement.length ? h('div', { class: 'fv-list' }, s.statement.slice(0, 8).map(entryRow)) : empty('favo.st.empty'), btn('favo.act.statement', () => go('statement'))),
      simLine()
    ];
  });
}
const action = (ic, key, fn) => h('button', { type: 'button', class: 'fv-action', on: { click: fn } }, h('span', { class: 'fv-action-ic' }, icon(ic)), h('span', { tx: key }));

function cardBlock(s, inv, go) {
  const used = s.card.limit ? (s.card.limit - s.card.available) / s.card.limit : 0;
  return h('div', { class: 'fv-cardbox' },
    h('div', { class: ['fv-plastic', `fv-tier-${s.tier}`, s.card.blocked ? 'is-blocked' : ''] },
      h('span', { class: 'fv-plastic-brand', tx: 'favo.brand' }), h('span', { class: 'fv-plastic-tier', tx: `favo.tier.${s.tier}` }),
      h('span', { class: 'fv-plastic-num', text: '0000 0000 0000 2026' }), // i18n-ok: a fake card number
      s.card.blocked ? h('span', { class: 'fv-plastic-lock', tx: 'favo.card.blocked' }) : null),
    h('div', { class: 'fv-cardinfo' },
      stat('favo.card.limit', money(s.card.limit)),
      stat('favo.card.available', money(s.card.available)),
      bar(used, used > 0.8 ? 'is-bad' : ''),
      inv ? stat(inv.status === 'late' ? 'favo.card.late' : 'favo.card.invoice', money(inv.due - inv.paid), { cls: inv.status === 'late' ? 'is-bad' : '', sub: t('favo.card.dueOn', { date: date(inv.dueAt), min: money(inv.min) }) }) : stat('favo.card.openNow', money(s.card.open)),
      h('div', { class: 'fv-btns' },
        btn('favo.act.payInvoice', () => paySheet(s, () => go('home')), { kind: 'primary' }),
        btn('favo.card.askRaise', () => raiseSheet(s, () => go('home'))),
        btn('favo.card.invoices', () => go('card')))));
}

/* ---------- sheets ---------- */
export function pixSheet(s, after, to = null) {
  sheet('favo.pix.title', (body, close) => {
    const who = select([{ value: '', key: 'favo.pix.pick' }, ...s.people.map((p) => ({ value: p.id, key: 'favo.plain', args: { text: `${p.name} @${p.handle}` } }))], to || '');
    const amount = numInput('', { min: 0.01 });
    const msg = textInput('', { max: 140, tp: 'favo.pix.notePh' });
    const out = h('p', { class: 'fv-note', role: 'status' });
    body.append(note('favo.pix.desc'), field('favo.pix.to', who), field('favo.amount', amount), field('favo.pix.note', msg), out,
      h('div', { class: 'fv-btns' }, btn('favo.pix.send', async () => {
        const r = await run('favo.pix', { to: who.value, amount: Number(amount.value), note: msg.value });
        if (r) { toast('favo.pix.sent', { amount: money(r.amount), who: nameOf(who.value) }); close(); after?.(); }
      }, { kind: 'primary', ic: 'arrow' })));
  });
}
export function paySheet(s, after) {
  const inv = s.card.invoices.filter((i) => i.status === 'open' || i.status === 'late');
  const due = inv.reduce((a, i) => a + i.due - i.paid, 0);
  sheet('favo.card.payTitle', (body, close) => {
    if (!due) { body.append(empty('favo.card.nothingDue')); return; }
    const amount = numInput(String(Math.round(due * 100) / 100), { min: 0.01 });
    body.append(stat('favo.card.totalDue', money(due)), stat('favo.card.minimum', money(inv.reduce((a, i) => a + Math.max(0, i.min - i.paid), 0))),
      field('favo.amount', amount, 'favo.card.payHint'),
      h('div', { class: 'fv-btns' }, btn('favo.card.payAll', async () => { amount.value = String(Math.round(due * 100) / 100); }),
        btn('favo.act.payInvoice', async () => { const r = await run('favo.card.pay', { amount: Number(amount.value) }); if (r) { toast('favo.card.paid', { amount: money(r.paid) }); close(); after?.(); } }, { kind: 'primary' })));
  });
}
function raiseSheet(s, after) {
  sheet('favo.card.askRaise', (body, close) => {
    const amount = numInput(String(Math.round(s.card.limit * 1.5 / 50) * 50), { min: 0, step: '50' });
    const out = h('div', { class: 'fv-answer', role: 'status' });
    body.append(note('favo.card.raiseDesc'), field('favo.card.newLimit', amount), out,
      h('div', { class: 'fv-btns' }, btn('favo.card.ask', async () => {
        const r = await run('favo.card.raise', { amount: Number(amount.value) });
        if (!r) return;
        clear(out).append(h('b', { tx: r.approved ? 'favo.raise.approved' : 'favo.raise.denied', txArgs: { limit: money(r.limit) } }), h('p', { tx: `favo.raise.why.${r.reason}` }));
        if (r.approved) after?.();
      }, { kind: 'primary' })));
  });
}
function savingsSheet(s, after) {
  sheet('favo.savings.title', (body, close) => {
    const amount = numInput('', { min: 0.01 });
    body.append(stat('favo.savings', money(s.savings)), note('favo.savings.desc', { cdi: pct(s.cdi * 100) }), field('favo.amount', amount),
      h('div', { class: 'fv-btns' },
        btn('favo.savings.put', async () => { if (await run('favo.savings.deposit', { amount: Number(amount.value) })) { close(); after?.(); } }, { kind: 'primary' }),
        btn('favo.savings.take', async () => { const r = await run('favo.savings.withdraw', { amount: Number(amount.value) }); if (r) { toast('favo.savings.taken', { amount: money(r.amount), tax: money(r.tax) }); close(); after?.(); } })));
  });
}

/* ---------- statement ---------- */
export function statementView(host) {
  const filter = h('div', { class: 'fv-filter' });
  const list = h('div', { class: 'fv-list' });
  const months = [];
  const now = new Date();
  for (let i = 0; i < 12; i++) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)); months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`); }
  const pick = select([{ value: '', key: 'favo.st.all' }, ...months.map((m) => ({ value: m, key: 'favo.plain', args: { text: monthName(m) } }))], '');
  const refresh = () => load(list, 'statement', async () => {
    const r = await cmd('favo.statement', { month: pick.value || undefined });
    return r.items.length ? r.items.map(entryRow) : empty('favo.st.empty');
  });
  pick.addEventListener('change', refresh);
  filter.append(field('favo.st.month', pick));
  clear(host).append(pendingBlock(), section('favo.act.statement', filter, list), simLine());
  return refresh();
}

/* ---------- card and invoices ---------- */
export function cardView(host, go) {
  return load(host, async () => {
    const s = await cmd('favo.state', {});
    const inv = s.card.invoices.find((i) => i.status === 'open' || i.status === 'late');
    const billsOn = h('input', { type: 'checkbox', checked: s.billsOnCard, on: { change: async (e) => { await run('favo.card.billsOnCard', { on: e.target.checked }); } } });
    return [
      section('favo.card.title', cardBlock(s, inv, go)),
      h('label', { class: 'fv-switch' }, billsOn, h('span', { tx: 'favo.card.billsOnCard' })),
      note('favo.card.rules'),
      section('favo.card.invoices', s.card.invoices.length ? h('div', { class: 'fv-list' }, s.card.invoices.map((i) => row({
        lead: h('span', { class: 'fv-cat' }, icon('doc')),
        title: monthName(i.month),
        sub: [t(`favo.invoice.st.${i.status}`), t('favo.card.dueOn', { date: date(i.dueAt), min: money(i.min) }), i.fees ? t('favo.invoice.fees', { fees: money(i.fees) }) : '', i.interest ? t('favo.invoice.interest', { amount: money(i.interest) }) : ''].filter(Boolean).join(' . '),
        value: money(i.due), valueCls: i.status === 'late' ? 'down' : ''
      }))) : empty('favo.card.noInvoices')),
      simLine()
    ];
  });
}

/* ---------- loans ---------- */
export function loansView(host, go) {
  return load(host, async () => {
    const s = await cmd('favo.state', {});
    const amount = numInput(String(Math.min(5000, Math.max(500, s.loanLimit)) || 1000), { min: 100, step: '100' });
    const months = select([6, 12, 18, 24, 36, 48].map((m) => ({ value: String(m), key: 'favo.loan.months', args: { n: m } })), '12');
    const quote = h('div', { class: 'fv-quote' });
    const show = async () => {
      const q = await run('favo.loan.quote', { amount: Number(amount.value), months: Number(months.value) });
      if (!q) return;
      clear(quote).append(
        ...[h('div', { class: 'fv-stats' }, stat('favo.loan.rate', t('favo.loan.rateV', { m: pct(q.rate * 100), y: pct(q.yearly) })), stat('favo.loan.payment', money(q.payment)), stat('favo.loan.total', money(q.total)), stat('favo.loan.interest', money(q.interest))),
        h('details', { class: 'fv-details' }, h('summary', { tx: 'favo.loan.table' }), table(['favo.loan.n', 'favo.loan.payment', 'favo.loan.interest', 'favo.loan.amort', 'favo.loan.balance'], q.table.map((r) => [String(r.n), money(r.payment), money(r.interest), money(r.amortization), money(r.balance)]))),
        h('div', { class: 'fv-btns' }, btn('favo.loan.take', async () => { if (await run('favo.loan.take', { amount: Number(amount.value), months: Number(months.value) })) { toast('favo.loan.taken'); go('loans'); } }, { kind: 'primary', disabled: Number(amount.value) > q.limit })),
        Number(amount.value) > q.limit ? note('favo.loan.overLimit', { limit: money(q.limit) }) : null].filter((x) => x != null && x !== false));
    };
    amount.addEventListener('change', show); months.addEventListener('change', show);
    show();
    const active = s.loans.filter((l) => l.status === 'active');
    return [
      section('favo.loan.new', stat('favo.loan.limit', money(s.loanLimit)), h('div', { class: 'fv-form' }, field('favo.amount', amount), field('favo.loan.term', months)), quote, note('favo.loan.desc')),
      section('favo.loan.mine', active.length ? h('div', { class: 'fv-list' }, active.map((l) => {
        const left = l.table.filter((r) => !r.paid);
        return row({ lead: h('span', { class: 'fv-cat' }, icon('clock')), title: t(`favo.loan.kind.${l.kind}`), sub: t('favo.loan.left', { n: left.length, of: l.months, rate: pct(l.rate * 100) }), value: money(l.payment), extra: l.kind === 'personal' ? btn('favo.loan.prepay', async () => { if (await run('favo.loan.prepay', { id: l.id })) go('loans'); }) : null });
      })) : empty('favo.loan.none')),
      simLine()
    ];
  });
}
export function table(headKeys, rows) {
  return h('div', { class: 'fv-table-wrap' }, h('table', { class: 'fv-table' },
    h('thead', {}, h('tr', {}, headKeys.map((k) => h('th', { tx: k })))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', { text: c })))))));
}

/* ---------- score ---------- */
export function scoreView(host) {
  return load(host, async () => {
    const s = await cmd('favo.score', {});
    const band = s.score >= 850 ? 'great' : s.score >= 700 ? 'good' : s.score >= 500 ? 'fair' : 'low';
    return [
      h('div', { class: 'fv-score' },
        h('div', { class: ['fv-gauge', `is-${band}`], style: { '--fv-score': String(s.score / 1000) } }, gaugeRing(s.score / 1000), h('b', { text: String(s.score) }), h('span', { tx: `favo.score.band.${band}` })),
        h('div', { class: 'fv-stats' }, stat('favo.card.limit', money(s.limit)), stat('favo.score.target', money(s.target)), stat('favo.score.tier', t(`favo.tier.${s.tier}`)))),
      note('favo.score.desc'),
      section('favo.score.factors', h('div', { class: 'fv-list' }, s.factors.map((f) => row({
        lead: h('span', { class: ['fv-dot', `is-${f.state}`] }),
        title: t(`favo.factor.${f.id}`),
        sub: t(`favo.factor.${f.id}.${f.state}`, { value: f.id === 'income' || f.id === 'reserves' || f.id === 'debt' ? money(f.value) : String(f.value) })
      })))),
      section('favo.score.tiers', h('div', { class: 'fv-tiers' }, s.tiers.map((k) => h('div', { class: ['fv-tiercard', `fv-tier-${k}`, k === s.tier ? 'is-on' : ''] }, h('b', { tx: `favo.tier.${k}` }), h('span', { tx: `favo.tier.${k}.need` }), h('span', { class: 'fv-muted', tx: `favo.tier.${k}.perks` }))))),
      section('favo.score.history', s.log.length ? h('div', { class: 'fv-list' }, s.log.map((x) => row({ title: t(`favo.why.${x.reason}`), sub: day(x.at), value: x.delta > 0 ? `+${x.delta}` : String(x.delta), valueCls: tone(x.delta) }))) : empty('favo.score.noHistory')),
      simLine()
    ];
  });
}

