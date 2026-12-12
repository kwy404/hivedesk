// Expert debate: several experts with different roles argue a hard question in visible rounds, then a judge
// picks the best answer and explains why. The effort selector of the chat sets the size of the debate, the same
// four levels: fast = 2 experts, 1 round; auto = 3 experts, 1 round; think = 3 experts, 2 rounds;
// max = 4 experts, 3 rounds. (The chat's own hidden debate in src/chat/ttc.js has two fixed debaters and no
// visible turns; this one shows every turn and lets the roles fit the question.)
// Every turn is a call to the local chat model; turns stream to the window as live frames.
import { AbsurdError, str, langName, langOf } from './common.js';

export const EFFORTS = {
  fast: { experts: 2, rounds: 1 },
  auto: { experts: 3, rounds: 1 },
  think: { experts: 3, rounds: 2 },
  max: { experts: 4, rounds: 3 }
};

export const DEFAULT_ROLES = [
  { name: 'Scientist', view: 'goes by evidence and data, names what is known and what is not' },
  { name: 'Skeptic', view: 'looks for the weak spot, the hidden cost and the case where it fails' },
  { name: 'Practitioner', view: 'thinks about what works in real life, with real people and limited time' },
  { name: 'Ethicist', view: 'weighs who gains and who loses, and the long term effects' }
];

const ROLE_SCHEMA = { type: 'object', properties: { roles: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, view: { type: 'string' } }, required: ['name', 'view'] } } }, required: ['roles'] };
const JUDGE_SCHEMA = { type: 'object', properties: { winner: { type: 'string' }, why: { type: 'string' }, answer: { type: 'string' } }, required: ['winner', 'why', 'answer'] };

/** Cleans the roles a model proposed: distinct short names, filled up with the defaults. */
export function pickRoles(proposed, n) {
  const out = [];
  const seen = new Set();
  for (const r of Array.isArray(proposed) ? proposed : []) {
    const name = str(r?.name, 40).replace(/[^\p{L}\p{N} .'-]/gu, '').trim();
    const view = str(r?.view, 200).trim();
    if (!name || !view || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push({ name, view });
    if (out.length >= n) return out;
  }
  for (const r of DEFAULT_ROLES) {
    if (out.length >= n) break;
    if (!seen.has(r.name.toLowerCase())) { seen.add(r.name.toLowerCase()); out.push(r); }
  }
  return out;
}

/** The judge's winner as one of the role names (by exact name, then by mention), else null. */
export function matchWinner(winner, text, roles) {
  const low = (s) => String(s || '').toLowerCase();
  const w = low(winner).trim();
  const exact = roles.find((r) => low(r.name) === w);
  if (exact) return exact.name;
  const inW = roles.find((r) => w && (w.includes(low(r.name)) || low(r.name).includes(w)));
  if (inW) return inW.name;
  let best = null, at = Infinity;
  for (const r of roles) { const i = low(text).indexOf(low(r.name)); if (i >= 0 && i < at) { at = i; best = r.name; } }
  return best;
}

/**
 * @param {{ store: any, ask: Function|null, live?: Function, check?: Function }} o
 */
export function createDebates(o) {
  const live = o.live || (() => {});
  const jobs = new Map();

  async function run(item, ctrl) {
    const lang = langName(item.lang);
    const save = () => o.store.save(item);
    // 1. the roles that fit the question
    let proposed = null;
    try {
      const r = await o.ask({
        system: `Pick ${item.size.experts} expert roles that would disagree usefully about the question. Each: a short role name (one or two words, in ${lang}) and its point of view in one line. Answer only JSON: {"roles":[{"name":"...","view":"..."}]}`,
        user: item.question, schema: ROLE_SCHEMA, maxTokens: 260, temperature: 0.5, signal: ctrl.signal
      });
      proposed = r.json?.roles;
    } catch (err) { if (ctrl.signal.aborted) throw err; }
    item.roles = pickRoles(proposed, item.size.experts);
    item.state = 'arguing';
    save();
    live('debate.roles', { id: item.id, roles: item.roles });
    // 2. the rounds
    for (let round = 1; round <= item.size.rounds; round++) {
      for (const role of item.roles) {
        if (ctrl.signal.aborted) throw new AbsurdError('cancelled', 'stopped');
        const others = item.turns.filter((t) => t.role !== role.name && t.round === round - 1).map((t) => `${t.role}: ${t.text}`).join('\n\n');
        const mine = item.turns.filter((t) => t.role === role.name).map((t) => t.text).pop();
        const user = round === 1
          ? `Question: ${item.question}\n\nGive your answer and your strongest reasons.`
          : `Question: ${item.question}\n\nYour last answer:\n${mine || ''}\n\nWhat the others said:\n${others}\n\nAnswer them: say where they are wrong or right, and give your improved answer.`;
        live('debate.thinking', { id: item.id, round, role: role.name });
        const r = await o.ask({
          system: `You are the ${role.name} in a debate between experts. Your point of view: ${role.view}. Write in ${lang}, plain words, at most 120 words. Take a clear position.`,
          user, maxTokens: 260, temperature: 0.7, signal: ctrl.signal
        });
        const turn = { round, role: role.name, text: r.text || '...' };
        item.turns.push(turn);
        save();
        live('debate.turn', { id: item.id, ...turn });
      }
    }
    // 3. the judge
    item.state = 'judging';
    save();
    live('debate.thinking', { id: item.id, judge: true });
    const last = item.roles.map((r) => `${r.name}: ${item.turns.filter((t) => t.role === r.name).map((t) => t.text).pop() || ''}`).join('\n\n');
    const j = await o.ask({
      system: `You are the judge of a debate between experts. Pick the expert with the best answer (by name: ${item.roles.map((r) => r.name).join(', ')}), explain why in two or three sentences, and write the final answer to the question in ${lang}, using the best points of everyone. Answer only JSON: {"winner":"...","why":"...","answer":"..."}`,
      user: `Question: ${item.question}\n\nFinal answers:\n${last}`, schema: JUDGE_SCHEMA, maxTokens: 500, temperature: 0.3, signal: ctrl.signal
    });
    const winner = matchWinner(j.json?.winner, `${j.json?.why || ''} ${j.text}`, item.roles) || item.roles[0].name;
    item.verdict = { winner, why: str(j.json?.why || '', 1500).trim() || str(j.text, 1500), answer: str(j.json?.answer || '', 4000).trim() || item.turns.filter((t) => t.role === winner).map((t) => t.text).pop() || '' };
    item.state = 'done';
    item.ended = Date.now();
    save();
    live('debate.done', { id: item.id, verdict: item.verdict });
  }

  function make({ question, effort, lang } = {}) {
    const q = str(question, 2000).trim();
    if (q.length < 5) throw new AbsurdError('bad_request', 'write the question first');
    if (!o.ask) throw new AbsurdError('needs_install', 'no model is ready yet', { what: 'model' });
    const c = o.check?.(q);
    if (c?.blocked) return { refused: true, rule: c.rule, key: c.key };
    const e = EFFORTS[effort] ? effort : 'auto';
    const item = o.store.create({ question: q, effort: e, size: EFFORTS[e], lang: langOf(lang), state: 'roles', roles: [], turns: [], verdict: null });
    const ctrl = new AbortController();
    const promise = run(item, ctrl).catch((err) => {
      item.state = ctrl.signal.aborted ? 'stopped' : 'failed';
      item.error = String(err.message || err).slice(0, 300);
      o.store.save(item);
      live('debate.error', { id: item.id, state: item.state, message: item.error });
    }).finally(() => jobs.delete(item.id));
    jobs.set(item.id, { ctrl, promise });
    return { id: item.id, effort: e, experts: item.size.experts, rounds: item.size.rounds, promise };
  }

  const stop = (id) => { const j = jobs.get(id); if (!j) return false; j.ctrl.abort(); return true; };
  return { make, stop, running: (id) => jobs.has(id), close: () => { for (const j of jobs.values()) j.ctrl.abort(); } };
}
