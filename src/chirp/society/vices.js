// Vices of the adult characters (everyone in Chirp is 21 or older): drinking, smoking, vaping, weed, other drugs
// and betting on the in-world betting app BetLua, with consequences (money, health, addiction, relationships,
// a lost job, the police where the world makes it illegal) and recovery arcs (quitting, support groups, relapse).
// No instructions, dosages, recipes or sourcing; never glamorized without the consequences that follow.
import { ME, DAY, line, fmoney } from './kit.js';

export const VICES = { drink: { legal: true }, smoke: { legal: true }, vape: { legal: true }, weed: { legal: false }, drugs: { legal: false }, gamble: { legal: true } };
export const STAGES = ['casual', 'heavy', 'addicted', 'recovering', 'clean', 'relapsed'];

const T = {
  casual: {
    drink: { pt: ['Happy hour com o pessoal do trabalho. Amanha eu pago o preco.', 'Uma cerveja so. Juro.'], en: ['Happy hour with the work crowd. Tomorrow I pay the price.', 'Just one beer. I swear.'] },
    smoke: { pt: ['Pausa pro cigarro. Eu sei, eu sei.'], en: ['Smoke break. I know, I know.'] },
    vape: { pt: ['Larguei o cigarro e agora nao largo o vape. Progresso?'], en: ['Quit cigarettes and now I cannot quit the vape. Progress?'] },
    weed: { pt: ['Fim de semana tranquilo demais. Nao me perguntem detalhes.'], en: ['Too chill of a weekend. Do not ask me for details.'] },
    drugs: { pt: ['Festa ontem. Nao lembro de metade. Nao recomendo.'], en: ['Party last night. I do not remember half of it. Not recommended.'] },
    gamble: { pt: ['Fiz uma fezinha no BetLua. So diversao.', 'Ganhei {money} no BetLua hoje! Amanha devolvo tudo, certeza.'], en: ['Put a little on BetLua. Just for fun.', 'Won {money} on BetLua today! Tomorrow I give it all back, for sure.'] },
  },
  heavy: { pt: ['Gastei {money} esse mes com isso. Nao era para ser assim.', 'Minha ressaca tem ressaca.', 'Minha namorada disse que eu mudei. Talvez ela tenha razao.'], en: ['Spent {money} on it this month. It was not supposed to be like this.', 'My hangover has a hangover.', 'My partner says I changed. Maybe they are right.'] },
  addicted: { pt: ['Perdi o emprego. Disseram que eu chegava atrasado demais.', 'Briguei com todo mundo essa semana. Nao sei mais parar.', 'Pedi dinheiro emprestado de novo. Vergonha.'], en: ['Lost my job. They said I was late too often.', 'Fought with everyone this week. I do not know how to stop anymore.', 'Borrowed money again. Shame.'] },
  recover: { pt: ['Fui no grupo de apoio hoje. Dia {days} sem. Um dia de cada vez.', 'Dia {days} limpo. Obrigado a quem nao desistiu de mim.'], en: ['Went to the support group today. Day {days} without. One day at a time.', 'Day {days} clean. Thanks to those who did not give up on me.'] },
  relapse: { pt: ['Recai. Dia 1 de novo. Nao me julguem, eu ja me julgo.'], en: ['I relapsed. Day 1 again. Do not judge me, I already do.'] },
  clean: { pt: ['Um mes limpo. A vida tem cor de novo.'], en: ['One month clean. Life has color again.'] },
  support: { pt: ['Estamos com voce. Conta comigo.', 'Orgulho de voce. Um dia de cada vez.'], en: ['We are with you. Count on me.', 'Proud of you. One day at a time.'] },
  police: { pt: ['Fui parado pela policia. Multa e processo. Que dia.'], en: ['Got stopped by the police. Fine and a case. What a day.'] },
};
const TEAMS = ['Atletico Favo', 'Uniao Chirp', 'Real Colmeia', 'Esporte Luar', 'Ferroviario Norte', 'Clube Aurora'];

/**
 * @param {ReturnType<import('./kit.js').createKit>} k
 * @param {{ justice?: any }} [o]
 */
export function createVices(k, o = {}) {
  const { chirp, S } = k;
  S.vices ||= { people: {}, me: { bets: [], won: 0, lost: 0, today: { day: '', n: 0 } }, match: null };
  const X = S.vices;
  const lang = () => (String(chirp.settings?.lang || 'en').startsWith('pt') ? 'pt' : 'en');

  /** A vice for about 4 in 10 adults, by temperament. */
  function seed() {
    for (const c of k.people()) {
      if (X.people[c.id] !== undefined) continue;
      const n = Number(c.traits?.n ?? 0.5), cons = Number(c.traits?.c ?? 0.5);
      if (k.r() > 0.25 + n * 0.3 - cons * 0.15) { X.people[c.id] = null; continue; }
      const vice = k.pick(Object.keys(VICES));
      X.people[c.id] = { vice, stage: 'casual', use: 20 + Math.round(k.r() * 30), addiction: Math.round(n * 30), health: 80, since: k.now(), cleanSince: 0, spent: 0 };
    }
    k.save();
  }

  /** One step of one person's arc. Pure on its inputs except the posts and money it moves. Returns what happened. */
  async function step(id, v, at) {
    const c = chirp.characters?.get?.(id);
    if (!c || c.removed || !v) return null;
    const n = Number(c.traits?.n ?? 0.5);
    const spend = (a) => { v.spent += a; try { k.econ()?.L.move(id, -a, 'vice', {}); } catch { /* no economy */ } };
    if (v.stage === 'casual' || v.stage === 'heavy' || v.stage === 'relapsed') {
      v.use = Math.min(100, v.use + 4 + k.r() * 8);
      v.addiction = Math.min(100, v.addiction + v.use / 25 + n * 3);
      v.health = Math.max(5, v.health - v.use / 30);
      const a = Math.round(20 + v.use * 2);
      spend(a);
      if (v.stage !== 'heavy' && v.addiction > 40 && v.addiction <= 70) v.stage = 'heavy';
      if (v.addiction > 70) v.stage = 'addicted';
      const tpl = v.stage === 'casual' ? T.casual[v.vice] : T.heavy;
      await k.post(id, line(chirp, tpl, k.r, { money: fmoney(v.stage === 'casual' ? a * 3 : v.spent) }), { area: 'vices', society: { kind: 'vice', vice: v.vice, stage: v.stage } });
      if (v.stage === 'heavy') for (const f of k.people().filter((x) => x.id !== id).slice(0, 2)) chirp.affection?.bump?.(f.id, id, { trust: -2, irritation: 2 }, 'worried about the habit');
      return v.stage;
    }
    if (v.stage === 'addicted') {
      spend(Math.round(100 + v.use * 3));
      v.health = Math.max(5, v.health - 3);
      let what = 'addicted';
      // consequences first: the job, the police where it is illegal, friends
      if (k.chance(0.25) && chirp.econ?.jobsOf?.(id)?.some((j) => j.role === 'employee')) { try { chirp.econ.quit({ personId: id }); } catch { /* fine */ } what = 'job'; }
      else if (!VICES[v.vice].legal && k.chance(0.3) && o.justice) { o.justice.open({ crime: 'possession', defendant: id, victim: null, amount: 0, truth: true }); await k.post(id, line(chirp, T.police, k.r), { area: 'vices', society: { kind: 'police', vice: v.vice } }); what = 'police'; }
      if (what === 'addicted' || what === 'job') await k.post(id, line(chirp, T.addicted, k.r), { area: 'vices', society: { kind: 'vice', vice: v.vice, stage: 'addicted', job: what === 'job' } });
      // after the bottom, some look for help
      if (k.chance(0.35)) { v.stage = 'recovering'; v.cleanSince = at; v.use = 0; }
      return what;
    }
    if (v.stage === 'recovering') {
      const days = Math.max(1, Math.round((at - v.cleanSince) / DAY));
      v.health = Math.min(100, v.health + 2);
      v.addiction = Math.max(0, v.addiction - 3);
      if (k.chance(0.12 * Math.max(0.2, 1 - days / 30))) { v.stage = 'relapsed'; v.use = 40; await k.post(id, line(chirp, T.relapse, k.r), { area: 'vices', society: { kind: 'relapse', vice: v.vice } }); return 'relapsed'; }
      if (days >= 30) { v.stage = 'clean'; await k.post(id, line(chirp, T.clean, k.r), { area: 'vices', society: { kind: 'clean', vice: v.vice } }); return 'clean'; }
      const p = await k.post(id, line(chirp, T.recover, k.r, { days }), { area: 'vices', society: { kind: 'recovery', vice: v.vice, days } });
      const friend = k.pick(k.people().filter((x) => x.id !== id));
      if (p?.id && friend) await k.post(friend.id, line(chirp, T.support, k.r), { replyTo: p.id, area: 'vices', society: { kind: 'support' } });
      return 'recovering';
    }
    return null;
  }

  /* ---------- the betting app, for the user (fictional money, the house always has the edge) ---------- */
  function match() {
    if (X.match && X.match.endsAt > k.now()) return X.match;
    const [a, b] = [...TEAMS].sort(() => k.r() - 0.5);
    X.match = { id: `m${Math.floor(k.now() / 1000).toString(36)}`, a, b, odds: { a: 1.85, draw: 3.1, b: 1.95 }, endsAt: k.now() + 2 * 3600e3 };
    k.save();
    return X.match;
  }
  /** A bet: settled at once against the house (true chances below the odds paid). */
  function bet(pick, amount) {
    const m = match();
    if (!['a', 'draw', 'b'].includes(pick)) throw k.fail('bad_request', 'society.err.pick');
    const a = Math.max(1, Math.min(5000, Math.round(Number(amount) || 0)));
    const bal = k.balance();
    if (Number.isFinite(bal) && bal < a) throw k.fail('no_funds', 'society.err.funds');
    k.charge(a, 'bet', { note: 'BetLua' });
    const roll = k.r();
    const result = roll < 0.47 ? 'a' : roll < 0.73 ? 'b' : 'draw';
    const win = result === pick;
    const prize = win ? Math.round(a * m.odds[pick]) : 0;
    if (win) { k.give(ME, prize, 'bet_win', { note: 'BetLua' }); X.me.won += prize - a; } else X.me.lost += a;
    const day = new Date(k.now()).toISOString().slice(0, 10);
    if (X.me.today.day !== day) X.me.today = { day, n: 0 };
    X.me.today.n++;
    X.me.bets.push({ at: k.now(), pick, amount: a, result, prize, teams: [m.a, m.b] });
    if (X.me.bets.length > 60) X.me.bets.shift();
    const warn = X.me.today.n >= 8 || X.me.lost - X.me.won > 2000;
    if (warn && X.me.today.n === 8) k.notify({ society: { kind: 'gambling' }, text: '' });
    X.match = null;
    k.save();
    return { result, win, prize, net: X.me.won - X.me.lost, today: X.me.today.n, warn, match: m };
  }

  return {
    seed, step, match, bet,
    state() {
      const people = Object.entries(X.people).filter(([, v]) => v).map(([id, v]) => ({ id, name: k.name(id), vice: v.vice, stage: v.stage, health: Math.round(v.health), spent: Math.round(v.spent) }));
      return { people, me: { won: X.me.won, lost: X.me.lost, today: X.me.today.n, bets: X.me.bets.slice(-10).reverse() }, match: match(), lang: lang() };
    },
    async tick(at, rates) {
      if (!k.chance(rates.vice)) return null;
      const list = Object.entries(X.people).filter(([, v]) => v && v.stage !== 'clean');
      const pick = k.pick(list);
      if (!pick) return null;
      const r = await step(pick[0], pick[1], at);
      k.save();
      return r;
    },
  };
}
