// The human writing style for every text the assistant writes outside the chat answer (documents, slides,
// emails, study material, spoken replies): a scheduler-shaped wrapper that adds the style rule to the system
// message and runs the clean-up pass on the stream, on the final text and on the strings of a JSON result.
// Plug-ins that produce prose get `withHumanStyle(scheduler, { settings })` instead of the raw scheduler; code
// writers (crew, dev, coding agent) keep the raw one. One turn can opt out with options.style = false.
// Isomorphic, no node imports.
import { styleRule, humanizeStream, humanizeText } from './humanize.js';

const RULE_MARK = 'Write like a careful human writer';

/**
 * Cleans every string inside a JSON value (keys are left alone).
 * @param {any} v
 * @param {{ emoji?: boolean, filler?: boolean }} [o]
 * @returns {any}
 */
export function humanizeDeep(v, o = {}, depth = 0) {
  if (typeof v === 'string') return humanizeText(v, { filler: false, ...o });
  if (depth > 40 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => humanizeDeep(x, o, depth + 1));
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = humanizeDeep(x, o, depth + 1);
  return out;
}

/**
 * Adds the style rule to a message list (to the first system message, or as a new one), once.
 * @param {Array<{ role: string, content: any }>} messages
 * @param {{ emoji?: boolean }} [o]
 */
export function withStyleRule(messages, o = {}) {
  const list = Array.isArray(messages) ? messages.map((m) => ({ ...m })) : [];
  const rule = styleRule(o);
  const sys = list.findIndex((m) => m.role === 'system');
  if (sys >= 0) {
    if (typeof list[sys].content === 'string' && !list[sys].content.includes(RULE_MARK)) list[sys].content = `${list[sys].content}\n\n${rule}`;
  } else {
    list.unshift({ role: 'system', content: rule });
  }
  return list;
}

/**
 * @param {{ turn: (req: object) => Promise<any> } & Record<string, any>} scheduler
 * @param {{ settings?: () => { humanize?: boolean, emoji?: boolean } }} [o]
 *   settings: the learn settings (src/learn/index.js); humanize false turns the pass off, emoji true keeps emoji
 * @returns {any} an object with the scheduler's members, whose turn() applies the style
 */
export function withHumanStyle(scheduler, o = {}) {
  const read = () => { try { return o.settings?.() || {}; } catch { return {}; } };
  async function turn(req = {}) {
    const s = read();
    const opts = req.options || {};
    if (s.humanize === false || opts.style === false) return scheduler.turn(req);
    const hopts = { emoji: s.emoji === true };
    const stream = typeof opts.onToken === 'function' ? humanizeStream(opts.onToken, hopts) : null;
    const r = await scheduler.turn({
      ...req,
      messages: withStyleRule(req.messages, hopts),
      options: { ...opts, ...(stream ? { onToken: (t) => stream.push(t) } : {}) }
    });
    stream?.end();
    if (!r || typeof r !== 'object') return r;
    const out = { ...r };
    if (typeof r.text === 'string') out.text = r.json !== undefined ? humanizeText(r.text, { ...hopts, filler: false }) : humanizeText(r.text, hopts);
    if (r.json !== undefined) out.json = humanizeDeep(r.json, hopts);
    return out;
  }
  return new Proxy(scheduler, {
    get(target, prop) {
      if (prop === 'turn') return turn;
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    }
  });
}
