// Work life drama: characters complain about the boss, endless meetings, Monday mornings, low pay, overtime, the
// coworker who steals credit, return to office, layoffs, being passed over, toxic HR emails, burnout and
// "pedi as contas" posts; they subtweet the boss and the boss reads it; after-work drinks become events.
// When the user is a boss in the world (economy helper: chirp.econ.jobsOf), employees talk about the user too,
// and may quit, unionize or praise them; when the user is an employee, the boss reacts to the user's posts.
import { ME, newId, sheetOf, castOf, feel, bump, trait, speak, post, chance, pick } from './util.js';

export const DRAMA = ['boss', 'meeting', 'monday', 'salary', 'overtime', 'credit', 'office', 'layoff', 'passed', 'hr', 'burnout', 'quit', 'gossip'];
const HINT = {
  boss: 'Complain about your boss without naming them (a subtweet).',
  meeting: 'Complain about an endless meeting that could have been an email.',
  monday: 'Post about how much you hate Monday morning.',
  salary: 'Complain about your low salary and the cost of living.',
  overtime: 'Post about doing overtime again.',
  credit: 'Post about the coworker who stole credit for your work, without naming them.',
  office: 'Complain about the return-to-office mandate.',
  layoff: 'Your company just had layoffs. Post about the mood at work.',
  passed: 'You were passed over for a promotion. Post about it.',
  hr: 'Quote (paraphrase) a toxic HR email you got today and react.',
  burnout: 'Post honestly about burnout.',
  quit: 'Post the "pedi as contas" moment: you just quit your job.',
  gossip: 'Share office gossip (fictional coworkers, no real people).',
};

/** Normalizes what the economy helper tells about someone's jobs: [{ companyId, company, title, bossId, role }]. */
export function jobsFrom(chirp, id) {
  let j = null;
  try { j = chirp?.econ?.jobsOf?.(id) ?? null; } catch { j = null; }
  if (!j) return [];
  return (Array.isArray(j) ? j : [j]).filter(Boolean).map((x) => ({ companyId: x.companyId || null, company: x.company || x.companyName || '', title: x.title || x.role || '', bossId: x.bossId ?? x.managerId ?? null, role: x.role === 'owner' || x.owner ? 'owner' : 'employee' }));
}

/** @param {object} ctx { chirp, live, now, r, dms, career, groups } */
export function createWork(ctx) {
  const { chirp } = ctx;

  /** The boss of a character: from the economy helper, else the owner of their company in Carreira. */
  function bossOf(id) {
    const j = jobsFrom(chirp, id).find((x) => x.bossId);
    if (j) return j.bossId;
    if (id === ME) return ctx.career.myJob()?.bossId || null;
    const co = ctx.career.companies().find((c) => (c.employees || []).includes(id));
    return co && co.ownerId && co.ownerId !== id ? co.ownerId : null;
  }
  /** The user's employees (characters whose boss is the user). */
  function myEmployees() {
    let list = null;
    try { list = chirp?.econ?.employeesOf?.(ME) || null; } catch { list = null; }
    if (Array.isArray(list)) return list.map((x) => (typeof x === 'string' ? x : x.id)).filter(Boolean);
    return castOf(chirp).filter((c) => jobsFrom(chirp, c.id).some((x) => x.bossId === ME)).map((c) => c.id);
  }

  async function drama(id, kind, { at = ctx.now() } = {}) {
    const c = sheetOf(chirp, id);
    if (!c) return null;
    const boss = bossOf(id);
    const aboutUser = boss === ME;
    const extra = aboutUser ? ' Your boss is the user (the one human); you are not happy with how they treat you.' : '';
    const text = await speak(chirp, { characterId: id, kind: `work.${kind}`, context: `${HINT[kind] || HINT.boss}${extra} You work as ${c.job || 'an employee'}.`, maxTokens: 90 });
    if (!text) return null;
    const p = await post(chirp, { authorId: id, text, kind: 'text', tab: kind === 'quit' || kind === 'layoff' ? 'carreira' : 'feed', meta: { work: kind, bossId: boss } });
    // the boss reads the subtweet
    if (p?.id && boss && boss !== ME && ['boss', 'credit', 'hr', 'quit'].includes(kind) && chance(0.5, ctx.r)) {
      bump(chirp, boss, id, { irritation: 15, trust: -10 }, 'read the subtweet');
      const reply = await speak(chirp, { characterId: boss, kind: 'work.bossread', context: `Your employee ${c.name} just posted this, clearly about you: "${text.slice(0, 280)}". Reply in public, passive-aggressive or "let's talk tomorrow at 9".`, maxTokens: 60 });
      if (reply) await post(chirp, { authorId: boss, text: reply, kind: 'text', tab: 'feed', replyTo: p.id, meta: { work: 'bossread' } });
    }
    if (kind === 'quit') { try { await chirp.econ?.quit?.({ personId: id, reason: 'drama' }); } catch { /* econ decides */ } }
    return p;
  }

  async function afterWork(at) {
    const g = Object.values(ctx.groups.box.get()?.groups || {}).find((x) => x.kind === 'work' && x.members.length > 2);
    if (!g) return null;
    const host = pick(g.members.filter((x) => x !== ME), ctx.r);
    if (!host) return null;
    const title = await speak(chirp, { characterId: host, kind: 'work.afterwork', context: 'Invite the work group to after-work drinks today. Only the event title, a few words.', maxTokens: 20 });
    if (!title) return null;
    const m = { id: newId('gm'), from: host, kind: 'event', text: title.split('\n')[0].slice(0, 80), event: { title: title.split('\n')[0].slice(0, 80), at: at + 6 * 3600e3, place: '', rsvp: { [host]: 'yes' } }, mentions: [], at, reactions: {}, readBy: {} };
    g.messages.push(m);
    g.unread += 1;
    await ctx.groups.box.save();
    ctx.live('chirp.group', { groupId: g.id, message: m, group: ctx.groups.view(g) });
    await ctx.groups.charactersRsvp(g.id, m.id);
    return m;
  }

  return {
    bossOf, myEmployees, drama,
    /** One step of work life, paced by the clock (Monday mornings, weekday office hours, Friday after-work). */
    async tick(at, { hour = 12, weekday = 3 } = {}) {
      if (!chance(ctx.rates.workBeat, ctx.r)) return null;
      const workday = weekday >= 1 && weekday <= 5;
      if (weekday === 5 && hour >= 16 && hour <= 19 && chance(0.4, ctx.r)) return afterWork(at);
      // employees of the user talk about the user
      const mine = myEmployees();
      if (mine.length && chance(0.35, ctx.r)) {
        const id = pick(mine, ctx.r);
        const f = feel(chirp, id, ME);
        if (f.affection >= 65 && f.irritation < 30) {
          const t = await speak(chirp, { characterId: id, kind: 'work.praise', context: 'Your boss is the user (the one human). Post praising them as a boss, in your style.', maxTokens: 70 });
          return t ? post(chirp, { authorId: id, text: t, kind: 'text', tab: 'carreira', meta: { work: 'praise', bossId: ME } }) : null;
        }
        if (f.irritation >= 70 && mine.length >= 3 && chance(0.3, ctx.r)) {
          const t = await speak(chirp, { characterId: id, kind: 'work.union', context: 'You and coworkers are fed up with your boss, the user. Post calling coworkers to unionize or strike.', maxTokens: 80 });
          ctx.live('chirp.event', { kind: 'work.union', who: id, bossId: ME, at });
          return t ? post(chirp, { authorId: id, text: t, kind: 'text', tab: 'feed', meta: { work: 'union', bossId: ME } }) : null;
        }
        if (f.irritation >= 80 && chance(0.3, ctx.r)) return drama(id, 'quit', { at });
        if (f.irritation >= 40) return drama(id, pick(['boss', 'overtime', 'salary', 'meeting'], ctx.r), { at });
      }
      const cast = castOf(chirp).filter((c) => c.job);
      const who = pick(cast, ctx.r);
      if (!who) return null;
      let kinds = ['boss', 'meeting', 'salary', 'overtime', 'credit', 'office', 'gossip', 'hr'];
      if (weekday === 1 && hour < 12) kinds = ['monday', 'monday', 'meeting', 'boss'];
      else if (!workday) kinds = ['gossip', 'salary', 'burnout'];
      if (trait(who, 'n') > 0.65) kinds.push('burnout', 'burnout');
      if (chance(0.04, ctx.r)) kinds = ['layoff'];
      if (chance(0.03, ctx.r)) kinds = ['quit'];
      if (chance(0.05, ctx.r)) kinds = ['passed'];
      return drama(who.id, pick(kinds, ctx.r), { at });
    },
    /** The user posted: if the user has a boss in the world, the boss reacts; employees may too. */
    async onUserPost(p) {
      const boss = bossOf(ME);
      if (boss && chance(0.6, ctx.r)) {
        const t = await speak(chirp, { characterId: boss, kind: 'work.bossreacts', context: `Your employee (the user, the one human) just posted: "${String(p.text || '').slice(0, 280)}". React as their boss, in your style.`, maxTokens: 60 });
        if (t) await post(chirp, { authorId: boss, text: t, kind: 'text', tab: p.tab || 'feed', replyTo: p.id, meta: { work: 'bossreacts' } });
        if (/\b(boss|chefe|jefe|patron|chef|capo|meeting|reuniao|segunda|monday)\b/i.test(String(p.text || ''))) bump(chirp, boss, ME, { irritation: 10, trust: -5 }, 'user complained about work');
      }
    },
  };
}
