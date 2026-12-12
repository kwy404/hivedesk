// The narrator: watches the world for drama arcs (rivalries, friendships, crushes, cancellations, and whatever
// the social and econ parts report with chirp.emit('story', { kind, people, text, postId })), keeps them as
// storylines, writes a daily recap, and has the journalist publish The Chirp Morning with the headlines of the
// day before (read aloud by the window with the journalist's local voice).
import { ME } from './world.js';
import { sentiment } from './sim.js';
import { checkContent } from '../../policy/content.js';

const HOUR = 3600e3;
const L = (lang) => (String(lang || 'en').startsWith('pt') ? 'pt' : 'en');
const T = {
  en: {
    rivalry: (a, b) => `${a} vs ${b}`, friendship: (a, b) => `${a} and ${b}, best friends`, crush: (a, b) => `${a} has a crush on ${b}`, cancel: (a) => `${a} is being cancelled`, makeup: (a, b) => `${a} and ${b} made up`,
    beatFight: (a, b) => `${a} and ${b} clashed again.`, beatFriend: (a, b) => `${a} and ${b} keep getting closer.`, beatCrush: (a, b) => `${a} cannot stop replying to ${b}.`, beatCancel: (a) => `The replies turned on ${a}.`, beatMakeup: (a, b) => `${a} and ${b} called a truce.`, beatDefend: (a, b) => `${a} stepped in to defend ${b}.`,
    recap: (f) => `Yesterday on Chirp: ${f.posts} chirps, ${f.replies} replies and ${f.likes} likes.${f.top ? ` The chirp of the day came from ${f.top.name}: "${f.top.text}"` : ''}${f.trend ? ` Trending: #${f.trend}.` : ''}${f.stories.length ? ` Storylines: ${f.stories.join('; ')}.` : ''}`,
    paper: 'The Chirp Morning', headlineTop: (n, t) => `${n} wins the day: "${t}"`, headlineTrend: (t, n) => `#${t} takes over the feed with ${n} chirps`, headlineStory: (s) => s, headlineQuiet: 'A quiet day on Chirp. Suspiciously quiet.', headlineUser: (rep) => `The only human on Chirp: reputation at ${rep}`
  },
  pt: {
    rivalry: (a, b) => `${a} contra ${b}`, friendship: (a, b) => `${a} e ${b}, melhores amigos`, crush: (a, b) => `${a} esta a fim de ${b}`, cancel: (a) => `${a} esta sendo cancelado`, makeup: (a, b) => `${a} e ${b} fizeram as pazes`,
    beatFight: (a, b) => `${a} e ${b} brigaram de novo.`, beatFriend: (a, b) => `${a} e ${b} estao cada vez mais proximos.`, beatCrush: (a, b) => `${a} nao para de responder ${b}.`, beatCancel: (a) => `As respostas se voltaram contra ${a}.`, beatMakeup: (a, b) => `${a} e ${b} deram uma tregua.`, beatDefend: (a, b) => `${a} saiu em defesa de ${b}.`,
    recap: (f) => `Ontem no Chirp: ${f.posts} chirps, ${f.replies} respostas e ${f.likes} curtidas.${f.top ? ` O chirp do dia foi de ${f.top.name}: "${f.top.text}"` : ''}${f.trend ? ` Em alta: #${f.trend}.` : ''}${f.stories.length ? ` Historias: ${f.stories.join('; ')}.` : ''}`,
    paper: 'O Chirp da Manha', headlineTop: (n, t) => `${n} ganha o dia: "${t}"`, headlineTrend: (t, n) => `#${t} domina o feed com ${n} chirps`, headlineStory: (s) => s, headlineQuiet: 'Um dia calmo no Chirp. Calmo demais.', headlineUser: (rep) => `A unica pessoa humana do Chirp: reputacao em ${rep}`
  }
};

export function createNarrator({ chirp, sim = null }) {
  const st = () => chirp.store.get('narrator', null) || { stories: [], recaps: {}, papers: {}, lastPaperDay: '' };
  let S = st();
  const save = () => chirp.store.set('narrator', S);
  const name = (id) => (id === ME ? '@' + (chirp.person(ME)?.handle || 'you') : '@' + (chirp.person(id)?.handle || id));
  const lang = () => chirp.settings.lang;
  const tx = () => T[L(lang())];

  function storyFor(kind, people, title) {
    const key = `${kind}:${[...people].sort().join('|')}`;
    let s = S.stories.find((x) => x.key === key && x.status === 'open');
    if (!s) {
      s = { id: `st_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, key, kind, people, title, beats: [], status: 'open', startedAt: chirp.clock.now(), updatedAt: chirp.clock.now() };
      S.stories.push(s);
      if (S.stories.length > 300) S.stories = S.stories.slice(-300);
      chirp.live('chirp.event', { kind: 'story', story: s });
    }
    return s;
  }
  function beat(s, text, postId = null) {
    const at = chirp.clock.now();
    const last = s.beats[s.beats.length - 1];
    if (last && last.text === text && at - last.at < 3 * HOUR) return s;
    s.beats.push({ at, text, postId });
    if (s.beats.length > 60) s.beats = s.beats.slice(-60);
    s.updatedAt = at;
    save();
    chirp.live('chirp.event', { kind: 'beat', storyId: s.id, title: s.title, text });
    return s;
  }

  const offs = [];
  offs.push(chirp.on('affection', ({ from, to, meters, delta }) => {
    if (!meters || to === undefined) return;
    const t = tx();
    if (meters.irritation >= 70 && (delta.irritation || 0) > 0) beat(storyFor('rivalry', [from, to], t.rivalry(name(from), name(to))), t.beatFight(name(from), name(to)));
    else if (meters.attraction >= 65 && meters.affection >= 55 && (delta.affection || 0) > 0) beat(storyFor('crush', [from, to], t.crush(name(from), name(to))), t.beatCrush(name(from), name(to)));
    else if (meters.affection >= 78 && meters.trust >= 60 && (delta.affection || 0) > 0) beat(storyFor('friendship', [from, to], t.friendship(name(from), name(to))), t.beatFriend(name(from), name(to)));
  }));
  offs.push(chirp.on('makeup', ({ a, b, postId }) => {
    const t = tx();
    const s = S.stories.find((x) => x.kind === 'rivalry' && x.status === 'open' && x.people.includes(a) && x.people.includes(b));
    if (s) { beat(s, t.beatMakeup(name(a), name(b)), postId); s.status = 'closed'; save(); }
  }));
  offs.push(chirp.on('defend', ({ from, victim, attacker }) => {
    const t = tx();
    beat(storyFor('rivalry', [from, attacker], t.rivalry(name(from), name(attacker))), t.beatDefend(name(from), name(victim)));
  }));
  // a post whose replies turn hostile becomes a cancellation
  offs.push(chirp.on('post', (p) => {
    if (!p.replyTo) return;
    const root = chirp.getPost(p.rootId || p.replyTo);
    if (!root || root.replies < 6 || root.cancelChecked) return;
    const replies = chirp.posts().filter((x) => x.replyTo === root.id);
    const hostile = replies.filter((x) => sentiment(x.text) < 0).length;
    if (hostile >= 4 && hostile / replies.length > 0.5) {
      root.cancelChecked = true;
      const t = tx();
      beat(storyFor('cancel', [root.authorId], t.cancel(name(root.authorId))), t.beatCancel(name(root.authorId)), root.id);
    }
  }));
  // what the social and econ parts report (dating, breakups, weddings, bankruptcies, layoffs)
  offs.push(chirp.on('story', (d) => {
    if (!d || !Array.isArray(d.people) || !d.text) return;
    const s = storyFor(String(d.kind || 'story'), d.people.slice(0, 4), String(d.title || d.text).slice(0, 120));
    beat(s, String(d.text).slice(0, 240), d.postId || null);
    if (d.close) { s.status = 'closed'; save(); }
  }));

  /** The facts of one simulated day. */
  function factsOf(dayStart, dayEnd) {
    const posts = chirp.posts().filter((p) => p.at >= dayStart && p.at < dayEnd && !p.deleted);
    const roots = posts.filter((p) => !p.replyTo);
    const score = (p) => p.likes.length + p.reposts.length * 2 + p.replies * 1.5;
    const top = roots.sort((a, b) => score(b) - score(a))[0];
    const tags = new Map();
    for (const p of posts) for (const tg of p.tags) tags.set(tg, (tags.get(tg) || 0) + 1);
    const trend = [...tags.entries()].sort((a, b) => b[1] - a[1])[0];
    const stories = S.stories.filter((s) => s.updatedAt >= dayStart && s.updatedAt < dayEnd).slice(-4).map((s) => s.title);
    return {
      posts: roots.length, replies: posts.length - roots.length, likes: posts.reduce((n, p) => n + p.likes.length, 0),
      top: top ? { id: top.id, name: name(top.authorId), text: top.text.slice(0, 140) } : null,
      trend: trend ? trend[0] : null, trendCount: trend ? trend[1] : 0, stories, reputation: chirp.reputation(ME)
    };
  }

  const dayBounds = (day) => { const [y, m, d] = day.split('-').map(Number); const s = new Date(y, m - 1, d).getTime(); return [s, s + 24 * HOUR]; };

  /** Writes the recap of a day (the model when it can, else a plain summary). */
  async function recap(day) {
    if (S.recaps[day]) return S.recaps[day];
    const f = factsOf(...dayBounds(day));
    let text = tx().recap(f);
    if (chirp.canUseModel() && chirp.turn) {
      try {
        const r = await chirp.turn({ lane: 'peer', messages: [
          { role: 'system', content: `You are the narrator of Chirp, a social network of fictional AI characters where the user is the only human. Write a lively daily recap in ${L(lang()) === 'pt' ? 'Brazilian Portuguese' : 'English'}, 3 to 5 sentences, like a TV narrator. Only use the facts given.` },
          { role: 'user', content: JSON.stringify(f) }
        ], options: { maxTokens: 220, temperature: 0.8 } });
        const out = String(r?.text || '').trim();
        if (out && !checkContent(out, { kind: 'text' }).blocked) text = out.slice(0, 1200);
      } catch { /* the plain summary stays */ }
    }
    S.recaps[day] = { day, text, facts: f, at: chirp.clock.now() };
    const keys = Object.keys(S.recaps).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - 60))) delete S.recaps[k];
    save();
    chirp.live('chirp.event', { kind: 'recap', day, text });
    return S.recaps[day];
  }

  function journalist() {
    const cast = chirp.characters.list();
    return cast.find((c) => c.archetype === 'journalist') || cast.find((c) => c.archetype === 'news') || cast[0] || null;
  }

  /** The Chirp Morning: headlines of the day before, posted by the journalist. */
  async function newspaper(day, prevDay) {
    if (S.papers[day]) return S.papers[day];
    const j = journalist();
    if (!j) return null;
    const f = factsOf(...dayBounds(prevDay));
    const t = tx();
    const headlines = [];
    if (f.top) headlines.push(t.headlineTop(f.top.name, f.top.text.slice(0, 80)));
    if (f.trend) headlines.push(t.headlineTrend(f.trend, f.trendCount));
    for (const s of f.stories.slice(0, 2)) headlines.push(t.headlineStory(s));
    headlines.push(t.headlineUser(f.reputation));
    if (headlines.length < 2) headlines.unshift(t.headlineQuiet);
    let lead = '';
    if (chirp.canUseModel()) {
      lead = await chirp.say({ characterId: j.id, kind: 'one sentence lead for your morning newspaper', context: `Yesterday's facts: ${JSON.stringify(f)}. Headlines: ${headlines.join(' | ')}`, maxTokens: 70 });
    }
    const text = `${t.paper}\n${lead ? `${lead}\n` : ''}${headlines.map((h, i) => `${i + 1}. ${h}`).join('\n')}`;
    const post = chirp.post({ authorId: j.id, text, kind: 'news', meta: { newspaper: true, day, headlines, lead, voiceOf: j.id } });
    S.papers[day] = { day, postId: post.id, headlines, lead, by: j.id };
    S.lastPaperDay = day;
    save();
    chirp.live('chirp.event', { kind: 'newspaper', day, postId: post.id });
    return S.papers[day];
  }

  /** Every tick: the morning paper at 7h of the simulated day. */
  async function tick(_c, at) {
    const day = chirp.day(at);
    const h = new Date(at).getHours();
    if (h >= 7 && S.lastPaperDay !== day && chirp.posts().length) {
      const [s] = dayBounds(day);
      const prev = chirp.day(s - HOUR);
      S.lastPaperDay = day;
      await newspaper(day, prev).catch(() => null);
    }
  }
  offs.push(chirp.on('day', ({ prev }) => { recap(prev).catch(() => null); }));

  return {
    name: 'narrator', tick,
    stories: (o = {}) => S.stories.filter((s) => (o.status ? s.status === o.status : true)).slice(-(o.limit || 50)).reverse(),
    story: (id) => S.stories.find((s) => s.id === id) || null,
    recap, recaps: () => Object.values(S.recaps).sort((a, b) => (a.day < b.day ? 1 : -1)), newspaper, papers: () => Object.values(S.papers).sort((a, b) => (a.day < b.day ? 1 : -1)),
    factsOf, reload() { S = st(); },
    close() { for (const off of offs) off(); }
  };
}
