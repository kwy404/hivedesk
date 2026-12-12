// Companies in the simulated world: the user (and characters) open one with a name, logo, sector and capital,
// hire characters (interview by chat, CLT or PJ contracts, salaries, performance, raises, firing with the
// rescisao, strikes, poaching by rivals), sell, pay payroll and taxes, take Favo loans or money from investor
// characters, go public on the world exchange, get sold or go bankrupt. Fictional money only.
import { round2, newId, clamp, monthOf, monthsBetween, DAY } from './util.js';
import { err } from './bank.js';
import { employerCost, payslip, pjInvoice, rescisao } from './clt.js';
import { salaryFor } from './life.js';

export const SECTORS = { tech: 24000, design: 15000, food: 13000, music: 9000, media: 12000, retail: 14000, fitness: 10000, finance: 26000, education: 11000 };
export const SIMPLES_RATE = 0.06;
export const SHARES = 1000000;

const ticker = (name, taken) => {
  const base = String(name).normalize('NFD').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 4).padEnd(4, 'X');
  let t = `W:${base}3`; let n = 3;
  while (taken(t)) t = `W:${base}${++n}`;
  return t;
};

export function createCompanies(E) {
  const { S, L, now, rng } = E;
  const get = (id) => {
    const c = S.companies.find((x) => x.id === id);
    if (!c) throw err('not_found');
    return c;
  };
  const mine = (id) => {
    const c = get(id);
    if (c.owner !== 'me') throw err('not_owner');
    if (c.status !== 'active') throw err('bad_state');
    return c;
  };
  const wid = (c) => `co:${c.id}`;
  const cash = (c) => L.wallet(wid(c)).balance;

  /** Opens a company with starting capital moved from the owner's balance. */
  const open = (owner, { name, sector = 'tech', capital = 0, logo = null }) => {
    name = String(name || '').trim().slice(0, 60);
    if (!name) throw err('bad_name');
    if (!SECTORS[sector]) sector = 'tech';
    capital = round2(Number(capital) || 0);
    if (capital < 1000) throw err('bad_amount');
    if (L.wallet(owner).balance < capital) throw err('no_funds');
    const c = { id: newId('co'), owner, name, sector, logo: logo ? String(logo).slice(0, 60000) : null, capital, foundedAt: now(), status: 'active', employees: [], shares: { total: SHARES, holders: { [owner]: SHARES } }, ticker: null, listed: false, months: [], reputation: 0.5, lowCash: 0, asks: [], poach: [] };
    S.companies.push(c);
    L.wallet(wid(c));
    L.transfer(owner, wid(c), capital, 'capital', { company: c.id });
    if (owner === 'me') { E.achieve?.('first_company'); E.userPost?.('company_open', { name, sector }); }
    return c;
  };

  const employerOf = (charId) => S.companies.find((c) => c.status === 'active' && c.employees.some((e) => e.id === charId)) || null;

  /** Candidates for a company: characters not working there, with the salary they ask. */
  const candidates = (id, characters) => {
    const c = get(id);
    return characters.filter((x) => !c.employees.some((e) => e.id === x.id) && x.id !== c.owner).map((x) => {
      const ask = round2(salaryFor(x, () => 0.5) * (1 + (employerOf(x.id) ? 0.15 : 0)));
      return { id: x.id, name: x.name, handle: x.handle, job: x.job, ask, employed: !!employerOf(x.id) };
    });
  };

  /** Hires a character: they accept when the offer is fair for them (or they like the user). */
  const hire = (id, ch, { role = '', salary, regime = 'clt' }) => {
    const c = mine(id);
    salary = round2(Number(salary) || 0);
    if (salary < (regime === 'clt' ? 1621 : 500)) throw err('bad_amount');
    if (c.employees.some((e) => e.id === ch.id)) throw err('bad_state');
    const ask = salaryFor(ch, () => 0.5) * (employerOf(ch.id) ? 1.15 : 1);
    const like = E.affection?.(ch.id) ?? 50;
    const ok = salary >= ask * (1.05 - like / 400) || rng.chance(clamp((salary / ask) - 0.6, 0, 0.6));
    if (!ok) { E.dm?.(ch, 'job_refuse', { company: c.name, salary }); return { hired: false, reason: 'low_offer', ask: round2(ask) }; }
    const prev = employerOf(ch.id);
    if (prev) { prev.employees = prev.employees.filter((e) => e.id !== ch.id); }
    const e = { id: ch.id, role: String(role).slice(0, 60) || ch.job || '', salary, regime: regime === 'pj' ? 'pj' : 'clt', perf: round2(0.8 + rng() * 0.4), morale: round2(clamp(0.6 + (salary / ask - 1), 0.2, 1)), hiredAt: now(), fgts: 0, vt: regime === 'clt' ? 260 : 0, vr: regime === 'clt' ? 750 : 0 };
    c.employees.push(e);
    E.work?.employeeContract?.(c, ch, e);
    E.dm?.(ch, 'job_accept', { company: c.name, salary });
    return { hired: true, employee: e };
  };

  const emp = (c, eid) => {
    const e = c.employees.find((x) => x.id === eid);
    if (!e) throw err('not_found');
    return e;
  };

  /** A raise: morale goes up with the size of it. */
  const raise = (id, eid, salary) => {
    const c = mine(id); const e = emp(c, eid);
    salary = round2(Number(salary) || 0);
    if (salary <= e.salary) throw err('bad_amount');
    e.morale = round2(clamp(e.morale + (salary / e.salary - 1) * 2 + 0.05, 0, 1));
    e.salary = salary;
    c.asks = c.asks.filter((a) => a.id !== eid);
    c.poach = c.poach.filter((p) => p.id !== eid || salary < p.salary);
    E.bumpAffection?.(eid, 5, 'raise');
    return e;
  };
  /** Says no to a raise request: morale drops. */
  const denyRaise = (id, eid) => {
    const c = mine(id); const e = emp(c, eid);
    c.asks = c.asks.filter((a) => a.id !== eid);
    e.morale = round2(clamp(e.morale - 0.15, 0, 1));
    E.bumpAffection?.(eid, -4, 'raise_denied');
    return e;
  };

  /** Fires an employee: CLT rescisao (or the PJ notice) paid from the company cash; the team notices. */
  const fire = (id, eid, { cause = false } = {}) => {
    const c = mine(id); const e = emp(c, eid);
    const months = monthsBetween(e.hiredAt, now());
    let pay;
    if (e.regime === 'clt') {
      const r = rescisao({ salary: e.salary, monthsWorked: months, daysInMonth: Math.min(29, Math.floor(((now() - e.hiredAt) / DAY) % 30)), fgtsBalance: e.fgts, kind: cause ? 'justa_causa' : 'sem_justa_causa' });
      pay = round2(r.net + r.fgtsFine);
      e.rescisao = r;
    } else pay = round2(e.salary * 0.5);
    L.move(wid(c), -pay, 'severance', { who: eid });
    L.move(eid, pay, 'severance', { company: c.id });
    c.employees = c.employees.filter((x) => x.id !== eid);
    for (const o of c.employees) o.morale = round2(clamp(o.morale - 0.08, 0, 1));
    E.bumpAffection?.(eid, -20, 'fired');
    E.characterMoment?.({ id: eid }, 'fired', { company: c.name });
    return { paid: pay, rescisao: e.rescisao || null };
  };

  const valuation = (c) => {
    if (c.listed && S.world[c.ticker]) return round2(S.world[c.ticker].price * c.shares.total);
    const last = c.months.slice(-3);
    const rev = last.length ? last.reduce((s, m) => s + m.revenue, 0) / last.length : 0;
    const profit = last.length ? last.reduce((s, m) => s + m.profit, 0) / last.length : 0;
    return round2(Math.max(c.capital * 0.5, cash(c) + rev * 12 * 1.2 + Math.max(0, profit) * 12 * 4));
  };
  const stakeOf = (c, who) => (c.shares.holders[who] || 0) / c.shares.total;

  /** Raises money from investor characters for a share of the company. */
  const raiseMoney = (id, { amount, equity }, characters) => {
    const c = mine(id);
    amount = round2(Number(amount) || 0); equity = Number(equity) || 0;
    if (!(amount > 0) || !(equity > 0 && equity < 0.5)) throw err('bad_amount');
    const post = amount / equity;
    const fair = valuation(c);
    const investors = characters.filter((x) => L.wallet(x.id).balance >= amount);
    if (!investors.length) return { ok: false, reason: 'no_investor' };
    if (post > fair * (1.6 + rng() * 0.8)) {
      const inv = rng.pick(investors);
      E.dm?.(inv, 'invest_refuse', { company: c.name, valuation: round2(post) });
      return { ok: false, reason: 'valuation', fair, investor: inv.id };
    }
    const inv = rng.pick(investors);
    const newShares = Math.round(c.shares.total * equity / (1 - equity));
    c.shares.total += newShares;
    c.shares.holders[inv.id] = (c.shares.holders[inv.id] || 0) + newShares;
    L.transfer(inv.id, wid(c), amount, 'invest_company', { company: c.id });
    E.dm?.(inv, 'invest_accept', { company: c.name, amount });
    return { ok: true, investor: inv.id, shares: newShares, valuation: round2(post) };
  };

  /** A Favo business loan into the company cash. */
  const loan = (id, amount, months) => {
    const c = mine(id);
    const w = L.wallet(wid(c));
    if (w.score < 400) throw err('loan_limit');
    return E.bank.borrow(wid(c), amount, months, { kind: 'business' });
  };

  /** Goes public on the world exchange: needs 3 months, profit and size. Sells 25% new shares. */
  const ipo = (id) => {
    const c = mine(id);
    if (c.listed) throw err('bad_state');
    const age = monthsBetween(c.foundedAt, now());
    const last = c.months.slice(-3);
    const profit = last.reduce((s, m) => s + m.profit, 0);
    const val = valuation(c);
    if (age < 3 || last.length < 3) return { ok: false, reason: 'too_young', months: age };
    if (profit <= 0) return { ok: false, reason: 'no_profit' };
    if (val < 500000) return { ok: false, reason: 'too_small', valuation: val };
    return list(c, val);
  };
  const list = (c, val) => {
    c.ticker = ticker(c.name, (t) => !!S.world[t]);
    const newShares = Math.round(c.shares.total / 3);
    const price = round2(val / c.shares.total);
    c.shares.total += newShares;
    c.shares.holders.market = newShares;
    E.prices.listWorld(c.ticker, { name: c.name, kind: 'company', price, owner: c.owner, shares: c.shares.total });
    L.move(wid(c), round2(newShares * price), 'ipo', { ticker: c.ticker });
    c.listed = true;
    if (c.owner === 'me') { E.achieve?.('ipo'); E.userPost?.('ipo', { name: c.name, ticker: c.ticker }); } else E.worldNews?.('ipo', { company: c.id, ticker: c.ticker });
    return { ok: true, ticker: c.ticker, price, raised: round2(newShares * price) };
  };

  /** Offers to buy the user's company: a character pays the user's stake at a price near the valuation. */
  const sellQuote = (id, characters) => {
    const c = mine(id);
    const rich = characters.filter((x) => L.wallet(x.id).balance > valuation(c) * stakeOf(c, 'me') * 0.5);
    const buyer = rich.length ? rng.pick(rich).id : 'fund';
    const price = round2(valuation(c) * stakeOf(c, 'me') * (0.75 + rng() * 0.35));
    c.sellOffer = { buyer, price, at: now() };
    return c.sellOffer;
  };
  const sell = (id) => {
    const c = mine(id);
    if (!c.sellOffer || now() - c.sellOffer.at > 14 * DAY) throw err('no_offer');
    const { buyer, price } = c.sellOffer;
    if (buyer !== 'fund' && L.wallet(buyer).balance >= price) L.move(buyer, -price, 'invest_company', { company: c.id });
    L.move('me', price, 'asset_sale', { company: c.id });
    c.shares.holders[buyer] = (c.shares.holders[buyer] || 0) + (c.shares.holders.me || 0);
    delete c.shares.holders.me;
    c.owner = buyer; c.soldAt = now();
    E.achieve?.('exit');
    return { sold: true, price, buyer };
  };

  /** One month of a company: revenue, payroll (payslips to the employees), taxes, morale, drama. */
  const month = (c, characters) => {
    if (c.status !== 'active') return null;
    const k = S.cpi.index;
    const strike = c.employees.length >= 3 && c.employees.reduce((s, e) => s + e.morale, 0) / c.employees.length < 0.3;
    const prod = c.employees.reduce((s, e) => s + e.perf * (0.6 + 0.4 * e.morale), 0);
    const ownerWork = c.owner === 'me' ? 4000 : 3000;
    let revenue = round2((ownerWork + SECTORS[c.sector] * prod) * (0.7 + rng() * 0.6) * (0.6 + c.reputation * 0.8) * k);
    if (strike) revenue = round2(revenue * 0.2);
    let payroll = 0;
    for (const e of c.employees) {
      if (e.regime === 'clt') {
        const slip = payslip({ salary: e.salary, vtCost: e.vt, vr: e.vr });
        payroll += employerCost(e.salary) + e.vt + e.vr;
        e.fgts = round2(e.fgts + slip.fgts);
        L.move(e.id, slip.net, 'salary', { company: c.id, slip: true });
      } else {
        const inv = pjInvoice(e.salary);
        payroll += e.salary;
        L.move(e.id, inv.net, 'invoice_pj', { company: c.id });
      }
    }
    const office = round2((1200 + 650 * c.employees.length) * k);
    const tax = round2(revenue * SIMPLES_RATE);
    payroll = round2(payroll);
    const profit = round2(revenue - payroll - office - tax);
    const w = wid(c);
    L.move(w, revenue, 'company', { kind: 'revenue' });
    L.move(w, -payroll, 'company', { kind: 'payroll' });
    L.move(w, -office, 'company', { kind: 'office' });
    L.move(w, -tax, 'tax', { kind: 'simples' });
    const m = { m: monthOf(now()), revenue, payroll, office, tax, profit, cash: cash(c), strike, staff: c.employees.length };
    c.months.push(m);
    if (c.months.length > 60) c.months.shift();
    c.reputation = round2(clamp(c.reputation + (profit > 0 ? 0.02 : -0.03) + (rng() - 0.5) * 0.05, 0.05, 1));
    // Team life: morale from pay against the market, perf drifts, raise requests, rivals poaching, posts.
    for (const e of c.employees) {
      const ch = characters.find((x) => x.id === e.id) || { id: e.id };
      const market = salaryFor(ch, () => 0.5);
      e.morale = round2(clamp(e.morale + (e.salary / market - 1) * 0.15 + (rng() - 0.5) * 0.12 - (strike ? 0.05 : 0), 0, 1));
      e.perf = round2(clamp(e.perf + (rng() - 0.5) * 0.15 + (e.morale - 0.5) * 0.05, 0.3, 1.6));
      if (c.owner !== 'me') continue;
      if (rng.chance(0.08 + (e.morale < 0.5 ? 0.1 : 0)) && !c.asks.some((a) => a.id === e.id)) {
        const want = round2(e.salary * (1.08 + rng() * 0.15));
        c.asks.push({ id: e.id, salary: want, at: now() });
        L.notify('me', 'favo.n.raiseAsk', { who: e.id, company: c.name, amount: want }, { company: c.id });
      }
      if (rng.chance(0.03 + (e.morale < 0.45 ? 0.08 : 0)) && !c.poach.some((p) => p.id === e.id)) {
        const offer = round2(e.salary * (1.15 + rng() * 0.2));
        c.poach.push({ id: e.id, salary: offer, at: now() });
        L.notify('me', 'favo.n.poach', { who: e.id, company: c.name, amount: offer }, { company: c.id });
      }
      if (rng.chance(0.25)) E.characterMoment?.(ch, e.morale >= 0.6 ? 'boss_praise' : 'boss_complain', { company: c.name });
    }
    if (strike && c.owner === 'me') { L.notify('me', 'favo.n.strike', { company: c.name }, { company: c.id }); E.characterMoment?.(characters.find((x) => x.id === c.employees[0].id) || { id: c.employees[0].id }, 'strike', { company: c.name }); }
    // Listed: the share price follows the results.
    if (c.listed && S.world[c.ticker]) {
      const prev = c.months[c.months.length - 2];
      const g = prev && prev.profit ? (profit - prev.profit) / Math.abs(prev.profit) : profit > 0 ? 0.05 : -0.05;
      E.prices.moveWorld(c.ticker, clamp(g * 0.15 + (rng() - 0.5) * 0.06, -0.3, 0.3), profit >= 0 ? 'results_up' : 'results_down');
    }
    // Cash below zero two months in a row: bankruptcy.
    if (cash(c) < 0) c.lowCash += 1; else c.lowCash = 0;
    if (c.lowCash >= 2) bankrupt(c);
    else if (cash(c) < 0 && c.owner === 'me') L.notify('me', 'favo.n.lowCash', { company: c.name, amount: cash(c) }, { company: c.id });
    return m;
  };

  /** Poaching offers that were not matched in 7 days take the employee away. */
  const daily = () => {
    for (const c of S.companies.filter((x) => x.status === 'active')) {
      for (const p of c.poach.filter((x) => now() - x.at > 7 * DAY)) {
        const e = c.employees.find((x) => x.id === p.id);
        c.poach = c.poach.filter((x) => x !== p);
        if (!e || e.salary >= p.salary) continue;
        c.employees = c.employees.filter((x) => x.id !== p.id);
        E.characterMoment?.({ id: p.id }, 'quit', { company: c.name });
        if (c.owner === 'me') L.notify('me', 'favo.n.quit', { who: p.id, company: c.name }, { company: c.id });
      }
    }
  };

  const bankrupt = (c) => {
    c.status = 'bankrupt'; c.closedAt = now();
    for (const e of c.employees) E.bumpAffection?.(e.id, -10, 'bankrupt');
    c.employees = [];
    if (c.listed && S.world[c.ticker]) { E.prices.moveWorld(c.ticker, -0.95, 'bankrupt'); S.world[c.ticker].delisted = true; }
    if (c.owner === 'me') { L.notify('me', 'favo.n.bankrupt', { company: c.name }); E.achieve?.('bankrupt'); }
    E.worldNews?.('bankrupt', { company: c.id, owner: c.owner, name: c.name });
  };
  /** The user closes the company: what is left in cash comes back to the user. */
  const close = (id) => {
    const c = mine(id);
    for (const e of [...c.employees]) fire(id, e.id);
    const left = cash(c);
    if (left > 0) L.transfer(wid(c), 'me', round2(left * stakeOf(c, 'me')), 'capital', { company: c.id });
    c.status = 'closed'; c.closedAt = now();
    return c;
  };

  /** Character companies at the start of the world (one already listed on the world exchange). */
  const seedCharacterCompanies = (characters) => {
    if (S.companies.some((c) => c.owner !== 'me') || characters.length < 4) return;
    const owners = characters.slice().sort((a, b) => salaryFor(b, () => 0.5) - salaryFor(a, () => 0.5)).slice(0, 3);
    const names = { tech: ['Nuvem Rasa Labs', 'Bitforja'], design: ['Estudio Traco Fino'], food: ['Cozinha Brasa Viva'], finance: ['Fundo Lua Cheia'], music: ['Selo Onda Curta'], media: ['Pauta Quente'], fitness: ['Forca Total Academia'], education: ['Escola Ponto Zero'], retail: ['Loja Bom Prazo'] };
    owners.forEach((o, i) => {
      const s = `${o.job || ''} ${o.archetype || ''}`.toLowerCase();
      const sector = /financ|bro/.test(s) ? 'finance' : /design/.test(s) ? 'design' : /chef|cook/.test(s) ? 'food' : /music/.test(s) ? 'music' : /news|jornal/.test(s) ? 'media' : /fitness/.test(s) ? 'fitness' : 'tech';
      L.wallet(o.id).balance = round2(Math.max(L.wallet(o.id).balance, 120000));
      const c = open(o.id, { name: rng.pick(names[sector]), sector, capital: 80000 });
      const staff = characters.filter((x) => !owners.includes(x) && !employerOf(x.id)).slice(i * 2, i * 2 + 2);
      for (const st of staff) c.employees.push({ id: st.id, role: st.job || '', salary: salaryFor(st, rng), regime: rng.chance(0.7) ? 'clt' : 'pj', perf: 1, morale: 0.6, hiredAt: now(), fgts: 0, vt: 260, vr: 750 });
      if (i === 0) list(c, 2500000);
    });
  };

  const view = (id) => {
    const c = get(id);
    return { ...c, cash: cash(c), valuation: valuation(c), stake: stakeOf(c, 'me'), statement: (S.statements[wid(c)] || []).slice(-60).reverse(), loans: L.wallet(wid(c)).loans };
  };
  const listAll = () => S.companies.map((c) => ({ id: c.id, name: c.name, owner: c.owner, sector: c.sector, status: c.status, logo: c.logo, listed: c.listed, ticker: c.ticker, cash: cash(c), valuation: valuation(c), staff: c.employees.length, stake: stakeOf(c, 'me') }));
  const myEquity = () => round2(S.companies.filter((c) => c.status === 'active' && (c.shares.holders.me || 0) > 0).reduce((s, c) => s + valuation(c) * stakeOf(c, 'me'), 0));

  return { open, candidates, hire, raise, denyRaise, fire, raiseMoney, loan, ipo, sellQuote, sell, month, daily, close, seedCharacterCompanies, view, listAll, employerOf, valuation, myEquity, get };
}
