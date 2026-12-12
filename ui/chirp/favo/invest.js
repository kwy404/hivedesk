// The Favo brokerage screens: assets with live or frozen prices, an asset with its chart and indicators
// (SMA, EMA, Bollinger, support and resistance, RSI, MACD) explained in plain words, the order ticket
// (market, limit, stop) with fees, the portfolio with P&L, dividends and taxes, and the leaderboard.
import { h, icon, clear } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { cmd, run, money, pct, qty, date, monthName, tone, nameOf, avatar, remember, section, stat, btn, empty, note, pill, simLine, field, numInput, select, sheet, row, load, toast } from './kit.js';
import { priceChart, rsiChart, macdChart } from './chart.js';
import { table } from './bank.js';

const short = (s) => String(s).replace(/^W:/, '').replace(/\.SA$/, '').replace(/^TESOURO:/, '');
const CLASSES = ['stock', 'fii', 'etf', 'us', 'crypto', 'fx', 'tesouro', 'world'];

export function investView(host, go) {
  return load(host, 'broker', async () => {
    const [a, pf] = await Promise.all([cmd('broker.assets', {}), cmd('broker.portfolio', {})]);
    const all = [...a.real, ...a.world].filter(Boolean);
    const tabs = h('div', { class: 'fv-chips', role: 'tablist' });
    const list = h('div', { class: 'fv-list' });
    let cls = 'all';
    const draw = () => {
      clear(tabs).append(...['all', ...CLASSES].map((c) => h('button', { type: 'button', role: 'tab', class: ['fv-chip', c === cls ? 'is-on' : ''], 'aria-selected': String(c === cls), tx: `favo.cls.${c}`, on: { click: () => { cls = c; draw(); } } })));
      const rows = all.filter((x) => cls === 'all' || (cls === 'world' ? x.cls === 'world' : x.cls === cls));
      clear(list).append(...(rows.length ? rows.map((q) => row({
        lead: h('span', { class: 'fv-tick', text: short(q.symbol).slice(0, 5) }),
        title: q.name && q.name !== q.symbol ? q.name : short(q.symbol),
        sub: [t(`favo.cls.${q.cls || 'world'}`), q.delisted ? t('favo.inv.delisted') : q.stale ? t('favo.inv.frozen') : q.source === 'world' ? t('favo.inv.worldMoves') : t('favo.inv.live')].join(' . '),
        value: h('span', { class: 'fv-q' }, h('b', { text: money(q.price) }), q.changePct != null ? h('span', { class: ['fv-chg', tone(q.changePct)], text: pct(q.changePct) }) : null),
        on: () => assetSheet(q.symbol, () => go('invest'))
      })) : [empty('favo.inv.none')]));
    };
    draw();
    return [
      h('div', { class: 'fv-hero fv-hero-sm' },
        h('div', { class: 'fv-hero-top' }, h('span', { class: 'fv-hero-l', tx: 'favo.inv.portfolio' }), pill(a.online ? 'favo.inv.online' : 'favo.inv.offline', a.online ? 'fv-pill-ok' : 'fv-pill-warn')),
        h('b', { class: 'fv-hero-v', text: money(pf.value) }),
        h('div', { class: 'fv-hero-row' }, stat('favo.inv.pnl', money(pf.pnl, { sign: true }), { cls: tone(pf.pnl), sub: pct(pf.pnlPct) }), stat('favo.inv.realized', money(pf.realized, { sign: true })), stat('favo.inv.dividends', money(pf.dividends)))),
      !a.online ? h('div', { class: 'fv-alert fv-alert-warn' }, icon('offline'), h('span', { tx: 'favo.inv.offlineNote' })) : null,
      h('div', { class: 'fv-btns' }, btn('favo.inv.positions', () => go('portfolio'), { ic: 'chart' }), btn('favo.inv.leaderboard', () => go('leaderboard'), { ic: 'star' }), btn('favo.inv.refresh', async () => { await run('broker.refresh'); go('invest'); }, { ic: 'replay' })),
      section('favo.inv.assets', tabs, list),
      h('p', { class: 'fv-sim', role: 'note' }, icon('approval'), h('span', { tx: 'favo.inv.notAdvice' }))
    ];
  });
}

/** An asset: chart with indicators, readings in plain words, and the order ticket. */
export function assetSheet(symbol, after) {
  sheet('favo.plain', (body, close) => {
    const show = new Set(['sma', 'bb']);
    const chartBox = h('div', { class: 'fv-chartbox' });
    const ranges = ['1m', '6m', '1y', '5y'];
    let range = '6m';
    let data = null;
    const rangeBar = h('div', { class: 'fv-chips' });
    const toggles = h('div', { class: 'fv-chips' });
    const reading = h('div', { class: 'fv-reading' });
    const drawChart = () => {
      if (!data) return;
      const ind = data.indicators;
      const closes = data.points.map((p) => p.c);
      clear(chartBox).append(
        ...[priceChart({ closes, sma20: ind?.sma20, sma50: ind?.sma50, ema20: ind?.ema20, bollinger: ind?.bollinger, levels: ind?.levels, show, label: t('favo.inv.chartLabel', { s: short(symbol) }) }),
        show.has('rsi') && ind ? h('div', { class: 'fv-sub' }, h('span', { class: 'fv-sub-l', tx: 'favo.ind.rsi' }), rsiChart(ind.rsi, t('favo.ind.rsi'))) : null,
        show.has('macd') && ind ? h('div', { class: 'fv-sub' }, h('span', { class: 'fv-sub-l', tx: 'favo.ind.macd' }), macdChart(ind.macd, t('favo.ind.macd'))) : null,
        h('p', { class: 'fv-note', tx: data.source === 'illustrative' ? 'favo.inv.illustrative' : data.source === 'world' ? 'favo.inv.worldChart' : data.stale ? 'favo.inv.frozenChart' : 'favo.inv.liveChart' })].filter((x) => x != null && x !== false));
      clear(toggles).append(...['sma', 'ema', 'bb', 'sr', 'rsi', 'macd'].map((k) => h('button', { type: 'button', class: ['fv-chip', show.has(k) ? 'is-on' : ''], 'aria-pressed': String(show.has(k)), tx: `favo.ind.${k}`, on: { click: () => { if (show.has(k)) show.delete(k); else show.add(k); drawChart(); } } })));
      const r = ind?.reading;
      clear(reading).append(...(r ? [
        r.rsi != null ? h('p', {}, h('b', { tx: 'favo.ind.rsi' }), ' ', h('span', { tx: `favo.read.rsi.${r.rsiZone}`, txArgs: { v: Math.round(r.rsi) } })) : null,
        r.macdCross ? h('p', {}, h('b', { tx: 'favo.ind.macd' }), ' ', h('span', { tx: `favo.read.macd.${r.macdCross}` })) : null,
        r.bollinger ? h('p', {}, h('b', { tx: 'favo.ind.bb' }), ' ', h('span', { tx: `favo.read.bb.${r.bollinger}` })) : null,
        ind.levels?.support != null ? h('p', {}, h('b', { tx: 'favo.ind.sr' }), ' ', h('span', { tx: 'favo.read.sr', txArgs: { s: money(ind.levels.support), r: money(ind.levels.resistance) } })) : null,
        h('details', { class: 'fv-details' }, h('summary', { tx: 'favo.ind.what' }), ...['sma', 'ema', 'bb', 'sr', 'rsi', 'macd'].map((k) => h('p', {}, h('b', { tx: `favo.ind.${k}` }), ' ', h('span', { tx: `favo.ind.${k}.help` }))))
      ] : [note('favo.inv.noIndicators')]).filter(Boolean));
    };
    const fetchChart = async () => {
      clear(rangeBar).append(...ranges.map((r) => h('button', { type: 'button', class: ['fv-chip', r === range ? 'is-on' : ''], text: r, on: { click: () => { range = r; fetchChart(); } } }))); // i18n-ok: range codes
      data = await run('broker.chart', { symbol, range });
      if (!data) return;
      head(data.quote);
      drawChart();
    };
    const top = h('div', { class: 'fv-asset-top' });
    const head = (q) => {
      clear(top).append(h('div', {}, h('b', { class: 'fv-asset-s', text: short(symbol) }), h('span', { class: 'fv-muted', text: q?.name && q.name !== symbol ? ` ${q.name}` : '' })),
        h('div', { class: 'fv-q' }, h('b', { text: money(q?.price) }), q?.changePct != null ? h('span', { class: ['fv-chg', tone(q.changePct)], text: pct(q.changePct) }) : null),
        h('span', { class: 'fv-muted', tx: q?.stale ? 'favo.inv.frozenAt' : 'favo.inv.liveAt', txArgs: { date: date(q?.at) } }));
    };
    body.append(top, rangeBar, chartBox, toggles, reading, orderTicket(symbol, () => { close(); after?.(); }), h('p', { class: 'fv-sim', role: 'note' }, icon('approval'), h('span', { tx: 'favo.inv.notAdvice' })));
    fetchChart();
  }, { text: short(symbol) });
}

function orderTicket(symbol, after) {
  const side = select([{ value: 'buy', key: 'favo.ord.buy' }, { value: 'sell', key: 'favo.ord.sell' }], 'buy');
  const type = select([{ value: 'market', key: 'favo.ord.market' }, { value: 'limit', key: 'favo.ord.limit' }, { value: 'stop', key: 'favo.ord.stop' }], 'market');
  const amount = numInput('1', { min: 0, step: 'any' });
  const price = numInput('', { min: 0 });
  const priceField = field('favo.ord.price', price, 'favo.ord.priceHint');
  const sync = () => { priceField.hidden = type.value === 'market'; };
  type.addEventListener('change', sync); sync();
  return section('favo.ord.title', h('div', { class: 'fv-form' }, field('favo.ord.side', side), field('favo.ord.type', type), field('favo.ord.qty', amount), priceField),
    note('favo.ord.fees'),
    h('div', { class: 'fv-btns' }, btn('favo.ord.send', async () => {
      const d = { side: side.value, symbol, qty: Number(amount.value), type: type.value };
      if (type.value === 'limit') d.limit = Number(price.value);
      if (type.value === 'stop') d.stop = Number(price.value);
      const o = await run('broker.order', d);
      if (!o) return;
      toast(o.status === 'filled' ? 'favo.ord.filled' : o.status === 'open' ? 'favo.ord.waiting' : `favo.ord.rejected.${o.reason || 'other'}`, { qty: qty(o.qty), s: short(symbol), price: money(o.price), fee: money(o.fee) });
      after?.();
    }, { kind: 'primary' })));
}

export function portfolioView(host, go) {
  return load(host, 'broker', async () => {
    const pf = await cmd('broker.portfolio', {});
    const open = pf.orders.filter((o) => o.status === 'open');
    return [
      h('div', { class: 'fv-stats' }, stat('favo.inv.value', money(pf.value)), stat('favo.inv.cost', money(pf.cost)), stat('favo.inv.pnl', money(pf.pnl, { sign: true }), { cls: tone(pf.pnl), sub: pct(pf.pnlPct) }), stat('favo.inv.dividends', money(pf.dividends))),
      section('favo.inv.positions', pf.rows.length ? h('div', { class: 'fv-list' }, pf.rows.map((p) => row({
        lead: h('span', { class: 'fv-tick', text: short(p.symbol).slice(0, 5) }),
        title: short(p.symbol), sub: t('favo.inv.posLine', { qty: qty(p.qty), avg: money(p.avg) }),
        value: h('span', { class: 'fv-q' }, h('b', { text: money(p.value) }), h('span', { class: ['fv-chg', tone(p.pnl)], text: `${money(p.pnl, { sign: true })} (${pct(p.pnlPct)})` })),
        on: () => assetSheet(p.symbol, () => go('portfolio'))
      }))) : empty('favo.inv.noPositions')),
      section('favo.ord.open', open.length ? h('div', { class: 'fv-list' }, open.map((o) => row({ title: `${t(`favo.ord.${o.side}`)} ${qty(o.qty)} ${short(o.symbol)}`, sub: `${t(`favo.ord.${o.type}`)} ${money(o.limit || o.stop)}`, extra: btn('favo.ord.cancel', async () => { if (await run('broker.cancel', { id: o.id })) go('portfolio'); }) }))) : empty('favo.ord.noneOpen')),
      section('favo.ord.history', pf.orders.filter((o) => o.status !== 'open').length ? h('div', { class: 'fv-list' }, pf.orders.filter((o) => o.status !== 'open').slice(0, 30).map((o) => row({ title: `${t(`favo.ord.${o.side}`)} ${qty(o.qty)} ${short(o.symbol)}`, sub: [t(`favo.ord.st.${o.status}`), date(o.filledAt || o.at), o.fee ? t('favo.st.fee', { fee: money(o.fee) }) : ''].filter(Boolean).join(' . '), value: o.price ? money(o.price) : '', valueCls: o.gain != null ? tone(o.gain) : '' }))) : empty('favo.ord.noHistory')),
      section('favo.tax.title', pf.taxes.length ? table(['favo.tax.month', 'favo.tax.due'], pf.taxes.map((x) => [monthName(x.month), money(x.due)])) : empty('favo.tax.none'), note('favo.tax.note')),
      simLine()
    ];
  });
}

export function leaderboardView(host) {
  return load(host, async () => {
    const r = await cmd('broker.leaderboard', {});
    remember(r.rows.map((x) => x.who).filter(Boolean));
    return [
      section('favo.inv.leaderboard', h('div', { class: 'fv-list' }, r.rows.map((x, i) => row({
        lead: h('span', { class: 'fv-rank' }, h('b', { text: String(i + 1) }), avatar(x.id, 28)),
        title: nameOf(x.id), sub: x.strategy ? t(`favo.strat.${x.strategy}`) : t('favo.you'),
        value: h('span', { class: 'fv-q' }, h('b', { class: tone(x.pnl), text: money(x.pnl, { sign: true }) }), h('span', { class: 'fv-muted', text: t('favo.inv.investedV', { v: money(x.invested, { compact: true }) }) }))
      })))),
      h('p', { class: 'fv-sim', role: 'note' }, icon('approval'), h('span', { tx: 'favo.inv.notAdvice' }))
    ];
  });
}

