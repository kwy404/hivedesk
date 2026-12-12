// The plan of a long project: an architecture (summary, modules, decisions) and milestones made of
// small tasks, each one a module the crew builds and tests in its own job. The model writes the plan
// with a JSON schema; when there is no model, or its answer is unusable, a plan is made from the stack
// and the features named in the request (and that is said plainly, never silently).

export const LIMITS = Object.freeze({ milestones: 8, tasksPerMilestone: 8, tasks: 40, modules: 16, decisions: 12 });

export function planSchema() {
  const str = { type: 'string' };
  return {
    type: 'object',
    properties: {
      name: str,
      summary: { type: 'string', description: 'the architecture in 2 to 4 sentences' },
      modules: { type: 'array', maxItems: LIMITS.modules, items: { type: 'object', properties: { name: str, purpose: str, paths: { type: 'array', items: str } }, required: ['name', 'purpose'], additionalProperties: false } },
      decisions: { type: 'array', maxItems: LIMITS.decisions, items: str },
      milestones: {
        type: 'array', minItems: 1, maxItems: LIMITS.milestones,
        items: {
          type: 'object',
          properties: {
            title: str, goal: str,
            tasks: { type: 'array', minItems: 1, maxItems: LIMITS.tasksPerMilestone, items: { type: 'object', properties: { title: str, detail: str, test: str }, required: ['title', 'detail'], additionalProperties: false } }
          },
          required: ['title', 'tasks'],
          additionalProperties: false
        }
      }
    },
    required: ['summary', 'milestones'],
    additionalProperties: false
  };
}

/** The messages that ask the model for the plan. */
export function planMessages({ request, stackLabel, stackNotes = [] }) {
  return [
    {
      role: 'system',
      content: [
        'You are the lead architect of a software crew that builds a large project over many hours, one module at a time.',
        'Write the architecture and the milestones as JSON. Rules:',
        '- Milestones in build order: the base (project setup, data model, migrations) first, then the features, then quality (tests, errors, docs).',
        '- Each task is one module or feature a developer can finish and test in one sitting: concrete files and behavior, never "set up everything".',
        '- Each task says how it is tested (the "test" field: what the automated test checks).',
        '- Decisions: the important choices (stack, folders, naming, data storage, auth) as short sentences the crew must keep.',
        `- At most ${LIMITS.milestones} milestones and ${LIMITS.tasks} tasks in total.`
      ].join('\n')
    },
    {
      role: 'user',
      content: `Project request:\n${request}\n\n${stackLabel ? `Stack: ${stackLabel}\n` : ''}${stackNotes.length ? `Stack notes:\n- ${stackNotes.slice(0, 12).join('\n- ')}\n` : ''}`
    }
  ];
}

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * Normalizes a plan (from the model or the fallback) into the stored shape with ids and statuses.
 * @returns {null | { name: string, summary: string, modules: any[], decisions: string[], milestones: any[] }}
 */
export function normalizePlan(json, request) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.milestones)) return null;
  let count = 0;
  const milestones = [];
  for (const m of json.milestones.slice(0, LIMITS.milestones)) {
    if (!m || typeof m !== 'object' || !Array.isArray(m.tasks)) continue;
    const mi = milestones.length + 1;
    const tasks = [];
    for (const t of m.tasks.slice(0, LIMITS.tasksPerMilestone)) {
      if (count >= LIMITS.tasks) break;
      const title = clip(t?.title, 160);
      if (!title) continue;
      count++;
      tasks.push({ id: `m${mi}.t${tasks.length + 1}`, title, detail: clip(t.detail, 1200), test: clip(t.test, 300), status: 'todo', attempts: 0, files: [] });
    }
    if (tasks.length) milestones.push({ id: `m${mi}`, title: clip(m.title, 160) || `Milestone ${mi}`, goal: clip(m.goal, 400), tasks });
  }
  if (!milestones.length) return null;
  const modules = (Array.isArray(json.modules) ? json.modules : []).slice(0, LIMITS.modules)
    .filter((x) => x && clip(x.name, 80))
    .map((x) => ({ name: clip(x.name, 80), purpose: clip(x.purpose, 300), paths: (Array.isArray(x.paths) ? x.paths : []).map((p) => clip(p, 160)).filter(Boolean).slice(0, 8) }));
  const decisions = (Array.isArray(json.decisions) ? json.decisions : []).map((d) => clip(d, 300)).filter(Boolean).slice(0, LIMITS.decisions);
  return { name: clip(json.name, 80) || nameOf(request), summary: clip(json.summary, 1200), modules, decisions, milestones };
}

/** A short project name from the request. */
export function nameOf(request) {
  const words = clip(request, 400).replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter(Boolean);
  return words.slice(0, 6).join(' ').slice(0, 60) || 'Project';
}

/**
 * The features named in a request: the list after "with", "com", "con", "avec", "mit" or a colon,
 * split on commas, semicolons and "and"/"e"/"y"/"et"/"und".
 * @returns {string[]}
 */
export function featuresOf(request) {
  const text = clip(request, 2000);
  const m = /(?:\b(?:with|com|con|avec|mit|including|incluindo)\b|:)\s*(.+)$/i.exec(text);
  if (!m) return [];
  return m[1].split(/\s*(?:,|;|\.\s|\band\b|\be\b|\by\b|\bet\b|\bund\b)\s*/i)
    .map((s) => s.replace(/^(?:a|an|the|um|uma|o|os|as|un|une|el|la|ein|eine)\s+/i, '').replace(/[.!?]+$/, '').trim())
    .filter((s) => s.length >= 3 && s.length <= 80)
    .slice(0, 10);
}

const BASE = {
  web: ['Project setup with the stack, layout and navigation between the pages', 'Shared components, styles and the data layer the pages use'],
  fullstack: ['Project setup, the database with its first migration and the API server skeleton with a health route', 'The data model: tables, migrations and the data access functions with tests'],
  backend: ['Project setup, configuration and the health route', 'The data model and storage with migrations and tests'],
  mobile: ['Project setup, navigation between the screens and the app theme', 'Local storage and the state the screens share'],
  desktop: ['Project setup, the main window and the safe bridge between the window and the system', 'Settings and local storage'],
  game: ['Project setup, the game loop and the first scene', 'Game rules (score, levels, collisions) as pure functions with tests'],
  script: ['Project setup, argument parsing and the main function', 'The core work as pure functions with tests'],
  database: ['Project setup and the database with migrations', 'The data access functions with tests'],
  other: ['Project setup and the folder structure', 'The core logic as testable functions']
};

/**
 * A plan made without the model: the stack's base, one task per named feature, then quality.
 * @param {string} request
 * @param {{ category?: string, label?: string, test?: string }} [stack]
 */
export function fallbackPlan(request, stack = {}) {
  const cat = BASE[stack.category] ? stack.category : 'other';
  const testHint = stack.test ? `run "${stack.test}"` : 'run the tests';
  const features = featuresOf(request);
  const feat = (features.length ? features : [clip(request, 160)]).map((f) => ({ title: `Build: ${f}`, detail: `Build the feature "${f}" of the request, with its screens or routes, its data and its tests.`, test: `the tests of "${f}" pass (${testHint})` }));
  const chunks = [];
  for (let i = 0; i < feat.length; i += 4) chunks.push(feat.slice(i, i + 4));
  return normalizePlan({
    name: nameOf(request),
    summary: `${stack.label || 'The chosen stack'}, built module by module: the base first, then each feature with its tests, then a quality pass.`,
    decisions: stack.label ? [`Stack: ${stack.label}.`] : [],
    milestones: [
      { title: 'Base', goal: 'The project runs and its tests run.', tasks: BASE[cat].map((t) => ({ title: t, detail: t, test: testHint })) },
      ...chunks.map((c, i) => ({ title: chunks.length > 1 ? `Features (${i + 1})` : 'Features', goal: 'Every feature the request names works.', tasks: c })),
      { title: 'Quality', goal: 'Ready to hand over.', tasks: [
        { title: 'Error, empty and loading states, input validation', detail: 'Go through every page, screen or route: clear messages for errors and empty lists, validation of every input.', test: testHint },
        { title: 'README with how to install, run and test', detail: 'Write README.md: what the project does, how to install, run, test and build it.', test: 'the README commands work' }
      ] }
    ]
  }, request);
}

/**
 * Asks the model for the plan; falls back to fallbackPlan with the reason.
 * @param {{ scheduler?: any, request: string, stack?: { label?: string, category?: string, test?: string, notes?: string[] }, signal?: AbortSignal, jobId?: string }} o
 * @returns {Promise<{ plan: any, source: 'model'|'fallback', error?: string }>}
 */
export async function makeProjectPlan(o) {
  const stack = o.stack || {};
  if (o.scheduler && o.scheduler.hasBrain !== false) {
    try {
      const r = await o.scheduler.turn({
        workerId: 'mel', jobId: o.jobId, signal: o.signal,
        messages: planMessages({ request: o.request, stackLabel: stack.label, stackNotes: stack.notes }),
        options: { schema: planSchema(), maxTokens: 2400, temperature: 0.2 }
      });
      let json = r?.json;
      if (!json && r?.text) { try { json = JSON.parse(/\{[\s\S]*\}/.exec(r.text)?.[0] || ''); } catch { json = null; } }
      const plan = normalizePlan(json, o.request);
      if (plan) {
        if (stack.label && !plan.decisions.some((d) => d.includes(stack.label))) plan.decisions.unshift(`Stack: ${stack.label}.`);
        return { plan, source: 'model' };
      }
      return { plan: fallbackPlan(o.request, stack), source: 'fallback', error: 'the model answer had no usable milestones' };
    } catch (err) {
      if (o.signal?.aborted) throw err;
      return { plan: fallbackPlan(o.request, stack), source: 'fallback', error: String(err?.message || err).slice(0, 200) };
    }
  }
  return { plan: fallbackPlan(o.request, stack), source: 'fallback', error: 'no model is ready' };
}

/** Signs that a request is a large project (several modules), for suggesting the long project mode. */
export function looksLarge(request) {
  const t = clip(request, 4000).toLowerCase();
  const reasons = [];
  const features = featuresOf(t);
  if (features.length >= 4) reasons.push('features');
  if (/\b(full[- ]?stack|sistema completo|complete system|plataforma|platform|saas|marketplace|erp|crm|e-?commerce|loja virtual|rede social|social network)\b/.test(t)) reasons.push('kind');
  if (/\b(login|auth|autentica\w*|admin|painel|dashboard)\b/.test(t) && /\b(banco|database|db|api|backend)\b/.test(t)) reasons.push('layers');
  if (/\b(\d+|v\w+)\s+(p[aá]ginas|pages|telas|screens|m[oó]dulos|modules)\b/.test(t) || /\b(muitas|v[aá]rias|several|many)\s+(p[aá]ginas|pages|telas|screens)\b/.test(t)) reasons.push('size');
  if (t.length > 1200) reasons.push('long');
  return { large: reasons.length >= 2 || reasons.includes('kind'), reasons };
}
