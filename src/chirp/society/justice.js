// Police, law and justice in the Chirp world (fiction, not legal advice). Crimes arrive as events
// (`chirp.crime` { kind, by, victim, amount } from the Pix side, buying from criminals from the dark side, or a
// defamation the user posts); the victim reports, the police investigate, a case is charged or archived. The
// user hires a lawyer character (good and expensive, cheap and bad, or the public defender), attends a hearing
// as a chat scene with the judge, gets a verdict, may appeal, and serves a fine, community service or jail for
// some in-world days (jail: read only, DMs as visits; service: two posts a day). A criminal record lowers the
// Favo credit score and everyone's respect (which the Carreira recruiters read). Characters sue each other and
// the user too (labor, unpaid rent, consumer complaints, defamation); the user can sue as well.
import { ME, HOUR, DAY, fmoney, line, newId } from './kit.js';

export const CRIMES = {
  scam: { sev: 3, type: 'criminal' },
  receiving: { sev: 2, type: 'criminal' },
  fake_product: { sev: 2, type: 'criminal' },
  tax_evasion: { sev: 2, type: 'criminal' },
  possession: { sev: 1, type: 'criminal' },
  defamation: { sev: 1, type: 'civil' },
  broken_contract: { sev: 1, type: 'civil' },
  labor: { sev: 1, type: 'civil' },
  rent: { sev: 1, type: 'civil' },
  consumer: { sev: 1, type: 'civil' },
};
export const LAWYERS = { lawyerGood: { fee: 1500, skill: 0.8 }, lawyerBad: { fee: 300, skill: 0.25 }, defender: { fee: 0, skill: 0.55 } };

const CONFESS = /\b(confess|i did it|guilty|sorry|my fault|fui eu|confesso|culpad[oa]|desculp|errei|me arrependo)\b/i;
const RUDE = /\b(idiot|stupid|corrupt|shut up|idiota|burr[oa]|corrupt[oa]|cala a boca|palhac)/i;

const T = {
  open: { pt: ['Esta aberta a audiencia do processo {id}. Acusacao: {crime}. Que a parte se manifeste.'], en: ['The hearing of case {id} is open. Charge: {crime}. The party may speak.'] },
  police: { pt: ['Excelencia, reunimos {n} provas: publicacoes e mensagens que ligam a parte ao fato.', 'Excelencia, a investigacao juntou {n} provas do caso.'], en: ['Your Honor, we gathered {n} pieces of evidence: posts and messages tying the party to the facts.', 'Your Honor, the investigation collected {n} pieces of evidence.'] },
  lawyer: { pt: ['Excelencia, meu cliente e uma pessoa de bem e as provas sao frageis.', 'Pela ordem, Excelencia. A defesa pede absolvicao por falta de provas.'], en: ['Your Honor, my client is a decent person and the evidence is weak.', 'Your Honor, the defense asks for acquittal for lack of evidence.'] },
  lawyerBad: { pt: ['Desculpa o atraso, Excelencia. Qual processo e esse mesmo?', 'Excelencia, meu cliente e inocente porque... bom, porque sim.'], en: ['Sorry I am late, Your Honor. Which case is this again?', 'Your Honor, my client is innocent because... well, because.'] },
  judge: { pt: ['Anotado. Mais alguma coisa?', 'O tribunal ouviu. Prossiga, se tiver algo novo.', 'Registrado nos autos.'], en: ['Noted. Anything else?', 'The court has heard you. Go on if there is anything new.', 'Entered into the record.'] },
  judgeRude: { pt: ['Mais respeito com este tribunal. Multa por desacato registrada.'], en: ['Show this court some respect. A contempt fine is on the record.'] },
  guilty: { pt: ['Sentenca: culpado(a) de {crime}. {sentence}'], en: ['Verdict: guilty of {crime}. {sentence}'] },
  innocent: { pt: ['Sentenca: absolvido(a). As provas nao bastaram.'], en: ['Verdict: not guilty. The evidence was not enough.'] },
  news: { pt: ['Saiu a sentenca no caso de @{a} contra @{b}: {result}.', 'Tribunal decide: @{b} {result} no processo movido por @{a}.'], en: ['The verdict is out in @{a} vs @{b}: {result}.', 'Court rules: @{b} {result} in the case brought by @{a}.'] },
  sue: { pt: ['Ja chega. Vou processar @{b}. Meu advogado ja esta sabendo.', 'Processo protocolado contra @{b}. Nos vemos no tribunal.'], en: ['That is it. I am suing @{b}. My lawyer is on it.', 'Lawsuit filed against @{b}. See you in court.'] },
  arrested: { pt: ['@{handle} foi detido(a) hoje. A conta fica so para leitura por {days} dias.'], en: ['@{handle} was detained today. The account is read only for {days} days.'] },
};
const won = { pt: { guilty: 'perdeu', innocent: 'ganhou' }, en: { guilty: 'lost', innocent: 'won' } };

/**
 * @param {ReturnType<import('./kit.js').createKit>} k
 */
export function createJustice(k) {
  const { chirp, S } = k;
  S.justice ||= { cases: [], records: {}, restriction: null, postsToday: { day: '', n: 0 } };
  const J = S.justice;
  const lang = () => (String(chirp.settings?.lang || 'en').startsWith('pt') ? 'pt' : 'en');
  const get = (id) => J.cases.find((c) => c.id === id) || null;
  const mine = (c) => c.defendant === ME || c.plaintiff === ME;
  const log = (c, key, params = {}) => { c.log.push({ at: k.now(), key, params }); if (c.log.length > 40) c.log.shift(); };

  /** Evidence: the defendant's posts that mention the other side, plus a statement and the messages. */
  function gather(c) {
    const out = [...(c.evidence || [])];
    const other = c.defendant === c.victim ? null : c.victim;
    const h = other ? k.handle(other) : null;
    if (h) for (const p of (chirp.posts?.() || []).filter((x) => x.authorId === c.defendant && !x.deleted && (x.mentions || []).includes(h)).slice(-3)) out.push({ kind: 'post', ref: p.id, text: p.text.slice(0, 160) });
    if (c.victim && c.victim !== 'state') out.push({ kind: 'statement', ref: c.victim, text: '' });
    if (c.crime === 'scam' || c.crime === 'receiving') out.push({ kind: 'dm', ref: c.defendant, text: '' });
    return out.slice(0, 8);
  }

  /** Opens a case. Returns it. */
  function open({ crime, defendant, plaintiff = null, victim = null, amount = 0, truth = true, evidence = [], stage = null }) {
    const def = CRIMES[crime];
    if (!def) throw k.fail('bad_request', 'society.err.crime');
    const c = {
      id: newId('case'), crime, type: def.type, sev: def.sev, defendant, plaintiff: plaintiff || (def.type === 'criminal' ? 'state' : victim), victim, amount: Math.max(0, Math.round(Number(amount) || 0)), truth: !!truth,
      stage: stage || (def.type === 'criminal' ? 'reported' : 'filed'), openedAt: k.now(), nextAt: k.now() + (def.type === 'criminal' ? 12 * HOUR : 8 * HOUR),
      evidence: [], lawyer: null, hearing: { lines: [], said: 0, open: false, contempt: 0, confessed: false }, verdict: null, appealed: false, sentence: null, log: [],
    };
    c.evidence = gather({ ...c, evidence });
    log(c, 'opened', { crime });
    J.cases.push(c);
    if (J.cases.length > 120) { const old = J.cases.findIndex((x) => x.stage === 'closed' && !mine(x)); J.cases.splice(old >= 0 ? old : 0, 1); }
    if (mine(c)) k.notify({ from: k.role(c.type === 'criminal' ? 'police' : 'judge'), society: { kind: 'case', caseId: c.id, stage: c.stage, crime }, text: '' });
    k.save();
    return c;
  }

  /** A crime event from another part. The victim reports it with some chance; returns the case id or null. */
  function crime(e = {}) {
    const kind = CRIMES[e.kind] ? e.kind : null;
    if (!kind || !e.by) return null;
    // the Pix side names the person 'user'; its events come after the victim already reported
    const by = e.by === 'user' ? ME : e.by;
    const victim = e.victim === 'user' ? ME : e.victim;
    e = { ...e, by, victim };
    let p = Number.isFinite(e.chance) ? e.chance : 0.9;
    if (e.victim && e.victim !== ME) { const f = k.chirp.affection?.get?.(e.victim, e.by); if (f) p = Math.min(0.95, p + (f.irritation - f.affection) / 300); }
    if (!k.chance(p)) return null;
    return open({ crime: kind, defendant: e.by, victim: e.victim || null, amount: e.amount, truth: e.truth !== false, evidence: e.evidence || [] }).id;
  }

  const userCase = (id) => { const c = get(id); if (!c || !mine(c)) throw k.fail('not_found', 'society.err.case'); return c; };

  /** The user hires a lawyer for a case (fee in fictional F$). */
  function hire(caseId, role) {
    const c = userCase(caseId);
    const L = LAWYERS[role];
    const id = k.role(role);
    if (!L || !id) throw k.fail('bad_request', 'society.err.lawyer');
    if (c.lawyer && c.lawyer.role === role) return c;
    const bal = k.balance();
    if (L.fee && Number.isFinite(bal) && bal < L.fee) throw k.fail('no_funds', 'society.err.funds');
    k.charge(L.fee, 'lawyer', { other: id });
    c.lawyer = { role, id, skill: L.skill, fee: L.fee };
    if (role === 'defender') c.nextAt = Math.max(c.nextAt, k.now() + DAY);
    log(c, 'lawyer', { who: id });
    k.save();
    return c;
  }

  /** The hearing as a chat scene: the judge opens, police and lawyer speak, then the user. */
  function hearing(caseId) {
    const c = userCase(caseId);
    if (!['charged', 'filed', 'hearing'].includes(c.stage)) throw k.fail('bad_request', 'society.err.stage');
    if (!c.hearing.open) {
      c.stage = 'hearing'; c.hearing.open = true;
      const judge = k.role('judge');
      const add = (who, text) => c.hearing.lines.push({ who, text, at: k.now() });
      add(judge, line(chirp, T.open, k.r, { id: c.id.slice(-5), crime: c.crime }));
      if (c.type === 'criminal') add(k.role('police'), line(chirp, T.police, k.r, { n: c.evidence.length }));
      else if (c.plaintiff !== ME) add(c.plaintiff, line(chirp, T.sue, k.r, { b: k.handle(c.defendant) }));
      if (c.lawyer) add(c.lawyer.id, line(chirp, c.lawyer.role === 'lawyerBad' ? T.lawyerBad : T.lawyer, k.r));
      k.save();
    }
    return view(c);
  }

  /** The user speaks in the hearing; the judge answers (model text when there is one, since the person is watching). */
  async function say(caseId, text) {
    const c = userCase(caseId);
    if (!c.hearing.open) hearing(caseId);
    const t = String(text || '').trim().slice(0, 500);
    if (!t) throw k.fail('bad_request', 'society.err.empty');
    c.hearing.lines.push({ who: ME, text: t, at: k.now() });
    c.hearing.said++;
    const judge = k.role('judge');
    let answer;
    if (RUDE.test(t)) { c.hearing.contempt++; answer = line(chirp, T.judgeRude, k.r); }
    else {
      if (CONFESS.test(t) && c.defendant === ME) c.hearing.confessed = true;
      answer = await k.say(judge, `You are the judge in a fictional hearing of the Chirp world. Case: ${c.crime}. The user (a party) just said: "${t}". Answer in one or two calm, formal sentences as the judge. Do not decide the case yet. This is fiction, not legal advice.`, line(chirp, T.judge, k.r), { model: true, maxTokens: 70 });
    }
    c.hearing.lines.push({ who: judge, text: answer, at: k.now() });
    k.save();
    return view(c);
  }

  /** How likely a guilty verdict is (0..1). Pure: tested. */
  function guiltOdds(c) {
    const ev = Math.min(1, (c.evidence?.length || 0) / 5);
    const skill = c.defendant === ME ? (c.lawyer?.skill ?? 0.1) : 0.5;
    let p = 0.2 + ev * 0.4 + (c.truth ? 0.25 : -0.2) - skill * 0.35;
    if (c.hearing?.confessed) p += 0.25;
    if (c.hearing?.contempt) p += 0.05 * c.hearing.contempt;
    if (c.appealed) p -= 0.15;
    return Math.max(0.03, Math.min(0.97, p));
  }

  /** Sentence for a guilty verdict. Pure: tested. */
  function sentenceFor(c, record = 0) {
    const base = c.type === 'civil' ? Math.max(200, c.amount || 500) : Math.round((c.amount || 0) * 0.5 + 300 * c.sev);
    const s = { fine: base + 150 * (c.hearing?.contempt || 0), damages: c.type === 'civil' ? Math.max(200, c.amount || 500) : 0, serviceDays: 0, jailDays: 0 };
    if (c.type === 'criminal') {
      if (c.sev >= 3) { if (record > 0 || !c.hearing?.confessed) s.jailDays = 2 + Math.min(5, record * 2); else s.serviceDays = 4; }
      else if (c.sev === 2) s.serviceDays = 3 + record;
    }
    if (c.hearing?.confessed && s.jailDays) s.jailDays = Math.max(1, s.jailDays - 1);
    return s;
  }

  function sentenceText(s) {
    const pt = lang() === 'pt';
    const parts = [];
    if (s.fine) parts.push(pt ? `Multa de ${fmoney(s.fine)}.` : `Fine of ${fmoney(s.fine)}.`);
    if (s.damages) parts.push(pt ? `Indenizacao de ${fmoney(s.damages)}.` : `Damages of ${fmoney(s.damages)}.`);
    if (s.serviceDays) parts.push(pt ? `${s.serviceDays} dias de servico comunitario.` : `${s.serviceDays} days of community service.`);
    if (s.jailDays) parts.push(pt ? `${s.jailDays} dias de prisao.` : `${s.jailDays} days in jail.`);
    return parts.join(' ');
  }

  /** The verdict: applies the sentence, the record and the restriction; posts the news. */
  async function decide(c) {
    const guilty = k.r() < guiltOdds(c);
    const judge = k.role('judge');
    const record = (J.records[c.defendant] || []).length;
    c.verdict = { guilty, at: k.now() };
    if (guilty) {
      const s = c.sentence = sentenceFor(c, record);
      c.verdict.text = line(chirp, T.guilty, k.r, { crime: c.crime, sentence: sentenceText(s) });
      if (c.defendant === ME) {
        k.charge(s.fine + s.damages, c.type === 'civil' ? 'damages' : 'fine', { note: c.crime });
        if (s.damages && c.plaintiff && c.plaintiff !== 'state') k.give(c.plaintiff, s.damages, 'damages_in', { other: ME });
        if (c.type === 'criminal') {
          (J.records[ME] ||= []).push({ crime: c.crime, at: k.now(), caseId: c.id });
          k.score(-80, 'record');
          k.reputation(ME, -8, 'criminal record');
        } else k.reputation(ME, -3, 'lost a lawsuit');
        if (s.jailDays || s.serviceDays) restrict(s.jailDays ? 'jail' : 'service', (s.jailDays || s.serviceDays) * DAY, c.id);
        if (s.jailDays) await k.post(k.role('police'), line(chirp, T.arrested, k.r, { handle: k.handle(ME), days: s.jailDays }), { area: 'justice', society: { kind: 'arrest', caseId: c.id } });
      } else {
        if (c.type === 'criminal') (J.records[c.defendant] ||= []).push({ crime: c.crime, at: k.now(), caseId: c.id });
        if (c.plaintiff === ME && s.damages) k.give(ME, s.damages, 'damages_in', { other: c.defendant });
        if (c.victim === ME && c.amount) k.give(ME, c.amount, 'restitution', { other: c.defendant });
        k.chirp.affection?.bump?.(c.defendant, c.plaintiff === 'state' ? ME : c.plaintiff, { irritation: 15, affection: -10 }, 'lost in court');
      }
    } else {
      c.verdict.text = line(chirp, T.innocent, k.r);
      if (c.plaintiff === ME && c.defendant !== ME) k.chirp.affection?.bump?.(c.defendant, ME, { irritation: 20, trust: -15 }, 'sued me for nothing');
    }
    c.hearing.lines.push({ who: judge, text: c.verdict.text, at: k.now() });
    c.stage = 'verdict';
    c.nextAt = k.now() + 2 * DAY;
    log(c, guilty ? 'guilty' : 'innocent');
    const a = c.plaintiff === 'state' ? (k.role('police') || judge) : c.plaintiff;
    if (judge && (c.sev >= 2 || mine(c) || k.chance(0.5))) {
      const lw = lang();
      await k.post(judge, line(chirp, T.news, k.r, { a: k.handle(a), b: k.handle(c.defendant), result: won[lw][guilty ? 'guilty' : 'innocent'] }), { area: 'justice', society: { kind: 'verdict', caseId: c.id, guilty } });
    }
    if (mine(c)) k.notify({ from: judge, society: { kind: 'case', caseId: c.id, stage: 'verdict', guilty }, text: c.verdict.text });
    k.save();
    return c;
  }

  /** The user (or their lawyer) rests: the court decides now. */
  async function rest(caseId) {
    const c = userCase(caseId);
    if (c.stage !== 'hearing') throw k.fail('bad_request', 'society.err.stage');
    await decide(c);
    return view(c);
  }

  /** An appeal: costs the lawyer's fee again; the court may reduce or overturn. */
  async function appeal(caseId) {
    const c = userCase(caseId);
    if (c.stage !== 'verdict' || !c.verdict?.guilty || c.appealed || c.defendant !== ME) throw k.fail('bad_request', 'society.err.appeal');
    if (c.lawyer?.fee) k.charge(c.lawyer.fee, 'lawyer', { other: c.lawyer.id });
    c.appealed = true;
    const overturn = k.r() > guiltOdds(c) + 0.2;
    if (overturn) {
      c.verdict = { guilty: false, at: k.now(), text: line(chirp, T.innocent, k.r), appeal: true };
      if (J.restriction?.caseId === c.id) J.restriction = null;
      const rec = J.records[ME] || [];
      const i = rec.findIndex((r) => r.caseId === c.id);
      if (i >= 0) { rec.splice(i, 1); k.score(40, 'appeal'); }
      if (c.sentence?.fine) k.give(ME, Math.round(c.sentence.fine / 2), 'refund', { note: 'appeal' });
    } else c.verdict.appealText = 'kept';
    c.stage = 'closed';
    log(c, overturn ? 'overturned' : 'kept');
    k.save();
    return view(c);
  }

  /** The user sues a character (civil). */
  async function sue({ defendant, crime = 'consumer', amount = 500 }) {
    if (!defendant || defendant === ME || !k.chirp.characters?.get?.(defendant)) throw k.fail('not_found', 'society.err.who');
    if (CRIMES[crime]?.type !== 'civil') throw k.fail('bad_request', 'society.err.crime');
    k.charge(80, 'court_fee', { note: crime });
    const c = open({ crime, defendant, plaintiff: ME, victim: ME, amount: Math.min(50000, Math.max(50, Math.round(Number(amount) || 500))), truth: k.chance(0.6) });
    k.chirp.affection?.bump?.(defendant, ME, { irritation: 20, trust: -10 }, 'sued me');
    await k.post(defendant, lang() === 'pt' ? `Recebi uma intimacao de @${k.handle(ME)}. Inacreditavel.` : `Got served by @${k.handle(ME)}. Unbelievable.`, { area: 'justice', society: { kind: 'served', caseId: c.id } });
    return view(c);
  }

  /* ---------- restrictions on the user's account ---------- */
  function restrict(kind, ms, caseId = null) {
    J.restriction = { kind, until: k.now() + ms, since: k.now(), caseId };
    k.live('chirp.event', { kind: 'society.restricted', restriction: J.restriction });
    k.save();
  }
  function restriction() {
    const r = J.restriction;
    if (!r) return null;
    if (r.until <= k.now()) { J.restriction = null; k.save(); k.live('chirp.event', { kind: 'society.free' }); return null; }
    return r;
  }
  /** Throws when the user may not post now (jail: read only; service: two posts a sim day). Counts the post. */
  function guardPost() {
    const r = restriction();
    if (!r) return;
    if (r.kind === 'jail') throw k.fail('jailed', 'society.err.jailed');
    const day = new Date(k.now()).toISOString().slice(0, 10);
    if (J.postsToday.day !== day) J.postsToday = { day, n: 0 };
    if (J.postsToday.n >= 2) throw k.fail('limited', 'society.err.limited');
    J.postsToday.n++;
  }

  /* ---------- the world: cases move on their own ---------- */
  async function step(at) {
    const out = [];
    for (const c of J.cases.filter((x) => x.stage !== 'closed' && x.nextAt <= at).slice(0, 4)) {
      if (c.stage === 'reported') {
        c.stage = 'investigation'; c.nextAt = at + DAY; log(c, 'investigation');
        if (c.defendant === ME) k.notify({ from: k.role('police'), society: { kind: 'case', caseId: c.id, stage: 'investigation' }, text: '' });
      } else if (c.stage === 'investigation') {
        c.evidence = gather(c);
        if (c.evidence.length < 2 && !c.truth) { c.stage = 'closed'; log(c, 'archived'); }
        else { c.stage = 'charged'; c.nextAt = at + DAY; log(c, 'charged'); }
        if (mine(c)) k.notify({ from: k.role('police'), society: { kind: 'case', caseId: c.id, stage: c.stage }, text: '' });
      } else if (c.stage === 'charged' || c.stage === 'filed') {
        if (mine(c)) {
          // the user did not show up: a public defender is named and the court rules after one more day
          if (c.defendant === ME && !c.lawyer && k.role('defender')) c.lawyer = { role: 'defender', id: k.role('defender'), skill: LAWYERS.defender.skill, fee: 0 };
          if (at - c.openedAt > 3 * DAY) await decide(c);
          else c.nextAt = at + DAY;
        } else { c.stage = 'hearing'; await decide(c); }
      } else if (c.stage === 'hearing') {
        if (!mine(c) || at - c.openedAt > 4 * DAY) await decide(c);
        else c.nextAt = at + DAY;
      } else if (c.stage === 'verdict') { c.stage = 'closed'; log(c, 'closed'); }
      out.push(c.id);
    }
    if (out.length) k.save();
    return out;
  }

  /** Two characters who dislike each other end up in court now and then. */
  async function backgroundSuit() {
    const people = k.people();
    const pairs = [];
    for (const a of people) for (const b of people) if (a.id !== b.id) { const f = k.chirp.affection?.get?.(a.id, b.id); if (f && f.irritation >= 55) pairs.push([a.id, b.id]); }
    const pair = k.pick(pairs) || (people.length > 1 && k.chance(0.3) ? [people[0].id, k.pick(people.slice(1)).id] : null);
    if (!pair) return null;
    const crime = k.pick(['labor', 'rent', 'consumer', 'defamation', 'broken_contract']);
    const c = open({ crime, defendant: pair[1], plaintiff: pair[0], victim: pair[0], amount: 200 + Math.round(k.r() * 3000), truth: k.chance(0.55) });
    await k.post(pair[0], line(chirp, T.sue, k.r, { b: k.handle(pair[1]) }), { area: 'justice', society: { kind: 'suit', caseId: c.id } });
    return c;
  }

  /** The user posted an insult at someone: they may sue for defamation. */
  function onUserPost(p, landing) {
    if (!p || p.authorId !== ME || !landing?.insult) return null;
    for (const h of p.mentions || []) {
      const id = k.chirp.handleToId?.(h);
      if (!id || id === ME || !k.chirp.characters?.get?.(id)) continue;
      const f = k.chirp.affection?.get?.(id, ME);
      if (f && f.irritation >= 45 && k.chance(0.35)) return open({ crime: 'defamation', defendant: ME, plaintiff: id, victim: id, amount: 300 + Math.round(k.r() * 1500), evidence: [{ kind: 'post', ref: p.id, text: String(p.text || '').slice(0, 160) }] }).id;
    }
    return null;
  }

  function view(c) {
    return { ...c, who: Object.fromEntries((c.hearing?.lines || []).map((l) => [l.who, k.name(l.who)])), names: { defendant: k.name(c.defendant), plaintiff: c.plaintiff === 'state' ? 'state' : k.name(c.plaintiff), lawyer: c.lawyer ? k.name(c.lawyer.id) : null }, odds: c.stage === 'hearing' ? Math.round(guiltOdds(c) * 100) : null, mine: mine(c), userSide: c.defendant === ME ? 'defendant' : c.plaintiff === ME ? 'plaintiff' : null };
  }

  return {
    open, crime, hire, hearing, say, rest, appeal, sue, guardPost, restriction, restrict, step, backgroundSuit, onUserPost, guiltOdds, sentenceFor, decide,
    get: (id) => { const c = get(id); return c ? view(c) : null; },
    recordOf: (id) => J.records[id] || [],
    lawyers: () => Object.entries(LAWYERS).map(([role, L]) => ({ role, id: k.role(role), name: k.name(k.role(role)), fee: L.fee, skill: L.skill })).filter((x) => x.id),
    list({ all = false } = {}) {
      return J.cases.filter((c) => all || mine(c)).slice(-60).reverse().map((c) => ({ id: c.id, crime: c.crime, type: c.type, stage: c.stage, defendant: c.defendant, plaintiff: c.plaintiff, names: view(c).names, verdict: c.verdict ? { guilty: c.verdict.guilty } : null, openedAt: c.openedAt, mine: mine(c) }));
    },
  };
}
