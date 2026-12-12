// The agent of the browser: reads the page (numbered elements and text), asks the model for one action in
// JSON, does it with the realistic mouse and keyboard of the session, and repeats until the goal is done.
// Every step is told in plain words (the panel's step log). Logging in with the person's account, sending a
// form or a message and buying ask for a yes first (gate.js). A CAPTCHA, a code sent to a phone or a login
// page the goal gave no credentials for are never passed by the agent: it stops, asks the person to do that
// part in the live panel, and goes on by itself once the page moved past it.
import { classifyBrowserAction } from './gate.js';
import { parseJsonLoose } from '../matrix/plan.js';
import { checkContent } from '../policy/content.js';

export const MAX_STEPS = 25;
const MAX_ELEMENTS = 80;

export const ACTIONS = ['open', 'search', 'click', 'type', 'fill', 'select', 'press', 'scroll', 'read', 'extract', 'download', 'new_tab', 'switch_tab', 'close_tab', 'back', 'wait', 'done', 'ask'];

export const ACTION_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ACTIONS },
    say: { type: 'string' },
    id: { type: 'integer' },
    text: { type: 'string' },
    url: { type: 'string' },
    query: { type: 'string' },
    key: { type: 'string' },
    value: { type: 'string' },
    direction: { type: 'string', enum: ['down', 'up'] },
    tab: { type: 'integer' },
    submit: { type: 'boolean' },
    fields: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, value: { type: 'string' } }, required: ['id', 'value'] } },
    answer: { type: 'string' }
  },
  required: ['action']
};

export const SYSTEM = [
  'You control a web browser to reach the person\'s goal. You see the page as a list of numbered elements and its text.',
  'Answer each turn with ONE JSON object, one action:',
  '{"action":"open","url":"..."} | {"action":"search","query":"..."} | {"action":"click","id":N} | {"action":"type","id":N,"text":"...","submit":false}',
  '{"action":"fill","fields":[{"id":N,"value":"..."}],"submit":false} | {"action":"select","id":N,"value":"option text"} | {"action":"press","key":"Enter","id":N}',
  '{"action":"scroll","direction":"down"} | {"action":"read"} (the page text) | {"action":"extract"} (the tables as rows) | {"action":"download","id":N}',
  '{"action":"new_tab","url":"..."} | {"action":"switch_tab","tab":N} | {"action":"close_tab"} | {"action":"back"} | {"action":"wait"}',
  '{"action":"done","answer":"the result for the person, complete, in the language of the goal"} | {"action":"ask","answer":"one short question"}',
  'Add "say": a few words about the step in the language of the goal.',
  'Rules: use only ids from the current list. Never invent data you did not read on a page. Never try to solve or get around a CAPTCHA, a verification code or a login you were not given: the person does those.',
  'Do not ask the person questions unless you are truly stuck. Finish with done as soon as the goal is reached.'
].join('\n');

const short = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}...` : t; };

/** The page as the model sees it. */
export function describePage(snap = {}, tabs = []) {
  const lines = [`Page: ${short(snap.title, 120)} (${short(snap.url, 200)})`];
  if (tabs.length > 1) lines.push(`Tabs: ${tabs.map((t, i) => `${i}${t.active ? '*' : ''} ${short(t.title || t.url, 40)}`).join(' | ')}`);
  const els = [...(snap.elements || [])].sort((a, b) => (b.visible ? 1 : 0) - (a.visible ? 1 : 0)).slice(0, MAX_ELEMENTS).sort((a, b) => a.id - b.id);
  lines.push('Elements:');
  for (const e of els) {
    const kind = e.tag === 'input' ? `input${e.type ? `(${e.type})` : ''}` : e.tag;
    let l = `[${e.id}] ${kind} "${short(e.label, 70)}"`;
    if (e.value) l += ` value="${short(e.value, 40)}"`;
    if (e.password) l += e.filled ? ' (filled)' : ' (empty)';
    if (e.checked != null) l += e.checked ? ' checked' : ' unchecked';
    if (e.options) l += ` options: ${e.options.slice(0, 8).join(' / ')}`;
    if (e.href && e.tag === 'a') l += ` -> ${short(e.href.replace(/^https?:\/\//, ''), 60)}`;
    if (e.download) l += ' (download)';
    if (e.disabled) l += ' (disabled)';
    if (!e.visible) l += ' (below)';
    lines.push(l);
  }
  if ((snap.elements || []).length > els.length) lines.push(`(${snap.elements.length - els.length} more elements not listed)`);
  if (snap.tables) lines.push(`Tables on the page: ${snap.tables}`);
  lines.push('', 'Text:', short(snap.text, 2500));
  return lines.join('\n');
}

/** Which walls stop the agent: always CAPTCHA and verification codes; a login page unless credentials were given. */
export function blockingWall(walls = [], { credentials = false } = {}) {
  if (walls.includes('captcha')) return 'captcha';
  if (walls.includes('two_factor')) return 'two_factor';
  if (walls.includes('login') && !credentials) return 'login';
  return null;
}

/** Whether the goal itself gives a login (so typing it is allowed, after a yes). */
export function goalHasCredentials(goal) {
  return /\b(senha|password|passwort|contrase|mot de passe|пароль)\b/i.test(String(goal || '')) || /パスワード|비밀번호|密码/.test(String(goal || ''));
}

/** The plain words step of an action, for the log: { kind, label }. */
export function stepOf(a, snap = {}) {
  const el = a.id != null ? (snap.elements || []).find((e) => e.id === Number(a.id)) : null;
  const label = short(el?.label || '', 60);
  switch (a.action) {
    case 'open': return { kind: 'open', label: short(a.url, 80) };
    case 'search': return { kind: 'search', label: short(a.query, 80) };
    case 'click': return { kind: 'click', label };
    case 'type': return { kind: 'type', label, text: el?.password ? '' : short(a.text, 60) };
    case 'fill': return { kind: 'fill', label: '' };
    case 'select': return { kind: 'select', label: short(a.value, 40) };
    case 'press': return { kind: 'press', label: short(a.key, 20) };
    case 'scroll': return { kind: a.direction === 'up' ? 'scroll_up' : 'scroll', label: '' };
    case 'read': return { kind: 'read', label: '' };
    case 'extract': return { kind: 'extract', label: '' };
    case 'download': return { kind: 'download', label };
    case 'new_tab': return { kind: 'tab_new', label: short(a.url, 60) };
    case 'switch_tab': return { kind: 'tab_switch', label: String(a.tab ?? '') };
    case 'close_tab': return { kind: 'tab_close', label: '' };
    case 'back': return { kind: 'back', label: '' };
    case 'wait': return { kind: 'wait', label: '' };
    default: return { kind: a.action, label: '' };
  }
}

const abortError = () => Object.assign(new Error('stopped'), { name: 'AbortError', code: 'stopped' });

/**
 * Runs one browser goal to the end.
 * @param {{ goal: string, session: object, turn: (messages: object[], options: object) => Promise<{ text?: string, json?: any }>,
 *   confirm?: (req: { kind: string, reason: string, target: string, say: string, action: object }) => Promise<boolean>,
 *   onStep?: (step: object) => void, hold?: () => Promise<void>,
 *   needYou?: (reason: string, isClear: () => Promise<boolean>) => Promise<void>,
 *   signal?: AbortSignal, maxSteps?: number, startUrl?: string }} o
 * @returns {Promise<{ done: boolean, answer: string, question?: string, stoppedBy?: string, steps: number, tables: object[], sources: object[], downloads: object[], error?: string }>}
 */
export async function runBrowserTask(o) {
  const goal = String(o.goal || '').trim().slice(0, 4000);
  const out = { done: false, answer: '', steps: 0, tables: [], sources: [], downloads: [] };
  const onStep = (s) => { try { o.onStep?.(s); } catch { /* the log must not break the run */ } };
  if (!goal) return { ...out, stoppedBy: 'error', error: 'say what to do' };
  const policy = checkContent(goal, { kind: 'text' });
  if (policy.blocked) return { ...out, stoppedBy: 'refused', error: policy.message };
  const s = o.session;
  const credentials = goalHasCredentials(goal);
  const history = [];
  const max = o.maxSteps ?? MAX_STEPS;
  let invalid = 0;
  const check = () => { if (o.signal?.aborted) throw abortError(); };

  try {
    await s.ensure();
    if (o.startUrl) {
      onStep({ kind: 'open', label: short(o.startUrl, 80) });
      await s.open(o.startUrl);
    }
    while (out.steps < max) {
      check();
      if (o.hold) await o.hold();
      check();
      let snap = await s.snapshot();
      const wall = blockingWall(snap.walls, { credentials });
      if (wall) {
        onStep({ kind: 'needs_you', label: wall });
        const isClear = async () => { try { const x = await s.snapshot(); return !blockingWall(x.walls, { credentials }); } catch { return false; } };
        if (o.needYou) await o.needYou(wall, isClear);
        else return { ...out, stoppedBy: 'needs_you', error: wall };
        check();
        onStep({ kind: 'resumed', label: '' });
        snap = await s.snapshot();
      }
      const messages = [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: [`Goal: ${goal}`, '', history.length ? `What you did so far:\n${history.slice(-10).join('\n')}` : 'Nothing done yet.', '', describePage(snap, s.state().tabs)].join('\n') }
      ];
      onStep({ kind: 'think', label: '' });
      const res = await o.turn(messages, { schema: ACTION_SCHEMA, maxTokens: 500, temperature: 0.2, signal: o.signal });
      check();
      const a = (res?.json && typeof res.json === 'object' ? res.json : null) || parseJsonLoose(res?.text);
      if (!a || !ACTIONS.includes(a.action)) {
        if (++invalid >= 3) return { ...out, stoppedBy: 'error', error: 'the model did not give a browser action' };
        history.push('(your last answer was not one JSON action; answer with one JSON object)');
        continue;
      }
      invalid = 0;
      if (a.action === 'done') {
        onStep({ kind: 'done', label: '', say: a.say || '' });
        return { ...out, done: true, answer: String(a.answer || a.text || '').trim() };
      }
      if (a.action === 'ask') {
        onStep({ kind: 'ask', label: '', say: a.answer || a.text || '' });
        return { ...out, stoppedBy: 'ask', question: String(a.answer || a.text || '').trim() };
      }
      out.steps++;
      const r = await doStep({ session: s, action: a, snap, confirm: o.confirm, onStep, out, signal: o.signal });
      if (r.refused) {
        history.push(`${out.steps}. ${JSON.stringify(a).slice(0, 200)} -> NOT DONE: the person said no. Do not try it again; find another way or finish with done.`);
        continue;
      }
      history.push(`${out.steps}. ${JSON.stringify({ ...a, ...(a.action === 'type' && snap.elements?.find((e) => e.id === a.id)?.password ? { text: '***' } : {}) }).slice(0, 220)} -> ${short(r.result, 600)}`);
    }
    return { ...out, stoppedBy: 'limit' };
  } catch (err) {
    if (err?.code === 'stopped' || o.signal?.aborted) return { ...out, stoppedBy: 'user' };
    return { ...out, stoppedBy: 'error', error: short(err?.message || err, 300), code: err?.code };
  }
}

/**
 * One step of the agent: the confirmation rule first (a purchase, a login with the person's account, sending
 * a form or a message waits for a yes), then the action with the realistic mouse and keyboard. Used by the
 * loop above and by the browser.act command (one step chosen by the person or a test).
 * @param {{ session: object, action: object, snap: object, confirm?: Function, onStep?: Function, out?: object, signal?: AbortSignal }} o
 * @returns {Promise<{ refused: boolean, ok: boolean, result: string, gate: { kind: string, reason: string, target: string } | null }>}
 */
export async function doStep(o) {
  const { session: s, action: a, snap } = o;
  const onStep = (x) => { try { o.onStep?.(x); } catch { /* the log must not break the step */ } };
  const out = o.out || { tables: [], sources: [], downloads: [] };
  const step = stepOf(a, snap);
  const gateAction = { type: a.action === 'press' ? 'press' : a.action, id: a.id ?? a.fields?.[0]?.id, text: a.text, key: a.key, submit: a.submit, fields: a.fields, say: a.say };
  const g = classifyBrowserAction(gateAction, snap);
  const gate = g.irreversible ? { kind: g.kind, reason: g.reason, target: g.target || step.label } : null;
  if (gate) {
    onStep({ kind: 'confirm', label: gate.target, reason: gate.reason, confirmKind: gate.kind });
    let yes = false;
    try { yes = o.confirm ? (await o.confirm({ kind: gate.kind, reason: gate.reason, target: gate.target, say: a.say || '', action: a })) === true : false; } catch { yes = false; }
    if (o.signal?.aborted) throw abortError();
    if (!yes) {
      onStep({ kind: 'refused', label: gate.target });
      return { refused: true, ok: false, result: 'not done: the person said no', gate };
    }
  }
  onStep({ ...step, say: a.say || '' });
  try {
    return { refused: false, ok: true, result: await act(s, a, snap, out), gate };
  } catch (err) {
    if (err?.name === 'AbortError' || o.signal?.aborted) throw abortError();
    onStep({ kind: 'error', label: short(err?.message || err, 120) });
    return { refused: false, ok: false, result: `failed: ${short(err?.message || err, 200)}`, gate };
  }
}

/** Does one action; returns what the model reads about it. */
async function act(s, a, snap, out) {
  switch (a.action) {
    case 'open': { const r = await s.open(a.url || a.text || ''); return `opened ${r.url} (${r.title})`; }
    case 'search': { const r = await s.search(a.query || a.text || ''); return `search results page ${r.url}`; }
    case 'click': { await s.click(a.id); const st = s.state(); return `clicked; now at ${st.url} (${st.title})`; }
    case 'type': { await s.type(a.id, a.text ?? '', { submit: !!a.submit }); return a.submit ? `typed and sent; now at ${s.state().url}` : 'typed'; }
    case 'fill': {
      for (const f of a.fields || []) {
        const el = (snap.elements || []).find((e) => e.id === Number(f.id));
        if (el?.tag === 'select' || el?.type === 'checkbox' || el?.type === 'radio') await s.select(f.id, f.value);
        else await s.type(f.id, f.value ?? '');
      }
      if (a.submit && (a.fields || []).length) await s.press('enter');
      return `filled ${(a.fields || []).length} fields${a.submit ? ' and sent' : ''}`;
    }
    case 'select': await s.select(a.id, a.value ?? a.text ?? ''); return 'selected';
    case 'press': if (a.id != null) await s.click(a.id); await s.press(a.key || 'Enter'); return `pressed ${a.key || 'Enter'}`;
    case 'scroll': await s.scroll(a.direction === 'up' ? -600 : 600); return 'scrolled';
    case 'read': {
      const r = await s.read(12000);
      out.sources.push({ kind: 'web', title: r.title, url: r.url, text: r.text });
      return `page text:\n${short(r.text, 3500)}`;
    }
    case 'extract': {
      const tables = await s.tables(200);
      const url = s.state().url;
      for (const t of tables) out.tables.push({ ...t, url });
      if (!tables.length) return 'no tables on this page';
      return tables.map((t, i) => `table ${i + 1}${t.caption ? ` (${t.caption})` : ''}: ${t.headers.join(' | ')}\n${t.rows.slice(0, 15).map((r) => r.join(' | ')).join('\n')}${t.rows.length > 15 ? `\n(${t.rows.length} rows in all)` : ''}`).join('\n\n').slice(0, 4000);
    }
    case 'download': { const d = await s.download(a.id); out.downloads.push(d); return `downloaded ${d.name} (${d.bytes} bytes)`; }
    case 'new_tab': await s.newTab(a.url || ''); return 'opened a new tab';
    case 'switch_tab': await s.switchTab(a.tab ?? 0); return `now on tab ${a.tab}`;
    case 'close_tab': await s.closeTab(a.tab); return 'closed the tab';
    case 'back': { const r = await s.back(); return `back at ${r.url}`; }
    case 'wait': await new Promise((r) => setTimeout(r, 1500)); return 'waited';
    default: return 'unknown action';
  }
}
