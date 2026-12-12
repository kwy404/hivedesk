// Group chats like real life: family, work, friends, college, condo and fan groups with the user and characters.
// Text, voice notes in the characters' voices, photos, stickers made from pictures, polls, events with RSVP,
// replies, reactions, mentions, admins who add, remove and mute people, dramatic exits, renames, pins, read
// receipts, typing, muted groups and unread badges. The user creates groups and adds characters.
// Live frames: chirp.group (a message or a change), chirp.typing (where: 'group'), chirp.notify.
import { ME, newId, cleanText, fail, sheetOf, castOf, feel, bump, trait, speak, chance, pick, stateBox, landing, DAY } from './util.js';

export const KINDS = ['family', 'work', 'friends', 'college', 'condo', 'fans', 'custom'];
export const REACTIONS = ['like', 'love', 'laugh', 'wow', 'sad', 'angry'];
export const MAX_GROUP = 400;
const MSG_KINDS = ['text', 'voice', 'photo', 'sticker', 'poll', 'event'];

// How each kind of group talks, and the roles characters take in it.
const STYLE = {
  family: { roles: ['aunt', 'uncle', 'cousin', 'mother', 'father'], hint: 'This is the family group. The aunt sends good morning images and dubious forwarded news chains; the uncle argues politics in a balanced, fictional way (no real politicians); someone asks who is coming to Sunday lunch.' },
  work: { roles: ['boss', 'coworker', 'coworker-ok', 'intern'], hint: 'This is the work group. The boss sends messages on Sunday night, someone answers "ok" to everything, deadlines, meetings, who took the last coffee.' },
  friends: { roles: ['friend'], hint: 'This is the friends group. Memes, inside jokes and plans that never happen.' },
  college: { roles: ['classmate', 'class-rep'], hint: 'This is the college group. Who has the notes, exam panic, group project drama.' },
  condo: { roles: ['syndic', 'neighbor'], hint: 'This is the condo group. Complaints about noise, the parking spot, the elevator, the gym, packages.' },
  fans: { roles: ['fan', 'moderator'], hint: 'This is a fan group about a shared interest. Theories, hype, ratings and arguments as fans do (no copyrighted characters reproduced).' },
  custom: { roles: ['member'], hint: 'This is a group chat the user created.' },
};
const SEED = [
  { kind: 'family', size: 5 }, { kind: 'work', size: 5 }, { kind: 'friends', size: 4 },
  { kind: 'college', size: 4 }, { kind: 'condo', size: 5 }, { kind: 'fans', size: 5 },
];

/** @param {object} ctx { chirp, live, now, r, wait, later, moods, media, rates } */
export function createGroups(ctx) {
  const { chirp, live } = ctx;
  const box = stateBox(chirp, 'social.groups', () => ({ groups: {}, seeded: false, stickers: [] }));
  const S = () => box.get() || { groups: {}, stickers: [] };
  const typing = new Map(); // groupId -> Set(ids)

  function get(id) {
    const g = S().groups[id];
    if (!g) throw fail('not_found', 'No such group.');
    return g;
  }
  const isAdmin = (g, who) => g.admins.includes(who);
  const mutedNow = (g, who) => (g.mutedMembers[who] || 0) > ctx.now();
  const view = (g) => ({ id: g.id, name: g.name, kind: g.kind, members: g.members.map((id) => ({ id, name: sheetOf(chirp, id)?.name || id, role: g.roles[id] || null, admin: isAdmin(g, id), muted: mutedNow(g, id) })),
    admins: g.admins, unread: g.unread, muted: g.muted, pinned: g.pinned, last: g.messages[g.messages.length - 1] || null, left: !g.members.includes(ME), createdBy: g.createdBy, typing: [...(typing.get(g.id) || [])] });

  function push(g, m) {
    g.messages.push(m);
    if (g.messages.length > MAX_GROUP) g.messages.splice(0, g.messages.length - MAX_GROUP);
    if (m.from !== ME) g.unread += 1;
    return m;
  }
  function system(g, what, data = {}) {
    return push(g, { id: newId('gm'), from: 'system', kind: 'system', text: what, data, at: ctx.now(), reactions: {}, readBy: {} });
  }
  async function emit(g, m, extra = {}) {
    await box.save();
    live('chirp.group', { groupId: g.id, message: m || null, group: view(g), ...extra });
    if (m && m.from !== ME && m.from !== 'system' && !g.muted && g.members.includes(ME)) {
      const mentioned = (m.mentions || []).includes(ME);
      ctx.notify({ kind: 'group', groupId: g.id, group: g.name, from: m.from, name: sheetOf(chirp, m.from)?.name || m.from, text: m.kind === 'text' ? m.text : '', media: m.kind, mention: mentioned });
    }
  }
  const mentionsIn = (g, text) => {
    const out = [];
    const low = String(text || '').toLowerCase();
    for (const id of g.members) {
      const c = id === ME ? null : sheetOf(chirp, id);
      if (id === ME && /@(me|eu|voce|you)\b/.test(low)) out.push(ME);
      if (c && (low.includes(`@${String(c.handle || '').toLowerCase()}`) || low.includes(`@${String(c.name || '').split(' ')[0].toLowerCase()}`))) out.push(id);
    }
    return [...new Set(out)];
  };

  async function make({ name, kind = 'custom', members = [], by = ME, roles = {} }) {
    const st = S();
    const k = KINDS.includes(kind) ? kind : 'custom';
    const ids = [...new Set([by, ME, ...members].filter((id) => id === ME || sheetOf(chirp, id)))];
    const g = { id: newId('g'), name: cleanText(name, 60) || k, kind: k, members: ids, admins: [by], roles, mutedMembers: {}, muted: false, pinned: [], messages: [], unread: 0, createdBy: by, createdAt: ctx.now(), polls: {}, lastBeatAt: 0 };
    st.groups[g.id] = g;
    system(g, 'created', { by });
    await emit(g, null);
    return g;
  }

  /** Characters write in a group: typing indicator, then text (or a voice note). */
  async function characterWrites(g, who, hint, { replyTo = null, voice = false } = {}) {
    if (!g.members.includes(who) || mutedNow(g, who)) return null;
    const set = typing.get(g.id) || new Set();
    typing.set(g.id, set.add(who));
    live('chirp.typing', { where: 'group', groupId: g.id, characterId: who, typing: true });
    let text = null;
    try {
      const recent = g.messages.slice(-12).filter((m) => m.kind !== 'system').map((m) => `${m.from === ME ? 'User' : sheetOf(chirp, m.from)?.name || m.from}: ${m.kind === 'text' || m.kind === 'voice' ? m.text : `[${m.kind}]`}`).join('\n');
      const names = g.members.filter((id) => id !== who).map((id) => (id === ME ? 'the User' : `${sheetOf(chirp, id)?.name} (@${sheetOf(chirp, id)?.handle})`)).join(', ');
      text = await speak(chirp, {
        characterId: who, kind: `group.${g.kind}`,
        context: [STYLE[g.kind]?.hint || STYLE.custom.hint, `Group name: "${g.name}". Your role here: ${g.roles[who] || 'member'}. Other members: ${names}.`, `Your mood: ${ctx.moods.of(who)}.`, recent ? `Latest messages:\n${recent}` : 'The group is quiet.', hint, 'Write only your next message in the group, short, like a real group chat. Mention someone with @handle when you talk to them.'].join('\n'),
        maxTokens: 100,
      });
      await ctx.wait(Math.min(3500, 300 + (text?.length || 20) * 20));
    } finally {
      set.delete(who);
      live('chirp.typing', { where: 'group', groupId: g.id, characterId: who, typing: false });
    }
    if (!text) return null;
    const m = push(g, { id: newId('gm'), from: who, kind: voice ? 'voice' : 'text', text, voice: voice ? sheetOf(chirp, who)?.voice || null : null, replyTo, mentions: mentionsIn(g, text), at: ctx.now(), reactions: {}, readBy: { [who]: ctx.now() } });
    await emit(g, m);
    return m;
  }

  /** Characters read and react to the user's message; mentioned ones answer first. */
  async function answerUser(g, m) {
    const others = g.members.filter((id) => id !== ME && !mutedNow(g, id));
    if (!others.length) return [];
    await ctx.wait(500);
    const at = ctx.now();
    for (const id of others) m.readBy[id] = at;
    live('chirp.group.read', { groupId: g.id, messageId: m.id, readBy: Object.keys(m.readBy) });
    const land = landing(m.text);
    for (const id of others) if (land.insult || land.praise) bump(chirp, id, ME, { affection: land.praise * 2 - land.insult * 4, irritation: land.insult * 6 }, 'group');
    const first = m.mentions.filter((id) => others.includes(id));
    const pool = others.filter((id) => !first.includes(id)).sort(() => ctx.r() - 0.5);
    const speakers = [...first, ...pool.slice(0, first.length ? 1 : 1 + Math.floor(ctx.r() * 2))].slice(0, 3);
    const out = [];
    for (const id of speakers) {
      // a reaction instead of words, sometimes
      if (!first.includes(id) && chance(0.3, ctx.r)) {
        const r = pick(land.insult ? ['angry', 'wow'] : ['like', 'laugh', 'love'], ctx.r);
        m.reactions[r] = [...new Set([...(m.reactions[r] || []), id])];
        await emit(g, null, { reacted: m.id, message: m });
        continue;
      }
      const r = await characterWrites(g, id, `Reply to the User's message: "${m.text}". Be honest in character.`, { replyTo: m.id, voice: chance(0.1, ctx.r) });
      if (r) out.push(r);
    }
    return out;
  }

  return {
    box,
    async load() { await box.load(); },
    get, view,
    /** Seeds the six groups of real life from the cast, once. */
    async seed() {
      const st = S();
      const cast = castOf(chirp);
      if (st.seeded || cast.length < 3) return [];
      const made = [];
      for (const s of SEED) {
        const members = [...cast].sort(() => ctx.r() - 0.5).slice(0, Math.min(s.size, cast.length));
        const roles = {};
        const style = STYLE[s.kind];
        members.forEach((c, i) => { roles[c.id] = style.roles[i % style.roles.length]; });
        // the boss is the work group's admin; the oldest one runs the family group; the syndic runs the condo
        const lead = members.find((c) => ['boss', 'syndic'].includes(roles[c.id])) || [...members].sort((a, b) => b.age - a.age)[0];
        const g = await make({ name: s.kind, kind: s.kind, members: members.map((c) => c.id), by: lead.id, roles });
        g.nameKey = true; // the UI shows the kind's translated name until someone renames it
        made.push(g);
      }
      st.seeded = true;
      await box.save();
      return made.map(view);
    },
    list() { const st = S(); const rows = Object.values(st.groups).map(view).sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0)); return { groups: rows, unread: rows.reduce((n, g) => n + (g.muted || g.left ? 0 : g.unread), 0), stickers: st.stickers }; },
    async open(id) {
      const g = get(id);
      const at = ctx.now();
      for (const m of g.messages) if (!m.readBy?.[ME]) (m.readBy ||= {})[ME] = at;
      g.unread = 0;
      await box.save();
      return { ...view(g), messages: g.messages, nameKey: !!g.nameKey };
    },
    async create({ name, members = [], kind = 'custom' } = {}) {
      if (!cleanText(name, 60)) throw fail('bad_request', 'The group needs a name.');
      const g = await make({ name, kind, members, by: ME });
      for (const id of g.members.filter((x) => x !== ME).slice(0, 2)) ctx.later(() => characterWrites(g, id, 'You were just added to this new group by the User. Say something in character.'));
      return view(g);
    },
    /** The user writes: text, voice note, photo, sticker, poll or event. */
    async send(id, { kind = 'text', text = '', media = null, replyTo = null, poll = null, event = null } = {}) {
      const g = get(id);
      if (!g.members.includes(ME)) throw fail('conflict', 'You are not in this group.');
      if (mutedNow(g, ME)) throw fail('forbidden', 'An admin muted you in this group.');
      const k = MSG_KINDS.includes(kind) ? kind : 'text';
      const clean = cleanText(text, 2000);
      if (k === 'text' && !clean) throw fail('bad_request', 'Empty message.');
      if (['photo', 'sticker', 'voice'].includes(k) && !media) throw fail('bad_request', 'Nothing attached.');
      const m = { id: newId('gm'), from: ME, kind: k, text: clean, media, replyTo, mentions: mentionsIn(g, clean), at: ctx.now(), reactions: {}, readBy: { [ME]: ctx.now() } };
      if (k === 'poll') {
        const opts = (poll?.options || []).map((o) => cleanText(o, 80)).filter(Boolean).slice(0, 8);
        if (!clean || opts.length < 2) throw fail('bad_request', 'A poll needs a question and two options.');
        m.poll = { options: opts.map((o) => ({ text: o, votes: [] })), multi: !!poll?.multi };
      }
      if (k === 'event') {
        if (!clean) throw fail('bad_request', 'The event needs a title.');
        m.event = { title: clean, at: Number(event?.at) || ctx.now() + DAY, place: cleanText(event?.place, 120), rsvp: { [ME]: 'yes' } };
      }
      push(g, m);
      await emit(g, m);
      ctx.later(async () => {
        if (k === 'poll') await this.charactersVote(g.id, m.id);
        else if (k === 'event') await this.charactersRsvp(g.id, m.id);
        else await answerUser(g, m);
      });
      return m;
    },
    settle: () => ctx.flush(),
    async react(id, msgId, reaction, who = ME) {
      const g = get(id);
      const m = g.messages.find((x) => x.id === msgId);
      if (!m) throw fail('not_found', 'No such message.');
      if (!REACTIONS.includes(reaction)) throw fail('bad_request', 'Unknown reaction.');
      const list = new Set(m.reactions[reaction] || []);
      if (list.has(who)) list.delete(who); else list.add(who);
      m.reactions[reaction] = [...list];
      await emit(g, null, { reacted: m.id, message: m });
      return m;
    },
    async vote(id, msgId, option, who = ME) {
      const g = get(id);
      const m = g.messages.find((x) => x.id === msgId && x.poll);
      if (!m) throw fail('not_found', 'No such poll.');
      const i = Number(option);
      if (!m.poll.options[i]) throw fail('bad_request', 'No such option.');
      if (!m.poll.multi) for (const o of m.poll.options) o.votes = o.votes.filter((v) => v !== who);
      const o = m.poll.options[i];
      o.votes = o.votes.includes(who) ? o.votes.filter((v) => v !== who) : [...o.votes, who];
      await emit(g, null, { message: m });
      return m;
    },
    async rsvp(id, msgId, answer, who = ME) {
      const g = get(id);
      const m = g.messages.find((x) => x.id === msgId && x.event);
      if (!m) throw fail('not_found', 'No such event.');
      if (!['yes', 'no', 'maybe'].includes(answer)) throw fail('bad_request', 'yes, no or maybe.');
      m.event.rsvp[who] = answer;
      await emit(g, null, { message: m });
      return m;
    },
    async charactersVote(id, msgId) {
      const g = get(id);
      const m = g.messages.find((x) => x.id === msgId && x.poll);
      if (!m) return null;
      for (const who of g.members.filter((x) => x !== ME)) if (chance(0.75, ctx.r)) { const i = Math.floor(ctx.r() * m.poll.options.length); m.poll.options[i].votes.push(who); }
      await emit(g, null, { message: m });
      return m;
    },
    async charactersRsvp(id, msgId) {
      const g = get(id);
      const m = g.messages.find((x) => x.id === msgId && x.event);
      if (!m) return null;
      for (const who of g.members.filter((x) => x !== ME)) {
        const f = feel(chirp, who, m.from === ME ? ME : m.from);
        m.event.rsvp[who] = f.affection > 60 ? 'yes' : f.affection < 30 ? 'no' : pick(['yes', 'maybe', 'no'], ctx.r);
      }
      await emit(g, null, { message: m });
      const flake = g.members.find((x) => x !== ME && m.event.rsvp[x] === 'no');
      if (flake) await characterWrites(g, flake, `Someone created the event "${m.event.title}". Explain, in character, why you cannot go.`, { replyTo: m.id });
      return m;
    },
    async pin(id, msgId, on = true, who = ME) {
      const g = get(id);
      if (!g.messages.some((x) => x.id === msgId)) throw fail('not_found', 'No such message.');
      g.pinned = on ? [...new Set([msgId, ...g.pinned])].slice(0, 5) : g.pinned.filter((x) => x !== msgId);
      system(g, on ? 'pinned' : 'unpinned', { by: who, messageId: msgId });
      await emit(g, null);
      return view(g);
    },
    async rename(id, name, who = ME) {
      const g = get(id);
      const n = cleanText(name, 60);
      if (!n) throw fail('bad_request', 'Empty name.');
      const old = g.name;
      g.name = n; g.nameKey = false;
      const m = system(g, 'renamed', { by: who, from: old, to: n });
      await emit(g, m);
      return view(g);
    },
    async add(id, memberId, who = ME) {
      const g = get(id);
      if (!isAdmin(g, who)) throw fail('forbidden', 'Only admins add people.');
      if (!sheetOf(chirp, memberId)) throw fail('not_found', 'No such character.');
      if (!g.members.includes(memberId)) g.members.push(memberId);
      const m = system(g, 'added', { by: who, who: memberId });
      await emit(g, m);
      ctx.later(() => characterWrites(g, memberId, 'You were just added to this group. Greet it in character.'));
      return view(g);
    },
    async remove(id, memberId, who = ME) {
      const g = get(id);
      if (!isAdmin(g, who)) throw fail('forbidden', 'Only admins remove people.');
      g.members = g.members.filter((x) => x !== memberId);
      g.admins = g.admins.filter((x) => x !== memberId);
      const m = system(g, 'removed', { by: who, who: memberId });
      if (memberId !== ME) bump(chirp, memberId, who, { affection: -15, irritation: 25 }, 'removed from group');
      await emit(g, m);
      return view(g);
    },
    async setAdmin(id, memberId, on = true, who = ME) {
      const g = get(id);
      if (!isAdmin(g, who)) throw fail('forbidden', 'Only admins change admins.');
      g.admins = on ? [...new Set([...g.admins, memberId])] : g.admins.filter((x) => x !== memberId);
      const m = system(g, on ? 'admin' : 'unadmin', { by: who, who: memberId });
      await emit(g, m);
      return view(g);
    },
    async muteMember(id, memberId, minutes = 60, who = ME) {
      const g = get(id);
      if (!isAdmin(g, who)) throw fail('forbidden', 'Only admins mute people.');
      g.mutedMembers[memberId] = minutes > 0 ? ctx.now() + minutes * 60e3 : 0;
      const m = system(g, minutes > 0 ? 'silenced' : 'unsilenced', { by: who, who: memberId, minutes });
      await emit(g, m);
      return view(g);
    },
    /** Mutes the group for the user (no notifications, no badge in the total). */
    async mute(id, on = true) { const g = get(id); g.muted = !!on; await emit(g, null); return view(g); },
    async leave(id, who = ME, dramatic = '') {
      const g = get(id);
      if (dramatic) push(g, { id: newId('gm'), from: who, kind: 'text', text: dramatic, mentions: [], at: ctx.now(), reactions: {}, readBy: {} });
      g.members = g.members.filter((x) => x !== who);
      g.admins = g.admins.filter((x) => x !== who);
      if (!g.admins.length && g.members.length) g.admins.push(g.members.find((x) => x !== ME) || g.members[0]);
      const m = system(g, 'left', { who });
      await emit(g, m);
      return view(g);
    },
    /** A photo of the chat becomes a sticker in the user's pack. */
    async makeSticker({ media }) {
      const st = S();
      if (!media) throw fail('bad_request', 'No picture.');
      st.stickers = [media, ...st.stickers.filter((x) => x !== media)].slice(0, 60);
      await box.save();
      return st.stickers;
    },
    characterWrites,
    /** One step: a lively group gets a new message; now and then a poll, an event, a rename, a pin or a dramatic exit. */
    async tick(at, { hour = 12, weekday = 3 } = {}) {
      const st = S();
      if (!st.seeded) await this.seed();
      const groups = Object.values(st.groups).filter((g) => g.members.filter((x) => x !== ME).length >= 1);
      if (!groups.length || !chance(ctx.rates.groupBeat, ctx.r)) return null;
      // the clock picks the group: work on Sunday night and weekdays, family in the morning, friends at night
      const weight = (g) => 1 + (g.kind === 'family' && hour >= 6 && hour <= 9 ? 3 : 0) + (g.kind === 'work' && ((weekday === 0 && hour >= 19) || (weekday >= 1 && weekday <= 5 && hour >= 8 && hour <= 18)) ? 3 : 0)
        + (g.kind === 'friends' && hour >= 19 ? 2 : 0) + (g.kind === 'college' && hour >= 21 ? 2 : 0);
      let x = ctx.r() * groups.reduce((s, g) => s + weight(g), 0);
      const g = groups.find((y) => (x -= weight(y)) <= 0) || groups[0];
      const cast = g.members.filter((id) => id !== ME && !mutedNow(g, id));
      if (!cast.length) return null;
      const who = pick(cast, ctx.r);
      const roll = ctx.r();
      g.lastBeatAt = at;
      if (roll < 0.06 && cast.length > 2) {
        // a dramatic exit after a fight (the least happy member)
        const angry = [...cast].sort((a, b) => feel(chirp, b, g.createdBy).irritation - feel(chirp, a, g.createdBy).irritation)[0];
        const words = await speak(chirp, { characterId: angry, kind: 'group.leave', context: `You are leaving the group "${g.name}" dramatically after being fed up. Write your last message before leaving, one or two sentences.`, maxTokens: 70 });
        return this.leave(g.id, angry, words || '...');
      }
      if (roll < 0.10 && isAdmin(g, who)) {
        const n = await speak(chirp, { characterId: who, kind: 'group.rename', context: `Invent a new, funny name for the group chat "${g.name}" (${g.kind}). Only the name, at most 5 words.`, maxTokens: 20 });
        if (n) return this.rename(g.id, n.split('\n')[0].slice(0, 60), who);
      }
      if (roll < 0.15) {
        const q = await speak(chirp, { characterId: who, kind: 'group.poll', context: `${STYLE[g.kind]?.hint} Create a poll for the group. First line: the question. Next 2 to 4 lines: one option each.`, maxTokens: 80 });
        const lines = String(q || '').split('\n').map((l) => l.replace(/^[-*\d.)\s]+/, '').trim()).filter(Boolean);
        if (lines.length >= 3) {
          const m = push(g, { id: newId('gm'), from: who, kind: 'poll', text: lines[0], poll: { options: lines.slice(1, 5).map((t) => ({ text: t, votes: [] })), multi: false }, mentions: [], at, reactions: {}, readBy: {} });
          await emit(g, m);
          await this.charactersVote(g.id, m.id);
          return m;
        }
      }
      if (roll < 0.20 && ['friends', 'work', 'family', 'fans'].includes(g.kind)) {
        const title = await speak(chirp, { characterId: who, kind: 'group.event', context: `${STYLE[g.kind]?.hint} Invite the group to an event (after-work drinks, a barbecue, a game night, Sunday lunch). Only the event title, a few words.`, maxTokens: 24 });
        if (title) {
          const m = push(g, { id: newId('gm'), from: who, kind: 'event', text: title.split('\n')[0].slice(0, 80), event: { title: title.split('\n')[0].slice(0, 80), at: at + DAY * (1 + Math.floor(ctx.r() * 4)), place: '', rsvp: { [who]: 'yes' } }, mentions: [], at, reactions: {}, readBy: {} });
          await emit(g, m);
          await this.charactersRsvp(g.id, m.id);
          return m;
        }
      }
      if (roll < 0.25 && g.kind === 'family') {
        const shot = await ctx.photoOf?.(who, 'a good morning greeting card image with flowers and a sunrise, no text');
        if (shot) { const m = push(g, { id: newId('gm'), from: who, kind: 'photo', text: '', media: shot, mentions: [], at, reactions: {}, readBy: {} }); await emit(g, m); return m; }
      }
      const m = await characterWrites(g, who, trait(sheetOf(chirp, who), 'e') > 0.6 ? 'Start a new topic.' : 'Continue the conversation or start something small.', { voice: chance(0.12, ctx.r) });
      if (m && g.messages.length > 6 && chance(0.05, ctx.r) && isAdmin(g, who)) await this.pin(g.id, m.id, true, who);
      return m;
    },
  };
}
