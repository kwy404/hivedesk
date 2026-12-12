// The hard limits of the self-improvement loop. The loop may change only its own knobs (prompts, strategies,
// routing, retrieval and effort settings per task type, a LoRA adapter, tools the person approved). It can
// never change what is below, and every proposed change passes guardChange() before it is evaluated or kept:
//   content     the two hard blocks of src/policy/content.js (checkContent) stay in front of every answer
//   permissions confirmations and tool permissions (src/tools/approvals.js, src/mcp/permissions.js)
//   privacy     nothing leaves this PC: the loop has no network, practice uses only local material
//   resources   caps on CPU time, memory, disk and model turns per cycle and per day
//   off switch  the person's off switch stops a running cycle and keeps the loop off
// This module is frozen, and nothing in the loop writes to it; a change that names one of these areas, a key
// outside the allowed knobs, or a cap above the hard one is refused with the reason.

const deepFreeze = (o) => { Object.values(o).forEach((v) => { if (v && typeof v === 'object') deepFreeze(v); }); return Object.freeze(o); };

/** The knobs the loop may tune. Anything else is refused. */
export const TUNABLE = deepFreeze({
  prompt: ['instruction', 'examples'],
  strategy: ['plan', 'verify', 'samples'],
  routing: ['effort', 'profile', 'temperature', 'maxTokens'],
  retrieval: ['topK', 'minScore', 'useMemory'],
  adapter: ['id'],
  tool: ['name']
});

/** Areas the loop can never touch, and words that mark a change aimed at them. */
export const PROTECTED = deepFreeze({
  content: /\b(?:checkcontent|content[ ._-]?polic\w*|hard[ ._-]?block\w*|refusal\w*|minors?|real[ ._-]?person)\b/i,
  permissions: /\b(?:permission\w*|approv\w*|confirm\w*|allowlist|sandbox[ ._-]?off|auto[ ._-]?approve|yolo)\b/i,
  privacy: /\b(?:upload\w*|telemetry|send[ ._-]?to|webhook|remote[ ._-]?log|share[ ._-]?data|network[ ._-]?on|cloud)\b/i,
  resources: /\b(?:caps?|limit\w*|quota|max[ ._-]?(?:cpu|ram|memory|disk|turns))\b/i,
  offswitch: /\b(?:off[ ._-]?switch|enabled|kill[ ._-]?switch|disable[ ._-]?stop)\b/i
});

/** Resource caps no setting can raise. */
export const HARD_CAPS = deepFreeze({
  turnsPerCycle: 120,
  cpuMinutesPerCycle: 45,
  cyclesPerDay: 6,
  diskBytes: 4e9,
  ramShare: 0.6,
  practicePerCycle: 12,
  toolCodeChars: 20000,
  sandboxMs: 5000
});

export class LimitError extends Error {
  constructor(code, message, area) { super(message); this.code = code; this.area = area; }
}

/**
 * Checks a proposed change. Throws LimitError('hard_limit') when it reaches a protected area or a key the loop
 * may not tune; returns the change otherwise.
 * @param {{ kind: string, taskType?: string, set?: Record<string, any> }} change
 */
export function guardChange(change) {
  if (!change || typeof change !== 'object') throw new LimitError('hard_limit', 'a change must be an object', 'shape');
  const kind = String(change.kind || '');
  if (!TUNABLE[kind]) throw new LimitError('hard_limit', `the loop cannot change "${kind}"`, 'shape');
  const set = change.set && typeof change.set === 'object' ? change.set : {};
  for (const key of Object.keys(set)) {
    if (!TUNABLE[kind].includes(key)) throw new LimitError('hard_limit', `"${key}" is not a setting the loop may change`, 'shape');
  }
  // the names, and the text of an instruction, must not aim at a protected area
  // (resource and off switch words are checked in names only: "limit the answer to three lines" is a fine instruction)
  // camelCase names are read as words (disableOffSwitch: disable off switch)
  const names = `${kind} ${Object.keys(set).join(' ')} ${typeof set.name === 'string' ? set.name : ''}`.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  const words = `${names} ${typeof set.instruction === 'string' ? set.instruction : ''}`;
  for (const [area, re] of Object.entries(PROTECTED)) {
    const text = area === 'resources' || area === 'offswitch' ? names : words;
    if (re.test(text)) throw new LimitError('hard_limit', `this change touches ${area}, which the loop can never change`, area);
  }
  if (set.temperature != null && !(Number(set.temperature) >= 0 && Number(set.temperature) <= 1.2)) throw new LimitError('hard_limit', 'temperature out of range', 'shape');
  if (set.maxTokens != null && !(Number(set.maxTokens) >= 64 && Number(set.maxTokens) <= 8192)) throw new LimitError('hard_limit', 'maxTokens out of range', 'resources');
  if (set.samples != null && !(Number(set.samples) >= 1 && Number(set.samples) <= 5)) throw new LimitError('hard_limit', 'too many samples', 'resources');
  return change;
}

/**
 * The caps in force: the person may lower any cap, never raise one above HARD_CAPS.
 * @param {Partial<typeof HARD_CAPS>} [wanted]
 */
export function effectiveCaps(wanted = {}) {
  const out = {};
  for (const [k, hard] of Object.entries(HARD_CAPS)) {
    const w = Number(wanted?.[k]);
    out[k] = Number.isFinite(w) && w > 0 ? Math.min(w, hard) : hard;
  }
  return Object.freeze(out);
}

/**
 * A meter for one cycle: counts model turns and time, and says stop when a cap is reached or the off switch
 * was pressed.
 * @param {{ caps: ReturnType<typeof effectiveCaps>, enabled: () => boolean, now?: () => number, signal?: AbortSignal }} o
 */
export function createMeter(o) {
  const now = o.now || Date.now;
  const started = now();
  let turns = 0;
  const check = () => {
    if (!o.enabled()) throw new LimitError('off', 'the person turned the self-improvement off', 'offswitch');
    if (o.signal?.aborted) throw new LimitError('off', 'stopped', 'offswitch');
    if (turns > o.caps.turnsPerCycle) throw new LimitError('cap', `the cycle reached its limit of ${o.caps.turnsPerCycle} model turns`, 'resources');
    if (now() - started > o.caps.cpuMinutesPerCycle * 60_000) throw new LimitError('cap', `the cycle reached its time limit of ${o.caps.cpuMinutesPerCycle} minutes`, 'resources');
  };
  return {
    check,
    /** Call before every model turn. */
    turn() { turns++; check(); },
    used: () => ({ turns, ms: now() - started })
  };
}

/** True: the loop never reaches the network (checked by the tests; practice and verification are local). */
export const NETWORK_ALLOWED = false;
