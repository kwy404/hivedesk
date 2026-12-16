// Work in Favo: job offers from character companies, contracts (CLT or PJ) to read and sign in the app,
// payslips, ferias, resignation with the rescisao, the CLT calculator with the 2026 tables, and the services
// the user sells (offers, requests, haggling, deliveries with a file made in the app, refunds).
import { h, icon, clear, mdNode } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { cmd, run, money, pct, date, monthName, nameOf, avatar, remember, section, stat, btn, empty, note, simLine, field, numInput, textInput, select, sheet, row, load, toast, linkOf, joinDot } from './kit.js';
import { table } from './bank.js';

const KINDS = ['design', 'code', 'music', 'video', 'tutoring', 'consulting', 'art', 'writing'];

export function workView(host, go) {
  return load(host, async () => {
    const [w, sv] = await Promise.all([cmd('job.list', {}), cmd('job.service.list', {})]);
    remember(Object.values(w.bosses || {}));
    remember(Object.values(sv.clients || {}).filter(Boolean));
    const contracts = w.contracts;
    return [
      section('favo.work.contracts', contracts.length ? h('div', { class: 'fv-list' }, contracts.map((c) => row({
        lead: h('span', { class: 'fv-cat' }, icon('doc')),
        title: joinDot(c.title, c.company),
        sub: [t(`favo.work.regime.${c.regime}`), t(`favo.work.st.${c.status}`), c.signedAt ? t('favo.work.signedOn', { date: date(c.signedAt) }) : ''].filter(Boolean).join(' . '),
        value: money(c.salary), on: () => contractSheet(c, go)
      }))) : empty('favo.work.noContracts'),
      w.fgts > 0 ? stat('favo.work.fgts', money(w.fgts)) : null,
      w.seguro?.left > 0 ? note('favo.work.seguro', { n: w.seguro.left, amount: money(w.seguro.value) }) : null),
      section('favo.work.offers', w.offers.length ? h('div', { class: 'fv-list' }, w.offers.map((o) => row({
        lead: avatar(o.owner, 30), title: joinDot(o.title, o.company),
        sub: [t(`favo.work.regime.${o.regime}`), o.regime === 'clt' ? t('favo.work.benefits', { vt: money(o.vt), vr: money(o.vr) }) : ''].filter(Boolean).join(' . '),
        value: money(o.salary),
        extra: btn('favo.work.apply', async () => {
          const r = await run('job.apply', { id: o.id });
          if (!r) return;
          toast(r.hired ? 'favo.work.hired' : 'favo.work.notHired', { company: o.company });
          go('work');
        })
      }))) : empty('favo.work.noOffers')),
      section('favo.sv.title', note('favo.sv.desc'), btn('favo.sv.new', () => offerSheet(go), { kind: 'primary', ic: 'plus' }),
        sv.offers.length ? h('div', { class: 'fv-list' }, sv.offers.map((o) => row({ lead: h('span', { class: 'fv-cat' }, icon('tag')), title: o.title, sub: [t(`favo.sv.kind.${o.kind}`), o.open ? t('favo.sv.open') : t('favo.sv.closed'), o.reviews ? t('favo.sv.rating', { r: o.rating, n: o.reviews }) : ''].filter(Boolean).join(' . '), value: money(o.price), extra: o.open ? btn('favo.sv.close', async () => { if (await run('job.service.close', { id: o.id })) go('work'); }) : null }))) : null),
      section('favo.sv.deals', sv.deals.length ? h('div', { class: 'fv-list' }, sv.deals.map((d) => row({
        lead: avatar(d.client, 30), title: joinDot(nameOf(d.client), d.title),
        sub: [t(`favo.sv.st.${d.status}`), d.deadline && d.status === 'accepted' ? t('favo.sv.deadline', { date: date(d.deadline) }) : '', d.stars ? t('favo.sv.stars', { n: d.stars }) : '', d.repeat ? t('favo.sv.repeat') : ''].filter(Boolean).join(' . '),
        value: money(d.escrow || d.counter || d.price), on: () => dealSheet(d, go)
      }))) : empty('favo.sv.noDeals')),
      section('favo.calc.title', calculator()),
      simLine()
    ];
  });
}

function contractSheet(c, go) {
  sheet('favo.work.contract', (body, close) => {
    const docBox = h('div', { class: 'fv-doc' });
    body.append(docBox);
    load(docBox, async () => {
      const d = await cmd('job.doc', { id: c.doc?.id });
      return [mdNode(d.text, 'fv-doc-text'), d.file?.url ? h('a', { class: 'btn btn-sm btn-quiet', href: linkOf().fileUrl(d.file.url), target: '_blank', rel: 'noopener', download: d.file.name }, icon('download'), h('span', { tx: 'favo.work.pdf' })) : null];
    });
    if (c.status === 'pending') {
      const name = textInput('', { max: 80, tp: 'favo.work.signPh' });
      body.append(section('favo.work.sign', note('favo.work.signDesc'), field('favo.work.signName', name), h('div', { class: 'fv-btns' }, btn('favo.work.signBtn', async () => {
        const r = await run('job.sign', { contractId: c.id, name: name.value });
        if (r) { toast('favo.work.signed'); close(); go('work'); }
      }, { kind: 'primary', ic: 'writer' }))));
    }
    if (c.status === 'active') {
      body.append(...[section('favo.work.slips', c.slips.length ? h('div', { class: 'fv-list' }, c.slips.slice().reverse().map((s) => row({ lead: h('span', { class: 'fv-cat' }, icon('doc')), title: monthName(s.month), sub: s.kind === 'clt' ? s.deductions.map((x) => `${t(`favo.slip.${x.code}`)} ${money(x.amount)}`).join(' . ') : t('favo.slip.das', { amount: money(s.das) }), value: money(s.net), on: () => slipSheet(s) }))) : empty('favo.work.noSlips')),
        h('div', { class: 'fv-btns fv-btns-wrap' },
          c.regime === 'clt' ? btn('favo.work.ferias', async () => { const r = await run('job.ferias', { contractId: c.id }); if (r) { toast('favo.work.feriasPaid', { amount: money(r.net) }); close(); go('work'); } }) : null,
          btn('favo.work.resign', async () => { const r = await run('job.end', { contractId: c.id, kind: 'pedido' }); if (r) { toast('favo.work.resigned'); close(); go('work'); } }, { kind: 'danger' }),
          c.regime === 'clt' ? btn('favo.work.agreement', async () => { const r = await run('job.end', { contractId: c.id, kind: 'acordo' }); if (r) { close(); go('work'); } }) : null),
        c.regime === 'clt' ? note('favo.work.feriasNote') : null].filter((x) => x != null && x !== false));
    }
    if (c.rescisao) body.append(section('favo.work.rescisao', rescisaoTable(c.rescisao)));
    body.append(simLine());
  });
}

function slipSheet(s) {
  sheet('favo.slip.title', (body) => {
    if (s.kind === 'pj') { body.append(table(['favo.slip.item', 'favo.amount'], [[t('favo.slip.invoice'), money(s.gross)], [t('favo.slip.das', { amount: pct(s.rate * 100, 1) }), money(-s.das)], [t('favo.slip.net'), money(s.net)]])); return; }
    body.append(...[table(['favo.slip.item', 'favo.amount'], [
      ...s.earnings.map((x) => [t(`favo.slip.${x.code}`), money(x.amount)]),
      ...s.deductions.map((x) => [t(`favo.slip.${x.code}`), money(-x.amount)]),
      [t('favo.slip.net'), money(s.net)], [t('favo.slip.fgts'), money(s.fgts)]
    ]), note(s.irrfSimplified ? 'favo.slip.simplified' : 'favo.slip.legal'), s.irrfReduction ? note('favo.slip.reduction', { amount: money(s.irrfReduction) }) : null].filter((x) => x != null && x !== false));
  }, { month: monthName(s.month) });
}

function rescisaoTable(r) {
  return h('div', {}, table(['favo.slip.item', 'favo.amount'], [
    ...r.items.map((x) => [t(`favo.resc.${x.code}`), money(x.amount)]),
    [t('favo.slip.inss'), money(-r.inss)], [t('favo.slip.irrf'), money(-r.irrf)], [t('favo.slip.net'), money(r.net)],
    [t('favo.resc.fgtsFine'), money(r.fgtsFine)], [t('favo.resc.fgtsWithdraw'), money(r.fgtsWithdraw)],
    [t('favo.resc.seguro'), r.seguro?.parcels ? t('favo.resc.seguroV', { n: r.seguro.parcels, amount: money(r.seguro.value) }) : t('favo.resc.noSeguro')]
  ]), r.avisoDays ? note('favo.resc.avisoNote', { n: r.avisoDays }) : null);
}

/** The CLT calculator (2026 tables). */
function calculator() {
  const salary = numInput('5000', { min: 0, step: '100' });
  const vt = numInput('0', { min: 0, step: '10' });
  const out = h('div', {});
  const calc = async () => {
    const r = await run('favo.calc', { salary: Number(salary.value), vt: Number(vt.value) });
    if (!r) return;
    const p = r.payslip;
    clear(out).append(
      h('div', { class: 'fv-stats' }, stat('favo.slip.gross', money(p.gross)), stat('favo.slip.inss', money(p.deductions.find((x) => x.code === 'inss').amount)), stat('favo.slip.irrf', money(p.deductions.find((x) => x.code === 'irrf').amount)), stat('favo.slip.net', money(p.net)), stat('favo.slip.fgts', money(p.fgts)), stat('favo.calc.employer', money(r.employerCost))),
      table(['favo.slip.item', 'favo.amount'], [
        [t('favo.calc.decimo'), money(r.decimo.net)], [t('favo.calc.ferias'), money(r.ferias.net)],
        [t('favo.calc.rescisao'), money(r.rescisao.net + r.rescisao.fgtsFine)], [t('favo.calc.pj'), money(r.pj.net)]
      ]),
      h('details', { class: 'fv-details' }, h('summary', { tx: 'favo.calc.sources' }), ...r.sources.map((s) => h('p', { class: 'fv-muted', text: s }))));
  };
  salary.addEventListener('change', calc); vt.addEventListener('change', calc);
  calc();
  return h('div', {}, note('favo.calc.desc'), h('div', { class: 'fv-form' }, field('favo.co.salary', salary), field('favo.calc.vt', vt)), out);
}

function offerSheet(go) {
  sheet('favo.sv.new', (body, close) => {
    const title = textInput('', { max: 80, tp: 'favo.sv.titlePh' });
    const kind = select(KINDS.map((k) => ({ value: k, key: `favo.sv.kind.${k}` })), 'design');
    const price = numInput('300', { min: 10, step: '10' });
    const days = numInput('5', { min: 1, step: '1' });
    const desc = h('textarea', { class: 'input', rows: 3, tp: 'favo.sv.descPh' });
    body.append(field('favo.sv.what', title), field('favo.sv.kind', kind), field('favo.sv.price', price), field('favo.sv.days', days), field('favo.sv.about', desc),
      h('div', { class: 'fv-btns' }, btn('favo.sv.post', async () => {
        if (await run('job.service.offer', { title: title.value, kind: kind.value, price: Number(price.value), days: Number(days.value), description: desc.value })) { toast('favo.sv.posted'); close(); go('work'); }
      }, { kind: 'primary' })));
  });
}

function dealSheet(d, go) {
  sheet('favo.sv.deal', (body, close) => {
    body.append(h('div', { class: 'fv-who' }, avatar(d.client, 40), h('b', { text: nameOf(d.client) })), h('div', { class: 'fv-stats' }, stat('favo.sv.asked', money(d.price)), d.counter ? stat('favo.sv.counter', money(d.counter)) : null, d.escrow ? stat('favo.sv.escrow', money(d.escrow)) : null));
    if (['requested', 'haggle'].includes(d.status)) {
      const price = numInput(String(d.counter || d.price), { min: 1 });
      body.append(field('favo.sv.yourPrice', price), h('div', { class: 'fv-btns fv-btns-wrap' },
        btn('favo.sv.accept', async () => { if (await run('job.service.respond', { id: d.id, action: 'accept' })) { close(); go('work'); } }, { kind: 'primary' }),
        btn('favo.sv.counterBtn', async () => { const r = await run('job.service.respond', { id: d.id, action: 'counter', price: Number(price.value) }); if (r) { toast(r.status === 'accepted' ? 'favo.sv.agreed' : 'favo.sv.theyCounter', { amount: money(r.counter) }); close(); go('work'); } }),
        btn('favo.sv.decline', async () => { if (await run('job.service.respond', { id: d.id, action: 'decline' })) { close(); go('work'); } })));
    }
    if (d.status === 'accepted') {
      const file = h('input', { type: 'file', class: 'input' });
      const link = textInput('', { max: 300, tp: 'favo.sv.linkPh' });
      const msg = h('textarea', { class: 'input', rows: 2, tp: 'favo.sv.notePh' });
      body.append(note('favo.sv.deliverDesc'), field('favo.sv.file', file), field('favo.sv.link', link), field('favo.sv.note', msg), h('div', { class: 'fv-btns' }, btn('favo.sv.deliver', async () => {
        const f = file.files?.[0];
        const url = link.value.trim();
        const meta = f ? { id: `local-${f.name}`, name: f.name, mime: f.type || 'application/octet-stream', bytes: f.size } : url ? { id: url, name: url.split('/').pop() || url, url, mime: /\.(png|jpe?g|webp|svg)(\?|$)/i.test(url) ? 'image/*' : /\.pdf(\?|$)/i.test(url) ? 'application/pdf' : /\.(mp3|wav|ogg)(\?|$)/i.test(url) ? 'audio/*' : /\.(mp4|webm)(\?|$)/i.test(url) ? 'video/*' : 'application/octet-stream' } : null;
        const r = await run('job.service.deliver', { id: d.id, file: meta, note: msg.value });
        if (r) { toast(r.status === 'done' ? 'favo.sv.paid' : 'favo.sv.unhappy', { n: r.stars }); close(); go('work'); }
      }, { kind: 'primary', ic: 'upload' })));
    }
    if (d.status === 'refund_asked') {
      body.append(note('favo.sv.refundDesc'), h('div', { class: 'fv-btns' },
        btn('favo.sv.refund', async () => { if (await run('job.service.refund', { id: d.id, accept: true })) { close(); go('work'); } }, { kind: 'primary' }),
        btn('favo.sv.keep', async () => { if (await run('job.service.refund', { id: d.id, accept: false })) { toast('favo.sv.kept'); close(); go('work'); } }, { kind: 'danger' })));
    }
    if (d.file) body.append(note('favo.sv.delivered', { name: d.file.name }));
    body.append(simLine());
  });
}

