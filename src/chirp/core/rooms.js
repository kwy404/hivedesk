// Live audio rooms: a character hosts a room on a topic, two to four speakers talk in turns (the window reads
// each line aloud with the speaker's local voice, src/voice), and the user can join and speak by text or by
// voice (the window turns speech into text first). Lines come every few real seconds at any speed, so the
// room can be listened to.
import { ME } from './world.js';
import { NATURAL_VOICES, TTS_VOICES } from '../../voice/catalog.js';
import { hashOf } from './characters.js';

const FEMALE = new Set(['clara', 'dora', 'fiona', 'heart', 'lucia', 'camille', 'siwis', 'greta', 'giulia', 'sara', 'yui', 'jiwoo', 'anna']);

/** The local voice of a character for a language, with its own speed: { voice, rate, lang }. */
export function voiceFor(c, lang = 'en') {
  const locale = String(lang).startsWith('pt') ? 'pt-BR' : String(lang);
  const all = [...NATURAL_VOICES, ...TTS_VOICES].filter((v) => v.locale === locale);
  const female = /\b(female|woman|girl|singer female)\b/i.test(c?.voice || '');
  const male = /\bmale\b/i.test(c?.voice || '') && !female;
  const sexOf = (v) => (FEMALE.has(String(v.label || '').toLowerCase()) ? 'f' : 'm');
  const fit = all.filter((v) => (female ? sexOf(v) === 'f' : male ? sexOf(v) === 'm' : true));
  const list = fit.length ? fit : all;
  const h = hashOf(c?.id || 'x');
  const v = list.length ? list[h % list.length] : null;
  const old = (c?.age || 30) > 60;
  const rate = Math.round((old ? 0.88 : 0.94 + ((h >> 8) % 14) / 100) * 100) / 100;
  return { voice: v?.id || null, rate, lang: locale };
}

export function createRooms({ chirp, now = Date.now, gapMs = 7000 }) {
  /** @type {Map<string, any>} */
  const rooms = new Map();
  for (const r of chirp.store.get('rooms', []) || []) if (!r.live) rooms.set(r.id, r);
  const save = () => chirp.store.set('rooms', [...rooms.values()].slice(-30));
  const rnd = chirp.rnd;
  const summary = (r) => ({ id: r.id, hostId: r.hostId, topic: r.topic, speakers: r.speakers, live: r.live, listeners: r.listeners, startedAt: r.startedAt, endedAt: r.endedAt || null, lines: r.lines.length, meIn: r.meIn });

  function start({ hostId, topic, speakers = [] } = {}) {
    const host = chirp.characters.get(hostId) || [...chirp.characters.list()].sort((a, b) => b.traits.e - a.traits.e)[0];
    if (!host) throw Object.assign(new Error('Nobody is around to host.'), { code: 'conflict' });
    const others = chirp.affection.ranked(host.id, chirp.characters.list().map((c) => c.id)).map((x) => x.id);
    const guests = [...new Set([...speakers.filter((id) => chirp.characters.has(id) && id !== host.id), ...others.slice(0, 1), ...others.slice(-1)])].slice(0, 3);
    const r = {
      id: `room_${now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, hostId: host.id,
      topic: String(topic || host.topics[0] || 'life').slice(0, 120), speakers: [host.id, ...guests], listeners: 3 + Math.floor(rnd() * 40),
      lines: [], live: true, startedAt: chirp.clock.now(), nextAt: now() + 1500, turn: 0, maxLines: 16 + Math.floor(rnd() * 10), meIn: false, pending: null
    };
    rooms.set(r.id, r);
    chirp.post({ authorId: host.id, text: `${String(chirp.settings.lang).startsWith('pt') ? 'Ao vivo agora' : 'Live now'}: ${r.topic}`, kind: 'audio', meta: { roomId: r.id } });
    chirp.live('chirp.room', { action: 'start', room: summary(r) });
    save();
    return summary(r);
  }

  function addLine(r, who, text) {
    const c = who === ME ? null : chirp.characters.get(who);
    const line = { who, text: String(text).slice(0, 600), at: chirp.clock.now(), ...(c ? { voice: voiceFor(c, chirp.settings.lang) } : {}) };
    r.lines.push(line);
    chirp.live('chirp.room', { action: 'line', id: r.id, line });
    return line;
  }

  async function next(r) {
    if (r.pending) return;
    const speaker = r.lines.length >= r.maxLines ? r.hostId : r.speakers[r.turn % r.speakers.length];
    r.turn++;
    const c = chirp.characters.get(speaker);
    if (!c) return;
    const lastLines = r.lines.slice(-6).map((l) => `${l.who === ME ? 'The user (human)' : '@' + (chirp.person(l.who)?.handle || l.who)}: ${l.text}`).join('\n');
    const userSpoke = r.lines.length && r.lines[r.lines.length - 1].who === ME;
    const closing = r.lines.length >= r.maxLines;
    const ctx = `You are ${speaker === r.hostId ? 'hosting' : 'a speaker in'} a live audio room about "${r.topic}" with ${r.speakers.filter((x) => x !== speaker).map((x) => '@' + chirp.person(x)?.handle).join(', ')}${r.meIn ? ' and the user (the only human) is in the room' : ''}.\n${lastLines ? `So far:\n${lastLines}\n` : ''}${closing ? 'Wrap up and close the room in one or two sentences.' : userSpoke ? 'Answer what the user just said, spoken style.' : 'Say your next line, spoken style, one to three sentences.'}`;
    chirp.live('chirp.room', { action: 'speaking', id: r.id, who: speaker });
    r.pending = chirp.say({ characterId: speaker, kind: 'spoken line', context: ctx, maxTokens: 90, lane: userSpoke ? 'owner' : 'peer' })
      .then((text) => { addLine(r, speaker, text); if (closing) end(r.id); })
      .catch(() => null)
      .finally(() => { r.pending = null; r.nextAt = now() + gapMs; save(); });
    await r.pending;
  }

  function end(id) {
    const r = rooms.get(id);
    if (!r || !r.live) return false;
    r.live = false;
    r.endedAt = chirp.clock.now();
    chirp.live('chirp.room', { action: 'end', room: summary(r) });
    save();
    return true;
  }

  async function tick(_c, at) {
    for (const r of rooms.values()) if (r.live && now() >= r.nextAt) await next(r);
    // now and then an outgoing character goes live (one room at a time)
    const liveCount = [...rooms.values()].filter((r) => r.live).length;
    if (!liveCount && chirp.settings.running && rnd() < 0.0005 * Math.max(1, chirp.clock.speed() / 5)) {
      const h = new Date(at).getHours();
      if (h >= 10 && h <= 23) { try { start({}); } catch { /* nobody */ } }
    }
  }

  return {
    name: 'rooms', tick, start, end,
    list: () => [...rooms.values()].sort((a, b) => b.startedAt - a.startedAt).map(summary),
    get: (id) => { const r = rooms.get(id); return r ? { ...summary(r), lines: r.lines } : null; },
    join(id) { const r = rooms.get(id); if (!r?.live) return null; r.meIn = true; r.listeners++; chirp.live('chirp.room', { action: 'join', id, who: ME }); return { ...summary(r), lines: r.lines }; },
    leave(id) { const r = rooms.get(id); if (!r) return false; r.meIn = false; chirp.live('chirp.room', { action: 'leave', id, who: ME }); return true; },
    /** The user speaks in a room: the next speaker answers right away. */
    say(id, text) {
      const r = rooms.get(id);
      if (!r?.live) throw Object.assign(new Error('The room has ended.'), { code: 'conflict' });
      const line = addLine(r, ME, text);
      r.meIn = true;
      r.nextAt = now();
      for (const c of r.speakers) chirp.affection.bump(c, ME, 0.8, 'spoke in my room');
      return line;
    }
  };
}
