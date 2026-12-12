// The confirmation rule of the agent browser: the same gate computer control uses (src/control/gate.js) for
// buying, paying, sending, deleting and installing, plus what only a web page has: logging in with the
// person's own credentials and sending a form. A search box is never asked about.
import { classifyAction, kindOfText } from '../control/gate.js';

export const REASONS = {
  login: 'logs in with your own account',
  form: 'sends a form'
};

/**
 * Decides whether a browser step needs a yes first.
 * @param {{ type: string, id?: number, text?: string, key?: string, submit?: boolean, fields?: Array<{ id: number, value: string }>, say?: string, url?: string }} action
 * @param {{ elements?: object[], forms?: object[], title?: string, url?: string }} [snap]
 * @returns {{ irreversible: boolean, kind?: string, reason?: string, target?: string }}
 */
export function classifyBrowserAction(action, snap = {}) {
  if (!action || typeof action !== 'object') return { irreversible: false };
  const els = snap.elements || [];
  const el = action.id != null ? els.find((e) => e.id === Number(action.id)) : null;
  const formOf = (e) => (e?.form != null ? (snap.forms || []).find((f) => f.id === e.form) : null);
  const target = el?.label || '';
  const type = action.type;

  // Typing a password is logging in with the person's credentials.
  if ((type === 'type' && el?.password) || (type === 'fill' && (action.fields || []).some((f) => els.find((e) => e.id === Number(f.id))?.password))) {
    return { irreversible: true, kind: 'login', reason: REASONS.login, target };
  }

  // What would send a form: a submit button, Enter in a form field, typing or filling with submit.
  let form = null;
  if (type === 'click' && el?.submit) form = formOf(el);
  if (type === 'press' && /^(enter|return)$/i.test(String(action.key || '')) && el) form = formOf(el);
  if ((type === 'type' || type === 'fill') && action.submit) {
    const first = el || els.find((e) => e.id === Number(action.fields?.[0]?.id));
    form = formOf(first);
  }

  // Buying, sending, deleting: the words of the target and of what the assistant says it does.
  // A plain link only leads to another page, so links ask only for paying and deleting; buttons, Enter and
  // submits ask for every kind. Settings words are about the computer, not a web page.
  const acts = ['click', 'press'].includes(type) || ((type === 'type' || type === 'fill') && action.submit);
  if (acts && (target || action.say)) {
    const g = classifyAction({ type: 'click', target, say: action.say || '' });
    const linkOnly = el && el.tag === 'a' && !el.download;
    if (g.irreversible && g.kind !== 'settings' && (!linkOnly || g.kind === 'payment' || g.kind === 'delete')) {
      return { irreversible: true, kind: g.kind, reason: g.reason, target };
    }
  }
  if (form) {
    if (form.search) {
      const k = kindOfText(target);
      return k && k.kind === 'payment' ? { irreversible: true, kind: 'payment', reason: 'pays or buys something', target } : { irreversible: false };
    }
    if (form.password) return { irreversible: true, kind: 'login', reason: REASONS.login, target };
    return { irreversible: true, kind: 'form', reason: REASONS.form, target };
  }
  return { irreversible: false };
}
