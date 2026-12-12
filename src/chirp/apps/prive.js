// Prive: the creator subscription app of the Chirp world (an original fictional brand). Creators are characters
// (and the user, when they open a page) with a monthly price in fictional F$ paid through the Favo bank:
// subscribe, cancel, tip, pay per view posts and DMs. Creators post exclusive photos, videos and notes (pictures
// through the image engine when it is installed, placeholders otherwise), run promos with discount codes, thank
// top fans, block rude fans and talk about their earnings on Chirp. Promotion by characters: "link na bio",
// teasers, stories with swipe up and DMs that carry only the internal link hivedesk://prive/<id>, which opens the
// creator inside the app (never a real URL). Spam bots show up and can be reported.
// Adult pages exist only while Adult mode is on (chirp-social: on, 18+ confirmed, unlocked); with it off they are
// never listed, linked, teased or sent, and their old chirps are taken down. The art, music and tutorial side
// works without it. All characters are adults (the core refuses ages under 21).
import { ME, DAY, round2, clamp, fail, newId, pick, fill, hash } from './util.js';

export const FEE = 0.2;
export const NICHES = ['art', 'music', 'tutorial', 'fitness', 'cooking', 'photo', 'adult'];
const NICHE_OF = [[/art|design|illustr|paint|tattoo/i, 'art'], [/music|dj|sing|band|produc/i, 'music'], [/teach|prof|engineer|dev|code|program|tutor/i, 'tutorial'], [/gym|coach|trainer|fitness|athlet/i, 'fitness'], [/chef|cook|baker|confeit/i, 'cooking'], [/photo|model|influenc/i, 'photo']];
const PRICE = { art: 19.9, music: 14.9, tutorial: 29.9, fitness: 24.9, cooking: 12.9, photo: 22.9, adult: 34.9 };

export const LINK = (id) => `hivedesk://prive/${id}`;
export const LINK_RE = /hivedesk:\/\/prive\/([a-z0-9_]{2,40})/i;

const T = {
  pt: {
    bio: ['link na bio, conteudo exclusivo no Prive: {link}', 'tudo que nao cabe aqui ta no meu Prive {link}'],
    teaser: ['saiu coisa nova no Prive, so pra quem assina {link}', 'bastidor completo do {topic} no Prive {link}'],
    story: ['story: arrasta pra cima e vem pro Prive {link}'],
    code: ['cupom {code}: {pct}% off no primeiro mes do meu Prive {link}'],
    collab: ['collab com @{other} no Prive essa semana {link}'],
    thanks: ['obrigada demais @{fan}, top fa do mes no Prive', 'agradecimento especial pro @{fan} que apoia desde o comeco'],
    earn: ['fechei o mes com F$ {amount} no Prive, nada mal pra quem comecou sem nada', 'Prive pagou F$ {amount} esse mes. o boleto agradece'],
    block: ['bloqueei um assinante grosseiro hoje. pagar nao da direito de ofender'],
    dm: ['oi! vi que voce curte {topic}. meu Prive ta com conteudo novo: {link}', 'te mandei acesso com desconto, usa o cupom {code}: {link}'],
    reply: ['valeu demais pelo apoio! tem mais coisa vindo essa semana', 'que bom que curtiu, me fala o que quer ver no proximo', 'obrigada! responder aqui e o melhor do meu dia'],
    tipThanks: ['caiu a gorjeta de F$ {amount}! obrigada de verdade'],
    post: { art: ['processo completo da ilustracao nova', 'arquivo em alta do desenho da semana'], music: ['demo inedita, so aqui', 'versao acustica que nao vai pras plataformas'], tutorial: ['aula passo a passo do projeto de hoje', 'planilha e anotacoes da aula'], fitness: ['treino completo de 30 minutos', 'plano da semana com cardapio'], cooking: ['receita da casa com medidas exatas', 'video da massa do zero'], photo: ['ensaio completo da praia', 'making of da sessao de ontem'], adult: ['ensaio sensual novo, so pra maiores', 'sessao intimista de hoje a noite'] },
    bot: ['ganhe F$ 5000 por dia trabalhando de casa, chama no privado', 'perfil verificado gratis, clica aqui', 'quer seguidores? pacote 10 mil por F$ 9,90']
  },
  en: {
    bio: ['link in bio, exclusive stuff on Prive: {link}', 'everything that does not fit here is on my Prive {link}'],
    teaser: ['new drop on Prive, subscribers only {link}', 'full behind the scenes of {topic} on Prive {link}'],
    story: ['story: swipe up and come to Prive {link}'],
    code: ['code {code}: {pct}% off the first month of my Prive {link}'],
    collab: ['collab with @{other} on Prive this week {link}'],
    thanks: ['huge thanks @{fan}, top fan of the month on Prive', 'special shout out to @{fan} who has backed me from day one'],
    earn: ['closed the month at F$ {amount} on Prive, not bad for starting from zero', 'Prive paid F$ {amount} this month. the bills say thanks'],
    block: ['blocked a rude subscriber today. paying does not buy the right to insult'],
    dm: ['hey! saw you like {topic}. my Prive has new stuff: {link}', 'sent you a discount, use code {code}: {link}'],
    reply: ['thank you so much for the support! more coming this week', 'glad you liked it, tell me what you want to see next', 'thanks! answering here is the best part of my day'],
    tipThanks: ['got your F$ {amount} tip! truly, thank you'],
    post: { art: ['full process of the new illustration', 'high res file of the drawing of the week'], music: ['unreleased demo, only here', 'acoustic version that will not hit the stores'], tutorial: ['step by step lesson of today\'s project', 'sheet and notes of the lesson'], fitness: ['full 30 minute workout', 'plan of the week with a menu'], cooking: ['house recipe with exact measures', 'pasta from scratch video'], photo: ['full beach shoot', 'making of yesterday\'s session'], adult: ['new sensual shoot, adults only', 'intimate session from tonight'] },
    bot: ['earn F$ 5000 a day from home, DM me', 'free verified badge, click here', 'want followers? 10k pack for F$ 9.90']
  }
};
const BOT_NAMES = ['promo_rapida_4421', 'ganhos.faceis', 'seguidores_ja', 'verificado.oficial.x', 'renda_extra_007'];

export function createPrive(ctx) {
  const { S, now, rnd } = ctx;
  const tx = () => (ctx.pt() ? T.pt : T.en);
  const P = (S.prive ||= { creators: [], posts: [], subs: {}, dms: {}, promos: [], bots: [], fans: {}, earnings: {}, last: 0, seeded: false });

  /* ---------- seeding: a handful of characters open a page ---------- */
  function seed() {
    if (P.seeded && P.creators.length) return;
    const cast = ctx.cast();
    if (!cast.length) return;
    const pickN = cast.slice().sort((a, b) => hash(`pv${a.id}`) - hash(`pv${b.id}`)).slice(0, Math.min(7, cast.length));
    pickN.forEach((c, i) => {
      const niche = i >= pickN.length - 2 && pickN.length >= 5 ? 'adult' : (NICHE_OF.find(([re]) => re.test(`${c.job} ${c.bio}`))?.[1] || NICHES[i % 6]);
      addCreator(c.id, { niche });
    });
    P.seeded = true;
    ctx.save();
  }
  function addCreator(id, { niche = 'art', price, bio = '' } = {}) {
    let cr = P.creators.find((x) => x.id === id);
    if (cr) return cr;
    cr = { id, niche, adult: niche === 'adult', price: round2(price ?? PRICE[niche] ?? 19.9), bio: String(bio).slice(0, 300), subs: [], blocked: [], since: now(), code: null, posts: 0 };
    P.creators.push(cr);
    return cr;
  }
  /** A chirp about Prive; adult ones are remembered so they come down when Adult mode goes off. */
  const cpost = (id, text, meta = {}) => {
    const p = ctx.post(id, text, meta);
    if (p && meta.adult) { (P.adultPosts ||= []).push({ postId: p.id, authorId: id }); if (P.adultPosts.length > 300) P.adultPosts.shift(); }
    return p;
  };
  const creator = (id) => P.creators.find((x) => x.id === id) || null;
  /** Adult pages are invisible while Adult mode is off. */
  const visible = (cr) => !!cr && (!cr.adult || ctx.adult());
  const must = (id) => { const cr = creator(String(id || '')); if (!cr || !visible(cr)) throw fail('not_found', 'No such Prive page.'); return cr; };
  const nameOf = (id) => (id === ME ? ctx.chirp.me?.()?.name || 'me' : ctx.sheet(id)?.name || id);
  const handleOf = (id) => (id === ME ? ctx.chirp.me?.()?.handle || 'me' : ctx.sheet(id)?.handle || id);

  /* ---------- views ---------- */
  const subscribed = (who, cr) => cr.subs.some((s) => s.id === who);
  const postView = (p, who = ME) => {
    const cr = creator(p.creatorId);
    const open = p.creatorId === who || (subscribed(who, cr) && (!p.ppv || p.unlocked.includes(who)));
    return { id: p.id, creatorId: p.creatorId, kind: p.kind, at: p.at, ppv: p.ppv, adult: p.adult, likes: p.likes, sales: p.unlocked.length, locked: !open, caption: open || !p.adult ? p.caption : '', imageId: open ? p.imageId || null : null, pending: !!p.pending, seed: p.seed };
  };
  const creatorView = (cr) => ({
    id: cr.id, name: nameOf(cr.id), handle: handleOf(cr.id), niche: cr.niche, adult: cr.adult, price: cr.price, bio: cr.bio, subs: cr.subs.length, posts: P.posts.filter((p) => p.creatorId === cr.id).length,
    subscribed: subscribed(ME, cr), sub: P.subs[cr.id] || null, link: LINK(cr.id), code: cr.code && cr.code.until > now() ? { code: cr.code.code, pct: cr.code.pct } : null, blocked: cr.blocked.includes(ME), mine: cr.id === ME, avatarImageId: ctx.sheet(cr.id)?.avatarImageId || null
  });

  function state() {
    seed();
    const list = P.creators.filter((c) => c.id !== ME && visible(c)).map(creatorView);
    const mine = creator(ME);
    return {
      adult: ctx.adult(), balance: ctx.balance(ME), fee: FEE,
      creators: list, subs: list.filter((c) => c.subscribed),
      promos: P.promos.filter((x) => !x.adult || ctx.adult()).slice(-30).reverse(),
      bots: P.bots.filter((b) => !b.reported).slice(-10).reverse(),
      me: mine ? { ...creatorView(mine), earnings: P.earnings[ME] || 0, fans: topFans(ME, 5), posts: P.posts.filter((p) => p.creatorId === ME).slice(-30).reverse().map((p) => postView(p)) } : null,
      niches: NICHES.filter((n) => n !== 'adult' || ctx.adult())
    };
  }
  function page({ id }) {
    const cr = must(id);
    const posts = P.posts.filter((p) => p.creatorId === cr.id && (!p.adult || ctx.adult())).slice(-40).reverse().map((p) => postView(p));
    return { creator: creatorView(cr), posts, dms: (P.dms[cr.id] || []).slice(-60), fans: topFans(cr.id, 3) };
  }
  const topFans = (id, n) => Object.entries(P.fans[id] || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([fid, spent]) => ({ id: fid, name: nameOf(fid), handle: handleOf(fid), spent: round2(spent) }));
  const addFan = (cid, fid, amount) => { const f = (P.fans[cid] ||= {}); f[fid] = round2((f[fid] || 0) + amount); P.earnings[cid] = round2((P.earnings[cid] || 0) + amount * (1 - FEE)); };

  /** Pays a creator: the fan pays the full price, the platform keeps its fee from the creator. */
  function charge(fan, cr, amount, cat) {
    const r = ctx.pay(fan, cr.id, amount, cat, { app: 'prive', creator: cr.id });
    ctx.adjust(cr.id, -round2(amount * FEE), 'prive_fee', { app: 'prive' });
    addFan(cr.id, fan, amount);
    return r;
  }

  /* ---------- the user as a fan ---------- */
  function subscribe({ id, code }) {
    const cr = must(id);
    if (cr.id === ME) throw fail('bad_request', 'That is your own page.');
    if (cr.blocked.includes(ME)) throw fail('blocked', 'This creator blocked you.');
    if (subscribed(ME, cr)) return page({ id });
    let price = cr.price;
    if (code && cr.code && cr.code.until > now() && String(code).trim().toUpperCase() === cr.code.code) price = round2(price * (1 - cr.code.pct / 100));
    charge(ME, cr, price, 'prive_sub');
    cr.subs.push({ id: ME, since: now() });
    P.subs[cr.id] = { since: now(), renewAt: now() + 30 * DAY, price: cr.price, paid: price };
    try { ctx.chirp.affection?.bump?.(cr.id, ME, 3, 'prive: subscribed'); } catch { /* fine */ }
    dmFrom(cr, fill(pick(tx().reply, rnd), {}));
    ctx.save();
    return page({ id });
  }
  function cancel({ id }) {
    const cr = must(id);
    cr.subs = cr.subs.filter((s) => s.id !== ME);
    delete P.subs[cr.id];
    ctx.save();
    return page({ id });
  }
  function tip({ id, amount }) {
    const cr = must(id);
    const a = round2(clamp(Number(amount) || 0, 1, 5000));
    charge(ME, cr, a, 'prive_tip');
    try { ctx.chirp.affection?.bump?.(cr.id, ME, Math.min(6, 1 + a / 50), 'prive: tip'); } catch { /* fine */ }
    dmFrom(cr, fill(pick(tx().tipThanks, rnd), { amount: a.toFixed(2) }));
    ctx.save();
    return page({ id });
  }
  function unlock({ postId }) {
    const p = P.posts.find((x) => x.id === postId);
    if (!p) throw fail('not_found', 'No such post.');
    const cr = must(p.creatorId);
    if (!subscribed(ME, cr)) throw fail('subscribe_first', 'Subscribe first.');
    if (p.ppv && !p.unlocked.includes(ME)) { charge(ME, cr, p.ppv, 'prive_ppv'); p.unlocked.push(ME); }
    ctx.save();
    return postView(p);
  }
  function like({ postId }) {
    const p = P.posts.find((x) => x.id === postId);
    if (!p) throw fail('not_found', 'No such post.');
    p.likes++;
    return postView(p);
  }
  const dmFrom = (cr, text, extra = {}) => {
    const list = (P.dms[cr.id] ||= []);
    const m = { id: newId('pm'), from: cr.id, text, at: now(), ...extra };
    list.push(m);
    if (list.length > 80) list.splice(0, list.length - 80);
    ctx.live('apps.prive', { dm: cr.id, message: m });
    return m;
  };
  async function dm({ id, text }) {
    const cr = must(id);
    if (cr.blocked.includes(ME)) throw fail('blocked', 'This creator blocked you.');
    const body = String(text || '').trim().slice(0, 600);
    if (!body) throw fail('bad_request', 'Write something.');
    const list = (P.dms[cr.id] ||= []);
    list.push({ id: newId('pm'), from: ME, text: body, at: now() });
    const rude = /idiot|burr|feia|feio|lixo|ugly|stupid|trash|vagabund/i.test(body);
    if (rude && cr.id !== ME) {
      cr.blocked.push(ME);
      cr.subs = cr.subs.filter((s) => s.id !== ME);
      delete P.subs[cr.id];
      cpost(cr.id, pick(tx().block, rnd), { prive: cr.id, adult: cr.adult });
      ctx.save();
      return { blocked: true, ...page({ id }) };
    }
    const c = ctx.sheet(cr.id);
    const reply = await ctx.say(c, `You run a page on Prive, a fictional subscription app in the Chirp world, about ${cr.niche}. A ${subscribed(ME, cr) ? 'subscriber' : 'visitor'} sent you a DM: "${body}". Answer warmly in one or two short sentences, in character.${cr.adult ? ' Keep it flirty but not explicit.' : ''}`, pick(tx().reply, rnd));
    dmFrom(cr, reply);
    ctx.save();
    return page({ id });
  }

  /* ---------- the user as a creator ---------- */
  function become({ niche = 'art', price = 19.9, bio = '' }) {
    if (niche === 'adult' && !ctx.adult()) throw fail('adult_off', 'Adult mode is off.');
    const n = NICHES.includes(niche) ? niche : 'art';
    const cr = addCreator(ME, { niche: n, price: clamp(Number(price) || 19.9, 1, 999), bio });
    cr.niche = n; cr.adult = n === 'adult'; cr.price = round2(clamp(Number(price) || cr.price, 1, 999)); cr.bio = String(bio || cr.bio).slice(0, 300);
    ctx.save();
    return state();
  }
  function publish({ caption, ppv = 0, imageId = null, kind = 'photo', adult = false }) {
    const cr = creator(ME);
    if (!cr) throw fail('not_creator', 'Open your Prive page first.');
    if (adult && !ctx.adult()) throw fail('adult_off', 'Adult mode is off.');
    const text = String(caption || '').trim().slice(0, 400);
    const p = { id: newId('pp'), creatorId: ME, kind: ['photo', 'video', 'text'].includes(kind) ? kind : 'photo', caption: text, ppv: round2(clamp(Number(ppv) || 0, 0, 999)), adult: !!(adult || cr.adult), imageId: imageId ? String(imageId) : null, at: now(), unlocked: [], likes: 0, seed: hash(text) % 997 };
    P.posts.push(p);
    cr.posts++;
    ctx.save();
    return postView(p);
  }
  function promo({ kind = 'bio', text = '', pct = 20 }) {
    const cr = creator(ME);
    if (!cr) throw fail('not_creator', 'Open your Prive page first.');
    if (kind === 'code') cr.code = { code: `${String(handleOf(ME)).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'FA'}${Math.round(clamp(pct, 5, 80))}`, pct: Math.round(clamp(pct, 5, 80)), until: now() + 7 * DAY };
    const line = String(text || '').trim() || fill(pick(tx()[kind] || tx().bio, rnd), { link: LINK(ME), code: cr.code?.code || '', pct: cr.code?.pct || '', topic: cr.niche, other: '' });
    const withLink = LINK_RE.test(line) ? line : `${line} ${LINK(ME)}`;
    const post = cpost(ME, withLink, { prive: ME, adult: cr.adult });
    if (cr.adult && post) P.promos.push({ id: newId('pr'), creatorId: ME, kind, text: withLink, adult: true, at: now(), postId: post.id });
    ctx.save();
    return { post };
  }
  function blockFan({ fanId }) {
    const cr = creator(ME);
    if (!cr) throw fail('not_creator', 'Open your Prive page first.');
    if (!cr.blocked.includes(fanId)) cr.blocked.push(fanId);
    cr.subs = cr.subs.filter((s) => s.id !== fanId);
    ctx.save();
    return state();
  }
  function report({ botId }) {
    const b = P.bots.find((x) => x.id === botId);
    if (b) b.reported = true;
    ctx.save();
    return { reported: !!b };
  }
  /** What hivedesk://prive/<id> opens (only inside the app). */
  function resolve({ link, id }) {
    const m = LINK_RE.exec(String(link || '')) || [null, id];
    const cr = creator(String(m[1] || ''));
    if (!cr || !visible(cr)) throw fail('not_found', 'No such Prive page.');
    return { id: cr.id };
  }

  /* ---------- the world: creators post, promote, thank, block, fans subscribe ---------- */
  function creatorPost(cr) {
    const topic = pick(tx().post[cr.niche] || tx().post.art, rnd);
    const p = { id: newId('pp'), creatorId: cr.id, kind: rnd() < 0.25 ? 'video' : rnd() < 0.2 ? 'text' : 'photo', caption: topic, ppv: rnd() < 0.3 ? round2(5 + Math.floor(rnd() * 6) * 5) : 0, adult: cr.adult, imageId: null, at: now(), unlocked: [], likes: Math.floor(rnd() * 40), seed: Math.floor(rnd() * 997) };
    P.posts.push(p);
    if (P.posts.length > 600) P.posts.splice(0, P.posts.length - 600);
    cr.posts++;
    if (p.kind !== 'text') {
      const c = ctx.sheet(cr.id);
      const look = c?.look ? `${c.look.build || ''} ${c.look.hair || ''} ${c.look.style || ''}`.trim() : '';
      const base = cr.adult
        ? `tasteful boudoir photograph of a confident adult ${c?.age || 30} year old person, ${look}, soft window light, implied, artistic, clearly adult`
        : `${topic}, ${cr.niche} creator content, ${look}, natural light, high quality photo`;
      p.pending = ctx.picture(base, (imageId) => { p.imageId = imageId; p.pending = false; ctx.live('apps.prive', { post: p.id }); }, { seed: p.seed });
    }
    return p;
  }
  function promote(cr, at) {
    if (cr.adult && !ctx.adult()) return null;
    const kinds = ['bio', 'teaser', 'story', 'code', 'collab'];
    const kind = pick(kinds, rnd);
    if (kind === 'code') cr.code = { code: `${String(handleOf(cr.id)).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)}${pick([10, 15, 20, 30], rnd)}`, pct: 0, until: at + 5 * DAY };
    if (cr.code && !cr.code.pct) cr.code.pct = Number(cr.code.code.match(/\d+$/)?.[0]) || 15;
    const other = pick(P.creators.filter((x) => x.id !== cr.id && x.id !== ME && visible(x) && x.adult === cr.adult), rnd);
    if (kind === 'collab' && !other) return null;
    const text = fill(pick(tx()[kind], rnd), { link: LINK(cr.id), topic: cr.niche, code: cr.code?.code || '', pct: cr.code?.pct || '', other: other ? handleOf(other.id) : '' });
    const post = cpost(cr.id, text, { prive: cr.id, adult: cr.adult, promo: kind });
    const pr = { id: newId('pr'), creatorId: cr.id, kind, text, adult: cr.adult, at, postId: post?.id || null, code: kind === 'code' ? cr.code : null };
    P.promos.push(pr);
    if (P.promos.length > 120) P.promos.splice(0, P.promos.length - 120);
    return pr;
  }
  function promoDm(cr, at) {
    if (cr.adult && !ctx.adult()) return null;
    if (subscribed(ME, cr) || cr.blocked.includes(ME)) return null;
    const m = dmFrom(cr, fill(pick(tx().dm, rnd), { link: LINK(cr.id), topic: cr.niche, code: cr.code?.code || '' }), { promo: true, adult: cr.adult });
    ctx.notify('apps.n.priveDm', { name: nameOf(cr.id) }, { from: cr.id, app: 'prive', target: cr.id, adult: cr.adult });
    P.lastDm = at;
    return m;
  }
  function fansAct(at) {
    // characters subscribe to the user's page, tip and buy pay per view posts, by affection and chance
    const mine = creator(ME);
    if (mine && (!mine.adult || ctx.adult())) {
      for (const c of ctx.cast()) {
        if (mine.blocked.includes(c.id)) continue;
        const aff = ctx.chirp.affection?.get?.(c.id, ME)?.affection ?? 30;
        const has = mine.subs.some((s) => s.id === c.id);
        if (!has && rnd() < 0.02 + aff / 2500) {
          try { charge(c.id, mine, mine.price, 'prive_sub'); mine.subs.push({ id: c.id, since: at }); ctx.notify('apps.n.newSub', { name: nameOf(c.id) }, { from: c.id, app: 'prive', target: ME }); } catch { /* no money */ }
        } else if (has && rnd() < 0.03) {
          const a = pick([5, 10, 20, 50], rnd);
          try { charge(c.id, mine, a, 'prive_tip'); ctx.notify('apps.n.tip', { name: nameOf(c.id), amount: a }, { from: c.id, app: 'prive', target: ME }); } catch { /* no money */ }
        } else if (has) {
          const p = P.posts.filter((x) => x.creatorId === ME && x.ppv && !x.unlocked.includes(c.id)).pop();
          if (p && rnd() < 0.05) { try { charge(c.id, mine, p.ppv, 'prive_ppv'); p.unlocked.push(c.id); ctx.notify('apps.n.ppv', { name: nameOf(c.id), amount: p.ppv }, { from: c.id, app: 'prive', target: ME }); } catch { /* no money */ } }
        }
        // a rude fan: an irritated character leaves a nasty DM on the user's page
        if (has && (ctx.chirp.affection?.get?.(c.id, ME)?.irritation ?? 0) > 60 && rnd() < 0.05) {
          const list = (P.dms[ME] ||= []);
          list.push({ id: newId('pm'), from: c.id, text: ctx.pt() ? 'caro demais pra isso ai, hein' : 'way too pricey for this', at, rude: true });
          ctx.notify('apps.n.rude', { name: nameOf(c.id) }, { from: c.id, app: 'prive', target: ME });
        }
      }
    }
    // characters subscribe to each other, so pages grow and earnings move
    for (const cr of P.creators) {
      if (cr.id === ME) continue;
      const fan = pick(ctx.cast().filter((c) => c.id !== cr.id && !cr.blocked.includes(c.id)), rnd);
      if (fan && rnd() < 0.15 && !cr.subs.some((s) => s.id === fan.id)) { try { charge(fan.id, cr, cr.price, 'prive_sub'); cr.subs.push({ id: fan.id, since: at }); } catch { /* no money */ } }
    }
  }
  function renew(at) {
    for (const [cid, s] of Object.entries(P.subs)) {
      if (s.renewAt > at) continue;
      const cr = creator(cid);
      if (!cr || (cr.adult && !ctx.adult())) continue;
      try { charge(ME, cr, cr.price, 'prive_sub'); s.renewAt = at + 30 * DAY; s.price = cr.price; } catch {
        cr.subs = cr.subs.filter((x) => x.id !== ME); delete P.subs[cid];
        ctx.notify('apps.n.subEnded', { name: nameOf(cid) }, { app: 'prive', target: cid });
      }
    }
  }
  /** With Adult mode off, adult chirps by creators are taken down and nothing adult stays listed. */
  function hideAdult() {
    for (const x of (P.adultPosts || []).splice(0)) { try { ctx.chirp.removePost?.(x.postId, x.authorId); } catch { /* gone */ } }
    for (const pr of P.promos) if (pr.adult) pr.hidden = true;
    if (P.dms) for (const [cid, list] of Object.entries(P.dms)) { const cr = creator(cid); if (cr?.adult) P.dms[cid] = list.filter((m) => !m.promo); }
  }

  function tick(at) {
    seed();
    if (!ctx.adult()) hideAdult();
    if (at - (P.last || 0) < 20 * 60e3) return;
    P.last = at;
    const live = P.creators.filter((c) => c.id !== ME && visible(c));
    if (!live.length) return;
    const cr = pick(live, rnd);
    const r = rnd();
    if (r < 0.35) creatorPost(cr);
    else if (r < 0.6) promote(cr, at);
    else if (r < 0.68 && at - (P.lastDm || 0) > 6 * 3600e3) promoDm(cr, at);
    else if (r < 0.76) { const fan = topFans(cr.id, 1)[0]; if (fan && fan.id !== ME) cpost(cr.id, fill(pick(tx().thanks, rnd), { fan: fan.handle }), { prive: cr.id, adult: cr.adult }); }
    else if (r < 0.82) cpost(cr.id, fill(pick(tx().earn, rnd), { amount: Math.round(P.earnings[cr.id] || 100 + rnd() * 900) }), { prive: cr.id, adult: cr.adult });
    else if (r < 0.88) { const b = { id: newId('bot'), handle: pick(BOT_NAMES, rnd), text: pick(tx().bot, rnd), at, reported: false }; P.bots.push(b); if (P.bots.length > 30) P.bots.shift(); }
    fansAct(at);
    renew(at);
    ctx.save();
  }

  return { state, page, subscribe, cancel, tip, unlock, like, dm, become, publish, promo, blockFan, report, resolve, tick, seed, addCreator, creator, P };
}
