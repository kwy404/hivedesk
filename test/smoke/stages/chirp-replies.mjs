// Smoke stage "chirp-replies": Chirp replies are about the post they answer. The user posts 20 fixed chirps
// on different subjects in the PACKAGED app with the tiny chat model; the characters answer each one (the
// world always answers the user). A reply counts as on topic when it shares a content word (4 letters or
// more, compared by its first 5 letters so plurals and verb forms match) with the post. The stage fails when
// fewer than 60 percent of the replies are on topic, or when fewer than 10 posts got any reply.
// Detail: the share on topic, and every reply with its post, so a bad prompt is easy to read in the report.
import { tools } from '../lib/stage.mjs';
import { prepare, rest } from '../lib/chirp.mjs';

const POSTS = [
  'Finally baked my first sourdough bread after three days of feeding the starter.',
  'Is Rust really worth learning in 2026 or is Go enough for backend work?',
  'The bus was forty minutes late again and I missed my exam. Public transport here is a joke.',
  'Hot take: pineapple on pizza is delicious and I will not apologize.',
  'Just adopted a grey kitten named Pixel. She already broke a mug.',
  'My landlord raised the rent by thirty percent. Thinking about moving to another city.',
  'Watched the final of the football cup last night. That penalty was never a penalty.',
  'Started running every morning at six. Day four and my legs hate me.',
  'Quem mais acha que cafe sem acucar e muito melhor?',
  'Estudando para o ENEM e a redacao ainda me assusta. Alguma dica?',
  'Comprei uma moto usada e o mecanico disse que o motor esta pessimo.',
  'O preco do aluguel em Sao Paulo esta absurdo este ano.',
  'Which anime of the season deserves the hype? I need recommendations.',
  'My code compiled on the first try today and now I am suspicious.',
  'Planting tomatoes on my balcony this spring. Any tips for small pots?',
  'Got promoted to team lead today and I have no idea what I am doing.',
  'Thinking of selling my car and using only my bicycle in the city.',
  'The new phone update drained my battery in four hours.',
  'Learning guitar at forty. My fingers hurt but the chords are getting cleaner.',
  'Rainy Sunday, a blanket, hot chocolate and a long book. Perfect day.'
];

const words = (t) => new Set((String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[a-z0-9]{4,}/g) || []).map((w) => w.slice(0, 5)));
const COMMON = new Set(['that', 'this', 'with', 'have', 'what', 'just', 'your', 'from', 'about', 'there', 'they', 'para', 'muito', 'mais', 'voce', 'esta', 'isso', 'really', 'ainda', 'quem', 'como', 'today', 'thing', 'think', 'thinking']);
export const onTopic = (post, reply) => {
  const a = words(post);
  for (const w of words(reply.replace(/@\S+/g, ' '))) if (a.has(w) && !COMMON.has(w)) return true;
  return false;
};

export default async function chirpReplies(ctx) {
  const { fail, cmd, sleep } = tools(ctx);
  const detail = { posts: POSTS.length, answered: 0, onTopic: 0, share: 0, samples: [] };
  try {
    await prepare(cmd, { running: true, speed: 5, light: true, brain: 'auto' });
    const mine = [];
    for (const text of POSTS) mine.push({ text, id: (await cmd('chirp.post', { text })).id });
    // the world answers the user on its own; skips move its clock so replies are not held by the routine
    const end = Date.now() + 15 * 60000;
    while (Date.now() < end) {
      await cmd('chirp.skip', { minutes: 10 }, 240000).catch(() => {});
      let n = 0;
      for (const m of mine) {
        if (m.reply) { n++; continue; }
        const th = await cmd('chirp.thread', { id: m.id }).catch(() => null);
        const r = th?.replies?.find((x) => x.authorId !== 'me' && x.replyTo === m.id);
        if (r) { m.reply = r.text; n++; }
      }
      if (n >= POSTS.length) break;
      await sleep(3000);
    }
    for (const m of mine) {
      if (!m.reply) continue;
      detail.answered++;
      const ok = onTopic(m.text, m.reply);
      if (ok) detail.onTopic++;
      detail.samples.push({ ok, post: m.text.slice(0, 80), reply: m.reply.slice(0, 160) });
    }
  } finally { await rest(cmd); }
  detail.share = detail.answered ? Math.round((detail.onTopic / detail.answered) * 100) : 0;
  if (detail.answered < 10) fail(`only ${detail.answered} of ${POSTS.length} posts got a reply`, detail);
  if (detail.share < 60) fail(`only ${detail.share} percent of the replies are about their post`, detail);
  return { ok: true, detail };
}
