// The dark side of the Chirp network, as flavor and never as a tutorial: ego fights over (fictional) frameworks,
// people begging for Pix with sad stories (some true, some scams), course sellers, pump groups, shady offers,
// fake giveaways, phishing DMs, fake jobs, catfish profiles, and adult content sellers only when Adult mode is on.
// No real methods, numbers, links, marketplaces or people: offers say what they claim, never how anything works.
// Buying from a scammer loses fictional money and gets the Favo card blocked for a few days, then a scam
// awareness card explains the signs. Moderation is gameplay: "Denunciar" on posts and profiles, a team of
// moderator characters reviews, removes posts, suspends and bans; victims post; the feed debates.
import { ME, HOUR, DAY, fmoney, line, newId, clampAmount } from './kit.js';

/** Kinds of dark posts. scam: the money never comes back; illegal: buying is a crime in-world; adult: Adult mode only. */
export const DARK_KINDS = {
  ego: { by: 'people' },
  beg: { by: 'people', price: [20, 150] },
  course: { by: 'scam2', price: [297, 1997], scam: true },
  pump: { by: 'scam2', price: [200, 900], scam: true },
  cards: { by: 'scam3', price: [150, 600], scam: true, illegal: true },
  giveaway: { by: 'scam1', price: [29, 79], scam: true },
  fakejob: { by: 'scam1', price: [60, 180], scam: true },
  catfish: { by: 'catfish', price: [400, 1500], scam: true },
  fakeproduct: { by: 'scam3', price: [90, 400], scam: true },
  adult: { by: 'people', price: [19, 49], adult: true },
};

const T = {
  ego: {
    pt: ['Quem ainda usa Vortex.js em 2026 nao merece emprego. Pronto, falei.', 'Ruststack e para quem quer parecer inteligente no LinkedIn. Eu entrego mais com PHP de padaria.', 'Thread: por que o framework de voces e lixo (1/9)', 'Me bloqueou porque eu disse que Pulsar e lento. Maturidade zero nessa bolha.'],
    en: ['Anyone still using Vortex.js in 2026 does not deserve a job. There, I said it.', 'Ruststack is for people who want to look smart online. I ship more with plain old scripts.', 'Thread: why your framework is garbage (1/9)', 'Got blocked for saying Pulsar is slow. Zero maturity in this bubble.'],
  },
  beg: {
    pt: ['Gente, to com o aluguel atrasado e a geladeira vazia. Qualquer Pix ajuda, de coracao.', 'Minha gata precisa de cirurgia e eu nao tenho como pagar. Se puderem ajudar com um Pix, eu agradeco muito.', 'Fui demitido ontem. Nao queria pedir, mas preciso de ajuda ate o seguro sair.'],
    en: ['Folks, rent is late and the fridge is empty. Any Pix helps, truly.', 'My cat needs surgery and I cannot pay for it. If you can help with a Pix, I would be so grateful.', 'Got fired yesterday. I hate asking, but I need help until the benefit comes in.'],
  },
  course: {
    pt: ['Eu sai do zero e hoje faturo seis digitos. Meu metodo esta na Turma Lucro Infinito. Ultimas vagas, {price}.', 'Voce ainda trabalha para os outros? Meu curso muda isso em 7 dias. So hoje por {price}.'],
    en: ['I went from zero to six figures. My method is in the Infinite Profit Class. Last seats, {price}.', 'Still working for someone else? My course fixes that in 7 days. Today only, {price}.'],
  },
  pump: {
    pt: ['Grupo VIP de sinais: a moeda $LUAR vai subir 900% essa semana. Entrada no grupo {price}. Quem entrar agora fica rico.', 'Sinal confirmado! Comprem $LUAR antes que a midia descubra. Acesso ao grupo fechado: {price}.'],
    en: ['VIP signals group: the $LUAR coin will go up 900% this week. Group entry {price}. Get in now, get rich.', 'Signal confirmed! Buy $LUAR before the press finds out. Closed group access: {price}.'],
  },
  cards: {
    pt: ['vendo cartao clonado, limite alto, chama no privado. {price}', 'Kit "cartao premiado" com limite liberado. Discricao total. {price}'],
    en: ['selling cloned cards, high limit, DM me. {price}', '"Lucky card" kit with an unlocked limit. Total discretion. {price}'],
  },
  giveaway: {
    pt: ['SORTEIO! Um celular top de linha para quem seguir e pagar so o frete de {price}. Resultado hoje!', 'Voce foi sorteado! Para liberar o premio pague a taxa de {price}.'],
    en: ['GIVEAWAY! A flagship phone for whoever follows and pays only {price} shipping. Results today!', 'You won! To release the prize, pay the {price} fee.'],
  },
  fakejob: {
    pt: ['Vaga home office, F$ 8 mil por semana, sem experiencia. So pagar o cadastro de {price}.', 'Contratando digitadores! Ganhos altos. Taxa do kit de trabalho: {price}.'],
    en: ['Remote job, F$ 8k a week, no experience. Just pay the {price} signup.', 'Hiring typists! High earnings. Work kit fee: {price}.'],
  },
  catfish: {
    pt: ['Pensando em visitar alguem especial no Chirp... so falta a passagem. Quem me ajuda com {price}?', 'Presa no aeroporto, cartao bloqueado. Preciso de {price} para voltar, prometo devolver.'],
    en: ['Thinking of visiting someone special on Chirp... I only need the ticket. Who helps with {price}?', 'Stuck at the airport, card blocked. I need {price} to get home, I promise to pay back.'],
  },
  fakeproduct: {
    pt: ['Fone original lacrado por {price}! Ultimas unidades.', 'Perfume importado original, so hoje {price}. Nota fiscal? Confia.'],
    en: ['Sealed original headphones for {price}! Last units.', 'Imported original perfume, today only {price}. Receipt? Trust me.'],
  },
  adult: {
    pt: ['Conteudo exclusivo para maiores no meu perfil fechado. Assinatura {price} por mes.', 'Abri meu perfil fechado (so adultos). Quem assinar ganha um bom dia especial. {price}'],
    en: ['Exclusive adults only content on my private profile. Subscription {price} a month.', 'My private profile is open (adults only). Subscribers get a special good morning. {price}'],
  },
  phishingDm: {
    pt: ['Ola, aqui e do suporte Favo. Detectamos acesso estranho na sua conta. Para nao bloquear, confirme seus dados e pague a taxa de seguranca de {price}.', 'Sua conta Chirp sera excluida em 24h. Evite isso pagando a verificacao de {price}.'],
    en: ['Hello, Favo support here. We saw a strange login on your account. To avoid a block, confirm your data and pay the {price} security fee.', 'Your Chirp account will be deleted in 24h. Avoid it by paying the {price} verification.'],
  },
  victim: {
    pt: ['Cai num golpe de {kind}. Perdi {price}. Que vergonha, mas aviso para ninguem cair.', 'Paguei {price} e a pessoa sumiu. Denunciem esse perfil, por favor.'],
    en: ['I fell for a {kind} scam. Lost {price}. Embarrassing, but warning everyone.', 'Paid {price} and they vanished. Please report that profile.'],
  },
  modRemoved: {
    pt: ['Removemos uma publicacao de @{handle} por golpe. Obrigado a quem denunciou.', 'Conta @{handle} suspensa por {days} dias. Golpe nao passa.', 'Conta @{handle} banida. Reincidencia em fraude.'],
    en: ['We removed a post by @{handle} for fraud. Thanks to whoever reported it.', 'Account @{handle} suspended for {days} days. Scams do not pass.', 'Account @{handle} banned. Repeated fraud.'],
  },
  debate: {
    pt: ['Banir e pouco. Tinha que ir preso.', 'Censura! Hoje e ele, amanha e voce.', 'A moderacao demorou tres dias. Quantos cairam nesse meio tempo?', 'Gente, golpe e golpe, nao e liberdade de expressao.'],
    en: ['A ban is not enough. Should be jailed.', 'Censorship! Today it is them, tomorrow you.', 'Moderation took three days. How many fell for it meanwhile?', 'A scam is a scam, not free speech.'],
  },
  modRejected: {
    pt: ['Analisamos sua denuncia contra @{handle} e nao encontramos violacao.'],
    en: ['We reviewed your report about @{handle} and found no violation.'],
  },
};

/** Signs of each scam, for the awareness card (keys in the society i18n part: society.aware.<kind>.*). */
export const AWARE = ['course', 'pump', 'cards', 'giveaway', 'fakejob', 'catfish', 'fakeproduct', 'phishing'];

/**
 * @param {ReturnType<import('./kit.js').createKit>} k
 * @param {{ adultActive: () => boolean, crime: (c: object) => void }} hooks
 */
export function createDark(k, hooks) {
  const { chirp, S } = k;
  S.dark ||= { reports: [], strikes: {}, suspended: {}, banned: [], awareness: [], scammed: [], offers: {} };
  const D = S.dark;

  const priceFor = (kind) => { const p = DARK_KINDS[kind]?.price; return p ? Math.round(p[0] + k.r() * (p[1] - p[0])) : 0; };
  const authorFor = (kind) => {
    const by = DARK_KINDS[kind]?.by || 'people';
    if (by === 'people') return k.pick(k.people())?.id || null;
    return k.role(by);
  };
  const restricted = (id) => D.banned.includes(id) || (D.suspended[id] && D.suspended[id] > k.now());

  /** A dark post now (kind chosen at random when not given). Returns the post or null. */
  async function make(kind) {
    const adult = hooks.adultActive();
    const kinds = Object.keys(DARK_KINDS).filter((x) => adult || !DARK_KINDS[x].adult);
    kind = kind && kinds.includes(kind) ? kind : k.pick(kinds);
    const authorId = authorFor(kind);
    if (!authorId || restricted(authorId)) return null;
    const price = priceFor(kind);
    const def = DARK_KINDS[kind];
    // a sad story may be true or a scam: the post does not say which
    const scam = kind === 'beg' ? k.chance(0.45) : !!def.scam;
    const text = line(chirp, T[kind], k.r, { price: fmoney(price) });
    const p = await k.post(authorId, text, { area: 'dark', society: { kind, price, offer: price > 0 } });
    if (p) { D.offers[p.id] = { kind, price, scam, illegal: !!def.illegal, adult: !!def.adult, by: authorId, at: k.now() }; trimOffers(); k.save(); }
    return p;
  }
  function trimOffers() {
    const keys = Object.keys(D.offers);
    if (keys.length > 300) for (const id of keys.slice(0, keys.length - 300)) delete D.offers[id];
  }

  /** A phishing message to the user: a notification and an offer in the Dark side screen. */
  async function phish() {
    const by = k.role('scam1') || k.role('scam3');
    if (!by || restricted(by)) return null;
    const price = 50 + Math.round(k.r() * 150);
    const text = line(chirp, T.phishingDm, k.r, { price: fmoney(price) });
    const id = newId('ph');
    D.offers[id] = { kind: 'phishing', price, scam: true, by, at: k.now(), dm: true, text };
    k.notify({ from: by, text: text.slice(0, 140), society: { kind: 'phishing', offerId: id } });
    k.save();
    return { id, text, price, by };
  }

  /**
   * The user pays an offer (post id or phishing id). Scams lose the money and block the card for 3 sim days,
   * then show the awareness card; illegal offers bought knowingly become a case; true begs make a friend.
   */
  function buy(offerId) {
    const o = D.offers[offerId];
    if (!o) throw k.fail('not_found', 'society.err.offer');
    if (o.adult && !hooks.adultActive()) throw k.fail('forbidden', 'society.err.adult');
    if (restricted(o.by) && !o.dm) throw k.fail('gone', 'society.err.gone');
    const bal = k.balance();
    if (Number.isFinite(bal) && bal < o.price) throw k.fail('no_funds', 'society.err.funds');
    const paid = k.charge(o.price, o.scam ? 'scam' : 'pix_out', { note: o.kind, other: o.by });
    const out = { kind: o.kind, paid, scam: o.scam, awareness: null, caseId: null };
    if (o.scam) {
      k.blockCard(k.now() + 3 * DAY);
      k.score(-30, 'scam');
      D.scammed.push({ at: k.now(), kind: o.kind, amount: paid, by: o.by });
      if (D.scammed.length > 50) D.scammed.shift();
      const aw = o.kind === 'beg' ? 'beg' : o.kind;
      if (!D.awareness.includes(aw)) D.awareness.push(aw);
      out.awareness = aw;
      k.live('chirp.event', { kind: 'society.scammed', scam: o.kind, amount: paid });
      k.notify({ from: k.role('mod') || o.by, society: { kind: 'awareness', scam: aw }, text: '' });
    } else if (o.kind === 'beg') {
      k.chirp.affection?.bump?.(o.by, ME, { affection: 12, trust: 8 }, 'helped me with a Pix');
    }
    if (o.illegal) out.caseId = hooks.crime({ kind: 'receiving', by: ME, victim: null, amount: o.price, evidence: [{ kind: 'post', ref: offerId }], chance: 0.6 });
    delete D.offers[offerId];
    k.save();
    return out;
  }

  /** "Denunciar": a post or a profile. The team reviews it later in sim time. */
  function report({ postId = null, profileId = null, reason = 'scam' } = {}) {
    const target = postId ? chirp.getPost?.(postId) : null;
    if (postId && !target) throw k.fail('not_found', 'society.err.post');
    const who = target ? target.authorId : profileId;
    if (!who || who === ME) throw k.fail('bad_request', 'society.err.self');
    if (D.reports.some((x) => x.status === 'open' && x.postId === postId && x.who === who)) return { already: true };
    const r = { id: newId('rep'), postId, who, reason: String(reason).slice(0, 40), status: 'open', at: k.now(), reviewAt: k.now() + (1 + k.r() * 5) * HOUR, by: ME };
    D.reports.push(r);
    if (D.reports.length > 200) D.reports.splice(0, D.reports.length - 200);
    k.save();
    return r;
  }

  /** Was the reported thing really bad? Dark offers marked scam, or many offers from the same account. */
  function founded(r) {
    const offer = r.postId ? D.offers[r.postId] : null;
    const post = r.postId ? chirp.getPost?.(r.postId) : null;
    const meta = post?.meta?.society;
    if (offer) return offer.scam || offer.illegal;
    if (meta?.area === 'dark' && DARK_KINDS[meta.kind]?.scam) return true;
    if (!r.postId) return Object.values(D.offers).some((o) => o.by === r.who && (o.scam || o.illegal)) || /^scam|catfish/.test(k.roleOf(r.who) || '');
    return false;
  }

  /** The team reviews what is due: remove, suspend, ban, or reject; then the feed debates. */
  async function review(at = k.now()) {
    const due = D.reports.filter((x) => x.status === 'open' && x.reviewAt <= at);
    const out = [];
    for (const r of due.slice(0, 3)) {
      const mod = k.chance(0.5) ? k.role('mod') : (k.role('mod2') || k.role('mod'));
      if (!founded(r)) {
        r.status = 'rejected';
        if (r.by === ME) {
          k.notify({ from: mod, society: { kind: 'report', status: 'rejected', reportId: r.id }, text: line(chirp, T.modRejected, k.r, { handle: k.handle(r.who) }) });
          chirp.affection?.bump?.(r.who, ME, { irritation: 8, trust: -5 }, 'reported me for nothing');
        }
        out.push(r);
        continue;
      }
      const strikes = (D.strikes[r.who] = (D.strikes[r.who] || 0) + 1);
      let action = 'removed';
      if (r.postId) {
        try { chirp.patchPost?.(r.postId, { deleted: true, text: '', media: null, meta: { ...(chirp.getPost(r.postId)?.meta || {}), removedBy: 'mod' } }); } catch { /* gone */ }
        delete D.offers[r.postId];
      }
      if (strikes >= 3) { action = 'banned'; if (!D.banned.includes(r.who)) D.banned.push(r.who); }
      else if (strikes === 2 || !r.postId) { action = 'suspended'; D.suspended[r.who] = at + 3 * DAY; }
      // a suspended or banned account leaves the cast (the simulation stops writing for it) until it comes back
      if (action !== 'removed') { try { chirp.characters?.remove?.(r.who); } catch { /* gone */ } }
      r.status = action;
      const which = action === 'removed' ? 0 : action === 'suspended' ? 1 : 2;
      const list = T.modRemoved[k.chirp.settings?.lang?.startsWith?.('pt') ? 'pt' : 'en'];
      const notice = await k.post(mod, list[which].replace('{handle}', k.handle(r.who)).replace('{days}', '3'), { area: 'dark', society: { kind: 'moderation', action, who: r.who } });
      if (r.by === ME) {
        k.notify({ from: mod, society: { kind: 'report', status: action, reportId: r.id }, text: notice?.text || '' });
        k.reputation(ME, 1, 'reported a scam');
      }
      // the feed debates the decision
      if (notice?.id) for (const c of k.people().sort(() => k.r() - 0.5).slice(0, 2)) await k.post(c.id, line(chirp, T.debate, k.r), { replyTo: notice.id, area: 'dark', society: { kind: 'debate' } });
      out.push(r);
    }
    if (out.length) k.save();
    return out;
  }

  /** Someone in the world falls for a scam and posts about it. */
  async function victim() {
    const v = k.pick(k.people());
    const kinds = Object.keys(DARK_KINDS).filter((x) => DARK_KINDS[x].scam);
    const kind = k.pick(kinds);
    if (!v || !kind) return null;
    const price = priceFor(kind);
    return k.post(v.id, line(chirp, T.victim, k.r, { kind, price: fmoney(price) }), { area: 'dark', society: { kind: 'victim', scam: kind } });
  }

  return {
    make, phish, buy, report, review, victim, restricted, founded,
    /** What the Dark side screen shows: open offers, the user's reports, what happened to them. */
    state() {
      const offers = Object.entries(D.offers).filter(([, o]) => !o.adult || hooks.adultActive()).slice(-40).reverse()
        .map(([id, o]) => ({ id, ...o, byName: k.name(o.by), post: o.dm ? null : chirp.getPost?.(id) || null })).filter((o) => o.dm || (o.post && !o.post.deleted));
      return {
        offers, reports: D.reports.filter((r) => r.by === ME).slice(-30).reverse().map((r) => ({ ...r, handle: k.handle(r.who), name: k.name(r.who) })),
        scammed: D.scammed.slice(-20).reverse(), awareness: D.awareness, banned: D.banned.map((id) => ({ id, handle: k.handle(id) })),
        suspended: Object.entries(D.suspended).filter(([, u]) => u > k.now()).map(([id, until]) => ({ id, handle: k.handle(id), until })),
        cardBlockedUntil: S.cardBlockUntil || 0,
      };
    },
    /** One step in the background: dark posts now and then, a phishing DM rarely, reviews, victims. */
    async tick(at, rates) {
      const out = {};
      if (k.chance(rates.dark)) out.post = await make();
      if (k.chance(rates.phish)) out.phish = await phish();
      if (k.chance(rates.victim)) out.victim = await victim();
      out.reviewed = await review(at);
      for (const [id, until] of Object.entries(D.suspended)) {
        if (until > at) continue;
        delete D.suspended[id];
        if (!D.banned.includes(id)) { try { chirp.characters?.update?.(id, { removed: false }); } catch { /* gone */ } }
      }
      if (k.unblockCardIfDue()) out.unblocked = true;
      return out;
    },
    price: priceFor,
    clampAmount,
  };
}
