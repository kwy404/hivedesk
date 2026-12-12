// The phone as remote control of the computer's assistant: from the paired phone (the existing pairing, end to
// end encrypted, over the direct link or the relay the pairing already uses), send a task to the computer, watch
// a live view of its screen, answer its questions and stop it. Off by default twice: the switch on the computer
// (phoneagent.set { enabled }) and the phone's own permission (grant phone.agent, chosen when the phone is
// accepted or later in the phone list).
//   Phone ops (src/phone/hub.js routes "agent.*" here): agent.status, agent.task { text, kind: computer|ask|tonight },
//   agent.view { width? } -> { png (base64), width, height, at }, agent.answer { confirmId, yes }, agent.stop.
//   "computer" runs computer control (src/control, needs the vision model on the computer); a step that cannot be
//   undone waits for the phone's yes (agent.status shows it as pending). "ask" is answered by the computer's model.
//   "tonight" adds the task to the overnight queue.
// The computer always shows that a phone is running a task (live phoneagent.state) and can stop it too.
import path from 'node:path';
import { AbsurdError, jsonFile, str } from './common.js';
import { decodePng, encodePng, scaleDown } from '../control/png.js';

const MAX_VIEW = 700 * 1024;

/**
 * @param {{ home: string, control?: any, capture?: () => Promise<{ png: Buffer, width, height }>, ask?: Function|null,
 *   overnight?: any, check?: Function, live?: Function, now?: () => number, confirmMs?: number }} o
 */
export function createPhoneAgent(o) {
  const state = jsonFile(path.join(o.home, 'absurd', 'phoneagent.json'), { enabled: false, log: [] });
  const live = o.live || (() => {});
  const now = o.now || Date.now;
  let cur = null; // { id, text, kind, deviceId, phone, ctrl, steps: [], state, result, pending }

  const pub = (t) => (t ? { id: t.id, text: t.text, kind: t.kind, phone: t.phone, state: t.state, steps: t.steps.slice(-8), result: t.result || '', error: t.error || null, pending: t.pending ? { confirmId: t.pending.confirmId, say: t.pending.say, kind: t.pending.kind } : null, started: t.started, ended: t.ended || null } : null);
  const announce = () => live('phoneagent.state', { enabled: state.get().enabled, task: pub(cur) });
  const status = () => ({ enabled: state.get().enabled, task: pub(cur), log: state.get().log.slice(0, 10) });

  function set({ enabled } = {}) {
    state.set({ enabled: enabled === true });
    if (enabled !== true && cur) stop({ by: 'computer' });
    announce();
    return { enabled: enabled === true };
  }

  function finish(t, patch) {
    Object.assign(t, patch, { ended: now() });
    if (t.pending) { t.pending.resolve(false); t.pending = null; }
    const s = state.get();
    state.set({ log: [{ id: t.id, text: t.text.slice(0, 200), kind: t.kind, phone: t.phone, state: t.state, at: t.started, ended: t.ended }, ...s.log].slice(0, 30) });
    if (cur === t) announce();
  }

  async function task({ text, kind }, who) {
    const goal = str(text, 2000).trim();
    if (!goal) throw new AbsurdError('bad_request', 'write the task');
    const c = o.check?.(goal);
    if (c?.blocked) return { refused: true, rule: c.rule, key: c.key };
    const k = ['computer', 'ask', 'tonight'].includes(kind) ? kind : 'computer';
    if (k === 'tonight') {
      if (!o.overnight) throw new AbsurdError('unavailable', 'the overnight list is not available');
      const r = o.overnight.add({ text: goal });
      return { queued: true, task: r.task || null };
    }
    if (cur && !cur.ended) throw new AbsurdError('busy', 'the computer is already doing a task');
    const t = { id: `pa_${now().toString(36)}`, text: goal, kind: k, deviceId: who.deviceId, phone: str(who.name, 60) || 'phone', ctrl: new AbortController(), steps: [], state: 'running', started: now(), pending: null };
    cur = t;
    announce();
    if (k === 'ask') {
      if (!o.ask) { finish(t, { state: 'failed', error: 'no_model' }); return { id: t.id, state: t.state }; }
      o.ask({ system: 'You are the assistant on the person\'s computer, answering a message they sent from their phone. Be brief and useful.', user: goal, maxTokens: 600, signal: t.ctrl.signal })
        .then((r) => finish(t, { state: 'done', result: r.text }))
        .catch((err) => finish(t, { state: t.ctrl.signal.aborted ? 'stopped' : 'failed', error: err.code || 'failed' }));
      return { id: t.id, state: 'running' };
    }
    if (!o.control?.runGoal) { finish(t, { state: 'failed', error: 'unavailable' }); return { id: t.id, state: t.state }; }
    o.control.runGoal({
      goal, signal: t.ctrl.signal,
      onStep: (s) => {
        if (s?.phase === 'act' || s?.phase === 'done' || s?.phase === 'stopped') { t.steps.push({ phase: s.phase, say: str(s.action?.say || s.say || '', 200), at: now() }); announce(); }
      },
      // the person is at the phone: a step that cannot be undone waits for the phone's answer
      confirm: (action) => new Promise((resolve) => {
        const confirmId = `${t.id}:${t.steps.length}`;
        const timer = setTimeout(() => { if (t.pending?.confirmId === confirmId) { t.pending = null; announce(); } resolve(false); }, o.confirmMs || 120_000);
        t.pending = { confirmId, say: str(action?.say || action?.target || '', 200), kind: action?.kind || 'other', resolve: (yes) => { clearTimeout(timer); resolve(yes === true); } };
        announce();
      })
    }).then((r) => finish(t, { state: r?.done ? 'done' : r?.stoppedBy === 'user' ? 'stopped' : r?.stoppedBy === 'refused' ? 'refused' : 'failed', result: r?.say || r?.question || '', error: r?.done ? null : r?.stoppedBy || r?.error || null }))
      .catch((err) => finish(t, { state: t.ctrl.signal.aborted ? 'stopped' : 'failed', error: err.code === 'needs_vision' ? 'needs_vision' : err.code || 'failed', result: '' }));
    return { id: t.id, state: 'running' };
  }

  function answer({ confirmId, yes } = {}) {
    if (!cur?.pending || (confirmId && cur.pending.confirmId !== confirmId)) return { answered: false };
    const p = cur.pending;
    cur.pending = null;
    p.resolve(yes === true);
    announce();
    return { answered: true };
  }

  function stop({ by = 'phone' } = {}) {
    if (!cur || cur.ended) return { stopped: false };
    cur.ctrl.abort();
    o.control?.stop?.();
    finish(cur, { state: 'stopped', error: `stopped_by_${by}` });
    return { stopped: true };
  }

  /** A small PNG of the screen for the phone (at most ~700 KB so it fits one encrypted message). */
  async function view({ width } = {}) {
    if (!o.capture) throw new AbsurdError('unavailable', 'this computer cannot show its screen');
    const shot = await o.capture();
    let img = decodePng(shot.png);
    let w = Math.max(240, Math.min(960, Number(width) || 640));
    let png = encodePng(scaleDown(img, w));
    while (png.length > MAX_VIEW && w > 240) { w = Math.round(w * 0.75); png = encodePng(scaleDown(img, w)); }
    img = null;
    const size = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    return { png: png.toString('base64'), ...size, screen: { width: shot.width, height: shot.height }, at: now(), task: pub(cur) };
  }

  /** The phone hub entry point (src/phone/hub.js): every agent.* op of a phone holding phone.agent. */
  async function run(op, a = {}, who = {}) {
    if (!state.get().enabled) throw new AbsurdError('disabled', 'tasks from the phone are turned off on the computer');
    switch (op) {
      case 'agent.status': return status();
      case 'agent.task': return task(a, who);
      case 'agent.view': return view(a);
      case 'agent.answer': return answer(a);
      case 'agent.stop': return stop({ by: 'phone' });
      default: throw new AbsurdError('bad_request', 'unknown command');
    }
  }

  return { run, status, set, stop, answer, view, close: () => { if (cur && !cur.ended) cur.ctrl.abort(); } };
}
