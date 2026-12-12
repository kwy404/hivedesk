// The user's work life in the simulated world: job offers from character companies, CLT (carteira assinada)
// or PJ contracts generated as readable PDF documents the user signs in the app, monthly payslips in the
// Favo statement, 13o, ferias with one third, FGTS, resignation or dismissal with the rescisao and
// seguro-desemprego. Contracts of the characters the user hires are documents too. Fictional money only.
import { round2, newId, monthOf, monthNum, monthsBetween, DAY } from './util.js';
import { err } from './bank.js';
import { payslip, pjInvoice, decimoTerceiro, ferias, rescisao, employerCost, SOURCES, MIN_WAGE } from './clt.js';
import { salaryFor } from './life.js';

const fmt = (n) => `F$ ${Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (t) => new Date(t).toISOString().slice(0, 10).split('-').reverse().join('/');

export function createWork(E) {
  const { S, L, now, rng } = E;
  const contract = (id) => {
    const c = S.jobs.contracts.find((x) => x.id === id);
    if (!c) throw err('not_found');
    return c;
  };
  const active = () => S.jobs.contracts.filter((c) => c.who === 'me' && c.status === 'active');
  const current = () => active().find((c) => c.regime === 'clt') || active()[0] || null;

  /** New job offers from the character companies (a few each month). */
  const postOffers = (characters) => {
    S.jobs.offers = S.jobs.offers.filter((o) => now() - o.at < 45 * DAY && !o.taken);
    for (const co of S.companies.filter((c) => c.status === 'active' && c.owner !== 'me')) {
      if (S.jobs.offers.filter((o) => o.companyId === co.id).length >= 2 || !rng.chance(0.6)) continue;
      const roles = { tech: ['Desenvolvedor(a) pleno', 'Analista de dados', 'QA'], design: ['Designer de produto', 'Ilustrador(a)'], food: ['Gerente de cozinha', 'Atendimento'], finance: ['Analista de investimentos', 'Assistente financeiro'], music: ['Produtor(a) musical'], media: ['Redator(a)', 'Editor(a) de video'], fitness: ['Instrutor(a)'], education: ['Professor(a)'], retail: ['Vendedor(a)'] }[co.sector] || ['Assistente'];
      const regime = rng.chance(0.65) ? 'clt' : 'pj';
      const salary = round2(Math.max(MIN_WAGE, (2500 + rng() * 9000) * S.cpi.index * (regime === 'pj' ? 1.3 : 1)));
      S.jobs.offers.push({ id: newId('j'), companyId: co.id, company: co.name, owner: co.owner, title: rng.pick(roles), regime, salary: Math.round(salary / 50) * 50, vt: regime === 'clt' ? 260 : 0, vr: regime === 'clt' ? 750 : 0, at: now() });
      E.jobPost?.(co, S.jobs.offers[S.jobs.offers.length - 1]);
    }
  };

  /** Applies to an offer: the boss character decides (reputation and affection count). */
  const apply = async (offerId) => {
    const o = S.jobs.offers.find((x) => x.id === offerId && !x.taken);
    if (!o) throw err('not_found');
    if (o.regime === 'clt' && active().some((c) => c.regime === 'clt')) throw err('already_clt');
    const like = E.affection?.(o.owner) ?? 50;
    const chance = 0.45 + (like - 50) / 120 + (L.wallet('me').score - 500) / 4000;
    if (!rng.chance(Math.max(0.1, Math.min(0.95, chance)))) {
      o.refused = true;
      E.dm?.({ id: o.owner }, 'apply_refused', { company: o.company, title: o.title });
      return { hired: false };
    }
    o.taken = true;
    const c = { id: newId('k'), who: 'me', companyId: o.companyId, company: o.company, boss: o.owner, title: o.title, regime: o.regime, salary: o.salary, vt: o.vt, vr: o.vr, at: now(), status: 'pending', slips: [], feriasTaken: [], fgts: 0 };
    S.jobs.contracts.push(c);
    c.doc = await makeContractDoc(c);
    E.dm?.({ id: o.owner }, 'apply_accepted', { company: o.company, title: o.title });
    L.notify('me', 'favo.n.contract', { company: o.company }, { contract: c.id });
    return { hired: true, contract: c };
  };

  /** A job the user accepted elsewhere (Carreira): a pending contract to sign in the Favo app. */
  const hireUser = async ({ companyId = null, company = '', boss = null, title = '', salary = 0, regime = 'clt' }) => {
    const co = S.companies.find((x) => x.id === companyId);
    regime = regime === 'pj' ? 'pj' : 'clt';
    if (regime === 'clt' && active().some((c) => c.regime === 'clt')) throw err('already_clt');
    const c = { id: newId('k'), who: 'me', companyId: co?.id || null, company: co?.name || String(company || '').slice(0, 80), boss: boss || co?.owner || null, title: String(title || '').slice(0, 80), regime, salary: round2(Math.max(regime === 'clt' ? MIN_WAGE : 100, Number(salary) || MIN_WAGE)), vt: regime === 'clt' ? 260 : 0, vr: regime === 'clt' ? 750 : 0, at: now(), status: 'pending', slips: [], feriasTaken: [], fgts: 0 };
    S.jobs.contracts.push(c);
    c.doc = await makeContractDoc(c);
    L.notify('me', 'favo.n.contract', { company: c.company }, { contract: c.id });
    return c;
  };

  /** Signs a contract document (the user's typed name and the time are stamped on a new PDF). */
  const sign = async (contractId, name) => {
    const c = contract(contractId);
    name = String(name || '').trim().slice(0, 80);
    if (name.length < 3) throw err('bad_name');
    if (c.signedAt) throw err('bad_state');
    c.signedBy = name; c.signedAt = now();
    c.doc = await makeContractDoc(c);
    if (c.status === 'pending') { c.status = 'active'; c.startedAt = now(); }
    if (c.who === 'me') E.achieve?.('first_job');
    return c;
  };

  /** Contract text: Markdown turned into a PDF by src/files. */
  const contractText = (c) => {
    const pj = c.regime === 'pj';
    const employee = c.who === 'me' ? (c.signedBy || 'Voce') : E.nameOf?.(c.who) || c.who;
    const employer = c.who === 'me' ? c.company : c.company;
    const lines = [
      `# ${pj ? 'Contrato de prestacao de servicos (PJ)' : 'Contrato individual de trabalho (CLT)'}`,
      '',
      '**SIMULACAO DO MUNDO CHIRP. Documento ficticio, sem valor legal, com dinheiro ficticio (F$).**',
      '',
      `**Contratante:** ${employer}  `,
      `**${pj ? 'Contratado(a)' : 'Empregado(a)'}:** ${employee}  `,
      `**Funcao:** ${c.title}  `,
      `**Inicio:** ${date(c.startedAt || c.at)}`,
      '',
      '## Remuneracao',
      pj ? `Valor mensal de ${fmt(c.salary)} contra nota fiscal, com impostos do Simples Nacional (Anexo III, 6%) por conta do contratado. Sem vinculo empregaticio, sem 13o, ferias ou FGTS.` : `Salario mensal de ${fmt(c.salary)}, pago ate o 5o dia util, com descontos legais de INSS e IRRF (tabelas de 2026).`,
      ''
    ];
    if (!pj) {
      lines.push('## Beneficios e direitos',
        `- Vale-transporte de ${fmt(c.vt)} por mes, com desconto de ate 6% do salario.`,
        `- Vale-refeicao de ${fmt(c.vr)} por mes.`,
        '- 13o salario em duas parcelas (novembro e dezembro).',
        '- Ferias de 30 dias por ano trabalhado com adicional de um terco.',
        '- FGTS de 8% do salario depositado todo mes.',
        '- Aviso previo de 30 dias mais 3 dias por ano trabalhado (ate 90), rescisao e seguro-desemprego conforme a lei.',
        '',
        '## Jornada',
        '44 horas semanais, horas extras com adicional de 50%.',
        '');
    } else {
      lines.push('## Prazo e rescisao', 'Prazo indeterminado; qualquer parte pode encerrar com 30 dias de aviso.', '');
    }
    lines.push('## Referencias da simulacao', ...SOURCES.map((s) => `- ${s}`), '', '## Assinaturas',
      `${employer}: assinado eletronicamente (simulacao) em ${date(c.at)}.`, '',
      c.signedAt ? `${employee}: assinado eletronicamente (simulacao) como "${c.signedBy}" em ${date(c.signedAt)}.` : `${employee}: aguardando assinatura no app.`);
    return lines.join('\n');
  };
  const makeContractDoc = async (c) => {
    const text = contractText(c);
    let file = null;
    try { file = await E.makePdf?.(text, `contrato-${c.regime}-${c.id}.pdf`); } catch { file = null; }
    const doc = { id: c.doc?.id || newId('doc'), kind: 'contract', contract: c.id, title: `${c.regime.toUpperCase()} ${c.company}`, at: now(), file, text, signed: !!c.signedAt };
    const i = S.docs.findIndex((d) => d.id === doc.id);
    if (i >= 0) S.docs[i] = doc; else S.docs.push(doc);
    if (S.docs.length > 200) S.docs.shift();
    return { id: doc.id, file };
  };

  /** A contract for a character the user hires (they sign at once; the user signs as the employer). */
  const employeeContract = async (company, ch, e) => {
    const c = { id: newId('k'), who: ch.id, companyId: company.id, company: company.name, boss: 'me', title: e.role || ch.job || '', regime: e.regime, salary: e.salary, vt: e.vt, vr: e.vr, at: now(), status: 'active', startedAt: now(), slips: [], feriasTaken: [], fgts: 0, signedBy: ch.name || ch.handle || ch.id, signedAt: now() };
    S.jobs.contracts.push(c);
    c.doc = await makeContractDoc(c);
    e.contract = c.id;
    return c;
  };

  /** Month: payslips (CLT) or invoices (PJ) into the Favo statement; 13o in November and December. */
  const month = () => {
    const m = monthNum(now());
    for (const c of active()) {
      const co = S.companies.find((x) => x.id === c.companyId);
      const coWallet = co ? `co:${co.id}` : null;
      if (c.regime === 'clt') {
        const slip = { id: newId('p'), month: monthOf(now()), ...payslip({ salary: c.salary, vtCost: round2(c.vt * S.cpi.index), vr: c.vr }) };
        c.slips.push(slip);
        if (c.slips.length > 36) c.slips.shift();
        c.fgts = round2(c.fgts + slip.fgts);
        L.wallet('me').fgts = round2((L.wallet('me').fgts || 0) + slip.fgts);
        L.move('me', slip.net, 'salary', { slip: slip.id, contract: c.id, company: c.company });
        if (coWallet) L.move(coWallet, -employerCost(c.salary), 'company', { kind: 'payroll' });
        const months = Math.min(12, monthsBetween(c.startedAt, now()) + 1);
        if (m === 11) {
          const d = decimoTerceiro(c.salary, months);
          L.move('me', d.first, 'thirteenth', { contract: c.id, part: 1 });
        } else if (m === 12) {
          const d = decimoTerceiro(c.salary, months);
          L.move('me', d.second, 'thirteenth', { contract: c.id, part: 2, inss: d.inss, irrf: d.irrf });
        }
      } else {
        const inv = { id: newId('p'), month: monthOf(now()), ...pjInvoice(c.salary) };
        c.slips.push(inv);
        if (c.slips.length > 36) c.slips.shift();
        L.move('me', inv.gross, 'invoice_pj', { slip: inv.id, contract: c.id, company: c.company });
        L.move('me', -inv.das, 'tax', { kind: 'das', slip: inv.id });
        if (coWallet) L.move(coWallet, -inv.gross, 'company', { kind: 'payroll' });
      }
      // A boss in trouble may let the user go.
      if (co && (co.lowCash > 0 || (E.affection?.(c.boss) ?? 50) < 15) && rng.chance(0.35)) end(c.id, 'sem_justa_causa');
    }
    seguroMonth();
  };

  /** Ferias: 30 days with one third, once per 12 months worked. */
  const takeFerias = (contractId, { days = 30, sellDays = 0 } = {}) => {
    const c = contract(contractId);
    if (c.who !== 'me' || c.status !== 'active' || c.regime !== 'clt') throw err('bad_state');
    const worked = monthsBetween(c.startedAt, now());
    if (Math.floor(worked / 12) <= c.feriasTaken.length) throw err('ferias_not_yet', { months: worked });
    const f = ferias(c.salary, Math.min(30, Math.max(10, days)), { sellDays: Math.min(10, sellDays) });
    c.feriasTaken.push({ at: now(), ...f });
    L.move('me', f.net, 'vacation', { contract: c.id, gross: f.gross, inss: f.inss, irrf: f.irrf });
    return f;
  };

  /** Ends a contract: resignation ('pedido'), dismissal, or agreement; pays the rescisao and starts the seguro. */
  const end = (contractId, kind = 'pedido') => {
    const c = contract(contractId);
    if (c.status !== 'active') throw err('bad_state');
    c.status = 'ended'; c.endedAt = now(); c.endKind = kind;
    if (c.regime === 'pj') return { kind, pj: true };
    const months = monthsBetween(c.startedAt, now());
    const r = rescisao({ salary: c.salary, monthsWorked: months, daysInMonth: Math.floor(((now() - c.startedAt) / DAY) % 30), fgtsBalance: c.fgts, feriasVencidas: Math.max(0, Math.floor(months / 12) - c.feriasTaken.length),avisoWorked: kind === 'pedido', kind });
    c.rescisao = r;
    if (c.who === 'me') {
      L.move('me', r.net, 'severance', { contract: c.id, kind });
      const me = L.wallet('me');
      if (r.fgtsWithdraw || r.fgtsFine) {
        L.move('me', round2(r.fgtsWithdraw + r.fgtsFine), 'fgts', { contract: c.id });
        me.fgts = round2(Math.max(0, (me.fgts || 0) - c.fgts));
      }
      if (r.seguro.parcels) me.seguro = { left: r.seguro.parcels, value: r.seguro.value, from: c.id };
      L.notify('me', kind === 'pedido' ? 'favo.n.resigned' : 'favo.n.dismissed', { company: c.company, amount: r.net }, { contract: c.id });
      E.characterMoment?.({ id: c.boss }, kind === 'pedido' ? 'user_quit' : 'user_fired', { company: c.company });
    }
    return r;
  };
  const seguroMonth = () => {
    const me = L.wallet('me');
    if (!me.seguro || me.seguro.left <= 0) return;
    if (active().some((c) => c.regime === 'clt')) { me.seguro = null; return; }
    L.move('me', me.seguro.value, 'unemployment', { left: me.seguro.left - 1 });
    me.seguro.left -= 1;
  };

  const salaryHint = (c) => salaryFor(c, () => 0.5);
  const view = () => ({ offers: S.jobs.offers.filter((o) => !o.taken).slice().reverse(), contracts: S.jobs.contracts.filter((c) => c.who === 'me').slice().reverse(), docs: S.docs.slice().reverse().map(({ text, ...d }) => d), fgts: L.wallet('me').fgts || 0, seguro: L.wallet('me').seguro, sources: SOURCES });
  const doc = (id) => { const d = S.docs.find((x) => x.id === id); if (!d) throw err('not_found'); return d; };

  return { postOffers, apply, hireUser, sign, month, takeFerias, end, employeeContract, current, view, doc, contractText, salaryHint };
}
