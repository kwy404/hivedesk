// World events: an election inside the network, the Chirp Cup final, a blackout where "the matrix went down",
// a bombshell the user injects ("a breaking story drops now") and anything the user schedules for later.
// Events run on the simulation clock; reactions to what the user injects start within seconds.
import { ME } from './world.js';

const HOUR = 3600e3;
const MIN = 60e3;
export const EVENT_KINDS = ['election', 'cup', 'blackout', 'bombshell', 'party', 'custom'];
const TEAMS = [['Hexa FC', 'Real Colmeia'], ['Atletico Favo', 'Uniao Ferrugem'], ['Sport Glitch', 'Clube Pixel']];
const W = {
  en: {
    election: (a, b) => `Election for Mayor of Chirp: @${a} vs @${b}. Vote in the replies. Polls close tonight.`,
    electionWin: (w, l, v1, v2) => `ELECTION RESULT: @${w} is the new Mayor of Chirp with ${v1} votes against ${v2} for @${l}.`,
    cup: (a, b) => `The Chirp Cup final kicks off now: ${a} vs ${b}. Pick a side.`,
    cupEnd: (a, b, x, y) => `FULL TIME in the Chirp Cup: ${a} ${x} x ${y} ${b}.`,
    blackout: 'The network went dark. Nobody can post. Was it the matrix?',
    blackoutEnd: 'Chirp is back. Everyone is talking about the blackout.',
    party: (h) => `@${h} is throwing a party tonight and everyone is invited.`
  },
  pt: {
    election: (a, b) => `Eleicao para Prefeito do Chirp: @${a} contra @${b}. Votem nas respostas. A votacao fecha hoje a noite.`,
    electionWin: (w, l, v1, v2) => `RESULTADO: @${w} e o novo Prefeito do Chirp com ${v1} votos contra ${v2} de @${l}.`,
    cup: (a, b) => `Comeca a final da Copa Chirp: ${a} x ${b}. Escolham um lado.`,
    cupEnd: (a, b, x, y) => `FIM DE JOGO na Copa Chirp: ${a} ${x} x ${y} ${b}.`,
    blackout: 'A rede apagou. Ninguem consegue postar. Foi a matrix?',
    blackoutEnd: 'O Chirp voltou. Todo mundo falando do apagao.',
    party: (h) => `@${h} vai dar uma festa hoje a noite e todo mundo ta convidado.`
  }
};

export function createEvents({ chirp, sim, narrator = null }) {
  const load = () => chirp.store.get('events', null) || { list: [] };
  let S = load();
  const save = () => chirp.store.set('events', S);
  const w = () => W[String(chirp.settings.lang).startsWith('pt') ? 'pt' : 'en'];
  const cast = () => chirp.characters.list();
  const rnd = chirp.rnd;
  const pick = (a) => a[Math.floor(rnd() * a.length) % a.length];
  const anchor = () => cast().find((c) => c.archetype === 'journalist') || cast().find((c) => c.archetype === 'news') || cast()[0];

  /** Several characters react to an event, the most fitting first. */
  function reactions(ev, n = 5, { real = false, weight = null } = {}) {
    const people = [...cast()].sort((a, b) => (weight ? weight(b) - weight(a) : 0) || rnd() - 0.5).slice(0, n);
    people.forEach((c, k) => {
      const run = async () => {
        const text = await chirp.say({ characterId: c.id, kind: 'post', context: `Big news on Chirp right now: ${ev.title}. ${ev.text || ''}\nReact to it in your own way.`, maxTokens: 80, lane: real ? 'owner' : 'peer' });
        chirp.post({ authorId: c.id, text, meta: { eventId: ev.id } });
      };
      if (real) sim.later(sim.realNow() + (3 + k * 5 + rnd() * 6) * 1000 / Math.max(1, chirp.clock.speed() / 5), run, true);
      else sim.later(chirp.clock.now() + (5 + k * 12 + rnd() * 20) * MIN, run);
    });
  }

  function announce(ev, text) {
    const a = anchor();
    if (!a) return null;
    const p = chirp.post({ authorId: a.id, text, kind: 'news', meta: { eventId: ev.id, event: ev.kind } });
    chirp.store.set('currentEvent', { id: ev.id, title: ev.title, text: ev.text || '', at: chirp.clock.now() });
    chirp.live('chirp.event', { kind: 'world', event: ev });
    return p;
  }

  function start(ev) {
    ev.status = 'live';
    ev.startedAt = chirp.clock.now();
    const at = ev.startedAt;
    if (ev.kind === 'election') {
      const cands = [...cast()].sort((a, b) => b.traits.e - a.traits.e).slice(0, 4);
      const [a, b] = [cands[0], cands[1 + Math.floor(rnd() * Math.max(1, cands.length - 1))] || cands[1]];
      if (!a || !b) return;
      ev.data = { a: a.id, b: b.id };
      ev.title ||= `@${a.handle} vs @${b.handle}`;
      const p = announce(ev, w().election(a.handle, b.handle));
      ev.data.postId = p?.id;
      chirp.emit('story', { kind: 'election', people: [a.id, b.id], text: ev.title, title: ev.title, postId: p?.id });
      for (const c of [a, b]) sim.later(at + (10 + rnd() * 30) * MIN, async () => { const t = await chirp.say({ characterId: c.id, kind: 'campaign post', context: `You are running for Mayor of Chirp against @${(c === a ? b : a).handle}. Make your pitch.` }); chirp.post({ authorId: c.id, text: t, meta: { eventId: ev.id } }); });
      reactions(ev, 4);
      sim.later(at + 10 * HOUR, () => finish(ev));
    } else if (ev.kind === 'cup') {
      const [ta, tb] = pick(TEAMS);
      ev.data = { a: ta, b: tb, sides: {} };
      for (const c of cast()) ev.data.sides[c.id] = rnd() < 0.5 ? ta : tb;
      ev.title ||= `${ta} x ${tb}`;
      announce(ev, w().cup(ta, tb));
      reactions(ev, 6, { weight: (c) => c.traits.e });
      sim.later(at + 2 * HOUR, () => finish(ev));
    } else if (ev.kind === 'blackout') {
      ev.title ||= 'Blackout';
      announce(ev, w().blackout);
      chirp.store.set('blackoutUntil', at + 40 * MIN);
      sim.later(at + 41 * MIN, () => finish(ev));
    } else if (ev.kind === 'party') {
      const host = [...cast()].sort((a, b) => b.traits.e - a.traits.e)[0];
      ev.title ||= `@${host?.handle}`;
      announce(ev, w().party(host?.handle));
      reactions(ev, 5, { weight: (c) => chirp.affection.get(c.id, host?.id).affection });
      sim.later(at + 5 * HOUR, () => finish(ev));
    } else {
      // a bombshell or anything the user writes: the anchor breaks the story, everyone reacts within seconds
      ev.title ||= String(ev.text || '').slice(0, 80);
      announce(ev, ev.text || ev.title);
      const conspiracy = (c) => (c.archetype === 'conspiracy' ? 3 : 0) + (c.archetype === 'news' ? 2 : 0) + c.traits.e;
      reactions(ev, 6, { real: true, weight: conspiracy });
      sim.later(at + 6 * HOUR, () => finish(ev));
    }
    save();
  }

  function finish(ev) {
    if (ev.status === 'done') return;
    ev.status = 'done';
    ev.endedAt = chirp.clock.now();
    if (ev.kind === 'election' && ev.data) {
      // every character votes for the candidate it likes more
      let va = 0; let vb = 0;
      for (const c of cast()) {
        if (c.id === ev.data.a) { va++; continue; }
        if (c.id === ev.data.b) { vb++; continue; }
        const ma = chirp.affection.get(c.id, ev.data.a); const mb = chirp.affection.get(c.id, ev.data.b);
        if (ma.affection - ma.irritation + rnd() * 10 >= mb.affection - mb.irritation + rnd() * 10) va++; else vb++;
      }
      const win = va >= vb ? ev.data.a : ev.data.b;
      const lose = win === ev.data.a ? ev.data.b : ev.data.a;
      ev.data.result = { winner: win, votes: [va, vb] };
      announce(ev, w().electionWin(chirp.person(win)?.handle, chirp.person(lose)?.handle, Math.max(va, vb), Math.min(va, vb)));
      chirp.characters.update(win, { title: 'Mayor of Chirp' });
      sim.shiftMood(win, 0.5); sim.shiftMood(lose, -0.5);
      chirp.emit('story', { kind: 'election', people: [win, lose], text: `@${chirp.person(win)?.handle} won the election`, close: true });
    } else if (ev.kind === 'cup' && ev.data) {
      const x = Math.floor(rnd() * 4); const y = Math.floor(rnd() * 4);
      ev.data.score = [x, y];
      announce(ev, w().cupEnd(ev.data.a, ev.data.b, x, y));
      const winner = x > y ? ev.data.a : y > x ? ev.data.b : null;
      for (const [id, side] of Object.entries(ev.data.sides)) sim.shiftMood(id, winner ? (side === winner ? 0.3 : -0.3) : 0);
      reactions(ev, 5);
    } else if (ev.kind === 'blackout') {
      chirp.store.set('blackoutUntil', 0);
      announce(ev, w().blackoutEnd);
      const nico = cast().find((c) => c.archetype === 'conspiracy');
      if (nico) for (let i = 0; i < 3; i++) sim.later(chirp.clock.now() + (2 + i * 6) * MIN, async () => { const t = await chirp.say({ characterId: nico.id, kind: 'post', context: 'The whole network just went dark for 40 minutes and came back. You KNEW it. The matrix went down. Lose it.', maxTokens: 80 }); chirp.post({ authorId: nico.id, text: t }); });
      reactions(ev, 5);
    }
    chirp.store.set('currentEvent', null);
    chirp.live('chirp.event', { kind: 'world', event: ev });
    save();
  }

  /** Schedules (or starts now) an event. by: 'me' for the user. */
  function schedule({ kind = 'custom', at = null, title = '', text = '' } = {}) {
    if (!EVENT_KINDS.includes(kind)) throw Object.assign(new Error('Unknown event.'), { code: 'bad_request' });
    const ev = { id: `ev_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, kind, title: String(title).slice(0, 120), text: String(text).slice(0, 600), at: Number(at) || chirp.clock.now(), status: 'scheduled', by: ME };
    S.list.push(ev);
    if (S.list.length > 200) S.list = S.list.slice(-200);
    save();
    if (ev.at <= chirp.clock.now()) start(ev);
    chirp.live('chirp.event', { kind: 'world', event: ev });
    return ev;
  }

  /** Every tick: start what is due; now and then the world makes its own events. */
  function tick(_c, at) {
    for (const ev of S.list) if (ev.status === 'scheduled' && ev.at <= at) start(ev);
    const day = chirp.day(at);
    if (S.autoDay !== day && new Date(at).getHours() >= 12) {
      S.autoDay = day;
      const r = rnd();
      if (r < 0.12) schedule({ kind: 'cup', at: at + 6 * HOUR });
      else if (r < 0.18) schedule({ kind: 'election', at: at + HOUR });
      else if (r < 0.22) schedule({ kind: 'blackout', at: at + 3 * HOUR });
      else if (r < 0.32) schedule({ kind: 'party', at: at + 7 * HOUR });
      save();
    }
  }

  void narrator;
  return {
    name: 'events', tick, schedule, start, finish,
    list: () => [...S.list].reverse(),
    cancel(id) { const ev = S.list.find((e) => e.id === id && e.status === 'scheduled'); if (!ev) return false; ev.status = 'cancelled'; save(); return true; },
    blackout: () => (chirp.store.get('blackoutUntil', 0) || 0) > chirp.clock.now(),
    reload() { S = load(); }
  };
}
