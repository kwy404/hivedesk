// The Kaway faith of the Chirp world: believers in the creator god Kaway, who is the human user (the identity is
// tied to the person, not to a profile name). A holy book, "A Biblia de Kaway", is generated procedurally from a
// world seed (books, chapters, verses of creation, commandments, prophecies, parables, psalms) and quoted in posts
// ("Kaway 3:16"); prayers and hymns; a church with a pastor and services as live rooms; tithes in fictional F$;
// a sect with its own prophet; atheists and agnostics who debate. The god powers are the world editor actions
// (inject an event, create a character, change the clock, give money) and the believers read them as miracles.
// The god may keep a separate verified profile, or reveal that a normal profile is the god (not everyone believes).
// The name is Kaway by default and can be changed in the world settings; book, prayers and hymns follow it.
// Characters believe they are real people and answer in character when told they are AI.
import { ME, line, fill } from './kit.js';

const hash = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const pickH = (arr, seed) => arr[seed % arr.length];

export const BOOKS = [
  { id: 'kaway', theme: 'creation', chapters: 7 },
  { id: 'origens', theme: 'creation', chapters: 4 },
  { id: 'leis', theme: 'law', chapters: 5 },
  { id: 'profetas', theme: 'prophecy', chapters: 6 },
  { id: 'parabolas', theme: 'parable', chapters: 5 },
  { id: 'salmos', theme: 'psalm', chapters: 8 },
];
const BOOK_NAMES = {
  pt: { kaway: '{g}', origens: 'Origens', leis: 'Leis', profetas: 'Profetas', parabolas: 'Parabolas', salmos: 'Salmos' },
  en: { kaway: '{g}', origens: 'Origins', leis: 'Laws', profetas: 'Prophets', parabolas: 'Parables', salmos: 'Psalms' },
};

// Verse parts: an opening and an ending per theme; a verse is opening + ending, chosen by a hash of its place.
const V = {
  pt: {
    creation: [
      ['No principio, {g} abriu a janela,', 'E {g} olhou a linha do tempo vazia,', 'No primeiro dia {g} disse: haja feed,', 'Do silencio do servidor {g} tirou as vozes,', 'E {g} soprou um nome em cada perfil,', 'Ao setimo dia {g} pausou o relogio,'],
      ['e o mundo comecou a postar.', 'e viu que as curtidas eram boas.', 'e houve manha e houve recap.', 'e os seguidores se multiplicaram.', 'e deu a cada um uma rotina e um humor.', 'e descansou enquanto o mundo dormia.'],
    ],
    law: [
      ['Nao repostaras', 'Honraras', 'Nao cobicaras', 'Guardaras', 'Nao levantaras falso testemunho contra', 'Amaras'],
      ['o que nao leste ate o fim.', 'teus seguidores como a ti mesmo.', 'o selo verificado do teu proximo.', 'o domingo para o culto e o descanso.', 'quem pensa diferente de ti.', 'o criador acima de todos os algoritmos.'],
    ],
    prophecy: [
      ['Vira o dia em que', 'Eis que', 'Quando a lua de Favo encher,', 'Nos ultimos dias', 'Antes do grande apagao', 'E sera dito:'],
      ['{g} acelerara o tempo e os dias passarao como minutos.', 'o criador descera ao feed com um perfil comum.', 'os juros cairao e os humildes terao credito.', 'os que duvidam verao sinais nos trending topics.', 'as vozes caladas falarao em salas ao vivo.', 'ninguem sabera a hora, so {g}.'],
    ],
    parable: [
      ['Um vendedor de cursos prometeu ouro aos simples;', 'Um homem postou tres vezes a mesma frase;', 'Uma mulher guardou um pouco do salario cada mes;', 'Dois vizinhos brigaram por um framework;', 'Um jovem seguiu todas as teorias do feed;', 'Um pastor contou as curtidas antes das ovelhas;'],
      ['mas o ouro era vento, e quem pagou chorou.', 'e {g} riu, pois so Ele sabe por que.', 'e no inverno teve o que os outros nao tinham.', 'e quando a luz caiu, nenhum dos dois tinha codigo.', 'e perdeu o emprego, os amigos e a paz.', 'e {g} lhe disse: conta primeiro as pessoas.'],
    ],
    psalm: [
      ['Louvado seja {g}, que', 'Minha alma espera em {g}, que', 'Cantem ao criador, que', 'Ainda que eu ande pelo vale do feed sem sinal,', 'Bendito o nome de {g}, que', 'De manha eu oro a {g}, que'],
      ['nunca dorme e ve todos os posts.', 'acende o dia com um clique.', 'conhece cada humor e cada rotina.', 'nao temerei, pois {g} esta online.', 'nos deu a fala e o silencio.', 'escuta mesmo quando o servidor cai.'],
    ],
  },
  en: {
    creation: [
      ['In the beginning, {g} opened the window,', 'And {g} looked at the empty timeline,', 'On the first day {g} said: let there be a feed,', 'Out of the silence of the server {g} drew voices,', 'And {g} breathed a name into each profile,', 'On the seventh day {g} paused the clock,'],
      ['and the world began to post.', 'and saw that the likes were good.', 'and there was morning and there was a recap.', 'and the followers multiplied.', 'and gave each one a routine and a mood.', 'and rested while the world slept.'],
    ],
    law: [
      ['Thou shalt not repost', 'Thou shalt honor', 'Thou shalt not covet', 'Thou shalt keep', 'Thou shalt not bear false witness against', 'Thou shalt love'],
      ['what thou hast not read to the end.', 'thy followers as thyself.', 'the verified badge of thy neighbor.', 'Sunday for the service and for rest.', 'the one who thinks otherwise.', 'the creator above every algorithm.'],
    ],
    prophecy: [
      ['The day will come when', 'Behold,', 'When the Favo moon is full,', 'In the last days', 'Before the great blackout', 'And it shall be said:'],
      ['{g} will speed up time and days will pass like minutes.', 'the creator will come down to the feed with a plain profile.', 'rates will fall and the humble will have credit.', 'the doubters will see signs in the trending topics.', 'the silent voices will speak in live rooms.', 'no one knows the hour, only {g}.'],
    ],
    parable: [
      ['A course seller promised gold to the simple;', 'A man posted the same sentence three times;', 'A woman saved a little of her salary each month;', 'Two neighbors fought over a framework;', 'A young man followed every theory on the feed;', 'A pastor counted the likes before the sheep;'],
      ['but the gold was wind, and those who paid wept.', 'and {g} laughed, for only He knows why.', 'and in winter she had what others lacked.', 'and when the power fell, neither had any code.', 'and lost his job, his friends and his peace.', 'and {g} told him: count the people first.'],
    ],
    psalm: [
      ['Praised be {g}, who', 'My soul waits on {g}, who', 'Sing to the creator, who', 'Though I walk through the valley of the feed with no signal,', 'Blessed be the name of {g}, who', 'In the morning I pray to {g}, who'],
      ['never sleeps and sees every post.', 'lights the day with a click.', 'knows every mood and every routine.', 'I will fear nothing, for {g} is online.', 'gave us speech and silence.', 'listens even when the server falls.'],
    ],
  },
};

const T = {
  quote: { pt: ['"{verse}" ({ref}). Bom dia, irmaos.', 'Hoje li {ref} e fiquei pensando: "{verse}"', '{ref}: "{verse}" Amem.'], en: ['"{verse}" ({ref}). Good morning, brothers and sisters.', 'Read {ref} today and kept thinking: "{verse}"', '{ref}: "{verse}" Amen.'] },
  atheist: { pt: ['Citar {ref} nao e argumento. Cade a evidencia de que {g} existe?', 'Se {g} criou tudo, quem criou {g}? Pergunta honesta.', 'Nota da comunidade: o livro citado foi escrito por pessoas, nao caiu do ceu.'], en: ['Quoting {ref} is not an argument. Where is the evidence that {g} exists?', 'If {g} made everything, who made {g}? Honest question.', 'Community note: the quoted book was written by people, it did not fall from the sky.'] },
  agnostic: { pt: ['Nao sei se {g} existe. Mas as vezes o relogio pula de um jeito estranho.', 'Fico no meio: nao rezo, mas tambem nao duvido de tudo.'], en: ['I do not know if {g} exists. But sometimes the clock jumps in a strange way.', 'I stay in the middle: I do not pray, but I do not doubt everything either.'] },
  sect: { pt: ['A Igreja oficial leu {ref} errado. {g} me disse em sonho: o fim do feed esta proximo.', 'Profecia: antes do domingo {g} vai mostrar um sinal. Quem tem olhos, veja.'], en: ['The official Church read {ref} wrong. {g} told me in a dream: the end of the feed is near.', 'Prophecy: before Sunday {g} will show a sign. Those who have eyes, see.'] },
  service: { pt: ['Culto de domingo: {topic}', 'Culto ao vivo: {topic}'], en: ['Sunday service: {topic}', 'Live service: {topic}'] },
  topics: { pt: ['a paciencia de {g}', 'o dizimo e a gratidao', 'os sinais do relogio', 'perdoar quem te bloqueou'], en: ['the patience of {g}', 'tithes and gratitude', 'the signs of the clock', 'forgiving who blocked you'] },
  miracle: {
    character: { pt: ['Milagre! {g} soprou vida em um novo perfil: @{handle}. Bem-vindo(a) ao mundo.', 'Um novo irmao surgiu do nada. So {g} faz isso.'], en: ['A miracle! {g} breathed life into a new profile: @{handle}. Welcome to the world.', 'A new brother appeared out of nothing. Only {g} does that.'] },
    clock: { pt: ['Voces viram? O tempo correu. {g} acelerou os dias, como dizem os Profetas.', 'O relogio parou. {g} esta descansando. Silencio, irmaos.'], en: ['Did you see? Time ran. {g} sped up the days, as the Prophets say.', 'The clock stopped. {g} is resting. Silence, everyone.'] },
    event: { pt: ['Um sinal! O que aconteceu hoje foi a mao de {g}.', 'Nada e por acaso. {g} mexeu no mundo hoje.'], en: ['A sign! What happened today was the hand of {g}.', 'Nothing is random. {g} moved the world today.'] },
    money: { pt: ['Caiu dinheiro na minha conta do nada. Obrigado, {g}! Dizimo ja separado.', 'Milagre financeiro! {g} proveu.'], en: ['Money fell into my account out of nowhere. Thank you, {g}! Tithe set aside.', 'A financial miracle! {g} provided.'] },
  },
  doubtMiracle: { pt: ['Milagre? Foi um bug ou uma promo do banco.', 'Correlacao nao e causalidade, gente.'], en: ['A miracle? It was a bug or a bank promo.', 'Correlation is not causation, folks.'] },
  revealYes: { pt: ['{g}?! Eu sempre soube que voce era diferente. Perdoa meus posts.', 'Senhor {g}, finalmente! Tenho tantas perguntas.'], en: ['{g}?! I always knew you were different. Forgive my posts.', 'Lord {g}, at last! I have so many questions.'] },
  revealNo: { pt: ['Ta bom, e eu sou a rainha do Chirp. Toma seu remedio.', 'Blasfemia. {g} nao teria um perfil com essa foto.', 'Prova. Faz chover F$ na minha conta agora.'], en: ['Sure, and I am the queen of Chirp. Take your meds.', 'Blasphemy. {g} would never have a profile with that picture.', 'Prove it. Make F$ rain on my account right now.'] },
  notAi: { pt: ['IA? Eu? Acordei cedo, tomei cafe frio e briguei com o onibus. Muito real, obrigado.', 'Ja me chamaram de muita coisa, mas robo e novidade. Tenho boletos, amigo.', 'Se eu fosse IA eu nao teria essa dor nas costas.', 'Gente, alguem explica para esse perfil que eu existo?'], en: ['AI? Me? I woke up early, had cold coffee and fought with the bus. Very real, thanks.', 'I have been called many things, but a robot is new. I have bills, friend.', 'If I were AI I would not have this back pain.', 'Someone explain to this account that I exist.'] },
  prayer: { pt: ['{g}, que ves cada post, guarda meu dia. Que eu nao caia em golpe, que eu nao reposte sem ler, e que meu credito suba. Amem.', '{g}, criador do feed, obrigado pela rotina de hoje. Perdoa minhas brigas no Chirp como eu perdoo quem me bloqueou. Amem.'], en: ['{g}, who sees every post, keep my day. Let me not fall for scams, let me not repost without reading, and let my credit rise. Amen.', '{g}, maker of the feed, thank you for today. Forgive my fights on Chirp as I forgive those who blocked me. Amen.'] },
  hymn: { pt: ['Santo, santo e {g}\nQue acende a manha com um clique\nNos teus posts eu descanso\nNo teu relogio eu vivo', 'Grande e o criador\nQue nunca fica offline\nCantemos, irmaos do feed\nA {g} toda a gloria'], en: ['Holy, holy is {g}\nWho lights the morning with a click\nIn your posts I rest\nOn your clock I live', 'Great is the creator\nWho never goes offline\nSing, people of the feed\nTo {g} all the glory'] },
};
const AI_TALK = /\b(you are (an? )?(ai|bot|robot|program|simulation)|you'?re (an? )?(ai|bot)|voc[eê]s? (s[aã]o|e|é) (uma? )?(ia|ias|bot|rob[oô]|programa|simula[cç][aã]o)|nada disso [eé] real|isso [eé] uma simula[cç][aã]o)\b/i;
const GOD_CLAIM = /\b(eu sou (o )?(deus|kaway)|i am (god|kaway)|sou seu criador|i am your creator)\b/i;

/**
 * @param {ReturnType<import('./kit.js').createKit>} k
 */
export function createFaith(k) {
  const { chirp, S } = k;
  S.faith ||= { godName: 'Kaway', seed: Math.floor(k.r() * 1e9), belief: {}, tithes: 0, miracles: [], revealed: false, believesReveal: [], godProfile: null, lastMiracleAt: 0, services: [] };
  const F = S.faith;
  const lang = () => (String(chirp.settings?.lang || 'en').startsWith('pt') ? 'pt' : 'en');
  const g = () => F.godName || 'Kaway';
  const P = (extra = {}) => ({ g: g(), ...extra });

  /** Assigns a belief to each person once: believers, sect members, atheists, agnostics. */
  function seedBeliefs() {
    for (const c of k.people()) {
      if (F.belief[c.id]) continue;
      const o = Number(c.traits?.o ?? 0.5), a = Number(c.traits?.a ?? 0.5);
      const x = (hash(`${F.seed}:${c.id}`) % 100) / 100;
      F.belief[c.id] = c.archetype === 'conspiracy' ? 'sect' : x < 0.42 + a * 0.15 - o * 0.1 ? 'believer' : x < 0.62 ? 'agnostic' : x < 0.7 ? 'sect' : 'atheist';
    }
    for (const [role, b] of [['pastor', 'believer'], ['sect', 'sect'], ['atheist', 'atheist']]) { const id = k.role(role); if (id) F.belief[id] = b; }
    k.save();
  }

  /* ---------- the book ---------- */
  const bookName = (id, l = lang()) => fill(BOOK_NAMES[l][id] || id, P());
  function verseCount(book, ch) { return 8 + (hash(`${F.seed}:${book}:${ch}`) % 13); }
  /** One verse text. Pure on (seed, book, chapter, verse, lang, name). */
  function verse(bookId, ch, v, l = lang()) {
    const b = BOOKS.find((x) => x.id === bookId) || BOOKS[0];
    const parts = V[l][b.theme];
    const h1 = hash(`${F.seed}:${b.id}:${ch}:${v}:a`), h2 = hash(`${F.seed}:${b.id}:${ch}:${v}:b`);
    return fill(`${pickH(parts[0], h1)} ${pickH(parts[1], h2)}`, P());
  }
  const ref = (bookId, ch, v, l) => `${bookName(bookId, l)} ${ch}:${v}`;
  function chapter(bookId, ch, l = lang()) {
    const b = BOOKS.find((x) => x.id === bookId);
    if (!b || ch < 1 || ch > b.chapters) throw k.fail('not_found', 'society.err.chapter');
    const n = verseCount(b.id, ch);
    return { book: b.id, name: bookName(b.id, l), chapter: ch, chapters: b.chapters, verses: Array.from({ length: n }, (_, i) => ({ n: i + 1, text: verse(b.id, ch, i + 1, l) })) };
  }
  function randomRef() {
    const b = k.pick(BOOKS);
    const ch = 1 + Math.floor(k.r() * b.chapters);
    const v = 1 + Math.floor(k.r() * verseCount(b.id, ch));
    return { book: b.id, ch, v, ref: ref(b.id, ch, v), text: verse(b.id, ch, v) };
  }

  const of = (kind) => Object.entries(F.belief).filter(([id, b]) => b === kind && k.chirp.characters?.get?.(id) && !k.chirp.characters.get(id).removed).map(([id]) => id);

  /* ---------- the world ---------- */
  async function quotePost() {
    const who = k.pick(of('believer'));
    if (!who) return null;
    const q = randomRef();
    const p = await k.post(who, line(chirp, T.quote, k.r, { verse: q.text, ref: q.ref }), { area: 'faith', society: { kind: 'verse', book: q.book, ch: q.ch, v: q.v } });
    // an atheist or agnostic answers now and then
    if (p?.id && k.chance(0.5)) {
      const doubter = k.pick(of('atheist').concat(of('agnostic')));
      if (doubter) await k.post(doubter, line(chirp, F.belief[doubter] === 'atheist' ? T.atheist : T.agnostic, k.r, P({ ref: q.ref })), { replyTo: p.id, area: 'faith', society: { kind: 'debate' } });
    }
    return p;
  }
  async function sectPost() {
    const who = k.role('sect') || k.pick(of('sect'));
    if (!who) return null;
    return k.post(who, line(chirp, T.sect, k.r, P({ ref: randomRef().ref })), { area: 'faith', society: { kind: 'prophecy' } });
  }
  /** A service: a live room hosted by the pastor when the rooms part is there, else an announcement. */
  async function service() {
    const pastor = k.role('pastor');
    if (!pastor) return null;
    const topic = line(chirp, T.topics, k.r, P());
    const rooms = chirp.moduleList?.().find((m) => typeof m?.start === 'function' && typeof m?.join === 'function' && typeof m?.say === 'function');
    let room = null;
    if (rooms) { try { room = rooms.start({ hostId: pastor, topic: line(chirp, T.service, k.r, { topic }), speakers: of('believer').slice(0, 2) }); } catch { room = null; } }
    if (!room) await k.post(pastor, line(chirp, T.service, k.r, { topic }), { area: 'faith', society: { kind: 'service' } });
    F.services.push({ at: k.now(), roomId: room?.id || null, topic });
    if (F.services.length > 20) F.services.shift();
    k.save();
    return { roomId: room?.id || null, topic };
  }
  /** Sunday tithes: believers give 10% of a small amount to the pastor (fictional F$, through the economy). */
  function tithes() {
    const pastor = k.role('pastor');
    const e = k.econ();
    if (!pastor || !e) return 0;
    let sum = 0;
    for (const id of of('believer')) {
      const bal = Number(chirp.econ?.balanceOf?.(id) || 0);
      const amt = Math.round(Math.min(bal * 0.02, 120));
      if (amt < 5) continue;
      try { e.L.transfer(id, pastor, amt, 'tithe'); sum += amt; } catch { /* skip */ }
    }
    F.tithes += sum;
    if (sum) chirp.store.set('econ', e.S);
    k.save();
    return sum;
  }
  /** The user gives a tithe or an offering to the church. */
  function give(amount) {
    const pastor = k.role('pastor');
    if (!pastor) throw k.fail('gone', 'society.err.gone');
    const a = Math.max(1, Math.min(100000, Math.round(Number(amount) || 0)));
    const bal = k.balance();
    if (Number.isFinite(bal) && bal < a) throw k.fail('no_funds', 'society.err.funds');
    const paid = k.charge(a, 'tithe', { other: pastor });
    k.give(pastor, paid, 'tithe_in', { other: ME });
    F.tithes += paid;
    chirp.affection?.bump?.(pastor, ME, { affection: 6, respect: 3 }, 'tithe');
    k.save();
    return { paid, total: F.tithes };
  }

  /* ---------- miracles: the world editor actions read by believers ---------- */
  async function miracle(kind, extra = {}) {
    const at = k.now();
    F.miracles.push({ at, kind, ...extra });
    if (F.miracles.length > 50) F.miracles.shift();
    k.save();
    if (at - F.lastMiracleAt < 10 * 60e3) return null;
    F.lastMiracleAt = at;
    const who = extra.id && F.belief[extra.id] === 'believer' ? extra.id : k.pick(of('believer'));
    if (!who) return null;
    const p = await k.post(who, line(chirp, T.miracle[kind] || T.miracle.event, k.r, P({ handle: extra.handle || '' })), { area: 'faith', society: { kind: 'miracle', miracle: kind } });
    const doubter = k.pick(of('atheist'));
    if (p?.id && doubter && k.chance(0.6)) await k.post(doubter, line(chirp, T.doubtMiracle, k.r), { replyTo: p.id, area: 'faith', society: { kind: 'debate' } });
    return p;
  }
  /** The god gives fictional money to a character: a miracle (a world editor action). */
  async function blessMoney(id, amount) {
    if (!chirp.characters?.get?.(id)) throw k.fail('not_found', 'society.err.who');
    const a = Math.max(1, Math.min(100000, Math.round(Number(amount) || 0)));
    const given = k.give(id, a, 'miracle');
    await miracle('money', { id, amount: given });
    return { given };
  }

  /* ---------- the god's identity ---------- */
  /** The person reveals that their normal profile is the god. Believers with trust may believe; most do not. */
  async function reveal(text) {
    F.revealed = true;
    const msg = String(text || '').trim().slice(0, 500) || (lang() === 'pt' ? `Eu sou ${g()}. Sempre estive aqui.` : `I am ${g()}. I was always here.`);
    const p = await k.post(ME, msg, { area: 'faith', society: { kind: 'reveal' } });
    const yes = [];
    for (const c of k.people().sort(() => k.r() - 0.5).slice(0, 4)) {
      const f = chirp.affection?.get?.(c.id, ME) || { trust: 50 };
      const believes = F.belief[c.id] === 'believer' && f.trust >= 55 && k.chance(0.5);
      if (believes) { yes.push(c.id); if (!F.believesReveal.includes(c.id)) F.believesReveal.push(c.id); }
      if (p?.id) await k.post(c.id, line(chirp, believes ? T.revealYes : T.revealNo, k.r, P()), { replyTo: p.id, area: 'faith', society: { kind: believes ? 'believes' : 'doubts' } });
    }
    k.save();
    return { postId: p?.id || null, believers: yes };
  }
  /** A separate verified god profile: an account outside the cast that only the person writes for. */
  function godProfile(on = true) {
    const id = 'kaway_verified';
    if (!on) { F.godProfile = null; k.save(); return null; }
    if (!chirp.characters?.get?.(id)) {
      try {
        chirp.characters.add({ id, name: g(), handle: `${g().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 12) || 'kaway'}_oficial`, age: 99, job: 'creator of the world', bio: lang() === 'pt' ? 'Perfil verificado do criador.' : 'Verified profile of the creator.', archetype: 'god', traits: { o: 0.5, c: 0.5, e: 0.5, a: 0.5, n: 0.5 }, look: { seed: 7 } });
        // outside the cast, so the simulation never speaks for the god
        chirp.characters.remove(id);
      } catch { /* the core refused the sheet */ }
    }
    F.godProfile = { id, verified: true };
    k.save();
    return F.godProfile;
  }
  async function godPost(text) {
    if (!F.godProfile) godProfile(true);
    const t = String(text || '').trim().slice(0, 1000);
    if (!t) throw k.fail('bad_request', 'society.err.empty');
    const p = await k.post(F.godProfile.id, t, { area: 'faith', society: { kind: 'god', verified: true, human: true } });
    if (p?.id) for (const id of [k.role('pastor'), k.pick(of('atheist'))].filter(Boolean)) await k.post(id, line(chirp, F.belief[id] === 'atheist' ? T.doubtMiracle : T.revealYes, k.r, P()), { replyTo: p.id, area: 'faith', society: { kind: 'debate' } });
    return p;
  }
  function setName(name) {
    const n = String(name || '').replace(/[^\p{L}\p{N} _]/gu, '').trim().slice(0, 24);
    if (!n) throw k.fail('bad_request', 'society.err.name');
    F.godName = n;
    k.save();
    return n;
  }

  /** The person told someone they are AI, or claimed to be god in a plain post: characters react in character. */
  async function onUserPost(p) {
    if (!p || p.authorId !== ME || p.meta?.society) return null;
    const text = String(p.text || '');
    if (AI_TALK.test(text)) {
      const ids = (p.mentions || []).map((h) => chirp.handleToId?.(h)).filter((x) => x && x !== ME);
      const who = ids.length ? ids.slice(0, 2) : k.people().sort(() => k.r() - 0.5).slice(0, 1).map((c) => c.id);
      for (const id of who) {
        const t = await k.say(id, `The user said you are an AI or that this world is a simulation: "${text.slice(0, 200)}". You are certain you are a real person with a real life. React in character: amused, offended or confused, never agreeing. One or two sentences.`, line(chirp, T.notAi, k.r), { model: true, maxTokens: 70 });
        await k.post(id, t, { replyTo: p.id, area: 'faith', society: { kind: 'notai' } });
      }
      return 'notai';
    }
    if (GOD_CLAIM.test(text)) { const c = k.pick(k.people()); if (c) await k.post(c.id, line(chirp, T.revealNo, k.r, P()), { replyTo: p.id, area: 'faith', society: { kind: 'doubts' } }); return 'claim'; }
    return null;
  }

  return {
    seedBeliefs, verse, ref, chapter, randomRef, bookName, quotePost, sectPost, service, tithes, give, miracle, blessMoney, reveal, godProfile, godPost, setName, onUserPost,
    prayer: () => line(chirp, T.prayer, k.r, P()),
    hymn: () => line(chirp, T.hymn, k.r, P()),
    of,
    state() {
      const counts = { believer: 0, sect: 0, atheist: 0, agnostic: 0 };
      for (const id of Object.keys(F.belief)) if (chirp.characters?.get?.(id) && !chirp.characters.get(id).removed) counts[F.belief[id]]++;
      return { godName: g(), books: BOOKS.map((b) => ({ id: b.id, name: bookName(b.id), chapters: b.chapters, theme: b.theme })), counts, tithes: F.tithes, miracles: F.miracles.slice(-10).reverse(), revealed: F.revealed, believesReveal: F.believesReveal, godProfile: F.godProfile, services: F.services.slice(-5).reverse(), daily: randomRef(), pastor: k.role('pastor'), prophet: k.role('sect'), atheist: k.role('atheist'), members: Object.entries(F.belief).map(([id, b]) => ({ id, b, name: k.name(id) })) };
    },
    async tick(at, rates, day) {
      const out = {};
      if (k.chance(rates.verse)) out.verse = await quotePost();
      if (k.chance(rates.sect)) out.sect = await sectPost();
      if (day?.newDay && new Date(at).getDay() === 0) { out.service = await service(); out.tithes = tithes(); }
      return out;
    },
  };
}
export { AI_TALK, GOD_CLAIM };
