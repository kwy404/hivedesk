// The economy of the Chirp world, registered into the core with chirp.use(module): the Favo bank app, the
// brokerage, services, the marketplace, companies and work (src/chirp/econ/econ.js), connected to the
// characters, posts, DMs, notifications and live frames of the world. Everything is a simulation with
// fictional money (F$): no real money in or out, no real bank, broker or payment, nothing redeemable.
// The core's plug-in imports this file and calls the default export (src/chirp/plugin.js):
//   const econ = (await import('./econ/index.js')).default({ chirp, bus, config: { home }, image });  chirp.use(econ);
// It also accepts (chirp, options). It sets chirp.econ = { jobsOf, employeesOf, companies, hire, quit, balanceOf,
// netWorthOf } for the social side (Carreira and work drama).
// Commands (data -> result; errors carry a code the UI translates as favo.err.<code>):
//   favo.state {}  favo.statement { month?, cat? }  favo.people {}  favo.pix { to, amount, note? }
//   favo.card.pay { amount }  favo.card.raise { amount }  favo.card.billsOnCard { on }  favo.bills.pay {}
//   favo.savings.deposit|withdraw { amount }  favo.loan.quote|take { amount, months }  favo.loan.prepay { id }
//   favo.score {}  favo.sub { id, on }  favo.notes.read {}  favo.dashboard {}  favo.calc { salary, vt?, dependants?, months? }
//   broker.assets {}  broker.quote { symbol }  broker.chart { symbol, range? }  broker.order { side, symbol, qty, type?, limit?, stop? }
//   broker.cancel { id }  broker.portfolio {}  broker.leaderboard {}  broker.refresh {}
//   chirp.market.list {}  chirp.market.offer { id, price }  chirp.market.inspect { id }
//   chirp.market.buy { id, financing?, down?, months?, livesIn? }  chirp.market.sell { assetId, price }
//   chirp.market.rent { assetId, amount }  chirp.market.insure { assetId, on }  chirp.market.livesIn { assetId, on }
//   company.list {}  company.get { id }  company.open { name, sector, capital, logo? }  company.candidates { id }
//   company.interview { id, characterId, question }  company.hire { id, characterId, role?, salary, regime }
//   company.raise { id, employeeId, salary }  company.denyRaise { id, employeeId }  company.fire { id, employeeId, cause? }
//   company.invest { id, amount, equity }  company.loan { id, amount, months }  company.ipo { id }
//   company.sellQuote { id }  company.sell { id }  company.close { id }
//   job.list {}  job.apply { id }  job.sign { contractId, name }  job.ferias { contractId, days?, sellDays? }
//   job.end { contractId, kind: 'pedido'|'acordo' }  job.doc { id }
//   job.service.list {}  job.service.offer { title, kind, price, description?, days? }  job.service.close { id }
//   job.service.respond { id, action: 'accept'|'counter'|'decline', price? }  job.service.deliver { id, file?, note? }
//   job.service.refund { id, accept }
//   favo.pix.state {}  favo.pix.keys.add { type: phone|email|random }  favo.pix.keys.remove { key }  favo.pix.pin { pin, old? }
//   favo.pix.review|pay { key? | code? | to?, amount?, pin?, note?, purpose? }  favo.pix.night { limit }
//   favo.pix.schedule { to|key, amount, date }  favo.pix.schedule.cancel { id }  favo.pix.request { to, amount, reason }
//   favo.pix.request.answer { id, action: accept|refuse|remind|forgive }  favo.pix.ask.answer { id, action: accept|decline|report }
//   favo.pix.dispute { receipt }  favo.pix.verify { receipt }  favo.pix.history { id }  favo.pix.copy { text }  favo.pix.parse { text }
//   favo.pix.card { receipt?, ask?, request? }  favo.pix.share { type: receipt|key|qr|request|statement, receipt?, amount?, reason?, to? | group? }
//   favo.debt.view {}  favo.debt.pay { id, amount? }  favo.debt.negotiate { id }  favo.debt.accept { id, kind: cash|plan, n? }
//   favo.debt.card { kind: cash|plan, n? }  favo.debt.bankruptcy { confirm? }  favo.debt.plan { id: health|school, on }
// Live frames: chirp.money (statement entries, card purchases, orders), chirp.notify (kind 'favo', key, params).
// World events (chirp.emit and bus.live): chirp.crime { kind: 'scam', by: 'user', victim, amount, attempt? } when a
// character reports the user, chirp.legal { kind: 'labor_suit', plaintiff, defendant: 'me', amount } when an unpaid
// employee sues.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createEconomy } from './econ.js';
import { analyze, sma, ema, rsi, macd, bollinger, supportResistance } from './indicators.js';
import { payslip, decimoTerceiro, ferias, rescisao, pjInvoice, employerCost, SOURCES } from './clt.js';
import { line, dmLine, hint, userLine } from './text.js';
import { checkContent } from '../../policy/content.js';
import { createPix, findPix, parseCode } from './pix.js';
import { createDebt } from './debt.js';
import { pixDm, pixPost } from './pixtext.js';
import { dayOf } from './util.js';

const ME = 'me';
const fail = (code, message = code) => Object.assign(new Error(message), { code });
const STORY = new Set(['bankrupt', 'scam', 'trash', 'token_crash', 'collections', 'strike', 'fired', 'ipo', 'rich', 'broke']);
const POSTS_PER_DAY = 10;

/** Indicators from src/markets when present (same math, its shapes mapped to ours), else our own. */
async function indicatorLib() {
  try {
    const M = await import('../../markets/indicators.js');
    return {
      sma: M.sma, ema: M.ema, rsi: M.rsi,
      macd: (v, a, b, c) => { const m = M.macd(v, a, b, c); return { macd: m.macd, signal: m.signal, hist: m.histogram }; },
      bollinger: (v, n, k) => { const b = M.bollinger(v, n, k); return { mid: b.middle, upper: b.upper, lower: b.lower }; },
      supportResistance: (v) => { const s = M.supportResistance(v); return { support: s.support?.[0] ?? null, resistance: s.resistance?.[0] ?? null }; },
      source: 'markets'
    };
  } catch {
    return { sma, ema, rsi, macd, bollinger, supportResistance, source: 'econ' };
  }
}

/** Live quotes from src/markets when present (null otherwise: prices stay frozen with a note). */
async function marketsFor(home) {
  try {
    const { createMarkets } = await import('../../markets/index.js');
    return createMarkets({ home });
  } catch { return null; }
}

/**
 * @param {any} a the chirp object, or { chirp, bus, config: { home }, image } from the core's plug-in
 * @param {{ home?: string, image?: any, markets?: any, seed?: number, makePdf?: Function }} [b]
 */
export default async function createEcon(a, b = {}) {
  const chirp = a?.chirp && !a.characters ? a.chirp : a;
  const o = a?.chirp && !a.characters ? { ...a, ...b } : b;
  if (!chirp?.characters) throw fail('bad_request', 'The economy needs the Chirp world.');
  const home = o.home || o.config?.home || null;
  const image = o.image || chirp.image || null;
  const markets = o.markets !== undefined ? o.markets : await marketsFor(home);
  const lib = await indicatorLib();
  const lang = () => chirp.settings?.lang || 'en';
  const nowFn = () => (typeof chirp.now === 'function' ? chirp.now() : Date.now());
  const sheet = (id) => chirp.characters.get?.(id) || null;
  const cast = () => (chirp.characters.list?.() || []).filter((c) => c && c.id !== ME);

  /* ---------- talking to the world ---------- */
  let postDay = ''; let postsToday = 0;
  let chain = Promise.resolve();
  const later = (fn) => { chain = chain.then(fn).catch((err) => console.warn('[chirp.econ]', err?.message)); return chain; };
  const canModel = () => typeof chirp.canUseModel === 'function' ? chirp.canUseModel() : false;
  const speakAs = async (c, kind, params) => {
    if (canModel()) {
      try {
        const text = await chirp.say({ characterId: c.id, kind: 'post', context: `${hint(kind, params)} Everything about money in Chirp is a game with fictional F$. Write only the post, short.`, maxTokens: 90 });
        if (text) return text;
      } catch { /* the template speaks */ }
    }
    return line(kind, { ...params, me: chirp.me?.()?.handle || 'me' }, lang(), chirp.rnd || Math.random);
  };
  /** A character posts about a money moment (throttled per sim day; heavy work goes through the core's say). */
  const moment = (c, kind, params = {}) => {
    const ch = c?.id ? sheet(c.id) : null;
    if (!ch) return;
    const d = new Date(nowFn()).toISOString().slice(0, 10);
    if (d !== postDay) { postDay = d; postsToday = 0; }
    if (postsToday >= POSTS_PER_DAY && !STORY.has(kind)) return;
    postsToday++;
    later(async () => {
      const text = await speakAs(ch, kind, params);
      if (!text || checkContent(text, { kind: 'text' }).blocked) return;
      const p = await chirp.post({ authorId: ch.id, text, kind: 'text', tab: kind === 'job' || kind === 'fired' || kind === 'quit' || kind === 'user_fired' ? 'carreira' : 'feed', meta: { econ: kind } });
      if (STORY.has(kind)) chirp.emit?.('story', { kind: `econ.${kind}`, people: [ch.id], text, postId: p?.id });
    });
  };
  const socialDms = () => chirp.moduleList?.().find((m) => m.name === 'social')?.ctx?.dms || null;
  /** A character writes to the user (through the social DMs when loaded, else as a notification). */
  const dm = (c, kind, params = {}) => {
    const ch = c?.id ? sheet(c.id) : null;
    if (!ch) return;
    const text = dmLine(kind, params, lang());
    if (!text) return;
    later(async () => {
      const dms = socialDms();
      if (dms?.threadOf) {
        const th = dms.threadOf(ch.id);
        if (canModel() && dms.characterWrites) await dms.characterWrites(th, `econ.${kind}`, `Money talk in the Chirp game (fictional F$). Say this in your own words, as a DM: "${text}"`);
        else await dms.deliver(th, { text, meta: { econ: kind } });
      } else chirp.notify?.({ kind: 'dm', from: ch.id, name: ch.name, text, econ: kind });
    });
  };
  const news = (kind, params = {}) => {
    if (kind === 'token_launch' || kind === 'token_crash') {
      const owner = params.owner && sheet(params.owner);
      if (owner) moment(owner, kind, params);
      if (kind === 'token_crash') {
        const holders = cast().filter((c) => econ.S.wallets[c.id]?.pf.trades.some((t) => t.symbol === params.symbol) || econ.S.wallets[c.id]?.pf.positions[params.symbol]);
        for (const h of holders.slice(0, 2)) moment(h, 'token_crash', params);
      }
      return;
    }
    if (kind === 'invite') {
      const host = cast().sort((x, y) => (econ.S.wallets[y.id]?.balance || 0) - (econ.S.wallets[x.id]?.balance || 0))[0];
      if (host) { moment(host, 'invite', {}); econ.E.L.notify(ME, 'favo.n.invite', { who: host.id }); }
      return;
    }
    const co = params.company && econ.S.companies.find((x) => x.id === params.company);
    const voice = cast().find((c) => /journal|news/i.test(`${c.archetype} ${c.job}`)) || (co && sheet(co.owner));
    if (voice) moment(voice, kind, { company: co?.name || params.name || '', ticker: (params.ticker || co?.ticker || '').replace(/^W:/, '') });
  };
  const gossip = (kind, params) => {
    const ranked = cast().map((c) => ({ c, f: chirp.affection.get(c.id, ME) })).sort((x, y) => (y.f.irritation - y.f.affection) - (x.f.irritation - x.f.affection));
    for (const { c } of ranked.slice(0, 2)) moment(c, kind, params);
  };
  const userPost = (kind, params) => {
    later(() => chirp.post({ authorId: ME, text: userLine(kind, params, lang()), kind: kind === 'offer' ? 'job' : 'text', tab: 'carreira', meta: { econ: kind } }));
  };

  /* ---------- files and pictures ---------- */
  const makePdf = o.makePdf || (async (text, name) => {
    const { makeFile } = await import('../../files/index.js');
    const f = await makeFile({ format: 'pdf', name, content: text, title: name.replace(/\.pdf$/, ''), lang: lang() });
    if (!home) return { id: null, name: f.name, mime: f.mime, bytes: f.bytes.length, url: null };
    // Kept where the files plug-in serves them (GET /api/files/file?id=...).
    const id = `f${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;
    fs.mkdirSync(path.join(home, 'files', id), { recursive: true });
    fs.writeFileSync(path.join(home, 'files', id, f.name), f.bytes);
    return { id, name: f.name, mime: f.mime, bytes: f.bytes.length, url: `/api/files/file?id=${id}` };
  });
  const photoQueue = [];
  let photoBusy = false; let photoDay = ''; let photosToday = 0;
  const pumpPhotos = async () => {
    if (photoBusy || !photoQueue.length) return;
    photoBusy = true;
    const l = photoQueue.shift();
    try {
      const prompt = `Realistic marketplace listing photo of ${l.name} (${l.kind}), fictional brand, no logos, no readable text, no people, natural light`;
      if (checkContent(prompt, { kind: 'image' }).blocked) throw new Error('blocked');
      const r = await image.generate({ prompt, aspect: '4:3', count: 1, seed: Number.parseInt(String(l.id).slice(-6), 36) % 2 ** 31 });
      const imgs = r?.images || (r?.promise ? await r.promise : []);
      const id = Array.isArray(imgs) ? (imgs[0]?.id || imgs[0]?.imageId) : null;
      if (!id) throw new Error('no picture');
      l.photo = { status: 'ready', imageId: id, url: `/api/image/file?id=${encodeURIComponent(id)}` };
      chirp.live?.('chirp.money', { listing: l.id, photo: l.photo });
    } catch { l.photo = { status: 'none' }; } finally {
      photoBusy = false;
      setTimeout(pumpPhotos, 100).unref?.();
    }
  };
  const queuePhoto = (l) => {
    const d = new Date().toDateString();
    if (d !== photoDay) { photoDay = d; photosToday = 0; }
    const budget = Math.floor((chirp.settings?.budget?.imagesPerDay ?? 8) / 2);
    if (!image?.generate || chirp.settings?.light || photosToday >= budget || photoQueue.length >= 3) { l.photo = { status: 'none' }; return; }
    photosToday++;
    photoQueue.push(l);
    pumpPhotos();
  };

  /* ---------- the economy ---------- */
  const econ = createEconomy({
    state: chirp.store.get('econ', null),
    now: nowFn, seed: o.seed, markets,
    emit: (type, data) => {
      if (type === 'chirp.notify') chirp.notify?.({ kind: 'favo', key: data.key, params: data.params, favo: data.id, ...(data.deal ? { deal: data.deal } : {}), ...(data.company ? { company: data.company } : {}), ...(data.contract ? { contract: data.contract } : {}) });
      else chirp.live?.(type, data);
    },
    hooks: {
      characters: cast,
      affection: (id) => chirp.affection.get(id, ME).affection,
      bumpAffection: (id, d, why) => { if (sheet(id)) chirp.affection.bump(id, ME, d, `econ: ${why}`); },
      moment, dm, news, gossip, userPost,
      jobPost: (co, offer) => { const owner = sheet(co.owner); if (owner) moment(owner, 'job', { company: co.name, title: offer.title, regime: offer.regime.toUpperCase(), salary: offer.salary }); },
      nameOf: (id) => sheet(id)?.name || id,
      makePdf, queuePhoto,
      isShady: (id) => /hustl|golp|scam|shady|trader/i.test(`${sheet(id)?.job || ''} ${sheet(id)?.bio || ''}`),
      onPix: (from, to, amount) => {
        if (from !== ME || !sheet(to)) return;
        chirp.affection.bump(to, ME, Math.min(8, 1 + amount / 100), 'econ: pix');
        dm({ id: to }, 'pix', { amount });
      }
    }
  });
  /* ---------- Pix both ways, scams and debts (src/chirp/econ/pix.js, debt.js) ---------- */
  const social = () => chirp.moduleList?.().find((m) => m.name === 'social')?.ctx || null;
  const ddmm = (at) => { const x = new Date(at); return `${String(x.getDate()).padStart(2, '0')}/${String(x.getMonth() + 1).padStart(2, '0')}`; };
  /** A character writes about money: a Pix card (receipt, ask, code) in the chat, or a plain DM. */
  const pixSay = (id, kind, params = {}, card = null) => {
    const ch = sheet(id);
    if (!ch) return;
    const loc = lang().toLowerCase().startsWith('pt') ? 'pt-BR' : 'en-US';
    const fmt = { ...params };
    for (const k of ['amount', 'offer', 'paid']) if (typeof fmt[k] === 'number') fmt[k] = fmt[k].toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    let text = pixDm(kind, fmt, lang());
    if (card?.code) text = `${text}\n${card.code}`;
    else if (card?.ask && !card.code) { const a = pix.P().asks.find((x) => x.id === card.ask); if (a && !a.code) text = `${text}\n${pix.keyOf(id)}`; }
    if (!text && !card) return;
    later(async () => {
      const dms = social()?.dms;
      if (!dms?.threadOf) { chirp.notify?.({ kind: 'dm', from: ch.id, name: ch.name, text, econ: `pix.${kind}` }); return; }
      if ((o.pixDelay ?? 900) > 0) await new Promise((r) => setTimeout(r, o.pixDelay ?? 900)); // after the user's own card
      const th = dms.threadOf(ch.id);
      if (card) await dms.deliver(th, { text: text || '', kind: 'pix', meta: { pix: { ...card, line: kind } } });
      else if (canModel() && dms.characterWrites) await dms.characterWrites(th, `pix.${kind}`, `Money talk in the Chirp game (fictional F$). Say this in your own words, as a short DM: "${text}"`);
      else await dms.deliver(th, { text, meta: { econ: `pix.${kind}` } });
    });
  };
  /** A character posts about a Pix, scam or debt moment (template, or the model in its own words). */
  const pixPostAs = (id, kind, params = {}) => {
    const ch = sheet(id);
    if (!ch) return;
    const amt = typeof params.amount === 'number' ? params.amount.toLocaleString(lang().toLowerCase().startsWith('pt') ? 'pt-BR' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : params.amount;
    const text0 = pixPost(kind, { ...params, amount: amt, me: chirp.me?.()?.handle || 'me' }, lang(), chirp.rnd || Math.random);
    if (!text0) return;
    later(async () => {
      let text = text0;
      if (canModel()) { try { text = (await chirp.say({ characterId: ch.id, kind: 'post', context: `Say this in your own words as a short post (Chirp game, fictional F$): "${text0}"`, maxTokens: 80 })) || text0; } catch { text = text0; } }
      if (checkContent(text, { kind: 'text' }).blocked) return;
      await chirp.post({ authorId: ch.id, text, kind: 'text', tab: 'feed', meta: { econ: `pix.${kind}` } });
    });
  };
  const worldEvent = (type, data) => { try { chirp.emit?.(type, data); } catch { /* none */ } try { chirp.live?.(type, data); } catch { /* none */ } };
  const pix = createPix(econ.E, {
    sheet, cast,
    feel: (id) => chirp.affection.get(id, ME),
    bump: (id, d, why) => { if (sheet(id)) chirp.affection.bump(id, ME, d, `pix: ${why}`); },
    dm: pixSay, post: pixPostAs,
    crime: (d) => worldEvent('chirp.crime', d),
    recentText: (id) => (social()?.dms?.threadOf?.(id, false)?.messages || []).filter((m) => m.from === ME).slice(-3).map((m) => m.text || '').join(' '),
    love: (id) => social()?.love?.statusWith?.(id) || null,
    handle: () => chirp.me?.()?.handle || 'me',
    myName: () => chirp.me?.()?.name || 'Voce',
    isShady: (id) => /hustl|golp|scam|shady|trader/i.test(`${sheet(id)?.job || ''} ${sheet(id)?.bio || ''}`)
  });
  econ.E.pix = pix;
  const debt = createDebt(econ.E, {
    dm: (id, kind, params) => pixSay(id, kind, params), post: pixPostAs, cast,
    bump: (id, d, why) => { if (sheet(id)) chirp.affection.bump(id, ME, d, `debt: ${why}`); },
    event: worldEvent,
    landlord: () => {
      const d = econ.S.debt || {};
      if (!d.landlord || !sheet(d.landlord)) d.landlord = cast().sort((x, y) => (econ.S.wallets[y.id]?.balance || 0) - (econ.S.wallets[x.id]?.balance || 0))[0]?.id || null;
      return d.landlord;
    }
  });
  econ.E.debt = debt;
  const pixDays = (at) => {
    const target = dayOf(at);
    if (!econ.S.pixDay || target - econ.S.pixDay > 31) econ.S.pixDay = target - 1;
    while (econ.S.pixDay < target) { econ.S.pixDay += 1; try { pix.daily(); } catch (e) { console.warn('[chirp.pix]', e?.message); } try { debt.daily(); } catch (e) { console.warn('[chirp.debt]', e?.message); } }
    pix.tick();
  };
  const shareLine = (type, d) => {
    const pt = lang().toLowerCase().startsWith('pt');
    if (type === 'receipt') return `${pt ? 'Comprovante Pix' : 'Pix receipt'} F$ ${d.amount.toFixed(2)}${d.scheduledFor ? ` (${pt ? 'agendado para' : 'scheduled for'} ${ddmm(d.scheduledFor)})` : ''}`;
    if (type === 'statement') return pt ? 'Print do extrato' : 'Statement screenshot';
    return d.text || '';
  };

  /* ---------- world events move the in-world assets (never the real ones) ---------- */
  const worldSymbols = () => Object.keys(econ.S.world).filter((k) => !econ.S.world[k].delisted);
  const shock = (pct, reason, only = null) => { for (const k of worldSymbols()) if (!only || only(k)) econ.E.prices.moveWorld(k, pct * (0.5 + econ.E.rng()), reason); econ.S.worldEvents.push({ at: nowFn(), reason, pct }); if (econ.S.worldEvents.length > 60) econ.S.worldEvents.shift(); };
  chirp.on?.('story', (st) => {
    if (!st || String(st.kind || '').startsWith('econ.')) return;
    const r = econ.E.rng();
    shock((r - 0.45) * 0.06, `story:${st.kind || 'news'}`);
  });
  let blackoutSeen = 0;
  const checkBlackout = (at) => {
    const until = chirp.store.get('blackoutUntil', 0) || 0;
    if (until > at && until !== blackoutSeen) {
      blackoutSeen = until;
      shock(-0.12, 'blackout');
      const nico = cast().find((c) => /conspir/i.test(`${c.archetype} ${c.job}`));
      if (nico) moment(nico, 'panic', { asset: 'FOMO' });
    }
  };

  let lastSave = 0;
  const save = (force = false) => {
    if (!force && Date.now() - lastSave < 3000) return;
    lastSave = Date.now();
    chirp.store.set('econ', econ.S);
  };

  /* ---------- for the social side ---------- */
  const api = {
    jobsOf(id) {
      const out = [];
      if (id === ME) {
        for (const c of econ.S.jobs.contracts.filter((x) => x.who === ME && x.status === 'active')) out.push({ companyId: c.companyId, company: c.company, title: c.title, bossId: c.boss, role: 'employee', regime: c.regime, salary: c.salary });
      } else {
        const co = econ.E.company.employerOf(id);
        const e = co?.employees.find((x) => x.id === id);
        if (co) out.push({ companyId: co.id, company: co.name, title: e?.role || '', bossId: co.owner, role: 'employee', regime: e?.regime, salary: e?.salary });
      }
      for (const co of econ.S.companies.filter((x) => x.owner === id && x.status === 'active')) out.push({ companyId: co.id, company: co.name, title: 'CEO', bossId: null, role: 'owner' });
      return out;
    },
    employeesOf: (id) => econ.S.companies.filter((c) => c.owner === id && c.status === 'active').flatMap((c) => c.employees.map((e) => e.id)),
    companies: () => econ.S.companies.filter((c) => c.status === 'active').map((c) => ({ id: c.id, name: c.name, sector: c.sector, about: '', ownerId: c.owner, employees: c.employees.map((e) => e.id) })),
    async hire({ companyId, personId, title, salary, contract, bossId }) {
      if (personId !== ME) return null;
      const co = econ.S.companies.find((c) => c.id === companyId);
      const c = await econ.E.work.hireUser({ companyId, company: co?.name || '', boss: bossId, title, salary, regime: contract === 'pj' ? 'pj' : 'clt' });
      save(true);
      return { id: c.id, status: c.status, doc: c.doc };
    },
    quit({ personId }) {
      const co = econ.E.company.employerOf(personId);
      if (!co) return null;
      co.employees = co.employees.filter((e) => e.id !== personId);
      if (co.owner === ME) econ.E.L.notify(ME, 'favo.n.quit', { who: personId, company: co.name }, { company: co.id });
      save(true);
      return { left: co.id };
    },
    balanceOf: (id) => econ.S.wallets[id]?.balance ?? 0,
    netWorthOf: (id) => econ.E.report.netWorth(id).total,
    economy: econ
  };
  chirp.econ = api;

  /* ---------- commands ---------- */
  const num = (v, name) => { const n = Number(v); if (!Number.isFinite(n)) throw fail('bad_amount', `${name} must be a number`); return n; };
  const str = (v, name) => { if (v === undefined || v === null || v === '') throw fail('bad_request', `${name} is required`); return String(v); };
  const charOf = (id) => { const c = sheet(String(id || '')); if (!c) throw fail('not_found', 'No such character.'); return c; };
  const person = (id) => { const c = sheet(id); return c ? { id: c.id, name: c.name, handle: c.handle, avatar: c.avatar || null, avatarImageId: c.avatarImageId || null } : null; };
  const done = (fn) => async (d = {}) => {
    try {
      const r = await fn(d || {});
      save(true);
      return r;
    } catch (err) {
      if (err?.code && !err.message.includes(' ')) throw fail(err.code, `favo.err.${err.code}`);
      throw err;
    }
  };
  const asset = (id) => econ.S.wallets.me?.assets.find((x) => x.id === id) || null;

  const commands = {
    'favo.state': done(() => ({ ...econ.home(), people: cast().map((c) => person(c.id)), online: !!econ.S.pricesOnline, sources: SOURCES })),
    'favo.statement': done((d) => ({ items: econ.statement({ month: d.month, cat: d.cat }) })),
    'favo.people': done(() => ({ people: cast().map((c) => ({ ...person(c.id), job: c.job })) })),
    // the quick send sheet on the Favo home: a Pix to a contact without the PIN step, with a receipt
    'favo.pix': done((d) => { const r = pix.pay({ to: charOf(d.to).id, amount: num(d.amount, 'amount'), note: d.note || '', noPin: true }); return { ...r.receipt, receipt: r.receipt }; }),
    'favo.pix.state': done(() => ({ ...pix.state(), people: cast().map((c) => person(c.id)) })),
    'favo.pix.keys.add': done((d) => pix.addKey(String(d.type || 'random'))),
    'favo.pix.keys.remove': done((d) => pix.removeKey(str(d.key, 'key'))),
    'favo.pix.review': done((d) => pix.review({ key: d.key, code: d.code, to: d.to, amount: d.amount })),
    'favo.pix.pay': done((d) => pix.pay({ key: d.key, code: d.code, to: d.to, amount: d.amount, pin: d.pin, note: d.note, purpose: d.purpose })),
    'favo.pix.pin': done((d) => pix.setPin(d.pin, d.old)),
    'favo.pix.night': done((d) => pix.setNightLimit(num(d.limit, 'limit'))),
    'favo.pix.schedule': done((d) => pix.schedule({ to: d.to, key: d.key, amount: num(d.amount, 'amount'), date: num(d.date, 'date'), note: d.note })),
    'favo.pix.schedule.cancel': done((d) => pix.cancelScheduled(str(d.id, 'id'))),
    // a charge also shows in the chat as the user's own card (their words and the code), then the answer
    'favo.pix.request': done((d) => commands['favo.pix.share']({ type: 'request', to: d.to, amount: d.amount, reason: d.reason, text: d.text })),
    'favo.pix.request.answer': done((d) => pix.answerRequest(str(d.id, 'id'), String(d.action || ''))),
    'favo.pix.ask.answer': done((d) => pix.answerAsk(str(d.id, 'id'), String(d.action || ''))),
    'favo.pix.dispute': done((d) => pix.dispute(str(d.receipt, 'receipt'), d.reason || 'scam')),
    'favo.pix.verify': done((d) => pix.verify(str(d.receipt, 'receipt'))),
    'favo.pix.history': done((d) => ({ ...pix.history(str(d.id, 'id')), person: person(d.id) })),
    'favo.pix.copy': done((d) => pix.copy(d.text)),
    'favo.pix.parse': done((d) => ({ found: findPix(d.text), code: parseCode(d.text) })),
    'favo.pix.card': done((d) => ({ receipt: d.receipt ? pix.receiptById(String(d.receipt)) : null, ask: d.ask ? pix.P().asks.find((a) => a.id === d.ask) || null : null, request: d.request ? pix.P().requests.find((q) => q.id === d.request) || null : null })),
    'favo.pix.share': done(async (d) => {
      const type = String(d.type || 'receipt');
      const card = { type, mine: true };
      let text = '';
      if (type === 'receipt') {
        const r = pix.receiptById(str(d.receipt, 'receipt'));
        if (!r) throw fail('not_found');
        card.receipt = r.id; card.snap = { amount: r.amount, from: r.from, to: r.to, fromName: r.fromName, toName: r.toName, at: r.at, status: r.status, scheduledFor: r.scheduledFor || null, e2e: r.e2e };
        text = shareLine('receipt', r);
      } else if (type === 'key') { card.key = pix.keyOf('me'); text = card.key; }
      else if (type === 'qr') { card.code = pix.myCode(); text = card.code; }
      else if (type === 'request') {
        if (d.group) { card.code = pix.myCode(num(d.amount, 'amount')); text = card.code; } else {
          const q = pix.request({ to: charOf(d.to).id, amount: num(d.amount, 'amount'), reason: d.reason || '', text: d.text || '' }).request;
          card.request = q.id; card.code = q.code; text = `${String(d.reason || '').slice(0, 400)}\n${q.code}`.trim();
          card.reason = String(d.reason || '').slice(0, 400);
          if (!social()?.dms?.send) return { request: q, card };
        }
      } else if (type === 'statement') { card.statement = (econ.S.statements.me || []).slice(-8).reverse().map((e) => ({ at: e.at, cat: e.cat, amount: e.amount, other: e.other || null })); text = shareLine('statement', {}); }
      else throw fail('bad_request');
      const so = social();
      if (d.group) {
        if (!so?.groups?.send) throw fail('not_found');
        await so.groups.send(String(d.group), { kind: 'text', text });
        return { ok: true, card };
      }
      const to = charOf(d.to).id;
      if (!so?.dms?.send) throw fail('not_found');
      const m = await so.dms.send(to, { text, kind: 'pix', meta: { pix: card }, quiet: true });
      if (type === 'request') return { ok: true, message: m, card, request: pix.P().requests.find((q) => q.id === card.request) };
      if (type !== 'request') {
        const kind = pix.reactTo(to, card);
        const r = card.receipt ? pix.receiptById(card.receipt) : null;
        if (kind) setTimeout(() => pixSay(to, kind, { date: r?.scheduledFor ? ddmm(r.scheduledFor) : '' }), 1500).unref?.();
      }
      return { ok: true, message: m, card };
    }),
    'favo.debt.view': done(() => ({ ...debt.view(), landlord: person(econ.S.debt?.landlord) })),
    'favo.debt.pay': done((d) => debt.payItem(str(d.id, 'id'), d.amount != null ? num(d.amount, 'amount') : null)),
    'favo.debt.negotiate': done((d) => debt.negotiate(str(d.id, 'id'))),
    'favo.debt.accept': done((d) => debt.accept(str(d.id, 'id'), { kind: d.kind === 'cash' ? 'cash' : 'plan', n: d.n })),
    'favo.debt.card': done((d) => debt.settleCard({ kind: d.kind === 'plan' ? 'plan' : 'cash', n: d.n })),
    'favo.debt.bankruptcy': done((d) => (d.confirm === true ? debt.bankruptcy() : debt.bankruptcyCheck())),
    'favo.debt.plan': done((d) => debt.setPlan(str(d.id, 'id'), d.on === true)),
    'favo.card.pay': done((d) => econ.payInvoice(num(d.amount, 'amount'))),
    'favo.card.raise': done((d) => econ.askRaise(num(d.amount, 'amount'))),
    'favo.card.billsOnCard': done((d) => econ.setBillsOnCard(d.on === true)),
    'favo.bills.pay': done(() => econ.payDebts()),
    'favo.savings.deposit': done((d) => ({ savings: econ.deposit(num(d.amount, 'amount')) })),
    'favo.savings.withdraw': done((d) => econ.withdraw(num(d.amount, 'amount'))),
    'favo.loan.quote': done((d) => econ.loanQuote(num(d.amount, 'amount'), num(d.months ?? 12, 'months'))),
    'favo.loan.take': done((d) => econ.borrow(num(d.amount, 'amount'), num(d.months ?? 12, 'months'))),
    'favo.loan.prepay': done((d) => econ.prepay(str(d.id, 'id'))),
    'favo.score': done(() => econ.scoreView()),
    'favo.sub': done((d) => econ.toggleSub(str(d.id, 'id'), d.on === true)),
    'favo.notes.read': done(() => { for (const n of econ.S.notes) n.read = true; return { ok: true }; }),
    'favo.dashboard': done(() => ({ ...econ.dashboard(), leaderboard: econ.leaderboard().slice(0, 20).map((r) => ({ ...r, who: r.id === ME ? null : person(r.id) })) })),
    'favo.calc': done((d) => {
      const salary = num(d.salary, 'salary');
      return { payslip: payslip({ salary, vtCost: Number(d.vt) || 0, dependants: Number(d.dependants) || 0 }), decimo: decimoTerceiro(salary, Number(d.months) || 12), ferias: ferias(salary), rescisao: rescisao({ salary, monthsWorked: Number(d.monthsWorked) || 24, daysInMonth: 0, kind: 'sem_justa_causa' }), pj: pjInvoice(salary), employerCost: employerCost(salary), sources: SOURCES };
    }),
    'broker.assets': done(() => econ.assets()),
    'broker.quote': done((d) => econ.quote(str(d.symbol, 'symbol'))),
    'broker.chart': done(async (d) => {
      const symbol = str(d.symbol, 'symbol');
      const h = await econ.history(symbol, d.range || '6m');
      const closes = h.points.map((p) => p.c);
      const a = closes.length >= 2 ? analyze(closes, lib) : null;
      return { symbol, quote: econ.quote(symbol), points: h.points, source: h.source, stale: h.stale, indicators: a, lib: lib.source };
    }),
    'broker.order': done((d) => econ.order({ side: d.side, symbol: str(d.symbol, 'symbol'), qty: num(d.qty, 'qty'), type: ['limit', 'stop'].includes(d.type) ? d.type : 'market', limit: d.limit, stop: d.stop })),
    'broker.cancel': done((d) => econ.cancelOrder(str(d.id, 'id'))),
    'broker.portfolio': done(() => econ.portfolio()),
    'broker.leaderboard': done(() => ({ rows: econ.leaderboard().map((r) => ({ ...r, who: r.id === ME ? null : person(r.id) })) })),
    'broker.refresh': done(async () => { const r = await econ.E.prices.refresh(econ.E.broker.assets().real.map((x) => x.symbol)); econ.E.broker.matchAll(); return r; }),
    'chirp.market.list': done(() => ({ ...econ.E.market.view(), sellers: Object.fromEntries(econ.S.market.listings.filter((l) => l.open && sheet(l.seller)).map((l) => [l.seller, person(l.seller)])) })),
    'chirp.market.offer': done((d) => econ.E.market.offer(str(d.id, 'id'), num(d.price, 'price'))),
    'chirp.market.inspect': done((d) => econ.E.market.inspect(str(d.id, 'id'))),
    'chirp.market.buy': done((d) => econ.E.market.buy(str(d.id, 'id'), { financing: d.financing === true, down: Number(d.down) || 0, months: Number(d.months) || 0, livesIn: d.livesIn === true })),
    'chirp.market.sell': done((d) => econ.E.market.sell(str(d.assetId, 'assetId'), Number(d.price) || asset(d.assetId)?.value)),
    'chirp.market.rent': done((d) => econ.E.market.rentOut(str(d.assetId, 'assetId'), Number(d.amount) || 0)),
    'chirp.market.insure': done((d) => econ.E.market.setInsured(str(d.assetId, 'assetId'), d.on === true)),
    'chirp.market.livesIn': done((d) => econ.E.market.setLivesIn(str(d.assetId, 'assetId'), d.on === true)),
    'company.list': done(() => ({ companies: econ.E.company.listAll().map((c) => ({ ...c, ownerPerson: c.owner === ME ? null : person(c.owner) })) })),
    'company.get': done((d) => {
      const c = econ.E.company.view(str(d.id, 'id'));
      return { ...c, employees: c.employees.map((e) => ({ ...e, person: person(e.id) })), asks: c.asks, poach: c.poach };
    }),
    'company.open': done((d) => econ.E.company.open(ME, { name: d.name, sector: d.sector, capital: num(d.capital, 'capital'), logo: d.logo })),
    'company.candidates': done((d) => ({ candidates: econ.E.company.candidates(str(d.id, 'id'), cast()).map((x) => ({ ...x, person: person(x.id) })) })),
    'company.interview': done(async (d) => {
      const co = econ.E.company.get(str(d.id, 'id'));
      const c = charOf(d.characterId);
      const q = String(d.question || '').slice(0, 400);
      const context = `You are in a job interview by chat at the user's company "${co.name}" (${co.sector}). The user (the one human, the boss) asks: "${q}". Answer in character in two or three sentences, honest about your skills, your job (${c.job}) and the salary you want (about F$ ${Math.round(econ.E.work.salaryHint(c))} a month, fictional money).`;
      let text = null;
      if (canModel() && !checkContent(q, { kind: 'text' }).blocked) { try { text = await chirp.say({ characterId: c.id, kind: 'dm', context, maxTokens: 120, toId: ME }); } catch { text = null; } }
      if (!text) text = dmLine('interview', { ask: Math.round(econ.E.work.salaryHint(c)) }, lang());
      return { answer: text, ask: econ.E.work.salaryHint(c), person: person(c.id) };
    }),
    'company.hire': done((d) => econ.E.company.hire(str(d.id, 'id'), charOf(d.characterId), { role: d.role, salary: num(d.salary, 'salary'), regime: d.regime })),
    'company.raise': done((d) => econ.E.company.raise(str(d.id, 'id'), str(d.employeeId, 'employeeId'), num(d.salary, 'salary'))),
    'company.denyRaise': done((d) => econ.E.company.denyRaise(str(d.id, 'id'), str(d.employeeId, 'employeeId'))),
    'company.fire': done((d) => econ.E.company.fire(str(d.id, 'id'), str(d.employeeId, 'employeeId'), { cause: d.cause === true })),
    'company.invest': done((d) => econ.E.company.raiseMoney(str(d.id, 'id'), { amount: num(d.amount, 'amount'), equity: num(d.equity, 'equity') }, cast())),
    'company.loan': done((d) => econ.E.company.loan(str(d.id, 'id'), num(d.amount, 'amount'), num(d.months ?? 24, 'months'))),
    'company.ipo': done((d) => econ.E.company.ipo(str(d.id, 'id'))),
    'company.sellQuote': done((d) => { const q = econ.E.company.sellQuote(str(d.id, 'id'), cast()); return { ...q, person: person(q.buyer) }; }),
    'company.sell': done((d) => econ.E.company.sell(str(d.id, 'id'))),
    'company.close': done((d) => econ.E.company.close(str(d.id, 'id'))),
    'job.list': done(() => ({ ...econ.E.work.view(), bosses: Object.fromEntries(econ.S.jobs.offers.filter((x) => sheet(x.owner)).map((x) => [x.owner, person(x.owner)])) })),
    'job.apply': done((d) => econ.E.work.apply(str(d.id, 'id'))),
    'job.sign': done((d) => econ.E.work.sign(str(d.contractId, 'contractId'), d.name)),
    'job.ferias': done((d) => econ.E.work.takeFerias(str(d.contractId, 'contractId'), { days: Number(d.days) || 30, sellDays: Number(d.sellDays) || 0 })),
    'job.end': done((d) => econ.E.work.end(str(d.contractId, 'contractId'), d.kind === 'acordo' ? 'acordo' : 'pedido')),
    'job.doc': done((d) => econ.E.work.doc(str(d.id, 'id'))),
    'job.service.list': done(() => { const l = econ.E.services.list(); return { ...l, clients: Object.fromEntries(l.deals.map((x) => [x.client, person(x.client)])) }; }),
    'job.service.offer': done((d) => econ.E.services.offer(d)),
    'job.service.close': done((d) => econ.E.services.closeOffer(str(d.id, 'id'))),
    'job.service.respond': done((d) => econ.E.services.respond(str(d.id, 'id'), { action: d.action, price: d.price })),
    'job.service.deliver': done((d) => econ.E.services.deliver(str(d.id, 'id'), { file: d.file && typeof d.file === 'object' ? d.file : null, note: d.note })),
    'job.service.refund': done((d) => econ.E.services.refund(str(d.id, 'id'), d.accept === true))
  };

  return {
    name: 'econ',
    economy: econ,
    commands(register) { for (const [name, fn] of Object.entries(commands)) register(name, fn); },
    /** Direct access for tests. */
    call(name, data) { const fn = commands[name]; if (!fn) throw fail('not_found', `Unknown command ${name}.`); return fn(data); },
    flush: () => chain,
    async tick(sim, at) {
      checkBlackout(Number(at) || nowFn());
      const r = await econ.tick(Number(at) || nowFn());
      if (econ.S.ready) pixDays(Number(at) || nowFn());
      save();
      return r;
    }
  };
}
