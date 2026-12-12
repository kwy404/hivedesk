// The economy dashboard: net worth with every asset and its history, this month's money in and out, monthly
// reports, bills and subscriptions, inflation and achievements.
import { h, icon } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { cmd, run, money, pct, date, monthName, tone, section, stat, btn, empty, note, simLine, row, load, bar } from './kit.js';
import { areaChart } from './chart.js';
import { billName } from './bank.js';

const PARTS = ['cash', 'savings', 'investments', 'property', 'vehicles', 'goods', 'companies', 'fgts', 'card', 'loans', 'bills'];

export function dashView(host, go) {
  return load(host, 'bank', async () => {
    const [d, s] = await Promise.all([cmd('favo.dashboard', {}), cmd('favo.state', {})]);
    const hist = d.history.map((x) => x.total);
    const first = hist[0] ?? 0;
    const pos = PARTS.map((k) => [k, d.worth.parts[k] || 0]).filter(([, v]) => v !== 0);
    const maxAbs = Math.max(1, ...pos.map(([, v]) => Math.abs(v)));
    const m = d.month;
    return [
      h('div', { class: 'fv-hero fv-hero-sm' },
        h('div', { class: 'fv-hero-top' }, h('span', { class: 'fv-hero-l', tx: 'favo.worth' })),
        h('b', { class: 'fv-hero-v', text: money(d.worth.total) }),
        h('span', { class: ['fv-chg', tone(d.worth.total - first)], text: t('favo.dash.since', { amount: money(d.worth.total - first, { sign: true }) }) })),
      section('favo.dash.history', areaChart(hist.length ? hist : [d.worth.total], t('favo.dash.history'))),
      section('favo.dash.parts', h('div', { class: 'fv-list' }, pos.map(([k, v]) => row({ title: t(`favo.part.${k}`), sub: bar(Math.abs(v) / maxAbs, v < 0 ? 'is-bad' : ''), value: money(v), valueCls: v < 0 ? 'down' : '' })))),
      section('favo.dash.month', h('div', { class: 'fv-stats' }, stat('favo.dash.in', money(m.totalIn), { cls: 'up' }), stat('favo.dash.out', money(m.totalOut), { cls: 'down' }), stat('favo.dash.saved', money(m.saved, { sign: true }), { cls: tone(m.saved), sub: pct(m.rate, 0) })),
        Object.keys(m.spending).length ? h('div', { class: 'fv-list' }, Object.entries(m.spending).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => row({ title: t(`favo.cat.${k}`), value: money(-v), valueCls: 'down' }))) : empty('favo.dash.noSpending')),
      section('favo.dash.reports', d.reports.length ? h('div', { class: 'fv-list' }, d.reports.map((r) => row({
        lead: h('span', { class: 'fv-cat' }, icon('doc')), title: monthName(r.month),
        sub: [t('favo.dash.inOut', { in: money(r.totalIn), out: money(r.totalOut) }), r.top?.[0] ? t('favo.dash.top', { cat: t(`favo.cat.${r.top[0].cat}`), amount: money(r.top[0].amount) }) : '', t('favo.dash.cpi', { v: pct(r.cpi * 100) })].filter(Boolean).join(' . '),
        value: money(r.worthChange, { sign: true }), valueCls: tone(r.worthChange)
      }))) : empty('favo.dash.noReports')),
      section('favo.dash.bills', h('div', { class: 'fv-list' }, d.bills.map((b) => row({ title: billName(b.id), value: money(b.amount) }))),
        note('favo.dash.inflation', { v: pct((d.cpi.index - 1) * 100) }),
        h('div', { class: 'fv-list' }, s.subs.map((x) => row({ title: t(`favo.sub.${x.id}`), value: money(x.price), extra: h('input', { type: 'checkbox', checked: x.on, 'aria-label': t(`favo.sub.${x.id}`), on: { change: async (e) => { await run('favo.sub', { id: x.id, on: e.target.checked }); } } }) })))),
      section('favo.dash.achievements', h('div', { class: 'fv-ach' }, d.achievements.map((a) => h('div', { class: ['fv-badge', a.at ? 'is-on' : ''] }, icon(a.at ? 'star' : 'lock'), h('b', { tx: `favo.ach.${a.id}` }), h('span', { class: 'fv-muted', text: a.at ? date(a.at) : t(`favo.ach.${a.id}.how`) }))))),
      section('favo.inv.leaderboard', h('div', { class: 'fv-list' }, d.leaderboard.slice(0, 5).map((r, i) => row({ title: `${i + 1}. ${r.id === 'me' ? t('favo.you') : r.who?.name || r.id}`, value: money(r.pnl, { sign: true }), valueCls: tone(r.pnl) }))), btn('favo.inv.leaderboard', () => go('leaderboard'))),
      simLine()
    ];
  });
}
