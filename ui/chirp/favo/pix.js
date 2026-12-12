// Favo Pix (the simulated bank of the Chirp world, fictional F$): the Pix area (pay with a key or a copy and
// paste code, charge someone, schedule, keys and QR, asks from characters, charges sent, scheduled, receipts,
// disputes), the payment flow (review with the receiver's real name and the warning signs, PIN, success,
// share the receipt back to the chat), and the Pix cards inside Chirp DMs (receipts, asks, codes with Copy and
// Pay). Everything is a game with fictional money.
import { h, icon, clear } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { cmd, run, money, day, date, nameOf, avatar, remember, people, section, btn, empty, note, pill, simLine, field, numInput, textInput, select, sheet, row, load, toast, oops } from './kit.js';

/** Empties an element and puts in the children that exist (null, undefined and false are skipped). */
const fill = (el, ...kids) => clear(el).append(...kids.flat().filter((k) => k != null && k !== false));

const RE_CODE = /000201[0-9A-Za-z.@*:+ \-_]{20,}?6304[0-9A-Fa-f]{4}/g;
const RE_KEY = /[a-z0-9._]+@favo\.chirp|\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b|\+55 00 9\d{4}-\d{4}/gi;
/** Pix keys and copy and paste codes inside a chat text. */
export function findPix(text = '') {
  const s = String(text || '');
  return [...[...s.matchAll(RE_CODE)].map((m) => ({ type: 'code', text: m[0] })), ...[...s.matchAll(RE_KEY)].map((m) => ({ type: 'key', text: m[0] }))];
}
const ddmm = (ts) => { const x = new Date(ts); return `${String(x.getDate()).padStart(2, '0')}/${String(x.getMonth() + 1).padStart(2, '0')}`; };

/** Copies to the in-app clipboard (and the system one when allowed). */
export async function copyText(text) {
  await run('favo.pix.copy', { text });
  try { await navigator.clipboard?.writeText?.(text); } catch { /* the in-app clipboard is enough */ }
  toast('favo.pix.copied');
}

/* ---------- receipt card ---------- */
export function receiptCard(r, { compact = false } = {}) {
  if (!r) return h('div', { class: 'fv-receipt' }, h('span', { tx: 'favo.pix.receiptGone' }));
  const status = r.status || 'done';
  return h('div', { class: ['fv-receipt', `fv-receipt-${status}`] },
    h('div', { class: 'fv-receipt-top' }, icon('arrow'), h('b', { tx: 'favo.pix.receipt' }), pill(`favo.pix.status.${status}`, status === 'done' ? 'fv-pill-ok' : status === 'scheduled' ? '' : 'fv-pill-bad')),
    h('b', { class: 'fv-receipt-v', text: money(r.amount) }),
    h('span', { class: 'fv-receipt-l', tx: 'favo.pix.fromTo', txArgs: { from: r.fromName || nameOf(r.from), to: r.toName || nameOf(r.to) } }),
    status === 'scheduled' && r.scheduledFor ? h('small', { class: 'fv-receipt-s', tx: 'favo.pix.scheduledFor', txArgs: { date: ddmm(r.scheduledFor) } }) : null,
    compact ? null : h('small', { class: 'fv-receipt-s', text: `${date(r.at)} . ${r.e2e || ''}` }));
}

/* ---------- PIN ---------- */
function pinInput() { return h('input', { class: 'input', type: 'password', inputMode: 'numeric', maxLength: 6, autocomplete: 'off', tp: 'favo.pix.pinHint' }); }

/* ---------- the payment flow ---------- */
/**
 * Opens the payment: { code?, key?, to?, amount?, note?, after? }. Review shows the real name and warnings.
 */
export function openPay(pre = {}) {
  return sheet('favo.pix.pay', (body, close) => {
    const keyIn = h('textarea', { class: 'input fv-code-in', rows: 3, tp: 'favo.pix.keyOrCode' });
    keyIn.value = pre.code || pre.key || '';
    const amount = numInput(pre.amount || '');
    const noteIn = textInput(pre.note || '', { max: 140, tp: 'favo.pix.notePh' });
    const paste = btn('favo.pix.paste', async () => {
      const s = await cmd('favo.pix.state', {}).catch(() => null);
      let text = s?.clipboard?.text || '';
      if (!text) { try { text = await navigator.clipboard?.readText?.() || ''; } catch { text = ''; } }
      if (text) keyIn.value = text; else toast('favo.pix.clipEmpty');
    }, { ic: 'copy' });
    const step1 = () => {
      fill(body, 
        pre.to ? h('div', { class: 'fv-pay-to' }, avatar(pre.to, 36), h('b', { text: nameOf(pre.to) })) : h('div', { class: 'fv-row-gap' }, field('favo.pix.keyOrCode', keyIn), paste),
        field('favo.pix.amount', amount, 'favo.pix.amountHint'),
        field('favo.pix.note', noteIn),
        h('div', { class: 'fv-sheet-actions' }, btn('favo.pix.continue', () => step2(), { kind: 'primary' })));
    };
    const data = () => {
      const v = keyIn.value.trim();
      const d = { amount: Number(amount.value) || undefined };
      if (pre.to) d.to = pre.to; else if (v.startsWith('000201')) d.code = v; else d.key = v;
      return d;
    };
    const step2 = async () => {
      const d = data();
      let rv;
      try { rv = await cmd('favo.pix.review', d); } catch (err) { oops(err); if (!body.childElementCount) step1(); return; }
      const st = await cmd('favo.pix.state', {}).catch(() => ({ hasPin: false }));
      const amt = numInput(rv.amount || '');
      const pin = pinInput(); const pin2 = pinInput();
      const warn = rv.warnings.length ? h('div', { class: 'fv-alert fv-alert-warn fv-warns', role: 'alert' }, icon('bell'), h('div', {},
        h('b', { tx: 'favo.pix.warnTitle' }), h('ul', {}, rv.warnings.map((w) => h('li', { tx: `favo.pix.warn.${w}` }))))) : null;
      const go = async () => {
        if (!st.hasPin) {
          if (!/^\d{4,6}$/.test(pin.value) || pin.value !== pin2.value) { toast('favo.pix.pinMismatch'); return; }
          if (!(await run('favo.pix.pin', { pin: pin.value }))) return;
        }
        const r = await run('favo.pix.pay', { ...d, amount: Number(amt.value) || rv.amount, pin: pin.value, note: noteIn.value });
        if (r) step3(r.receipt, rv.owner);
      };
      fill(body, 
        rv.owner ? h('div', { class: 'fv-pay-to' }, avatar(rv.owner, 40), h('div', {}, h('span', { class: 'fv-field-l', tx: 'favo.pix.payingTo' }), h('b', { class: 'fv-pay-name', text: rv.name }))) : null,
        rv.shownName && rv.shownName !== rv.name ? note('favo.pix.codeName', { name: rv.shownName }) : null,
        rv.key ? h('small', { class: 'fv-mono', text: rv.key }) : null,
        warn,
        rv.needsAmount ? field('favo.pix.amount', amt, 'favo.pix.needsAmount') : h('b', { class: 'fv-receipt-v', text: money(rv.amount) }),
        st.hasPin ? field('favo.pix.pin', pin) : h('div', {}, note('favo.pix.pinCreate'), field('favo.pix.pinNew', pin), field('favo.pix.pinAgain', pin2)),
        h('div', { class: 'fv-sheet-actions' }, btn('favo.back', step1), rv.owner && rv.valid !== false ? btn('favo.pix.confirm', go, { kind: 'primary', ic: 'check' }) : null),
        rv.warnings.length ? lessonBlock() : null);
    };
    const step3 = (r, owner) => {
      fill(body, 
        h('div', { class: 'fv-success' }, icon('check'), h('b', { tx: 'favo.pix.sent' })),
        receiptCard(r),
        h('div', { class: 'fv-sheet-actions' },
          people.has(owner) ? btn('favo.pix.shareBack', async () => { if (await run('favo.pix.share', { type: 'receipt', receipt: r.id, to: owner })) { toast('favo.pix.shared'); close(); } }, { ic: 'share', kind: 'primary' }) : null,
          btn('favo.pix.shareOther', () => { close(); shareSheet({ type: 'receipt', receipt: r.id }); }, { ic: 'share' }),
          btn('favo.close', () => { close(); pre.after?.(); })));
    };
    if (pre.code || pre.key || pre.to) step2(); else step1();
  });
}

/** The real warning signs, short. */
export function lessonBlock() {
  return h('details', { class: 'fv-lesson' }, h('summary', { tx: 'favo.pix.lesson.title' }),
    h('ul', {}, ['story_pressure', 'check_name', 'call_back', 'no_fee_prizes', 'statement_first', 'med'].map((k) => h('li', { tx: `favo.pix.lesson.${k}` }))));
}

/* ---------- share ---------- */
/** Shares a receipt, key, QR, payment request or the statement to a chat or group. */
export async function shareSheet(card) {
  const s = await cmd('favo.pix.state', {}).catch(() => ({ people: [] }));
  remember(s.people);
  const groups = await cmd('chirp.group.list', {}).then((r) => r?.groups || r?.list || []).catch(() => []);
  sheet('favo.pix.shareTitle', (body, close) => {
    const amount = numInput('');
    const reason = textInput('', { max: 140, tp: 'favo.pix.reasonPh' });
    const send = async (target) => {
      const d = { ...card, ...target };
      if (card.type === 'request') { d.amount = Number(amount.value); d.reason = reason.value; if (!(d.amount > 0)) { toast('favo.err.bad_amount'); return; } }
      if (await run('favo.pix.share', d)) { toast('favo.pix.shared'); close(); }
    };
    fill(body, 
      card.type === 'request' ? h('div', {}, field('favo.pix.amount', amount), field('favo.pix.reason', reason, 'favo.pix.reasonHint')) : null,
      h('h4', { class: 'fv-h', tx: 'favo.pix.toChat' }),
      h('div', { class: 'fv-list' }, (s.people || []).map((p) => row({ lead: avatar(p.id, 30), title: p.name, on: () => send({ to: p.id }) }))),
      groups.length ? h('h4', { class: 'fv-h', tx: 'favo.pix.toGroup' }) : null,
      groups.length ? h('div', { class: 'fv-list' }, groups.map((g) => row({ lead: h('span', { class: 'fv-cat' }, icon('people')), title: g.name || g.id, on: () => send({ group: g.id }) }))) : null);
  });
}

/* ---------- charge, schedule, keys ---------- */
export async function requestSheet(to = null, after = null) {
  const s = await cmd('favo.pix.state', {}).catch(() => ({ people: [] }));
  remember(s.people);
  sheet('favo.pix.charge', (body, close) => {
    const who = select((s.people || []).map((p) => ({ value: p.id, key: 'favo.plain', args: { text: p.name } })), to || s.people?.[0]?.id);
    const amount = numInput('');
    const reason = h('textarea', { class: 'input', rows: 3, maxLength: 400, tp: 'favo.pix.reasonPh' });
    fill(body, field('favo.pix.who', who), field('favo.pix.amount', amount), field('favo.pix.reason', reason, 'favo.pix.reasonHint'),
      h('div', { class: 'fv-sheet-actions' }, btn('favo.pix.sendCharge', async () => {
        const r = await run('favo.pix.request', { to: who.value, amount: Number(amount.value), reason: reason.value });
        if (r) { toast('favo.pix.chargeSent'); close(); after?.(); }
      }, { kind: 'primary', ic: 'arrow' })));
  });
}
async function scheduleSheet(after) {
  const s = await cmd('favo.pix.state', {}).catch(() => ({ people: [] }));
  remember(s.people);
  sheet('favo.pix.schedule', (body, close) => {
    const who = select((s.people || []).map((p) => ({ value: p.id, key: 'favo.plain', args: { text: p.name } })), s.people?.[0]?.id);
    const amount = numInput('');
    const when = h('input', { class: 'input', type: 'date' });
    fill(body, field('favo.pix.who', who), field('favo.pix.amount', amount), field('favo.pix.date', when),
      h('div', { class: 'fv-sheet-actions' }, btn('favo.pix.schedule', async () => {
        const d = when.value ? new Date(`${when.value}T10:00:00`).getTime() : 0;
        const r = await run('favo.pix.schedule', { to: who.value, amount: Number(amount.value), date: d });
        if (r) { toast('favo.pix.scheduled'); close(); after?.(); }
      }, { kind: 'primary', ic: 'clock' })));
  });
}
/** A visual QR made from the code (decorative: the copy and paste code below is what pays). */
function qrArt(code) {
  let x = 0;
  for (const ch of code) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
  const n = 21; const cells = [];
  for (let i = 0; i < n * n; i++) {
    x = (x ^ (x << 13)) >>> 0; x = (x ^ (x >>> 17)) >>> 0; x = (x ^ (x << 5)) >>> 0;
    const r = Math.floor(i / n); const c = i % n;
    const finder = (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
    const on = finder ? (r % 6 === 0 || c % 6 === 0 || (r % 7 > 1 && r % 7 < 5 && ((c % 7 > 1 && c % 7 < 5) || (c >= n - 7 && (c - n + 7) % 7 > 1 && (c - n + 7) % 7 < 5)))) || (r >= n - 7 && c < 7 && ((r - n + 7) % 6 === 0 || c % 6 === 0)) : x % 2 === 0;
    if (on) cells.push(h('svg:rect', { attrs: { x: c, y: r, width: 1, height: 1 } }));
  }
  return h('svg', { class: 'fv-qr', attrs: { viewBox: `-1 -1 ${n + 2} ${n + 2}`, width: 168, height: 168, role: 'img', 'aria-label': t('favo.pix.qr') } }, ...cells);
}
async function keysSheet(after) {
  sheet('favo.pix.keys', async (body) => {
    const paint = async () => {
      const s = await cmd('favo.pix.state', {});
      fill(body, 
        h('div', { class: 'fv-qr-box' }, qrArt(s.qr), h('small', { class: 'fv-mono fv-code', text: s.qr })),
        h('div', { class: 'fv-sheet-actions' }, btn('favo.pix.copyCode', () => copyText(s.qr), { ic: 'copy' }), btn('favo.pix.shareQr', () => shareSheet({ type: 'qr' }), { ic: 'share' })),
        h('div', { class: 'fv-list' }, s.keys.map((k) => row({ lead: h('span', { class: 'fv-cat' }, icon(k.type === 'phone' ? 'phone' : k.type === 'email' ? 'link' : 'key')), title: t(`favo.pix.keyType.${k.type}`), sub: k.key,
          extra: h('span', { class: 'fv-row-x' }, btn('favo.pix.copy', () => copyText(k.key), { ic: 'copy' }), btn('favo.pix.remove', async () => { if (await run('favo.pix.keys.remove', { key: k.key })) paint(); }, { ic: 'trash' })) }))),
        h('div', { class: 'fv-sheet-actions' }, ...['phone', 'email', 'random'].map((ty) => btn(`favo.pix.addKey.${ty}`, async () => { if (await run('favo.pix.keys.add', { type: ty })) paint(); }, { ic: 'plus' }))),
        h('h4', { class: 'fv-h', tx: 'favo.pix.nightTitle' }), note('favo.pix.nightNote', { from: s.night.from, to: s.night.to }),
        nightForm(s, paint));
      after?.();
    };
    await paint();
  });
}
function nightForm(s, after) {
  const v = numInput(s.night.limit);
  return h('div', { class: 'fv-row-gap' }, field('favo.pix.nightLimit', v), btn('favo.save', async () => { const r = await run('favo.pix.night', { limit: Number(v.value) }); if (r) { toast(r.pending ? 'favo.pix.nightPending' : 'favo.pix.nightSaved'); after(); } }),
    s.night.pending ? note('favo.pix.nightPendingNote', { amount: money(s.night.pending.limit), date: date(s.night.pending.at) }) : null);
}

/* ---------- receipt details ---------- */
export function receiptSheet(r, after) {
  sheet('favo.pix.receipt', (body) => {
    const out = h('div', { class: 'fv-verify', role: 'status' });
    fill(body, receiptCard(r), out,
      h('div', { class: 'fv-sheet-actions' },
        btn('favo.pix.verify', async () => {
          const v = await run('favo.pix.verify', { receipt: r.id });
          if (v) fill(out, h('p', { class: ['fv-note', v.landed ? 'fv-ok' : 'fv-bad'], tx: v.landed ? 'favo.pix.verifyOk' : v.status === 'scheduled' ? 'favo.pix.verifyPending' : 'favo.pix.verifyNo', txArgs: { date: v.scheduledFor ? ddmm(v.scheduledFor) : '' } }));
        }, { ic: 'search' }),
        btn('favo.pix.share', () => shareSheet({ type: 'receipt', receipt: r.id }), { ic: 'share' }),
        r.from === 'me' && r.status === 'done' ? btn('favo.pix.dispute', async () => { if (await run('favo.pix.dispute', { receipt: r.id })) { toast('favo.pix.disputeOpened'); after?.(); } }, { ic: 'approval' }) : null,
        r.from === 'me' && r.status === 'scheduled' ? btn('favo.pix.cancelSched', async () => { if (await run('favo.pix.schedule.cancel', { id: r.id })) after?.(); }, { ic: 'x' }) : null));
  });
}

/* ---------- history per contact ---------- */
export async function historySheet(id) {
  const hs = await run('favo.pix.history', { id });
  if (!hs) return;
  if (hs.person) remember([hs.person]);
  sheet('favo.pix.historyTitle', (body) => {
    fill(body, 
      hs.owed > 0 ? note('favo.pix.owesYou', { name: hs.name, amount: money(hs.owed) }) : null,
      hs.items.length ? h('div', { class: 'fv-list' }, hs.items.map((x) => x.type === 'receipt'
        ? row({ lead: h('span', { class: 'fv-cat' }, icon('arrow')), title: t(x.item.from === 'me' ? 'favo.pix.sentTo' : 'favo.pix.gotFrom', { name: hs.name }), sub: `${day(x.at)} . ${t(`favo.pix.status.${x.item.status}`)}`, value: money(x.item.from === 'me' ? -x.item.amount : x.item.amount, { sign: true }), on: () => receiptSheet(x.item) })
        : x.type === 'request' ? row({ lead: h('span', { class: 'fv-cat' }, icon('bell')), title: t('favo.pix.chargeOf', { amount: money(x.item.amount) }), sub: `${day(x.at)} . ${t(`favo.pix.req.${x.item.status}`)}` })
          : row({ lead: h('span', { class: 'fv-cat' }, icon('chat')), title: t('favo.pix.askOf', { amount: money(x.item.amount) }), sub: `${day(x.at)} . ${t(`favo.pix.askStatus.${x.item.status}`)}` }))) : empty('favo.pix.noHistory'));
  }, { name: hs.name });
}

/* ---------- the Pix area ---------- */
export function pixView(host, go) {
  return load(host, async () => {
    const s = await cmd('favo.pix.state', {});
    remember(s.people);
    const again = () => go('pix');
    const act = (ic, key, fn) => h('button', { type: 'button', class: 'fv-action', on: { click: fn } }, h('span', { class: 'fv-action-ic' }, icon(ic)), h('span', { tx: key }));
    return [
      s.frozen ? h('div', { class: 'fv-alert fv-alert-bad', role: 'alert' }, icon('lock'), h('span', { tx: 'favo.pix.frozen', txArgs: { date: date(s.frozen) } })) : null,
      s.rep.uncovered > 0 ? h('div', { class: 'fv-alert fv-alert-warn' }, icon('bell'), h('div', {}, h('span', { tx: 'favo.pix.repNote', txArgs: { n: s.rep.uncovered } }), lessonBlock())) : null,
      h('div', { class: 'fv-actions' },
        act('arrow', 'favo.pix.pay', () => openPay({ after: again })),
        act('copy', 'favo.pix.pasteCode', async () => openPay({ code: s.clipboard?.text?.startsWith('000201') ? s.clipboard.text : undefined, key: s.clipboard?.text && !s.clipboard.text.startsWith('000201') ? s.clipboard.text : undefined, after: again })),
        act('bell', 'favo.pix.charge', () => requestSheet(null, again)),
        act('clock', 'favo.pix.schedule', () => scheduleSheet(again)),
        act('qr', 'favo.pix.keys', () => keysSheet()),
        act('share', 'favo.pix.shareTitle', () => shareMenu())),
      s.night.now ? note('favo.pix.nightOn', { amount: money(s.night.limit) }) : null,
      section('favo.pix.asks', s.asks.length ? h('div', { class: 'fv-list' }, s.asks.map((a) => askRow(a, again))) : empty('favo.pix.noAsks')),
      section('favo.pix.charges', s.requests.length ? h('div', { class: 'fv-list' }, s.requests.slice(0, 15).map((q) => requestRow(q, again))) : empty('favo.pix.noCharges')),
      s.owed.length ? section('favo.pix.owed', h('div', { class: 'fv-list' }, s.owed.map((o) => row({ lead: avatar(o.id, 30), title: o.name, value: money(o.amount), on: () => historySheet(o.id) })))) : null,
      s.scheduled.length ? section('favo.pix.scheduledList', h('div', { class: 'fv-list' }, s.scheduled.map((x) => row({ lead: h('span', { class: 'fv-cat' }, icon('clock')), title: x.from === 'me' ? t('favo.pix.sentTo', { name: x.toName }) : t('favo.pix.gotFrom', { name: x.fromName }), sub: t('favo.pix.scheduledFor', { date: ddmm(x.at) }), value: money(x.amount), on: () => cmd('favo.pix.card', { receipt: x.id }).then((c) => c.receipt && receiptSheet(c.receipt, again)) })))) : null,
      s.disputes.length ? section('favo.pix.disputes', h('div', { class: 'fv-list' }, s.disputes.map((d) => row({ lead: h('span', { class: 'fv-cat' }, icon('approval')), title: t('favo.pix.disputeOf', { amount: money(d.amount) }), sub: `${day(d.at)} . ${t(`favo.pix.disp.${d.status}`)}`, value: d.returned != null ? money(d.returned) : null })))) : null,
      section('favo.pix.receipts', s.receipts.length ? h('div', { class: 'fv-list' }, s.receipts.slice(0, 25).map((r) => row({
        lead: avatar(r.from === 'me' ? r.to : r.from, 30), title: r.from === 'me' ? t('favo.pix.sentTo', { name: r.toName }) : t('favo.pix.gotFrom', { name: r.fromName }),
        sub: `${day(r.at)} . ${t(`favo.pix.status.${r.status}`)}`, value: money(r.from === 'me' ? -r.amount : r.amount, { sign: true }), on: () => receiptSheet(r, again) }))) : empty('favo.pix.noReceipts')),
      simLine()
    ];
  });
}
function shareMenu() {
  sheet('favo.pix.shareTitle', (body, close) => {
    fill(body, h('div', { class: 'fv-list' },
      row({ lead: h('span', { class: 'fv-cat' }, icon('key')), title: t('favo.pix.shareKey'), on: () => { close(); shareSheet({ type: 'key' }); } }),
      row({ lead: h('span', { class: 'fv-cat' }, icon('qr')), title: t('favo.pix.shareQr'), on: () => { close(); shareSheet({ type: 'qr' }); } }),
      row({ lead: h('span', { class: 'fv-cat' }, icon('bell')), title: t('favo.pix.shareRequest'), on: () => { close(); shareSheet({ type: 'request' }); } }),
      row({ lead: h('span', { class: 'fv-cat' }, icon('list')), title: t('favo.pix.shareStatement'), on: () => { close(); shareSheet({ type: 'statement' }); } })));
  });
}
function askRow(a, after) {
  const who = a.claims ? t('favo.pix.claims', { name: nameOf(a.claims) }) : a.name;
  return h('div', { class: 'fv-ask' },
    row({ lead: avatar(a.claims || a.from, 30), title: who, sub: `${day(a.at)} . ${t(`favo.pix.askKind.${a.kind}`, { what: a.what ? t(`favo.pix.what.${a.what}`) : '' })}`, value: money(a.amount) }),
    h('div', { class: 'fv-row-x' },
      btn('favo.pix.payIt', () => openPay(a.code ? { code: a.code, after } : { to: a.from, amount: a.amount, after }), { kind: 'primary', ic: 'arrow' }),
      a.code ? btn('favo.pix.copy', () => copyText(a.code), { ic: 'copy' }) : null,
      a.receiptShown ? btn('favo.pix.verify', async () => { const v = await run('favo.pix.verify', { receipt: a.receiptShown }); if (v) toast(v.landed ? 'favo.pix.verifyOk' : 'favo.pix.verifyNo'); }, { ic: 'search' }) : null,
      btn('favo.pix.decline', async () => { if (await run('favo.pix.ask.answer', { id: a.id, action: 'decline' })) after(); }),
      btn('favo.pix.report', async () => { const r = await run('favo.pix.ask.answer', { id: a.id, action: 'report' }); if (r) { toast(r.scam ? 'favo.pix.reportedScam' : 'favo.pix.reportedFriend'); after(); } }, { kind: 'danger' })));
}
function requestRow(q, after) {
  const acts = [];
  if (q.status === 'haggle') acts.push(btn('favo.pix.acceptOffer', async () => { if (await run('favo.pix.request.answer', { id: q.id, action: 'accept' })) after(); }, { kind: 'primary', args: { amount: money(q.offer) } }), btn('favo.pix.refuseOffer', async () => { if (await run('favo.pix.request.answer', { id: q.id, action: 'refuse' })) after(); }));
  if (['ghost', 'refused', 'late', 'questions', 'friends'].includes(q.status)) acts.push(btn('favo.pix.remind', async () => { if (await run('favo.pix.request.answer', { id: q.id, action: 'remind' })) after(); }));
  if (['ghost', 'refused', 'late'].includes(q.status) && q.kind === 'fair') acts.push(btn('favo.pix.forgive', async () => { if (await run('favo.pix.request.answer', { id: q.id, action: 'forgive' })) after(); }));
  return h('div', { class: 'fv-ask' },
    row({ lead: avatar(q.to, 30), title: nameOf(q.to), sub: `${day(q.at)} . ${t(`favo.pix.req.${q.status}`, { date: q.payAt ? ddmm(q.payAt) : '' })}${q.reason ? ` . ${q.reason}` : ''}`, value: money(q.amount), on: () => historySheet(q.to) }),
    acts.length ? h('div', { class: 'fv-row-x' }, acts) : null);
}

/** The pending incoming Pix for the statement ("lands on dd/mm"). */
export function pendingBlock() {
  const host = h('div', { class: 'fv-pending' });
  cmd('favo.pix.state', {}).then((s) => {
    if (!s.pending?.length) return;
    host.append(section('favo.pix.pending', h('div', { class: 'fv-list' }, s.pending.map((x) => row({ lead: h('span', { class: 'fv-cat' }, icon('clock')), title: t('favo.pix.gotFrom', { name: x.fromName }), sub: t('favo.pix.scheduledFor', { date: ddmm(x.at) }), value: money(x.amount), valueCls: 'fv-muted' })))));
  }).catch(() => {});
  return host;
}

/* ---------- Pix inside Chirp DMs ---------- */
/** The extra part of a DM bubble: a Pix card, or Copy and Pay buttons for keys and codes in a text. */
export function dmExtras(m) {
  if (m.kind === 'pix' && m.meta?.pix) return { replace: true, node: dmCard(m) };
  if (m.from === 'me' || m.kind !== 'text') return null;
  const found = findPix(m.text);
  if (!found.length) return null;
  return { node: h('div', { class: 'fv-dm-pix' }, found.slice(0, 2).map((f) => codeTools(f))) };
}
function codeTools(f) {
  return h('div', { class: 'fv-dm-tools' }, h('small', { class: 'fv-mono', text: f.type === 'code' ? t('favo.pix.codeShort') : f.text }),
    btn('favo.pix.copy', () => copyText(f.text), { ic: 'copy' }),
    btn('favo.pix.payIt', () => openPay(f.type === 'code' ? { code: f.text } : { key: f.text }), { kind: 'primary', ic: 'arrow' }));
}
function dmCard(m) {
  const c = m.meta.pix;
  const box = h('div', { class: 'fv-dm-card' });
  const text = String(m.text || '').replace(RE_CODE, '').trim();
  if (text && !c.mine) box.append(h('div', { class: 'cs-text', text }));
  const paint = async () => {
    const live = await cmd('favo.pix.card', { receipt: c.receipt, ask: c.ask, request: c.request }).catch(() => ({}));
    const r = live.receipt || c.snap || null;
    const nodes = [];
    if (c.receipt) {
      nodes.push(receiptCard(r, { compact: true }));
      const out = h('small', { class: 'fv-verify', role: 'status' });
      nodes.push(h('div', { class: 'fv-dm-tools' }, btn('favo.pix.verify', async () => {
        const v = await run('favo.pix.verify', { receipt: c.receipt });
        if (v) out.textContent = t(v.landed ? 'favo.pix.verifyOk' : v.status === 'scheduled' ? 'favo.pix.verifyPending' : 'favo.pix.verifyNo', { date: v.scheduledFor ? ddmm(v.scheduledFor) : '' });
      }, { ic: 'search' }), r ? btn('favo.pix.details', () => receiptSheet(r, paint)) : null), out);
    }
    const a = live.ask;
    if (a) {
      nodes.push(h('div', { class: 'fv-receipt' }, h('div', { class: 'fv-receipt-top' }, icon('bell'), h('b', { tx: 'favo.pix.askCard' }), pill(`favo.pix.askStatus.${a.status}`)), h('b', { class: 'fv-receipt-v', text: money(a.amount) })));
      if (a.status === 'open') nodes.push(h('div', { class: 'fv-dm-tools' },
        btn('favo.pix.payIt', () => openPay(a.code ? { code: a.code, after: paint } : { to: a.from, amount: a.amount, after: paint }), { kind: 'primary', ic: 'arrow' }),
        a.code ? btn('favo.pix.copy', () => copyText(a.code), { ic: 'copy' }) : null,
        btn('favo.pix.decline', async () => { if (await run('favo.pix.ask.answer', { id: a.id, action: 'decline' })) paint(); }),
        btn('favo.pix.report', async () => { const x = await run('favo.pix.ask.answer', { id: a.id, action: 'report' }); if (x) { toast(x.scam ? 'favo.pix.reportedScam' : 'favo.pix.reportedFriend'); paint(); } }, { kind: 'danger' })));
    } else if (c.code && !c.mine) nodes.push(codeTools({ type: 'code', text: c.code }));
    if (c.mine && c.type === 'key') nodes.push(h('div', { class: 'fv-receipt' }, icon('key'), h('b', { tx: 'favo.pix.myKey' }), h('small', { class: 'fv-mono', text: c.key })));
    if (c.mine && c.reason) nodes.push(h('div', { class: 'cs-text', text: c.reason }));
    if (c.mine && (c.type === 'qr' || c.type === 'request')) nodes.push(h('div', { class: 'fv-receipt' }, icon('qr'), h('b', { tx: c.type === 'qr' ? 'favo.pix.myQr' : 'favo.pix.payRequest' }), live.request ? h('b', { class: 'fv-receipt-v', text: money(live.request.amount) }) : null, live.request ? pill(`favo.pix.req.${live.request.status}`, '', { date: live.request.payAt ? ddmm(live.request.payAt) : '' }) : null));
    if (c.mine && c.type === 'statement') nodes.push(h('div', { class: 'fv-receipt fv-statement-shot' }, h('b', { tx: 'favo.pix.statementShot' }), ...(c.statement || []).map((e) => h('div', { class: 'fv-shot-row' }, h('span', { text: `${day(e.at)} ${t(`favo.cat.${e.cat}`)}` }), h('b', { text: money(e.amount, { sign: true }) })))));
    clear(box);
    if (text && !c.mine) box.append(h('div', { class: 'cs-text', text }));
    box.append(...nodes.filter(Boolean));
  };
  paint();
  return box;
}
/** The Pix tool in the DM compose bar: send a Pix, charge, history. */
export function dmTool({ id }) {
  return h('button', { type: 'button', class: 'cs-ib fv-dm-pixbtn', title: t('favo.pix.title'), 'aria-label': t('favo.pix.title'), on: { click: () => {
    sheet('favo.pix.title', (body, close) => {
      fill(body, h('div', { class: 'fv-list' },
        row({ lead: h('span', { class: 'fv-cat' }, icon('arrow')), title: t('favo.pix.sendTo', { name: nameOf(id) }), on: () => { close(); openPay({ to: id }); } }),
        row({ lead: h('span', { class: 'fv-cat' }, icon('bell')), title: t('favo.pix.chargeTo', { name: nameOf(id) }), on: () => { close(); requestSheet(id); } }),
        row({ lead: h('span', { class: 'fv-cat' }, icon('key')), title: t('favo.pix.shareKey'), on: async () => { close(); if (await run('favo.pix.share', { type: 'key', to: id })) toast('favo.pix.shared'); } }),
        row({ lead: h('span', { class: 'fv-cat' }, icon('list')), title: t('favo.pix.historyTitle', { name: nameOf(id) }), on: () => { close(); historySheet(id); } })));
    });
  } } }, icon('arrow'));
}

/** Hooks the Pix cards and the Pix tool into the Chirp DMs (ui/chirp/social/dms.js asks for them). */
export function installDmHooks() {
  globalThis.hivedeskDmExtras = dmExtras;
  if (typeof document !== 'undefined' && !document.querySelector('link[data-favo-pix-css]')) document.head.append(h('link', { rel: 'stylesheet', href: new URL('./pix.css', import.meta.url).href, dataset: { favoPixCss: '1' } }));
  (globalThis.hivedeskDmTools ||= []).includes(dmTool) || globalThis.hivedeskDmTools.push(dmTool);
}
