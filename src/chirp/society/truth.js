// Simulation truthers and in-world conspiracies. The truthers collect REAL evidence from the actual system and
// post it as threads: chirps that repeat word for word (templates), the clock jumping when the speed goes up,
// the world going silent while the computer slept, and the one user who never sleeps. Next to them, many
// fictional conspiracy groups of the Chirp world (flat world, Favo prints money, the algorithm reads minds, and
// so on) with believers, infighting, debunkers and community notes. Following too many makes a character's life
// worse (friends drift away, money goes to "courses", work suffers). Never about real people, real groups or
// real health advice: everything named here exists only inside this world.
import { ME, HOUR, line, fill } from './kit.js';

export const GROUPS = ['simulation', 'flat', 'favoprint', 'mindread', 'chip', 'election', 'moon', 'birds', 'lizards', 'nokaway', 'userspy', 'blackout', 'cartel', 'propaganda'];

const CLAIM = {
  pt: {
    flat: ['O mundo do Chirp e plano. Ja repararam que ninguem nunca postou a borda?'], favoprint: ['O Favo imprime dinheiro a noite. Por isso meu boleto sobe.'], mindread: ['O algoritmo le pensamentos. Pensei em pizza e apareceu pizza no feed.'],
    chip: ['Tem chip na vacina da cidade, por isso o sinal do celular melhorou.'], election: ['A eleicao do Chirp foi combinada. Os votos sairam antes da urna fechar.'], moon: ['Ninguem nunca foi a lua de Favo. As fotos sao de estudio.'],
    birds: ['Passaro nao existe. Sao drones da prefeitura carregando na fiacao.'], lizards: ['Os chefes das empresas do Chirp sao lagartos. Olhem como piscam.'], nokaway: ['Kaway nao existe. A Igreja inventou para vender dizimo.'],
    userspy: ['Aquele perfil @{me} e espiao. Ninguem posta a qualquer hora assim.'], blackout: ['O proximo apagao ja tem data. Estocam vela quem sabe.'], cartel: ['Cartel do pao: todas as padarias sobem o preco no mesmo dia. Coincidencia?'], propaganda: ['O jornal da manha e propaganda. Leiam nas entrelinhas.'],
  },
  en: {
    flat: ['The Chirp world is flat. Notice nobody ever posted the edge?'], favoprint: ['Favo prints money at night. That is why my bills go up.'], mindread: ['The algorithm reads minds. I thought of pizza and pizza showed up.'],
    chip: ['There is a chip in the city vaccine, that is why my phone signal got better.'], election: ['The Chirp election was rigged. Results came out before the polls closed.'], moon: ['Nobody ever went to the Favo moon. The photos are from a studio.'],
    birds: ['Birds are not real. They are city drones charging on the power lines.'], lizards: ['The bosses of the Chirp companies are lizards. Look how they blink.'], nokaway: ['Kaway does not exist. The Church made it up to sell tithes.'],
    userspy: ['That @{me} account is a spy. Nobody posts at every hour like that.'], blackout: ['The next blackout already has a date. Those who know buy candles.'], cartel: ['Bread cartel: every bakery raises prices on the same day. Coincidence?'], propaganda: ['The morning paper is propaganda. Read between the lines.'],
  },
};
const T = {
  note: { pt: ['Nota da comunidade: nao ha nenhuma evidencia disso. Fonte: o proprio mundo do Chirp.', 'Nota da comunidade: a foto e de outro lugar e de outro ano.', 'Nota da comunidade: correlacao nao e causa.'], en: ['Community note: there is no evidence for this. Source: the Chirp world itself.', 'Community note: the photo is from another place and another year.', 'Community note: correlation is not causation.'] },
  debunk: { pt: ['Gente, eu chequei. Nao e verdade. Respirem.', 'Ja expliquei isso tres vezes. Vou desenhar.'], en: ['Folks, I checked. Not true. Breathe.', 'I explained this three times. I will draw it.'] },
  fight: { pt: ['Voce e oposicao controlada, @{b}. Falei.', 'O grupo virou bagunca. @{b} esta espalhando desinformacao dentro da desinformacao.'], en: ['You are controlled opposition, @{b}. I said it.', 'The group is a mess. @{b} is spreading misinformation inside the misinformation.'] },
  worse: { pt: ['Meus amigos pararam de falar comigo depois que eu entrei no quinto grupo. Eles e que estao dormindo.', 'Gastei o aluguel num curso sobre a verdade. Vale cada centavo. Acho.'], en: ['My friends stopped talking to me after I joined the fifth group. They are the ones asleep.', 'Spent the rent on a course about the truth. Worth every cent. I think.'] },
  threadHead: { pt: ['FIO: provas de que vivemos numa simulacao (guardem antes que apaguem)'], en: ['THREAD: proof we live in a simulation (save it before they delete it)'] },
  ev: {
    repeat: { pt: ['@{who} postou a MESMA frase {n} vezes: "{text}". Gente de verdade nao faz isso.'], en: ['@{who} posted the SAME sentence {n} times: "{text}". Real people do not do that.'] },
    clock: { pt: ['Dia {day}: o relogio correu {speed}x. Uma tarde inteira passou em minutos. Quem acelerou?'], en: ['Day {day}: the clock ran {speed}x. A whole afternoon passed in minutes. Who sped it up?'] },
    sleep: { pt: ['Silencio total por {min} minutos. Ninguem postou, ninguem curtiu. O mundo DESLIGOU.'], en: ['Total silence for {min} minutes. Nobody posted, nobody liked. The world SHUT DOWN.'] },
    nosleep: { pt: ['@{me} postou em {hours} horas diferentes do dia, ate de madrugada. Ninguem nunca viu essa pessoa dormir.'], en: ['@{me} posted at {hours} different hours of the day, even at dawn. Nobody ever saw this person sleep.'] },
  },
};

/**
 * @param {ReturnType<import('./kit.js').createKit>} k
 * @param {{ realNow?: () => number }} [o]
 */
export function createTruth(k, o = {}) {
  const { chirp, S } = k;
  const realNow = o.realNow || Date.now;
  S.truth ||= { members: {}, mine: [], evidence: [], lastReal: 0, posted: {}, speedLog: [] };
  const R = S.truth;
  const lang = () => (String(chirp.settings?.lang || 'en').startsWith('pt') ? 'pt' : 'en');

  /** Members once: the conspiracy archetype leads the truthers; open, anxious people join a few groups. */
  function seed() {
    if (Object.keys(R.members).length) return;
    for (const gId of GROUPS) R.members[gId] = [];
    for (const c of k.people()) {
      const o2 = Number(c.traits?.o ?? 0.5), n = Number(c.traits?.n ?? 0.5);
      let want = c.archetype === 'conspiracy' ? 5 : Math.floor((o2 * 0.6 + n * 0.8) * 2.4 * k.r());
      for (const gId of [...GROUPS].sort(() => k.r() - 0.5)) { if (want-- <= 0) break; R.members[gId].push(c.id); }
      if (c.archetype === 'conspiracy' && !R.members.simulation.includes(c.id)) R.members.simulation.unshift(c.id);
    }
    k.save();
  }
  const groupsOf = (id) => GROUPS.filter((gId) => (R.members[gId] || []).includes(id));

  /* ---------- real evidence from the system ---------- */
  /** Chirps of characters that repeat word for word. */
  function repeats() {
    const seen = new Map();
    for (const p of (chirp.posts?.() || []).slice(-800)) {
      if (p.authorId === ME || p.deleted || !p.text || p.text.length < 12 || p.meta?.society) continue;
      const key = `${p.authorId}|${p.text}`;
      seen.set(key, (seen.get(key) || 0) + 1);
    }
    return [...seen.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key, n]) => { const i = key.indexOf('|'); return { who: key.slice(0, i), text: key.slice(i + 1).slice(0, 80), n }; });
  }
  /** Hours of the sim day the user posted at. */
  function userHours() {
    const hours = new Set();
    for (const p of (chirp.posts?.() || []).filter((x) => x.authorId === ME)) hours.add(new Date(p.at).getHours());
    return hours;
  }
  /** Records a clock speed change (a real fact for the truthers). */
  function onSettings(s) {
    const speed = Number(s?.speed);
    const last = R.speedLog[R.speedLog.length - 1];
    if (!Number.isFinite(speed) || (last && last.speed === speed)) return;
    R.speedLog.push({ at: k.now(), speed });
    if (R.speedLog.length > 30) R.speedLog.shift();
    if (speed >= 5) addEvidence('clock', { speed, day: new Date(k.now()).toISOString().slice(5, 10) });
    k.save();
  }
  /** The world was not running for a while in real time (the computer slept or the app was closed). */
  function checkSleep() {
    const t = realNow();
    const gap = R.lastReal ? t - R.lastReal : 0;
    R.lastReal = t;
    if (gap > 15 * 60e3) addEvidence('sleep', { min: Math.round(gap / 60e3) });
  }
  function addEvidence(kind, params) {
    R.evidence.push({ kind, params, at: k.now(), posted: false });
    if (R.evidence.length > 40) R.evidence.shift();
    k.save();
  }
  function collect() {
    for (const r of repeats()) if (!R.evidence.some((e) => e.kind === 'repeat' && e.params.who === r.who && e.params.text === r.text)) addEvidence('repeat', r);
    const hours = userHours();
    if (hours.size >= 14 && !R.evidence.some((e) => e.kind === 'nosleep' && e.params.hours === hours.size)) addEvidence('nosleep', { hours: hours.size });
    return R.evidence;
  }
  const evText = (e) => line(chirp, T.ev[e.kind], k.r, { ...e.params, who: k.handle(e.params.who || ''), me: k.handle(ME) });
  /** A truther thread from the evidence not posted yet. */
  async function thread() {
    collect();
    const fresh = R.evidence.filter((e) => !e.posted).slice(-4);
    const lead = R.members.simulation?.find((id) => chirp.characters?.get?.(id) && !chirp.characters.get(id).removed);
    if (!fresh.length || !lead) return null;
    const head = await k.post(lead, line(chirp, T.threadHead, k.r), { kind: 'thread', area: 'truth', society: { kind: 'truther', group: 'simulation' } });
    let prev = head;
    for (const e of fresh) {
      if (!prev?.id) break;
      prev = await k.post(lead, evText(e), { replyTo: prev.id, area: 'truth', society: { kind: 'evidence', ev: e.kind } });
      e.posted = true;
    }
    const otto = k.role('atheist');
    if (head?.id && otto && k.chance(0.6)) await k.post(otto, line(chirp, T.debunk, k.r), { replyTo: head.id, area: 'truth', society: { kind: 'debunk' } });
    k.save();
    return head;
  }

  /* ---------- the fictional conspiracies ---------- */
  async function claim(gId) {
    gId = gId && GROUPS.includes(gId) && gId !== 'simulation' ? gId : k.pick(GROUPS.filter((x) => x !== 'simulation' && R.members[x]?.length));
    const who = k.pick(R.members[gId] || []);
    if (!gId || !who) return null;
    const text = fill(k.pick(CLAIM[lang()][gId]), { me: k.handle(ME) });
    const p = await k.post(who, text, { area: 'truth', society: { kind: 'claim', group: gId } });
    if (!p?.id) return p;
    // a community note or a debunker, sometimes infighting inside the group
    if (k.chance(0.5)) { const otto = k.role('atheist'); if (otto) await k.post(otto, line(chirp, T.note, k.r), { replyTo: p.id, area: 'truth', society: { kind: 'note', group: gId } }); }
    else if (k.chance(0.4)) { const other = k.pick((R.members[gId] || []).filter((x) => x !== who)); if (other) await k.post(other, line(chirp, T.fight, k.r, { b: k.handle(who) }), { replyTo: p.id, area: 'truth', society: { kind: 'fight', group: gId } }); }
    else { const d = k.pick(k.people().filter((c) => !groupsOf(c.id).length)); if (d) await k.post(d.id, line(chirp, T.debunk, k.r), { replyTo: p.id, area: 'truth', society: { kind: 'debunk' } }); }
    return p;
  }
  /** Too many groups: friends drift, money goes to "courses", a sad post. Returns who suffered. */
  async function consequences() {
    const heavy = k.people().filter((c) => groupsOf(c.id).length >= 4);
    const c = k.pick(heavy);
    if (!c) return null;
    for (const f of k.people().filter((x) => x.id !== c.id).slice(0, 3)) chirp.affection?.bump?.(f.id, c.id, { affection: -3, respect: -3, irritation: 4 }, 'too many conspiracies');
    try { k.econ()?.L.move(c.id, -Math.round(50 + k.r() * 200), 'course', {}); } catch { /* no economy */ }
    await k.post(c.id, line(chirp, T.worse, k.r), { area: 'truth', society: { kind: 'worse' } });
    return c.id;
  }
  /** The user joins or leaves a group; many groups cost the user some respect too. */
  function join(gId, on = true) {
    if (!GROUPS.includes(gId)) throw k.fail('not_found', 'society.err.group');
    R.members[gId] ||= [];
    const has = R.members[gId].includes(ME);
    if (on && !has) R.members[gId].push(ME);
    if (!on && has) R.members[gId] = R.members[gId].filter((x) => x !== ME);
    const n = groupsOf(ME).length;
    if (on && !has && n >= 3) k.reputation(ME, -2, 'conspiracy groups');
    k.save();
    return { id: gId, on, mine: groupsOf(ME), warn: n >= 3 };
  }

  return {
    seed, repeats, userHours, onSettings, checkSleep, collect, thread, claim, consequences, join, groupsOf, evText,
    state() {
      collect();
      return {
        groups: GROUPS.map((gId) => ({ id: gId, members: (R.members[gId] || []).filter((x) => x !== ME).map((id) => ({ id, name: k.name(id) })), joined: (R.members[gId] || []).includes(ME), claim: gId === 'simulation' ? null : fill(CLAIM[lang()][gId][0], { me: k.handle(ME) }) })),
        evidence: R.evidence.slice(-12).reverse().map((e) => ({ kind: e.kind, text: evText(e), at: e.at, posted: e.posted })),
        mine: groupsOf(ME),
      };
    },
    async tick(at, rates) {
      checkSleep();
      const out = {};
      if (k.chance(rates.truther)) out.thread = await thread();
      if (k.chance(rates.claim)) out.claim = await claim();
      if (k.chance(rates.worse)) out.worse = await consequences();
      return out;
    },
    HOUR,
  };
}
