// The window side state of live mode and computer control, built from the engine's live frames. Pure (no
// DOM), so the panel, the floating widget and the tests share it.
//
// Frames: live.state, live.transcript, live.step, live.annotate, live.confirm, live.control, live.refused,
// live.error, live.hotkey, control.state, control.step, control.confirm, control.done.

export const MAX_TRANSCRIPT = 40;

/** @returns {LiveState} */
export function initialLive() {
  return {
    state: 'off', weak: false, fps: null,
    control: { running: false, goal: '', indicator: true, say: '', via: null, result: null },
    step: null, transcript: [], annotate: null, confirm: null, error: null, refused: null
  };
}

/** The orb state for a live state ('off' and 'watching' rest as idle). */
export function orbFor(s) {
  if (s.control.running) return s.step || s.control.say ? 'pointing' : 'thinking';
  if (s.state === 'waiting_for_user') return 'pointing';
  return ['listening', 'thinking', 'pointing', 'talking'].includes(s.state) ? s.state : 'idle';
}

/** True while something watches or drives the screen (the "live" or "controlling" indicator shows). */
export const isActive = (s) => s.state !== 'off' || s.control.running;

const push = (list, item) => [...list, item].slice(-MAX_TRANSCRIPT);

/**
 * The next state after one live frame. Unknown frames return the same object.
 * @param {LiveState} s
 * @param {string} type
 * @param {any} d
 * @returns {LiveState}
 */
export function reduceLive(s, type, d = {}) {
  d = d || {};
  switch (type) {
    case 'live.state': {
      const next = { ...s, state: String(d.state || 'off') };
      if (typeof d.weak === 'boolean') next.weak = d.weak;
      if (Number.isFinite(d.fps)) next.fps = d.fps;
      if (next.state === 'off') { next.step = null; next.annotate = null; }
      if (next.state !== 'off' && s.state === 'off') next.error = null;
      return next;
    }
    case 'live.transcript': {
      const text = String(d.text || '').trim();
      if (!text) return s;
      return { ...s, transcript: push(s.transcript, { who: d.who === 'user' ? 'user' : 'assistant', text }) };
    }
    case 'live.step':
      return { ...s, step: { n: Number(d.n) || 1, of: Number(d.of) || null, label: String(d.label || '') } };
    case 'live.annotate':
      return { ...s, annotate: d && d.image ? d : null };
    case 'live.confirm':
      return { ...s, confirm: { via: 'voice', kind: d.kind || 'other', what: String(d.what || d.reason || '') } };
    case 'live.control': {
      const c = { ...s.control };
      if (d.phase === 'start') Object.assign(c, { running: true, goal: String(d.goal || ''), via: d.via || null, say: '', result: null, indicator: true });
      else if (d.phase === 'end') Object.assign(c, { running: false, say: '', result: { done: !!d.done, stoppedBy: d.stoppedBy || null } });
      else if (d.action?.say) c.say = String(d.action.say);
      const next = { ...s, control: c };
      if (d.phase === 'end') { next.confirm = null; next.step = null; }
      return next;
    }
    case 'control.state': {
      const c = { ...s.control, running: !!d.running };
      if (d.running) Object.assign(c, { goal: String(d.goal || ''), indicator: d.indicator !== false, say: '', result: null, via: 'screen' });
      const next = { ...s, control: c };
      if (!d.running) next.confirm = s.confirm?.via === 'click' ? null : s.confirm;
      return next;
    }
    case 'control.step':
      return d.say || d.action?.say ? { ...s, control: { ...s.control, say: String(d.say || d.action.say) } } : s;
    case 'control.confirm':
      return { ...s, confirm: { via: 'click', confirmId: d.confirmId, kind: d.kind || 'other', what: String(d.say || d.reason || d.target || ''), text: d.text || '' } };
    case 'control.done':
      return { ...s, control: { ...s.control, running: false, result: { done: !!d.done, stoppedBy: d.stoppedBy || null, question: d.question || null, error: d.error || null, reason: d.reason || null } } };
    case 'live.refused':
      return { ...s, refused: { rule: d.rule || null, message: d.message || '' } };
    case 'live.error':
      return { ...s, error: { code: String(d.code || 'error'), message: String(d.message || '') } };
    default:
      return s;
  }
}

/** The i18n key of the line under the "controlling" bar when a run ends. */
export function controlResultKey(r) {
  if (!r) return null;
  if (r.done) return 'live.ctl.done';
  if (r.question) return 'live.ctl.question';
  return { user: 'live.ctl.stopped', refused: 'live.ctl.refused', limit: 'live.ctl.limit' }[r.stoppedBy] || 'live.ctl.failed';
}

/**
 * True when a keyboard event matches a combo like 'ctrl+shift+x' (the in app stop and talk keys).
 * @param {{ key: string, ctrlKey?: boolean, shiftKey?: boolean, altKey?: boolean, metaKey?: boolean }} e
 * @param {string} combo
 */
export function matchCombo(e, combo) {
  const parts = String(combo || '').toLowerCase().split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return false;
  const key = parts.pop();
  const want = { ctrl: parts.includes('ctrl') || parts.includes('control'), shift: parts.includes('shift'), alt: parts.includes('alt'), meta: parts.includes('win') || parts.includes('meta') || parts.includes('cmd') };
  if (!!e.ctrlKey !== want.ctrl || !!e.shiftKey !== want.shift || !!e.altKey !== want.alt || !!e.metaKey !== want.meta) return false;
  const k = String(e.key || '').toLowerCase();
  if (key === 'space') return k === ' ' || k === 'spacebar';
  if (key === 'esc' || key === 'escape') return k === 'escape';
  return k === key;
}

/** A combo as people read it: 'ctrl+shift+x' -> 'Ctrl+Shift+X'. */
export function comboLabel(combo) {
  return String(combo || '').split('+').map((p) => {
    const x = p.trim();
    if (x === 'ctrl') return 'Ctrl';
    if (x === 'win') return 'Win';
    if (x === 'space') return 'Space';
    return x.length === 1 ? x.toUpperCase() : x.charAt(0).toUpperCase() + x.slice(1);
  }).join('+');
}

/**
 * @typedef {{ state: string, weak: boolean, fps: number|null,
 *   control: { running: boolean, goal: string, indicator: boolean, say: string, via: string|null, result: any },
 *   step: { n: number, of: number|null, label: string } | null, transcript: Array<{ who: string, text: string }>,
 *   annotate: any, confirm: any, error: any, refused: any }} LiveState
 */
