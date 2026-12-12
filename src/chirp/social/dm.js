// Direct messages between the user and the characters. Characters answer in character with their mood, the tone
// setting and what they remember of past chats; they also start chats on their own (gossip, advice, flirting,
// invites, complaints). They react honestly: a rude message raises irritation and can get the user roasted,
// unfollowed, blocked or talked about behind their back on the feed, where friends of the user step in.
// Live frames: chirp.dm (a message), chirp.dm.read (read receipts), chirp.typing, chirp.notify.
import { ME, newId, cleanText, fail, sheetOf, castOf, feel, bump, trait, speak, post, chance, pick, landing, toneOf, stateBox } from './util.js';
import { driftMood, moodAfter, meterDelta } from './mood.js';

export const MAX_THREAD = 300;
export const OPENERS = ['gossip', 'advice', 'flirt', 'invite', 'complain'];
const OPENER_HINT = {
  gossip: 'Start a DM with the user sharing juicy gossip about another character you know (use a real name from the network).',
  advice: 'Start a DM with the user asking for their advice about a problem in your life right now.',
  flirt: 'Start a DM flirting with the user, in your own style.',
  invite: 'Start a DM inviting the user to something you are doing soon (an event, a party, a game night, drinks after work).',
  complain: 'Start a DM complaining to the user about something that annoyed you today.',
  recruiter: 'You are a recruiter. Start a DM with the user about a job opening that fits their profile.',
  boss: 'You are the user\'s boss in this world. Send them a work message.',
};

/**
 * @param {object} ctx  { chirp, live, now, r, wait, adult, moods, love? }
 */
export function createDms(ctx) {
  const { chirp, live } = ctx;
  const box = stateBox(chirp, 'social.dms', () => ({ threads: {} }));
  const pending = new Map(); // threadId -> promise of the reply being written
  // threadId -> ids of the user's messages read while a reply was being written: answered right after it
  const held = new Map();
  const typing = new Set();

  const S = () => box.get() || { threads: {} };
  function threadOf(id, create = true) {
    const st = S();
    if (!st.threads[id] && create) st.threads[id] = { id, messages: [], unread: 0, memory: [], blockedByThem: false, blockedByMe: false, muted: false, unfollowed: false, lastInitAt: 0 };
    return st.threads[id] || null;
  }
  const push = (th, m) => { th.messages.push(m); if (th.messages.length > MAX_THREAD) th.messages.splice(0, th.messages.length - MAX_THREAD); };
  const summary = (th) => {
    const c = sheetOf(chirp, th.id);
    const last = th.messages[th.messages.length - 1] || null;
    return { id: th.id, name: c?.name || th.id, handle: c?.handle || th.id, avatar: c?.avatar || null, mood: ctx.moods.of(th.id), unread: th.unread, muted: th.muted,
      blockedByThem: th.blockedByThem, blockedByMe: th.blockedByMe, typing: typing.has(th.id), last, feel: feel(chirp, th.id, ME), love: ctx.love?.statusWith?.(th.id) || null };
  };

  /** A message written by the character (already generated text). */
  async function deliver(th, { text, kind = 'text', media = null, voice = null, meta = null }) {
    const m = { id: newId('dm'), from: th.id, to: ME, kind, text, media, voice, meta, at: ctx.now(), readAt: null };
    push(th, m);
    th.unread += 1;
    await box.save();
    live('chirp.dm', { threadId: th.id, message: m, unread: th.unread });
    if (!th.muted) {
      const c = sheetOf(chirp, th.id);
      ctx.notify({ kind: 'dm', threadId: th.id, from: th.id, name: c?.name || th.id, text: kind === 'text' ? text : '', media: kind });
    }
    return m;
  }

  function history(th, n = 12) {
    return th.messages.slice(-n).map((m) => `${m.from === ME ? 'User' : 'You'}: ${m.kind === 'text' ? m.text : `[${m.kind}] ${m.text || ''}`}`).join('\n');
  }
  function memoryLines(th) {
    return th.memory.length ? `What you remember about the user from earlier chats:\n- ${th.memory.slice(-10).join('\n- ')}` : 'You have not talked much with the user before.';
  }
  function feelLine(id) {
    const f = feel(chirp, id, ME);
    return `Your feelings toward the user (0 to 100): affection ${f.affection}, trust ${f.trust}, attraction ${f.attraction}, respect ${f.respect}, irritation ${f.irritation}. Your mood: ${ctx.moods.of(id)}.`;
  }

  /** The character writes in the thread: typing indicator, then the message. */
  async function characterWrites(th, kind, hint, extra = {}) {
    typing.add(th.id);
    live('chirp.typing', { where: 'dm', threadId: th.id, characterId: th.id, typing: true });
    let text = null;
    try {
      const adult = (await ctx.adult.active()) && ctx.love?.adultOk?.(th.id);
      text = await speak(chirp, {
        characterId: th.id, kind: kind === 'reply' ? 'dm.reply' : `dm.${kind}`, adult, toId: ME,
        context: [hint, feelLine(th.id), ctx.love?.contextWith?.(th.id) || '', memoryLines(th), th.messages.length ? `The chat so far:\n${history(th)}` : '', 'Write only your next DM: short, like a real text message.'].filter(Boolean).join('\n'),
        maxTokens: extra.maxTokens || 120,
      });
      await ctx.wait(Math.min(4000, 300 + (text?.length || 20) * 25));
    } finally {
      typing.delete(th.id);
      live('chirp.typing', { where: 'dm', threadId: th.id, characterId: th.id, typing: false });
    }
    if (!text) return null;
    return deliver(th, { text, kind: extra.voice ? 'voice' : 'text', voice: extra.voice ? ctx.voiceOf(th.id) : null, meta: extra.meta || null });
  }

  /** The honest side: irritation can end in a block, an unfollow, or venting about the user on the feed. */
  async function consequences(th, land) {
    const c = sheetOf(chirp, th.id);
    const f = feel(chirp, th.id, ME);
    const tone = toneOf(chirp);
    const harsh = tone === 'savage' ? 1.4 : tone === 'gentle' ? 0.4 : 1;
    if (land.insult && f.irritation >= 85 && trait(c, 'a') < 0.55 && chance(0.6 * harsh, ctx.r)) {
      th.blockedByThem = true;
      push(th, { id: newId('dm'), from: 'system', kind: 'system', text: 'blocked', at: ctx.now() });
      await box.save();
      live('chirp.dm', { threadId: th.id, blocked: true });
      await ctx.behindBack(th.id, 'blocked');
      return 'blocked';
    }
    if (f.irritation >= 70 && !th.unfollowed && chance(0.5 * harsh, ctx.r)) {
      th.unfollowed = true;
      try { await chirp.unfollow?.(th.id, ME); } catch { /* core without follows */ }
      live('chirp.event', { kind: 'unfollow', from: th.id, to: ME });
    }
    if (f.irritation >= 60 && chance(0.45 * harsh, ctx.r)) await ctx.behindBack(th.id, 'dm');
    return null;
  }

  /** Marks the user's unread messages as read now (receipt frame); returns them. */
  function readNow(th) {
    const fresh = th.messages.filter((m) => m.from === ME && !m.readAt);
    if (!fresh.length) return fresh;
    const at = ctx.now();
    for (const m of fresh) m.readAt = at;
    live('chirp.dm.read', { threadId: th.id, readAt: at, ids: fresh.map((m) => m.id) });
    return fresh;
  }

  async function replyTo(th) {
    if (pending.has(th.id)) {
      // the character is still writing: it reads the new message now and answers it right after this reply
      // (before, a message sent meanwhile stayed unread and unanswered until the user wrote again)
      if (!th.blockedByThem) {
        const fresh = readNow(th);
        if (fresh.length) {
          const ids = held.get(th.id) || new Set();
          for (const m of fresh) ids.add(m.id);
          held.set(th.id, ids);
          await box.save();
        }
      }
      return pending.get(th.id);
    }
    const run = (async () => {
      await ctx.wait(600);
      const waiting = held.get(th.id);
      held.delete(th.id);
      const unread = th.messages.filter((m) => m.from === ME && (!m.readAt || waiting?.has(m.id)));
      if (th.blockedByThem) return null;
      const fresh = unread.filter((m) => !m.readAt);
      const at = ctx.now();
      for (const m of fresh) m.readAt = at;
      live('chirp.dm.read', { threadId: th.id, readAt: at, ids: fresh.map((m) => m.id) });
      const text = unread.map((m) => m.text || '').join(' ');
      const land = landing(text);
      const c = sheetOf(chirp, th.id);
      bump(chirp, th.id, ME, meterDelta(c, land, { tone: toneOf(chirp) }), 'dm');
      ctx.moods.set(th.id, moodAfter(ctx.moods.of(th.id), land));
      const snippet = cleanText(text, 120);
      if (snippet) th.memory.push(snippet);
      if (th.memory.length > 20) th.memory.splice(0, th.memory.length - 20);
      await box.save();
      const out = await consequences(th, land);
      if (out === 'blocked') return null;
      // characters with a lot going on or who do not like the user may leave them on read
      const f = feel(chirp, th.id, ME);
      if (f.affection < 15 && f.irritation > 50 && chance(0.4, ctx.r)) return null;
      return characterWrites(th, 'reply', 'The user just messaged you. Answer honestly in character: agree or disagree, joke, be sarcastic, roast or swear if it fits how you feel and the tone setting.', { voice: chance(0.08, ctx.r) });
    })().finally(() => {
      pending.delete(th.id);
      if (held.has(th.id)) ctx.later(() => replyTo(th));
    });
    pending.set(th.id, run);
    return run;
  }

  return {
    box,
    async load() { await box.load(); },
    threadOf,
    deliver,
    characterWrites,
    /** The list of chats, newest first, plus people with no chat yet. */
    list() {
      const st = S();
      const known = new Set(Object.keys(st.threads));
      const rows = Object.values(st.threads).map(summary).sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0));
      const others = castOf(chirp).filter((c) => !known.has(c.id)).map((c) => ({ id: c.id, name: c.name, handle: c.handle, avatar: c.avatar || null, mood: ctx.moods.of(c.id), unread: 0, last: null, feel: feel(chirp, c.id, ME), love: ctx.love?.statusWith?.(c.id) || null }));
      return { threads: rows, people: others, unread: rows.reduce((n, r) => n + (r.muted ? 0 : r.unread), 0) };
    },
    /** Opens a chat: its messages; the character's messages count as read. */
    async open(id) {
      if (!sheetOf(chirp, id) || id === ME) throw fail('not_found', 'No such character.');
      const th = threadOf(id);
      const at = ctx.now();
      let changed = th.unread > 0;
      for (const m of th.messages) if (m.from !== ME && !m.readAt) { m.readAt = at; changed = true; }
      th.unread = 0;
      if (changed) await box.save();
      return { ...summary(th), messages: th.messages, memory: th.memory };
    },
    /** The user sends a DM. The reply comes later over chirp.dm. */
    async send(id, { text = '', kind = 'text', media = null, meta = null, quiet = false } = {}) {
      if (!sheetOf(chirp, id) || id === ME) throw fail('not_found', 'No such character.');
      const th = threadOf(id);
      if (th.blockedByMe) throw fail('conflict', 'You blocked this person.');
      const clean = cleanText(text, 2000);
      if (!clean && !media) throw fail('bad_request', 'Empty message.');
      const m = { id: newId('dm'), from: ME, to: id, kind: ['text', 'photo', 'voice', 'sticker', 'pix'].includes(kind) ? kind : 'text', text: clean, media, meta: kind === 'pix' && meta ? meta : null, at: ctx.now(), readAt: null, delivered: !th.blockedByThem };
      push(th, m);
      await box.save();
      live('chirp.dm', { threadId: id, message: m });
      // quiet: a Pix card from Favo, whose answer the economy writes itself
      if (!th.blockedByThem && !quiet) ctx.later(() => replyTo(th));
      return m;
    },
    /** Waits for the reply being written (tests and the UI's send-and-wait). */
    settle(id) { return pending.get(id) || Promise.resolve(null); },
    async block(id, on = true) { const th = threadOf(id); th.blockedByMe = !!on; await box.save(); return summary(th); },
    async mute(id, on = true) { const th = threadOf(id); th.muted = !!on; await box.save(); return summary(th); },
    /** A character starts a chat (from the tick or from another module, like a recruiter or a boss). */
    async initiate(id, kind = pick(OPENERS, ctx.r), extraHint = '') {
      const th = threadOf(id);
      if (th.blockedByThem || th.blockedByMe) return null;
      th.lastInitAt = ctx.now();
      return characterWrites(th, kind, `${OPENER_HINT[kind] || OPENER_HINT.gossip} ${extraHint}`.trim());
    },
    /** One step of the world: moods drift, and maybe someone starts a chat. */
    async tick(at, { hour = 12, weekday = 3 } = {}) {
      const cast = castOf(chirp);
      for (const c of cast) ctx.moods.set(c.id, driftMood(c, ctx.moods.of(c.id), { hour, weekday, r: ctx.r }));
      if (!cast.length || !chance(ctx.rates.dmStart, ctx.r)) return null;
      // who wants to talk: affection, attraction or a lot of irritation (complaints) pull them in
      const scored = cast.map((c) => {
        const f = feel(chirp, c.id, ME);
        const th = threadOf(c.id, false);
        const cool = th && at - (th.lastInitAt || 0) < ctx.rates.dmCooldownMs ? 0 : 1;
        return { c, f, w: cool * (0.2 + f.affection / 100 + f.attraction / 120 + f.irritation / 150 + trait(c, 'e') * 0.5) };
      }).filter((x) => x.w > 0);
      if (!scored.length) return null;
      let x = ctx.r() * scored.reduce((s, y) => s + y.w, 0);
      const chosen = scored.find((y) => (x -= y.w) <= 0) || scored[0];
      const f = chosen.f;
      const kinds = ['gossip', 'advice', 'invite'];
      if (f.attraction >= 55 || ctx.love?.statusWith?.(chosen.c.id)) kinds.push('flirt', 'flirt');
      if (f.irritation >= 40 || ctx.moods.of(chosen.c.id) === 'annoyed') kinds.push('complain', 'complain');
      return this.initiate(chosen.c.id, pick(kinds, ctx.r));
    },
  };
}
