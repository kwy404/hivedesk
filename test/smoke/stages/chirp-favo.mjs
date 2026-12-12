// Smoke stage "chirp-favo": the Favo economy of the Chirp world (src/chirp/econ) in the PACKAGED app, through the
// commands its windows use, with fictional money only. Characters speak from templates here (brain: templates)
// so the simulated days fly; the model is not the point of this stage. Steps:
//   payslips      favo.calc for R$ 3.000, 4.500 and 5.200 equals the 2026 CLT values worked out by hand (INSS
//                 progressive, IRRF table with the simplified discount and the Lei 15.270 reduction, FGTS 8%),
//                 and a PJ invoice of 5.200 pays 6% DAS
//   pix           F$ 100 to a character: the balance drops by exactly 100, the statement has the pix_out entry,
//                 the character's affection for the user rises, and the character answers in a DM
//   limit order   with the world paused, a world asset (in-world prices move only with world events, so the
//                 price is frozen): a limit buy above the price fills at the quoted price with the tier's fee
//                 and the exact debit; a limit buy far below stays open and is cancelled
//   company       the user opens a company and hires a character at a fair salary: the employee shows on the
//                 company and the employment contract is a valid PDF with the company name
//   job           a CLT job offer is applied for (the boss decides; the stage applies again after a no) and
//                 signed by typing a name: the contract PDF is valid and carries the signature
//   month         days are skipped: the first payslip of the job equals favo.calc for the same salary and
//                 transport voucher and is in the statement; with bills on the card, the card invoice closes
//                 on day 1, is left unpaid, turns late after day 10 with the 2% late fee and a notice, the
//                 credit score drops by the late penalty, and paying it clears it
//   marketplace   once a salary is in, a listing that Favo can finance is inspected (scams skipped) and bought
//                 with financing: down payment debited, a vehicle or property loan for the rest
// Never skipped: nothing here needs special hardware or the network (live quotes, when online, are not used).
import { tools } from '../lib/stage.mjs';
import { checkPdf } from '../lib/validate.mjs';
import { prepare, rest, until, stepper, sameMoney, round2 } from '../lib/chirp.mjs';

/** 2026 payslips worked out by hand (see the header of src/chirp/econ/clt.js for the tables). */
export const KNOWN = [
  // 1621 x 7.5% + 1281.84 x 9% + 97.16 x 12% = 248.60; simplified discount: base 2392.80, exempt
  { salary: 3000, inss: 248.6, irrf: 0, net: 2751.4, fgts: 240 },
  // INSS 431.51; base 3892.80 gives 200.39 by the table, all of it removed by the 2026 reduction (up to 5.000)
  { salary: 4500, inss: 431.51, irrf: 0, net: 4068.49, fgts: 360 },
  // INSS 529.51; base 4592.80 gives 357.89; reduction 978.62 - 0.133145 x 5200 = 286.27; tax 71.62
  { salary: 5200, inss: 529.51, irrf: 71.62, net: 4598.87, fgts: 416 }
];
const FEES = { favo: { crypto: 0.005, broker: 2.9 }, ouro: { crypto: 0.004, broker: 1.5 }, black: { crypto: 0.003, broker: 0 } };
const B3_FEE = 0.0003;
const FINANCING = { house: 'property', apartment: 'property', land: 'property', car: 'vehicle', motorcycle: 'vehicle' };
const SIGNER = 'Ana Smoke';

const ded = (slip, code) => slip?.deductions?.find((d) => d.code === code)?.amount ?? 0;

export default async function stage(ctx) {
  const { cmd } = tools(ctx);
  const detail = {};
  const step = stepper(detail, ctx.log);
  const problems = [];
  const check = (cond, msg) => { if (!cond) problems.push(msg); return !!cond; };
  const pdf = async (file, needles, what) => {
    if (!file?.url) { problems.push(`${what}: no PDF file`); return null; }
    const { bytes } = await ctx.client.getBytes(file.url);
    const v = checkPdf(bytes, needles);
    if (!v.ok) problems.push(`${what}: ${v.error}`);
    return { ok: v.ok, bytes: bytes.length, pages: v.pages };
  };

  try {
    await prepare(cmd, { light: true, brain: 'templates', speed: 1, running: true, tone: 'normal' });
    await cmd('chirp.skip', { minutes: 5 }, 180000);
    let home = await until('the Favo account is open', async () => { const h = await cmd('favo.state'); return h.statement?.length ? h : null; }, 60000);
    step('account', { balance: home.balance, tier: home.tier, score: home.score, limit: home.card.limit });

    /* ---------- payslips with known values ---------- */
    for (const k of KNOWN) {
      const r = await cmd('favo.calc', { salary: k.salary });
      const p = r.payslip;
      const got = { inss: ded(p, 'inss'), irrf: ded(p, 'irrf'), net: p.net, fgts: p.fgts };
      const ok = ['inss', 'irrf', 'net', 'fgts'].every((f) => sameMoney(got[f], k[f])) && sameMoney(p.gross, k.salary);
      check(ok, `payslip of ${k.salary}: expected ${JSON.stringify(k)}, got ${JSON.stringify(got)}`);
      if (k.salary === 5200) check(sameMoney(r.pj?.das, 312) && sameMoney(r.pj?.net, 4888), `PJ invoice of 5200: expected DAS 312 and net 4888, got ${JSON.stringify(r.pj)}`);
    }
    step('payslips', { checked: KNOWN.length });

    /* ---------- Pix to a character, with the world paused ---------- */
    await cmd('chirp.stop');
    const cast = (await cmd('chirp.characters')).cast;
    const friend = cast[0];
    const aff0 = (await cmd('chirp.profile', { id: friend.id })).toMe.affection;
    home = await cmd('favo.state');
    const bal0 = home.balance;
    const pix = await cmd('favo.pix', { to: friend.id, amount: 100, note: 'smoke' });
    home = await cmd('favo.state');
    const aff1 = (await cmd('chirp.profile', { id: friend.id })).toMe.affection;
    const out = (await cmd('favo.statement', { cat: 'pix_out' })).items[0];
    check(sameMoney(home.balance, bal0 - 100), `Pix: balance ${bal0} -> ${home.balance}, expected -100`);
    check(out && sameMoney(out.amount, -100) && out.other === friend.id, `Pix: no pix_out entry of -100 to ${friend.id} (${JSON.stringify(out)})`);
    check(aff1 >= aff0 + 1.9, `Pix: ${friend.id}'s affection for the user went ${aff0} -> ${aff1}, expected +2`);
    const dm = await until(`${friend.id} answers the Pix in a DM`, async () => (await cmd('chirp.dm.open', { id: friend.id })).messages.find((m) => m.from === friend.id && m.meta?.econ === 'pix'), 30000).catch((err) => { problems.push(`Pix: ${err.message}`); return null; });
    step('pix', { to: friend.id, entry: pix?.cat, affection: [aff0, aff1], dm: dm?.text?.slice(0, 80) || null });

    /* ---------- a limit order against a frozen in-world price ---------- */
    const assets = await cmd('broker.assets');
    const world = (assets.world || []).filter((a) => !a.delisted && a.price > 0).sort((a, b) => (a.symbol === 'W:FOMO') - (b.symbol === 'W:FOMO'));
    if (check(world.length > 0, 'broker: no in-world asset to trade')) {
      const q = await cmd('broker.quote', { symbol: world[0].symbol });
      const token = q.kind === 'token';
      const qty = token ? Math.floor((100 / q.price) * 1e6) / 1e6 : Math.max(1, Math.floor(100 / q.price));
      const value = round2(qty * q.price);
      const fees = FEES[home.tier] || FEES.favo;
      const fee = round2(token ? value * fees.crypto : fees.broker + value * B3_FEE);
      const before = (await cmd('favo.state')).balance;
      const o = await cmd('broker.order', { side: 'buy', symbol: q.symbol, qty, type: 'limit', limit: Math.round(q.price * 1.1 * 1e4) / 1e4 });
      const after = (await cmd('favo.state')).balance;
      check(o.status === 'filled', `limit buy above the price did not fill (${o.status} ${o.reason || ''})`);
      check(o.price === q.price, `limit buy filled at ${o.price}, the frozen price is ${q.price}`);
      check(sameMoney(o.fee, fee), `limit buy fee ${o.fee}, expected ${fee}`);
      check(sameMoney(after, before - value - fee), `limit buy: balance ${before} -> ${after}, expected -${round2(value + fee)}`);
      const pf = await cmd('broker.portfolio');
      check(pf.rows.some((r) => r.symbol === q.symbol && r.qty >= qty - 1e-6), `the portfolio has no ${q.symbol} position`);
      const low = await cmd('broker.order', { side: 'buy', symbol: q.symbol, qty, type: 'limit', limit: Math.round(q.price * 0.5 * 1e4) / 1e4 });
      check(low.status === 'open', `a limit buy at half the price should wait, it is ${low.status}`);
      const cancelled = await cmd('broker.cancel', { id: low.id });
      check(cancelled.status === 'cancelled', `cancel answered ${cancelled.status}`);
      step('limit order', { symbol: q.symbol, price: q.price, qty, filled: o.status, fee: o.fee, waiting: low.status, cancelled: cancelled.status });
    }

    /* ---------- the user's company hires a character ---------- */
    const co = await cmd('company.open', { name: 'Smoke Labs', sector: 'tech', capital: 1000 });
    const cands = (await cmd('company.candidates', { id: co.id })).candidates;
    // the cheapest free candidate, so the small company can pay the salary
    const cand = cands.filter((c) => !c.employed && c.id !== friend.id).sort((a, b) => a.ask - b.ask)[0] || cands[0];
    if (check(cand, 'company: no candidate to hire')) {
      const salary = Math.max(1700, Math.ceil(cand.ask * 1.2));
      const h = await cmd('company.hire', { id: co.id, characterId: cand.id, salary, regime: 'clt', role: 'Analista' });
      check(h.hired === true, `company: ${cand.id} refused a fair offer of ${salary} (asked ${cand.ask}): ${JSON.stringify(h).slice(0, 160)}`);
      const emp = await until('the hire is on the company with a contract', async () => (await cmd('company.get', { id: co.id })).employees.find((e) => e.id === cand.id && e.contract), 30000).catch((err) => { problems.push(`company: ${err.message}`); return null; });
      let doc = null;
      if (emp) {
        doc = await until('the employment contract document', async () => (await cmd('job.list')).docs.find((d) => d.contract === emp.contract && d.file?.url), 30000).catch(() => null);
        check(doc, 'company: no contract document for the hire');
      }
      const v = doc ? await pdf(doc.file, ['Smoke Labs', 'CLT'], 'company contract') : null;
      step('company', { id: co.id, hired: cand.id, salary, pdf: v });
    }

    /* ---------- a CLT job, then the months ---------- */
    let job = null;
    const takeJob = async () => {
      const offers = (await cmd('job.list')).offers.filter((o) => o.regime === 'clt').sort((a, b) => b.salary - a.salary);
      if (!offers.length) return false;
      const o = offers[0];
      let r = null;
      let tries = 0;
      for (; tries < 40 && !r?.hired; tries++) r = await cmd('job.apply', { id: o.id });
      if (!check(r?.hired, `job: ${o.company} said no ${tries} times`)) return true;
      check(r.contract.status === 'pending', `job: the new contract is ${r.contract.status}, expected pending until signed`);
      const signed = await cmd('job.sign', { contractId: r.contract.id, name: SIGNER });
      check(signed.status === 'active' && signed.signedBy === SIGNER, `job: signing left the contract ${signed.status} by ${signed.signedBy}`);
      const v = await pdf(signed.doc?.file, [SIGNER, 'CLT'], 'job contract');
      job = signed;
      step('job', { company: o.company, salary: o.salary, tries, pdf: v });
      return true;
    };
    let jobTried = await takeJob();
    await cmd('favo.card.billsOnCard', { on: true });
    await cmd('chirp.start');
    const score0 = (await cmd('favo.score')).score;
    let slipDone = false;
    let bought = null;
    let late = null;
    const buyTries = [];
    let days = 0;
    for (; days < 80 && !(slipDone && bought && late); days++) {
      await cmd('chirp.skip', { minutes: 1440 }, 180000);
      if (!jobTried) jobTried = await takeJob();
      home = await cmd('favo.state');
      if (job && !slipDone) {
        const c = (await cmd('job.list')).contracts.find((x) => x.id === job.id);
        const slip = c?.slips?.[0];
        if (slip) {
          slipDone = true;
          const calc = (await cmd('favo.calc', { salary: c.salary, vt: slip.benefits?.vt || 0 })).payslip;
          for (const f of ['gross', 'net', 'fgts']) check(sameMoney(slip[f], calc[f]), `payslip ${f}: ${slip[f]}, favo.calc says ${calc[f]}`);
          for (const d of ['inss', 'irrf', 'vt']) check(sameMoney(ded(slip, d), ded(calc, d)), `payslip ${d}: ${ded(slip, d)}, favo.calc says ${ded(calc, d)}`);
          const paid = (await cmd('favo.statement', { cat: 'salary' })).items.find((e) => e.slip === slip.id);
          check(paid && sameMoney(paid.amount, slip.net), `the salary entry of the payslip is ${paid?.amount}, expected ${slip.net}`);
          step('payslip', { month: slip.month, salary: c.salary, gross: slip.gross, inss: ded(slip, 'inss'), irrf: ded(slip, 'irrf'), vt: ded(slip, 'vt'), net: slip.net, fgts: slip.fgts });
        }
      }
      if (slipDone && !bought) bought = await tryBuy(cmd, home, buyTries, step);
      const lateInv = !late && home.card.invoices.find((i) => i.status === 'late');
      if (lateInv) {
        late = lateInv;
        const note = home.notes.find((n) => n.key === 'favo.n.late');
        const fee = note?.params?.fee;
        const amount = note?.params?.amount;
        check(note, 'late invoice: no late notice');
        check(fee > 0 && Math.abs(fee - amount / 51) <= 0.02, `late fee ${fee} is not 2% of the unpaid ${round2((amount || 0) - (fee || 0))}`);
        check(late.fees >= fee - 0.001, `the invoice fees ${late.fees} miss the late fee ${fee}`);
        const sc = await cmd('favo.score');
        const hit = sc.log.find((x) => x.reason === 'invoiceLate');
        check(hit && hit.delta < 0, `the credit score has no invoiceLate drop (score ${score0} -> ${sc.score})`);
        check(sc.factors.find((f) => f.id === 'payments')?.state === 'bad', 'the payments factor is not bad after a late invoice');
        // paying it off (with a personal loan when the balance is short and Favo lends; else it stays late)
        const due = round2(late.due - late.paid);
        let st = await cmd('favo.state');
        const short = Math.ceil(due + 50 - st.balance);
        if (short > 0 && short <= (st.loanLimit || 0)) { await cmd('favo.loan.take', { amount: Math.max(100, short), months: 12 }); st = await cmd('favo.state'); }
        let pay = null;
        if (st.balance > 0) {
          pay = await cmd('favo.card.pay', { amount: Math.min(due, st.balance) });
          check(pay.paid > 0, 'paying the late invoice paid nothing');
        }
        const after = (await cmd('favo.state')).card.invoices.find((i) => i.id === late.id);
        if (pay && pay.paid >= due - 0.001) check(after?.status === 'paid', `the paid invoice is ${after?.status}`);
        step('late invoice', { month: late.month, due, fee, fees: late.fees, score: [score0, sc.score], delta: hit?.delta, paid: pay?.paid ?? `not paid: balance ${st.balance}, loan limit ${st.loanLimit}`, status: after?.status });
      }
    }
    check(job, 'job: no CLT offer appeared');
    check(!job || slipDone, `no payslip after ${days} simulated days`);
    check(late, `no late card invoice after ${days} simulated days (invoices: ${JSON.stringify(home.card.invoices.map((i) => [i.month, i.status, i.due])).slice(0, 200)})`);
    check(bought, `no financed purchase: ${buyTries.slice(-3).join('; ')}`);
    detail.days = days;
  } finally {
    await rest(cmd);
  }
  detail.problems = problems;
  return { ok: problems.length === 0, detail };
}

const scams = new Set();

/** One try at a financed purchase: the cheapest listing Favo would finance, inspected first, scams skipped. */
async function tryBuy(cmd, home, tries, step) {
  const sc = await cmd('favo.score');
  const list = (await cmd('chirp.market.list')).listings.filter((l) => l.open && FINANCING[l.kind] && l.seller !== 'me' && !scams.has(l.id)).sort((a, b) => a.price - b.price);
  const cash = home.balance + Math.max(0, home.loanLimit || 0);
  for (const l of list) {
    const price = l.agreed || l.price;
    const down = round2(price * 0.2);
    const cap = sc.target * (FINANCING[l.kind] === 'property' ? 60 : 14);
    if (price - down > cap || down + 400 > cash) continue;
    const seen = await cmd('chirp.market.inspect', { id: l.id });
    if (seen.inspected?.found === 'scam') { scams.add(l.id); tries.push(`${l.name}: inspection found a scam`); continue; }
    let st = await cmd('favo.state');
    if (st.balance < down + 50) await cmd('favo.loan.take', { amount: Math.ceil(down + 100 - st.balance), months: 12 });
    st = await cmd('favo.state');
    const r = await cmd('chirp.market.buy', { id: l.id, financing: true, months: FINANCING[l.kind] === 'property' ? 240 : 48 });
    const after = await cmd('favo.state');
    const problems = [];
    if (!r.loan || r.loan.kind !== FINANCING[l.kind]) problems.push(`no ${FINANCING[l.kind]} loan`);
    if (r.loan && !sameMoney(r.loan.amount, price - down)) problems.push(`loan ${r.loan.amount}, expected ${round2(price - down)}`);
    if (!sameMoney(after.balance, st.balance - down)) problems.push(`balance ${st.balance} -> ${after.balance}, expected -${down}`);
    if (!after.loans.some((x) => x.id === r.loan?.id)) problems.push('the loan is not on the account');
    if (!r.asset && !r.scammed) problems.push('no asset');
    step('financed purchase', { kind: l.kind, name: l.name, price, down, loan: r.loan?.amount, months: r.loan?.months, rate: r.loan?.rate, payment: r.loan?.payment, problems });
    if (problems.length) throw new Error(`financed purchase: ${problems.join('; ')}`);
    return { listing: l.id, loan: r.loan.id };
  }
  tries.push(`day: balance ${home.balance}, loan limit ${home.loanLimit}, target limit ${sc.target}, ${list.length} financeable listings, none affordable`);
  return null;
}
