// Favo debts (the simulated bank of the Chirp world, fictional F$): every late bill with its due date, the days
// late and what comes next (late fee, landlord messages, notice, eviction, cut services, blocked documents, the
// fictional bad credit list, collectors, labor suits), and the ways out: pay, negotiate a discount or
// installments, borrow from a friend, sell something, or an in-world bankruptcy.
import { h, icon, clear } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { cmd, run, money, day, date, remember, section, stat, btn, empty, note, pill, simLine, sheet, row, load, bar, toast } from './kit.js';

/** Empties an element and puts in the children that exist (null, undefined and false are skipped). */
const fill = (el, ...kids) => clear(el).append(...kids.flat().filter((k) => k != null && k !== false));
import { requestSheet } from './pix.js';
import { billName } from './bank.js';

const STEP_KEYS = {
  rent: ['late_fee', 'firm', 'angry', 'notice', 'eviction'],
  condo: ['fine', 'fine', 'court'],
  utilities: ['notice', 'last', 'cut'],
  tax: ['fine', 'fine', 'docs'],
  health: ['notice', 'suspended', 'suspended'],
  school: ['notice', 'blocked', 'blocked'],
  payroll: ['employee', 'employee', 'suit'],
  other: ['notice', 'registry', 'collector']
};

function negotiateSheet(id, after) {
  sheet('favo.debt.negotiate', async (body, close) => {
    const n = await run('favo.debt.negotiate', { id });
    if (!n) { close(); return; }
    fill(body, 
      n.campaign ? note('favo.debt.campaignNote') : null,
      n.amnesty ? note('favo.debt.amnestyNote') : null,
      row({ lead: h('span', { class: 'fv-cat' }, icon('check')), title: t('favo.debt.cashOffer', { amount: money(n.cash.offer) }), sub: n.cash.discount > 0 ? t('favo.debt.discount', { pct: n.cash.discount }) : t('favo.debt.noDiscount'),
        on: async () => { if (await run('favo.debt.accept', { id, kind: 'cash' })) { toast('favo.debt.settled'); close(); after(); } } }),
      ...n.plans.map((p) => row({ lead: h('span', { class: 'fv-cat' }, icon('clock')), title: t('favo.debt.planOffer', { n: p.n, amount: money(p.payment) }), sub: t('favo.debt.planNote'),
        on: async () => { if (await run('favo.debt.accept', { id, kind: 'plan', n: p.n })) { toast('favo.debt.planOk'); close(); after(); } } })));
  });
}

function bankruptcySheet(v, after) {
  sheet('favo.debt.bankruptcy', (body, close) => {
    const b = v.bankruptcy;
    fill(body, 
      note('favo.debt.bankruptcyWhat'),
      h('ul', { class: 'fv-lesson-list' }, ['cut', 'plan', 'assets', 'home', 'list', 'card'].map((k) => h('li', { tx: `favo.debt.bk.${k}` }))),
      b.allowed ? null : note('favo.debt.bankruptcyNo', { amount: money(b.total), income: money(b.income) }),
      h('div', { class: 'fv-sheet-actions' }, btn('favo.close', close), b.allowed ? btn('favo.debt.bankruptcyGo', async () => { if (await run('favo.debt.bankruptcy', { confirm: true })) { close(); after(); } }, { kind: 'danger' }) : null));
  });
}

export function debtView(host, go) {
  return load(host, async () => {
    const v = await cmd('favo.debt.view', {});
    if (v.landlord) remember([v.landlord]);
    const again = () => go('debt');
    const f = v.flags || {};
    const alerts = [
      f.evicted ? ['bad', 'lock', 'favo.debt.flag.evicted'] : null,
      f.utilitiesCut ? ['bad', 'power', 'favo.debt.flag.cut'] : null,
      f.docsBlocked ? ['warn', 'doc', 'favo.debt.flag.docs'] : null,
      f.healthSuspended ? ['warn', 'bell', 'favo.debt.flag.health'] : null,
      v.registry.listed ? ['bad', 'list', 'favo.debt.flag.registry'] : null,
      f.bankrupt && f.bankrupt > Date.now() - 1 ? ['warn', 'approval', 'favo.debt.flag.bankrupt'] : null
    ].filter(Boolean);
    return [
      h('div', { class: 'fv-hero' },
        h('div', { class: 'fv-hero-top' }, h('span', { class: 'fv-hero-l', tx: 'favo.debt.total' }), pill(v.registry.listed ? 'favo.debt.listed' : 'favo.debt.clean', v.registry.listed ? 'fv-pill-bad' : 'fv-pill-ok')),
        h('b', { class: 'fv-hero-v', text: money(v.totals.total) }),
        h('div', { class: 'fv-hero-row' }, stat('favo.debt.bills', money(v.totals.bills)), stat('favo.debt.card', money(v.totals.card)), stat('favo.debt.loans', money(v.totals.loans))),
        h('div', { class: 'fv-stress' }, h('span', { class: 'fv-field-l', tx: 'favo.debt.stress', txArgs: { n: v.stress } }), bar(v.stress / 100, v.stress > 60 ? 'fv-bar-bad' : ''))),
      ...alerts.map(([tone, ic, key]) => h('div', { class: ['fv-alert', `fv-alert-${tone}`] }, icon(ic), h('span', { tx: key }))),
      v.campaign ? h('div', { class: 'fv-alert fv-alert-ok' }, icon('star'), h('span', { tx: 'favo.debt.campaignNote' })) : null,
      section('favo.debt.items', v.items.length ? h('div', { class: 'fv-list' }, v.items.map((i) => {
        const steps = STEP_KEYS[i.kind] || STEP_KEYS.other;
        const next = steps[i.stage] || null;
        return h('div', { class: 'fv-ask' },
          row({ lead: h('span', { class: 'fv-cat' }, icon(i.kind === 'rent' ? 'office' : i.kind === 'payroll' ? 'hire' : 'doc')), title: i.kind === 'payroll' ? t('favo.debt.payroll') : billName(i.bill),
            sub: `${t('favo.debt.dueOn', { date: day(i.dueAt) })} . ${i.status === 'installments' ? t('favo.debt.inPlan', { left: i.plan?.left, amount: money(i.plan?.payment) }) : t('favo.debt.daysLate', { n: i.days })}${next ? ` . ${t('favo.debt.next')} ${t(`favo.debt.step.${next}`)}` : ''}`,
            value: money(i.amount), valueCls: 'down' }),
          h('div', { class: 'fv-row-x' },
            btn('favo.debt.pay', async () => { if (await run('favo.debt.pay', { id: i.id })) again(); }, { kind: 'primary' }),
            i.status === 'open' ? btn('favo.debt.negotiate', () => negotiateSheet(i.id, again)) : null));
      })) : empty('favo.debt.none')),
      v.card.length ? section('favo.debt.cardLate', h('div', { class: 'fv-list' }, v.card.map((c) => row({ lead: h('span', { class: 'fv-cat' }, icon('key')), title: t('favo.debt.invoice'), sub: `${t('favo.debt.daysLate', { n: c.days })}${c.sold ? ` . ${t('favo.debt.soldTo')}` : ''}`, value: money(c.amount) }))),
        h('div', { class: 'fv-row-x' }, btn('favo.debt.cardSettle', async () => { if (await run('favo.debt.card', { kind: 'cash' })) { toast('favo.debt.settled'); again(); } }, { kind: 'primary' }), btn('favo.debt.cardPlan', async () => { if (await run('favo.debt.card', { kind: 'plan', n: 10 })) { toast('favo.debt.planOk'); again(); } }))) : null,
      v.loans.length ? section('favo.debt.loansLate', h('div', { class: 'fv-list' }, v.loans.map((l) => row({ lead: h('span', { class: 'fv-cat' }, icon('clock')), title: t(l.kind === 'vehicle' ? 'favo.debt.vehicleLoan' : 'favo.debt.loan'), sub: l.kind === 'vehicle' ? t('favo.debt.repossessWarn') : l.sold ? t('favo.debt.soldTo') : '', value: money(l.left), on: () => go('loans') })))) : null,
      section('favo.debt.ways',
        h('div', { class: 'fv-list' },
          row({ lead: h('span', { class: 'fv-cat' }, icon('people')), title: t('favo.debt.borrowFriend'), sub: t('favo.debt.borrowFriendNote'), on: () => requestSheet(null, again) }),
          row({ lead: h('span', { class: 'fv-cat' }, icon('tag')), title: t('favo.debt.sellAssets'), on: () => go('market') }),
          row({ lead: h('span', { class: 'fv-cat' }, icon('clock')), title: t('favo.debt.loanOption'), on: () => go('loans') }),
          row({ lead: h('span', { class: 'fv-cat' }, icon('approval')), title: t('favo.debt.bankruptcy'), sub: t('favo.debt.bankruptcySub'), on: () => bankruptcySheet(v, again) }))),
      section('favo.debt.plans', h('div', { class: 'fv-list' }, ['health', 'school'].map((id) => h('label', { class: 'fv-switch' },
        h('input', { type: 'checkbox', checked: !!v.plans[id], on: { change: async (e) => { await run('favo.debt.plan', { id, on: e.target.checked }); } } }),
        h('span', { tx: `favo.debt.plan.${id}`, txArgs: { amount: money(v.planPrices[id]) } }))))),
      v.suits.length ? section('favo.debt.suits', h('div', { class: 'fv-list' }, v.suits.map((s) => row({ lead: h('span', { class: 'fv-cat' }, icon('doc')), title: t('favo.debt.suit'), sub: date(s.at), value: money(s.amount) })))) : null,
      note('favo.debt.registryNote'),
      simLine()
    ];
  });
}
