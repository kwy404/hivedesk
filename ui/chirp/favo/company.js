// Companies in Favo: the user's companies (open one with a name, logo, sector and capital; hire characters
// after an interview by chat; raises, firing, strikes, poaching; investors, loans, going public, selling or
// closing) and the companies of the characters on the world exchange.
import { h, clear } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { cmd, run, money, pct, monthName, tone, nameOf, avatar, remember, section, stat, btn, empty, note, simLine, field, numInput, textInput, select, sheet, row, load, toast, bar } from './kit.js';
import { areaChart } from './chart.js';
import { table } from './bank.js';

const SECTORS = ['tech', 'design', 'food', 'music', 'media', 'retail', 'fitness', 'finance', 'education'];
/** A calm monogram logo (or the SVG the user made in the studio). */
const logo = (c, size = 36) => (c.logo && /^<svg[\s>]/i.test(c.logo)
  ? h('span', { class: 'fv-logo', style: { width: `${size}px`, height: `${size}px` }, html: sanitizeSvg(c.logo) })
  : h('span', { class: 'fv-logo fv-logo-mono', style: { width: `${size}px`, height: `${size}px` }, text: String(c.name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() }));
/** Keeps only drawing elements of an SVG (no scripts, no event handlers, no external links). */
export function sanitizeSvg(s) {
  const doc = new DOMParser().parseFromString(String(s), 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg') return '';
  const ok = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'lineargradient', 'radialgradient', 'stop', 'title']);
  const walk = (el) => {
    for (const c of [...el.children]) { if (!ok.has(c.nodeName.toLowerCase())) c.remove(); else walk(c); }
    for (const a of [...el.attributes]) if (/^on/i.test(a.name) || /href/i.test(a.name) || /javascript:/i.test(a.value)) el.removeAttribute(a.name);
  };
  walk(root);
  root.setAttribute('width', '100%'); root.setAttribute('height', '100%');
  return new XMLSerializer().serializeToString(root);
}

export function companiesView(host, go) {
  return load(host, async () => {
    const r = await cmd('company.list', {});
    remember(r.companies.map((c) => c.ownerPerson).filter(Boolean));
    const mine = r.companies.filter((c) => c.owner === 'me');
    const others = r.companies.filter((c) => c.owner !== 'me');
    return [
      section('favo.co.mine', mine.length ? h('div', { class: 'fv-list' }, mine.map((c) => row({ lead: logo(c), title: c.name, sub: [t(`favo.sector.${c.sector}`), t(`favo.co.status.${c.status}`), c.listed ? c.ticker.replace(/^W:/, '') : ''].filter(Boolean).join(' . '), value: money(c.valuation, { compact: true }), on: () => go('company', c.id) }))) : empty('favo.co.none'),
        btn('favo.co.open', () => openSheet(go), { kind: 'primary', ic: 'plus' })),
      section('favo.co.world', h('div', { class: 'fv-list' }, others.map((c) => row({ lead: logo(c), title: c.name, sub: [t('favo.co.ownedBy', { who: nameOf(c.owner) }), t(`favo.sector.${c.sector}`), t('favo.co.staff', { n: c.staff }), c.listed ? c.ticker.replace(/^W:/, '') : '', c.status !== 'active' ? t(`favo.co.status.${c.status}`) : ''].filter(Boolean).join(' . '), value: money(c.valuation, { compact: true }) })))),
      simLine()
    ];
  });
}

function openSheet(go) {
  sheet('favo.co.open', (body, close) => {
    const name = textInput('', { max: 60, tp: 'favo.co.namePh' });
    const sector = select(SECTORS.map((s) => ({ value: s, key: `favo.sector.${s}` })), 'tech');
    const capital = numInput('5000', { min: 1000, step: '500' });
    const svg = h('textarea', { class: 'input fv-svg', rows: 3, tp: 'favo.co.logoPh' });
    body.append(note('favo.co.openDesc'), field('favo.co.name', name), field('favo.co.sector', sector), field('favo.co.capital', capital, 'favo.co.capitalHint'), field('favo.co.logo', svg, 'favo.co.logoHint'),
      h('div', { class: 'fv-btns' }, btn('favo.co.open', async () => {
        const c = await run('company.open', { name: name.value, sector: sector.value, capital: Number(capital.value), logo: svg.value.trim() || null });
        if (c) { toast('favo.co.opened', { name: c.name }); close(); go('company', c.id); }
      }, { kind: 'primary' })));
  });
}

export function companyView(host, go, id) {
  return load(host, async () => {
    const c = await cmd('company.get', { id });
    remember(c.employees.map((e) => e.person).filter(Boolean));
    const mine = c.owner === 'me' && c.status === 'active';
    const last = c.months[c.months.length - 1];
    return [
      h('div', { class: 'fv-co-head' }, logo(c, 48), h('div', {}, h('b', { class: 'fv-co-name', text: c.name }), h('span', { class: 'fv-muted', text: [t(`favo.sector.${c.sector}`), t(`favo.co.status.${c.status}`), c.listed ? c.ticker.replace(/^W:/, '') : ''].filter(Boolean).join(' . ') }))),
      h('div', { class: 'fv-stats' }, stat('favo.co.cash', money(c.cash), { cls: c.cash < 0 ? 'down' : '' }), stat('favo.co.valuation', money(c.valuation)), stat('favo.co.stake', pct(c.stake * 100, 1).replace('+', '')), last ? stat('favo.co.profit', money(last.profit, { sign: true }), { cls: tone(last.profit), sub: monthName(last.m) }) : null),
      c.months.length > 1 ? section('favo.co.results', areaChart(c.months.map((m) => m.profit), t('favo.co.results')), table(['favo.tax.month', 'favo.co.revenue', 'favo.co.payroll', 'favo.co.taxes', 'favo.co.profit'], c.months.slice(-6).reverse().map((m) => [monthName(m.m), money(m.revenue), money(m.payroll), money(m.tax), money(m.profit)]))) : note('favo.co.firstMonth'),
      c.asks.length && mine ? section('favo.co.asks', h('div', { class: 'fv-list' }, c.asks.map((a) => row({ lead: avatar(a.id, 30), title: t('favo.co.askLine', { who: nameOf(a.id), amount: money(a.salary) }), extra: h('span', { class: 'fv-btns' }, btn('favo.co.approve', async () => { if (await run('company.raise', { id, employeeId: a.id, salary: a.salary })) go('company', id); }), btn('favo.co.deny', async () => { if (await run('company.denyRaise', { id, employeeId: a.id })) go('company', id); })) })))) : null,
      c.poach.length && mine ? section('favo.co.poach', h('div', { class: 'fv-list' }, c.poach.map((p) => row({ lead: avatar(p.id, 30), title: t('favo.co.poachLine', { who: nameOf(p.id), amount: money(p.salary) }), extra: btn('favo.co.match', async () => { if (await run('company.raise', { id, employeeId: p.id, salary: p.salary })) go('company', id); }) })))) : null,
      section('favo.co.team', c.employees.length ? h('div', { class: 'fv-list' }, c.employees.map((e) => row({
        lead: avatar(e.id, 32), title: `${nameOf(e.id)}${e.role ? ` . ${e.role}` : ''}`,
        sub: h('span', { class: 'fv-row-s fv-team' }, h('span', { text: `${t(`favo.work.regime.${e.regime}`)} . ${money(e.salary)}` }), h('span', { tx: 'favo.co.morale' }), bar(e.morale, e.morale < 0.4 ? 'is-bad' : ''), h('span', { tx: 'favo.co.perf' }), bar(e.perf / 1.6)),
        extra: mine ? h('span', { class: 'fv-btns' }, btn('favo.co.raise', () => raiseSheet(id, e, go)), btn('favo.co.fire', () => fireSheet(id, e, go), { kind: 'danger' })) : null
      }))) : empty('favo.co.noTeam'),
      mine ? btn('favo.co.hire', () => hireSheet(id, c, go), { kind: 'primary', ic: 'hire' }) : null),
      mine ? section('favo.co.money', h('div', { class: 'fv-btns fv-btns-wrap' },
        btn('favo.co.investors', () => investSheet(id, go), { ic: 'people' }),
        btn('favo.co.loan', () => loanSheet(id, go), { ic: 'clock' }),
        !c.listed ? btn('favo.co.ipo', async () => { const r = await run('company.ipo', { id }); if (!r) return; if (r.ok) { toast('favo.co.ipoDone', { ticker: r.ticker.replace(/^W:/, ''), amount: money(r.raised) }); go('company', id); } else toast(`favo.co.ipoNo.${r.reason}`, { months: r.months, valuation: money(r.valuation) }); }, { ic: 'chart' }) : null,
        btn('favo.co.sell', () => sellSheet(id, go), { ic: 'tag' }),
        btn('favo.co.close', async () => { if (await run('company.close', { id })) { toast('favo.co.closed'); go('companies'); } }, { kind: 'danger' })),
      note('favo.co.payrollNote')) : null,
      simLine()
    ];
  });
}

function hireSheet(id, c, go) {
  sheet('favo.co.hire', (body, close) => {
    const list = h('div', { class: 'fv-list' });
    body.append(note('favo.co.hireDesc'), list);
    load(list, async () => {
      const r = await cmd('company.candidates', { id });
      remember(r.candidates.map((x) => x.person).filter(Boolean));
      return r.candidates.map((x) => row({ lead: avatar(x.id, 32), title: x.name, sub: `${x.job || ''}${x.employed ? ` . ${t('favo.co.employedElsewhere')}` : ''}`, value: t('favo.co.asks', { amount: money(x.ask) }), on: () => { close(); interviewSheet(id, x, go); } }));
    });
  });
}

function interviewSheet(id, x, go) {
  sheet('favo.co.interview', (body, close) => {
    const log = h('div', { class: 'fv-chat' });
    const q = textInput('', { max: 300, tp: 'favo.co.questionPh' });
    const ask = async () => {
      const text = q.value.trim();
      if (!text) return;
      log.append(h('p', { class: 'fv-msg fv-msg-me', text }));
      q.value = '';
      const typing = h('p', { class: 'fv-msg fv-typing', tx: 'favo.co.typing', txArgs: { who: x.name } });
      log.append(typing);
      const r = await run('company.interview', { id, characterId: x.id, question: text });
      typing.remove();
      if (r) log.append(h('p', { class: 'fv-msg' }, h('b', { text: `${x.name}: ` }), r.answer));
    };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') ask(); });
    const salary = numInput(String(Math.round(x.ask)), { min: 1621, step: '100' });
    const role = textInput(x.job || '', { max: 60 });
    const regime = select([{ value: 'clt', key: 'favo.work.regime.clt' }, { value: 'pj', key: 'favo.work.regime.pj' }], 'clt');
    const out = h('div', { class: 'fv-answer', role: 'status' });
    body.append(h('div', { class: 'fv-who' }, avatar(x.id, 40), h('b', { text: x.name })), log, h('div', { class: 'fv-ask' }, q, btn('favo.co.send', ask)),
      section('favo.co.offer', h('div', { class: 'fv-form' }, field('favo.co.role', role), field('favo.co.salary', salary), field('favo.co.regime', regime)), out,
        h('div', { class: 'fv-btns' }, btn('favo.co.makeOffer', async () => {
          const r = await run('company.hire', { id, characterId: x.id, role: role.value, salary: Number(salary.value), regime: regime.value });
          if (!r) return;
          if (r.hired) { toast('favo.co.hired', { who: x.name }); close(); go('company', id); } else clear(out).append(h('p', { tx: 'favo.co.refused', txArgs: { who: x.name, amount: money(r.ask) } }));
        }, { kind: 'primary' }))));
    q.focus();
  });
}

function raiseSheet(id, e, go) {
  sheet('favo.co.raise', (body, close) => {
    const salary = numInput(String(Math.round(e.salary * 1.1)), { min: e.salary, step: '50' });
    body.append(field('favo.co.salary', salary), h('div', { class: 'fv-btns' }, btn('favo.co.raise', async () => { if (await run('company.raise', { id, employeeId: e.id, salary: Number(salary.value) })) { close(); go('company', id); } }, { kind: 'primary' })));
  });
}
function fireSheet(id, e, go) {
  sheet('favo.co.fire', (body, close) => {
    const cause = h('input', { type: 'checkbox' });
    body.append(...[note(e.regime === 'clt' ? 'favo.co.fireClt' : 'favo.co.firePj'), e.regime === 'clt' ? h('label', { class: 'fv-switch' }, cause, h('span', { tx: 'favo.co.justCause' })) : null,
      h('div', { class: 'fv-btns' }, btn('favo.co.fire', async () => {
        const r = await run('company.fire', { id, employeeId: e.id, cause: cause.checked });
        if (r) { toast('favo.co.fired', { who: nameOf(e.id), amount: money(r.paid) }); close(); go('company', id); }
      }, { kind: 'danger' }))].filter((x) => x != null && x !== false));
  });
}
function investSheet(id, go) {
  sheet('favo.co.investors', (body, close) => {
    const amount = numInput('50000', { min: 1000, step: '1000' });
    const equity = numInput('10', { min: 1, step: '1' });
    const out = h('div', { class: 'fv-answer', role: 'status' });
    body.append(note('favo.co.investDesc'), h('div', { class: 'fv-form' }, field('favo.amount', amount), field('favo.co.equity', equity)), out,
      h('div', { class: 'fv-btns' }, btn('favo.co.pitch', async () => {
        const r = await run('company.invest', { id, amount: Number(amount.value), equity: Number(equity.value) / 100 });
        if (!r) return;
        clear(out).append(h('p', { tx: r.ok ? 'favo.co.investYes' : `favo.co.investNo.${r.reason}`, txArgs: { who: nameOf(r.investor), valuation: money(r.valuation || r.fair) } }));
        if (r.ok) setTimeout(() => { close(); go('company', id); }, 1200);
      }, { kind: 'primary' })));
  });
}
function loanSheet(id, go) {
  sheet('favo.co.loan', (body, close) => {
    const amount = numInput('20000', { min: 1000, step: '1000' });
    const months = select([12, 24, 36, 48].map((m) => ({ value: String(m), key: 'favo.loan.months', args: { n: m } })), '24');
    body.append(note('favo.co.loanDesc'), h('div', { class: 'fv-form' }, field('favo.amount', amount), field('favo.loan.term', months)),
      h('div', { class: 'fv-btns' }, btn('favo.loan.take', async () => { if (await run('company.loan', { id, amount: Number(amount.value), months: Number(months.value) })) { close(); go('company', id); } }, { kind: 'primary' })));
  });
}
function sellSheet(id, go) {
  sheet('favo.co.sell', (body, close) => {
    const out = h('div', { class: 'fv-answer', role: 'status' });
    body.append(note('favo.co.sellDesc'), out);
    run('company.sellQuote', { id }).then((q) => {
      if (!q) return;
      if (q.person) remember([q.person]);
      clear(out).append(h('p', { tx: 'favo.co.sellOffer', txArgs: { who: nameOf(q.buyer), amount: money(q.price) } }),
        h('div', { class: 'fv-btns' }, btn('favo.co.accept', async () => { const r = await run('company.sell', { id }); if (r) { toast('favo.co.sold', { amount: money(r.price) }); close(); go('companies'); } }, { kind: 'primary' }), btn('favo.co.decline', () => close())));
    });
  });
}

