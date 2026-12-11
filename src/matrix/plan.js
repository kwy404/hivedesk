// Matrix missions, the plan: a goal broken into steps, each for one sub-agent role (researcher, writer, coder,
// reviewer), with the steps it needs first. The model proposes the plan as JSON; whatever it returns is cleaned
// (known roles, ids, no missing or circular needs, a size limit), and a simple plan is used when it fails.

export const ROLES = ['researcher', 'writer', 'coder', 'reviewer'];
export const MAX_STEPS = 12;

export const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          role: { type: 'string', enum: ROLES },
          task: { type: 'string' },
          needs: { type: 'array', items: { type: 'string' } },
          file: { type: 'string' }
        },
        required: ['id', 'title', 'role', 'task']
      }
    }
  },
  required: ['steps']
};

export const PLAN_SYSTEM = [
  'You plan a mission for a small team of assistants that work on their own on the person\'s computer.',
  'Break the goal into 3 to 8 concrete steps. Each step is done by one role:',
  '- researcher: finds and summarizes facts (web search, documents, tools).',
  '- writer: writes text (reports, emails, plans, summaries) and saves it as a file.',
  '- coder: writes code or data files and checks them.',
  '- reviewer: checks the work of other steps against the goal and lists concrete problems.',
  'Steps that do not depend on each other run at the same time, so only list in "needs" the steps whose results a step really uses.',
  'Give a file name (with extension) to steps that produce a document or code. End with a reviewer step when there is something to check.',
  'Answer only with JSON: {"title": short mission title, "steps": [{"id": "s1", "title": short, "role": one of the roles, "task": what to do, in detail, "needs": ["s0"], "file": "name.md"}]}.',
  'Write titles and tasks in the language of the goal.'
].join('\n');

/** Pulls the first JSON object out of a model answer (fenced or not). */
export function parseJsonLoose(text) {
  if (text && typeof text === 'object') return text;
  const s = String(text || '');
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  const body = fence ? fence[1] : s;
  const start = body.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return JSON.parse(body.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

/** A safe file name inside the mission folder, or ''. */
export function safeFileName(name) {
  const base = String(name || '').split(/[\\/]/).pop().replace(/[^\p{L}\p{N}._ -]+/gu, '').replace(/^\.+/, '').trim().slice(0, 80);
  return /\.[a-z0-9]{1,8}$/i.test(base) ? base : '';
}

/**
 * Cleans a proposed plan.
 * @returns {{ title: string, steps: Array<{ id: string, title: string, role: string, task: string, needs: string[], file: string }> } | null}
 */
export function cleanPlan(raw, goal = '') {
  const list = Array.isArray(raw?.steps) ? raw.steps : Array.isArray(raw) ? raw : [];
  const steps = [];
  const ids = new Set();
  const rename = new Map();
  for (const s of list.slice(0, MAX_STEPS)) {
    if (!s || typeof s !== 'object') continue;
    const title = String(s.title || s.task || '').trim().slice(0, 160);
    if (!title) continue;
    let id = String(s.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || `s${steps.length + 1}`;
    if (ids.has(id)) id = `s${steps.length + 1}x`;
    // A repeated id: references to it mean the first step that used it.
    if (!rename.has(String(s.id ?? ''))) rename.set(String(s.id ?? ''), id);
    ids.add(id);
    const role = ROLES.includes(String(s.role || '').toLowerCase()) ? String(s.role).toLowerCase() : guessRole(`${title} ${s.task || ''}`);
    steps.push({ id, title, role, task: String(s.task || title).trim().slice(0, 2000), needs: Array.isArray(s.needs) ? s.needs.map(String) : [], file: safeFileName(s.file) });
  }
  if (!steps.length) return null;
  // Needs: only earlier steps (this also removes cycles), without repeats.
  const seen = new Set();
  for (const s of steps) {
    s.needs = [...new Set(s.needs.map((n) => rename.get(n) || n))].filter((n) => seen.has(n) && n !== s.id);
    seen.add(s.id);
  }
  return { title: String(raw?.title || '').trim().slice(0, 120) || String(goal).trim().slice(0, 80), steps };
}

/** A role from words, for a step without a known role. */
export function guessRole(text) {
  const t = String(text || '').toLowerCase();
  if (/\b(review|revis|check|verific|confer|avalia|test)/.test(t)) return 'reviewer';
  if (/\b(code|c[oó]digo|program|script|site|website|html|css|app|api|deploy|build)/.test(t)) return 'coder';
  if (/\b(research|pesquis|busca|search|find|investig|levant|compar)/.test(t)) return 'researcher';
  return 'writer';
}

/** The plan used when the model gives none: research, then write, then review. */
export function fallbackPlan(goal) {
  const g = String(goal || '').trim();
  const coding = guessRole(g) === 'coder';
  return {
    title: g.slice(0, 80),
    steps: [
      { id: 's1', title: 'Research', role: 'researcher', task: `Gather the facts and material needed for: ${g}`, needs: [], file: '' },
      coding
        ? { id: 's2', title: 'Build', role: 'coder', task: `Write the code or files for: ${g}`, needs: ['s1'], file: 'index.html' }
        : { id: 's2', title: 'Write', role: 'writer', task: `Write the result for: ${g}`, needs: ['s1'], file: 'result.md' },
      { id: 's3', title: 'Review', role: 'reviewer', task: 'Check the result against the goal and list concrete problems, or say it is fine.', needs: ['s2'], file: '' }
    ]
  };
}

/**
 * Asks the model for a plan.
 * @param {{ goal: string, turn: (messages: object[], options: object) => Promise<{ text: string, json?: any }>, signal?: AbortSignal, lang?: string }} o
 * @returns {Promise<{ title: string, steps: object[], fallback: boolean }>}
 */
export async function makePlan(o) {
  try {
    const r = await o.turn([
      { role: 'system', content: PLAN_SYSTEM },
      { role: 'user', content: `Goal: ${o.goal}` }
    ], { schema: PLAN_SCHEMA, maxTokens: 1500, temperature: 0.2, signal: o.signal });
    const plan = cleanPlan(r?.json ?? parseJsonLoose(r?.text), o.goal);
    if (plan) return { ...plan, fallback: false };
  } catch (err) {
    if (o.signal?.aborted) throw err;
  }
  return { ...fallbackPlan(o.goal), fallback: true };
}
