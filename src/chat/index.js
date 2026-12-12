// The everyday chat (Chat mode): one assistant turn at a time through the shared scheduler, streamed to the
// window as live 'assist.token' frames. The conversation list lives in the window (IndexedDB), so the engine
// keeps nothing but the turn in flight.
//
// The effort plan (src/chat/effort.js) of each turn decides the model profile, thinking on or off and its
// budget, the reply cap, tools and the self-check. Thinking streams apart as 'assist.thought' frames; the
// person can cut it short with assist.answerNow, and the answer follows at once from what was thought.
import { systemPrompt, TASK_IDS, quickTitle } from './prompts.js';
import { fitContext } from './context.js';
import { planTurn, describePlan, normalizeEffort } from './effort.js';
import { createThinkSplitter } from '../../ui/chat/think.js';
import { chooseStrategy, runStrategy, ttcBudgetMs } from './ttc.js';
import { checkContent } from '../policy/content.js';
import { kitFor } from '../kits/prompt.js';
import { styleRule, humanizeStream, humanizeText } from '../style/humanize.js';
import { clockPrompt, timeLine, asksTime } from '../world/clock.js';
import { understandRequest, briefToPrompt, modeOf } from '../understand/index.js';

export const CHAT_WORKER = 'assistant';
const MAX_MESSAGES = 400;
const MAX_CHARS = 400000;
const MAX_THOUGHT = 60000;

/** Open model families that write a reasoning trace (the runtime streams it apart, or as <think> text). */
const THINKING = /(qwen3(?!-?coder)|qwq|deepseek-?r1|r1-distill|gemma-?4|magistral|gpt-oss|phi-?4-?(mini-)?reasoning|exaone-?deep|olmo-?3.*think|think)/i;

/** Whether a model by its name can think before answering. */
export function thinkingModel(name) {
  return THINKING.test(String(name || ''));
}

/**
 * @param {{ scheduler: any, bus: any, ctxSize?: () => number, brainInfo?: () => object, now?: () => Date,
 *   models?: () => { small?: boolean, large?: boolean, thinking?: boolean, draft?: boolean },
 *   assisted?: (o: object) => Promise<{ text: string, sources?: any[], toolCalls?: any[], check?: any }>,
 *   toolset?: any, clock?: () => number, runJs?: (code: string) => Promise<{ ok: boolean, error?: string }>,
 *   ttc?: () => boolean, kits?: (ref: any, o: { text?: string, brief?: boolean }) => ({ extra: string, web: boolean } | null) }} o
 *   kits: the knowledge kit of a turn (assist.send `kit`), src/kits/prompt.js kitFor by default
 *   world: live lookups (src/world/index.js) whose data and cards join a turn that needs them
 *   style: the learn settings ({ humanize, emoji, brief }) for the human writing style and the brief of the answers
 *     that do not go through the assisted runner (which applies both itself)
 *   assisted: the tool loop and self-check runner (src/assist/run.js runAssisted), used when the plan asks for them
 *   learned: (text) => { text } what the assistant learned for a request (src/assist/assistant.js context), joined
 *     to the system prompt of the answers that do not go through `assisted`
 *   runJs: the sandbox (src/assist/sandbox.js) the test-time compute strategies use to run code in an answer
 *   ttc: the setting that allows test-time compute (default on); "Think more" and "Maximum" use it
 */
export function createChat(o) {
  const { scheduler, bus } = o;
  const running = new Map();
  const ctxSize = () => Math.max(2048, Number(o.ctxSize?.()) || 4096);
  const clock = o.clock || Date.now;
  const T = { ...TIMEOUTS, ...(o.timeouts || {}) };
  /** The brain status the manager reported (brain.status): ready, downloading, loading, needs_download, error. */
  const brainState = () => o.brainState?.() || bus.state?.brain || null;
  /** reqId -> what a window that lost its connection needs to pick the answer up again (assist.resume). */
  const recent = new Map();

  function status() {
    const info = o.brainInfo?.() || {};
    const b = brainState() || {};
    return {
      ready: !!scheduler.hasBrain, ctx: ctxSize(), model: info.model || b.model || null, state: scheduler.hasBrain ? 'ready' : b.state || info.state || 'none',
      thinking: thinkingModel(info.model), ...(b.code ? { code: b.code } : {}), ...(Array.isArray(b.actions) ? { actions: b.actions } : {}),
      busy: running.size
    };
  }

  function remember(reqId) {
    const rec = { reqId, text: '', thought: '', state: 'running', status: null, result: null, error: null, at: clock() };
    recent.set(reqId, rec);
    // Only the last answers, for a few minutes: enough to come back after a dropped connection.
    for (const [k, r] of recent) if (recent.size > 30 || (r.state !== 'running' && clock() - r.at > 10 * 60_000)) recent.delete(k);
    return rec;
  }

  /**
   * Waits for the model while it downloads, installs or loads (the first answer of a fresh install), with
   * assist.status frames the chat shows ("baixando 45%", "carregando o modelo"). Throws no_model at once when
   * nothing is on its way (an error, a download that needs a yes), with the brain status for the buttons.
   */
  async function waitForModel(reqId, rec, signal) {
    if (scheduler.hasBrain) return;
    const coming = () => {
      const b = brainState();
      if (!b) return false;
      if (['downloading', 'loading'].includes(b.state)) return true;
      if (b.state === 'none' && /start/i.test(String(b.detail || ''))) return true;
      return bus.state?.runtime?.state === 'installing';
    };
    const noModel = () => {
      const b = brainState() || {};
      return Object.assign(new Error(b.state === 'needs_download' ? 'the model is not downloaded yet' : b.state === 'error' ? `the model could not start: ${String(b.detail || '').slice(0, 300)}` : 'no model is ready yet'),
        { code: 'no_model', brain: { state: b.state || 'none', code: b.code || null, model: b.model || null } });
    };
    if (!coming()) throw noModel();
    const set = (state, extra = {}) => {
      const key = `${state}:${extra.pct ?? ''}`;
      if (rec.statusKey === key) return;
      rec.statusKey = key;
      rec.status = { state, ...extra };
      bus.live('assist.status', { reqId, state, ...extra });
    };
    const b0 = brainState() || {};
    set(b0.state === 'downloading' ? 'downloading' : bus.state?.runtime?.state === 'installing' ? 'installing' : 'loading', { model: b0.model || null });
    await new Promise((resolve, reject) => {
      const offs = [];
      const done = (err) => { for (const f of offs) f(); clearInterval(poll); clearTimeout(limit); if (err) reject(err); else resolve(); };
      offs.push(bus.onLive((type, data) => {
        if (type === 'brain.download.progress' && data?.total) set('downloading', { model: data.model || null, pct: Math.floor((data.received / data.total) * 100) });
        else if (type === 'brain.load.progress') set('loading', { model: data?.model || null, pct: data?.pct ?? null });
        else if (type === 'brain.runtime.progress') set('installing');
      }));
      offs.push(bus.on((e) => {
        if (e.type === 'brain.status' && e.data?.state === 'loading') set('loading', { model: e.data.model || null });
        else if (e.type === 'brain.status' && e.data?.state === 'downloading') set('downloading', { model: e.data.model || null });
      }));
      const poll = setInterval(() => {
        if (scheduler.hasBrain) return done();
        if (!coming()) done(noModel());
      }, T.pollMs);
      const limit = setTimeout(() => done(Object.assign(new Error('the model took too long to get ready'), { code: 'model_loading_timeout' })), T.waitModelMs);
      const onAbort = () => done(Object.assign(new Error('cancelled'), { code: 'stopped' }));
      if (signal.aborted) onAbort(); else { signal.addEventListener('abort', onAbort, { once: true }); offs.push(() => signal.removeEventListener('abort', onAbort)); }
    });
  }

  function machineModels() {
    const info = o.brainInfo?.() || {};
    return { small: true, large: true, thinking: thinkingModel(info.model), draft: !!info.draft, ...(o.models?.() || {}) };
  }

  /** The plan a turn would get, without running it (the selector shows what Auto would do). */
  function plan(d = {}) {
    const messages = Array.isArray(d.messages) ? d.messages : [];
    const last = [...messages].reverse().find((m) => m?.role === 'user');
    return planTurn({ effort: d.effort, text: d.text ?? last?.content ?? '', history: messages, attachments: d.attachments, task: d.task, ctx: ctxSize(), models: machineModels(), maxTokens: d.maxTokens });
  }

  /**
   * One assistant answer.
   * @param {{ reqId?: string, convId?: string, effort?: string, messages: Array<{role:string, content:string}>, task?: string, lang?: string,
   *   profile?: string, maxTokens?: number, temperature?: number, attachments?: number }} d
   */
  async function send(d = {}) {
    const reqId = String(d.reqId || `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`).slice(0, 64);
    const list = Array.isArray(d.messages) ? d.messages.slice(-MAX_MESSAGES) : [];
    const messages = list
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
      .map((m) => ({ role: m.role, content: String(m.content || '').slice(0, MAX_CHARS) }));
    const last = [...messages].reverse().find((m) => m.role === 'user');
    if (!last) throw Object.assign(new Error('no user message'), { code: 'bad_request' });
    const verdict = checkContent(last.content, { kind: 'text' });
    if (verdict.blocked) return { reqId, blocked: true, rule: verdict.rule, text: verdict.message };
    const rec = remember(reqId);
    const turn = { ctrl: new AbortController(), phase: 'start', answerNow: false };
    running.set(reqId, turn);
    const sentAt = clock();
    try {
      // The first question of a fresh install arrives while the model still downloads or loads: wait for it
      // with a visible status instead of failing at once (or hanging).
      await waitForModel(reqId, rec, turn.ctrl.signal);
    } catch (err) {
      running.delete(reqId);
      bus.live('chat.done', { reqId });
      if (err.code === 'stopped') { finish(rec, { reqId, text: '', stopped: true, ms: clock() - sentAt }); return rec.result; }
      fail(rec, err);
      throw err;
    }
    const ctx = ctxSize();
    const task = TASK_IDS.includes(d.task) ? d.task : 'chat';
    const p = planTurn({
      effort: normalizeEffort(d.effort), text: last.content, history: messages, attachments: Number(d.attachments) || 0,
      task: task === 'chat' ? undefined : task, ctx, models: machineModels(), maxTokens: Number(d.maxTokens) || undefined
    });
    const reply = Math.min(p.maxTokens, Math.floor(ctx / 2));
    // A knowledge kit (Areas): its instructions join the system prompt; law questions in a kit that asks for it use the web search.
    const kit = d.kit ? (o.kits || kitFor)(d.kit, { text: last.content, brief: ctx < 4096 }) : null;
    if (kit?.web && Array.isArray(p.signals) && !p.signals.includes('current_facts')) { p.signals = [...p.signals, 'current_facts']; p.tools = true; }
    // A custom assistant (src/agents): its instructions and the best passages of its files, cited by file name.
    // A project (ui/chat/projects.js): its shared instructions and files arrive as `instructions`.
    const agent = d.agent && o.agents ? await Promise.resolve(o.agents(String(d.agent).slice(0, 64), { text: last.content, brief: ctx < 4096 })).catch(() => null) : null;
    if (agent && Array.isArray(agent.tools) && !agent.tools.includes('web') && Array.isArray(p.signals)) p.signals = p.signals.filter((s) => s !== 'current_facts');
    // What the request needs beyond the model: live data (weather, rates, news) fetched now, the local clock,
    // the human writing style and the brief of a sloppy request (the assisted runner does the last two itself).
    const at = o.now?.() || new Date();
    const assistedPath = !!(o.assisted && (p.tools || p.selfCheck));
    const st = { humanize: true, emoji: false, brief: true, ...readStyle(o.style) };
    const human = !assistedPath && st.humanize !== false;
    const hopts = { emoji: st.emoji === true };
    const mode = modeOf({ task, file: d.file });
    let live = null;
    if (o.world) {
      try { live = await o.world.forTurn({ text: last.content, lang: d.lang, signal: turn.ctrl.signal }); } catch { live = null; }
      if (live?.cards?.length) bus.live('assist.event', { reqId, type: 'world', cards: live.cards });
    }
    const clockText = `${clockPrompt(at)} ${timeLine(at, undefined, asksTime(last.content) || !!live?.cards?.length)}`;
    // What the assistant learned (memories, style, feedback on similar requests): the assisted runner adds it
    // itself, every other answer gets it here, so a memory is used on the fast plan too.
    let learned = null;
    if (!assistedPath && o.learned) { try { learned = o.learned(last.content) || null; } catch { learned = null; } }
    const extra = [joinExtra(kit?.extra, agent?.extra, d.instructions, ctx), learned?.text, live?.prompt, human ? styleRule(hopts) : ''].filter(Boolean).join('\n\n') || undefined;
    const system = systemPrompt({ task, lang: d.lang, profile: d.profile, now: at, clock: clockText, brief: ctx < 4096, extra });
    const fit = fitContext({ system, messages, ctx, reply: reply + (p.reasoning ? Math.min(p.budget, Math.floor(ctx / 4)) : 0) });
    const cacheKey = d.convId ? `chat:${String(d.convId).slice(0, 80)}` : undefined;
    const temperature = typeof d.temperature === 'number' ? Math.min(1.5, Math.max(0, d.temperature)) : p.temperature;
    const started = clock();
    let first = 0;
    let text = '';
    let thought = '';
    const tick = () => { if (!first) first = clock(); };
    // Watchdog: a model turn that does not start answering (firstTokenMs), an answer that stops in the middle
    // (idleMs) or a whole answer that runs too long (totalMs) ends with a clear error and a retry button,
    // never a chat that waits forever. Every piece of text, reasoning or tool step counts as a sign of life.
    const dog = { inTurn: false, turnStart: 0, turnGot: false, last: clock() };
    const beat = () => { dog.last = clock(); dog.turnGot = dog.inTurn || dog.turnGot; };
    const fire = (kind) => { if (turn.timedOut) return; turn.timedOut = kind; turn.ctrl.abort(); };
    const watch = setInterval(() => {
      const now = clock();
      if (now - sentAt > T.totalMs) fire('too_long');
      else if (dog.inTurn && !dog.turnGot && now - dog.turnStart > T.firstTokenMs) fire('first_token_timeout');
      else if (dog.inTurn && dog.turnGot && now - dog.last > T.idleMs) fire('stalled');
      else if (!dog.inTurn && dog.turnStart && now - dog.last > T.firstTokenMs) fire('stalled');
    }, Math.max(10, Math.min(1000, Math.floor(Math.min(T.firstTokenMs, T.idleMs) / 4))));
    watch.unref?.();
    const setStatus = (state, extra = {}) => {
      if (rec.status?.state === state) return;
      rec.status = { state, ...extra };
      bus.live('assist.status', { reqId, state, ...extra });
    };
    const onThought = (t) => {
      if (!t) return;
      tick();
      beat();
      if (turn.phase !== 'thinking') { turn.phase = 'thinking'; bus.live('assist.phase', { reqId, phase: 'thinking' }); setStatus('thinking'); }
      if (thought.length < MAX_THOUGHT) thought += t;
      if (rec.thought.length < MAX_THOUGHT) rec.thought += t;
      bus.live('assist.thought', { reqId, text: t });
    };
    const emitText = (t) => {
      if (!t) return;
      tick();
      beat();
      if (turn.phase !== 'answering') { if (turn.phase === 'thinking' && !turn.thoughtEnd) turn.thoughtEnd = clock(); turn.phase = 'answering'; bus.live('assist.phase', { reqId, phase: 'answering' }); setStatus('answering'); }
      text += t;
      rec.text += t;
      bus.live('assist.token', { reqId, text: t });
    };
    // The human writing style on the stream (no em or en dashes, no emoji, no filler opener; code and math as
    // they are): the person sees clean text as it comes, and the saved answer is the same text.
    const hs = human ? humanizeStream(emitText, hopts) : null;
    const onText = hs ? (t) => { if (t) hs.push(t); } : emitText;
    bus.live('assist.plan', { reqId, effort: p.effort, requested: p.requested, difficulty: p.difficulty, model: p.model, reasoning: p.reasoning, budget: p.budget, tools: p.tools, selfCheck: p.selfCheck, verify: p.verify, summary: describePlan(p) });

    /** One model turn with this plan; inline <think> text is split off into the reasoning. */
    const modelTurn = async (msgs, opts = {}) => {
      const split = createThinkSplitter();
      const route = (c) => { if (c) beat(); const r = split.push(c); onThought(r.thought); (opts.onToken || onText)(r.text); };
      // Every brain busy (a crew job, a title): the chat says it waits its turn.
      const slots = [...(scheduler.brains?.values?.() || [])];
      if (slots.length && slots.every((x) => x.busy)) setStatus('queued');
      let r;
      try {
        r = await scheduler.turn({
        workerId: CHAT_WORKER,
        // The answer turn carries the kit, the assistant and the project; the brief, the check and the title
        // are side turns (turn.recent tells them apart, so a check of the prompt reads the answer turn).
        purpose: opts.purpose || 'answer',
        messages: msgs,
        noRetry: true,
        signal: opts.signal || turn.ctrl.signal,
        onStart: () => { dog.inTurn = true; dog.turnGot = false; dog.turnStart = clock(); dog.last = dog.turnStart; if (!first) setStatus('thinking'); },
        options: {
          maxTokens: opts.maxTokens || reply,
          temperature: opts.temperature ?? temperature,
          profile: p.profile,
          reasoning: opts.reasoning ?? p.reasoning,
          budget: opts.budget ?? p.budget,
          cacheKey,
          onThought,
          onToken: route
        }
        });
      } finally {
        dog.inTurn = false;
        dog.last = clock();
      }
      const tail = split.end();
      onThought(tail.thought);
      (opts.onToken || onText)(tail.text);
      const whole = splitInline(String(r?.text ?? ''));
      return { ...r, text: whole.text };
    };

    let r = null;
    let assisted = null;
    let ttc = null;
    // Test-time compute ("Think more", "Maximum"): several model turns for one better answer. Questions about
    // current facts keep the tool loop (sources matter more there than extra attempts).
    const strategy = o.ttc?.() === false || d.ttc === false ? { name: 'none' } : chooseStrategy(p, { task });
    const useTtc = strategy.name !== 'none' && !(o.assisted && p.signals.includes('current_facts'));
    /** The strategy over prepared messages; its steps go to the reasoning line, the answer streams at the end. */
    const runTtc = async (msgs, onAnswer = onText) => {
      turn.ttcAnswer = onAnswer;
      const res = await runStrategy({
        strategy, messages: msgs, temperature, maxTokens: reply, signal: turn.ctrl.signal, runJs: o.runJs, budgetMs: d.ttcBudgetMs ?? ttcBudgetMs(p.effort),
        turn: (m, opts = {}) => modelTurn(m, { ...opts, onToken: () => {}, budget: p.reasoning ? Math.max(256, Math.floor(p.budget / 2)) : 0 }),
        onDraft: (t) => { turn.ttcDraft = t; },
        onStep: (st) => {
          bus.live('assist.event', { reqId, type: 'ttc', strategy: strategy.name, ...st });
          onThought(`${thought && !thought.endsWith('\n') ? '\n' : ''}[${ttcLabel(st, d.lang)}]\n`);
        }
      });
      ttc = { strategy: res.strategy, calls: res.calls, detail: res.detail };
      for (let i = 0; i < res.text.length; i += 48) onAnswer(res.text.slice(i, i + 48));
      return { text: res.text };
    };
    let understood = null;
    try {
      try {
        if (!assistedPath && st.brief !== false) {
          // A short or sloppy request becomes a complete brief first (shown collapsed in the chat); a truly
          // ambiguous one gets one short question instead of a guess. Clear requests skip the model turn.
          understood = await understandRequest({
            turn: (msgs, opts = {}) => modelTurn(msgs, { ...opts, purpose: 'brief', onToken: () => {}, reasoning: false, budget: 0 }),
            text: last.content, mode, task, strict: true, lang: d.lang, history: messages.slice(0, -1), today: at.toISOString().slice(0, 10), signal: turn.ctrl.signal, brief: d.brief
          }).catch(() => null);
          if (understood?.brief || understood?.question) bus.live('assist.event', { reqId, type: 'brief', phase: understood.question ? 'question' : 'done', brief: understood.brief, fixes: understood.fixes, ...(understood.question ? { question: understood.question } : {}) });
          if (understood?.brief && fit.messages[0]?.role === 'system') fit.messages[0] = { ...fit.messages[0], content: `${fit.messages[0].content}\n\n${briefToPrompt(understood.brief)}` };
        }
        if (understood?.question) {
          onText(understood.question);
          r = { text: understood.question };
        } else if (assistedPath) {
          assisted = await o.assisted({
            turn: (msgs, opts = {}) => modelTurn(msgs, { ...opts, onToken: opts.onToken || onText }),
            messages: fit.messages,
            history: messages,
            lang: d.lang,
            mode,
            today: at.toISOString().slice(0, 10),
            ...(d.brief ? { brief: d.brief } : {}),
            chatId: d.convId,
            plan: { tools: p.tools, selfCheck: p.selfCheck && !useTtc, rounds: p.verify, verify: p.verify, expand: p.expand, signals: p.signals, web: p.tools && p.signals.includes('current_facts') },
            // See briefs/contracts.md "Test-time compute": the assisted runner calls ttc.run(messages) for the
            // answer turn, after it added memories, the brief and sources to the messages.
            ...(useTtc ? { ttc: { name: strategy.name, run: (msgs, opts = {}) => runTtc(msgs, opts.onToken || onText) } } : {}),
            toolset: o.toolset || null,
            onToken: onText,
            onReset: () => { text = ''; rec.text = ''; bus.live('assist.reset', { reqId }); },
            onEvent: (e) => { beat(); bus.live('assist.event', { reqId, ...e }); },
            signal: turn.ctrl.signal,
            maxTokens: reply,
            temperature
          });
          r = { text: assisted.text };
        } else if (useTtc) {
          r = await runTtc(fit.messages);
        } else {
          r = await modelTurn(fit.messages);
        }
      } catch (err) {
        if (!turn.answerNow || turn.timedOut) throw err;
        // The person asked for the answer now: a new turn without thinking, from what was thought so far.
        turn.ctrl = new AbortController();
        turn.phase = 'answering';
        bus.live('assist.phase', { reqId, phase: 'answering', cut: true });
        text = '';
        hs?.reset();
        if (turn.ttcDraft) {
          // Test-time compute had a whole candidate already: that one is the answer (no extra model turn).
          const t = turn.ttcDraft;
          const out = turn.ttcAnswer || onText;
          for (let i = 0; i < t.length; i += 48) out(t.slice(i, i + 48));
          r = { text: t };
          ttc = { strategy: strategy.name, calls: 0, detail: { cut: true } };
        } else {
          r = await modelTurn(answerNowMessages(fit.messages, thought), { reasoning: false });
        }
      }
      if (hs) { hs.end(); text = humanizeText(String(r?.text ?? text), hopts); } else text = String(r?.text ?? text);
      const end = clock();
      const stats = turnStats({ started, first, end, completionTokens: r?.completionTokens, promptTokens: r?.promptTokens, cachedTokens: r?.cachedTokens, tps: r?.tps, text, thought });
      if (ttc) { stats.ttcCalls = ttc.calls; stats.ttc = ttc.strategy; }
      bus.live('assist.stats', { reqId, ...stats, model: r?.model || null, plan: describePlan(p) });
      if (!text.trim() && !thought.trim()) {
        // The model ended without a word (a broken chat template, a stop token at once): say so, never an
        // empty bubble that looks like an answer that did not come.
        throw Object.assign(new Error('the model ended without writing an answer'), { code: 'empty_answer' });
      }
      return finish(rec, {
        reqId, text, model: r?.model || null, ms: end - started, dropped: fit.dropped, cut: fit.cut,
        truncated: !!r?.truncated || (r?.completionTokens || 0) >= reply - 2,
        ...(thought ? { thought, thoughtMs: (turn.thoughtEnd || end) - started } : {}),
        ...(turn.answerNow ? { answeredNow: true } : {}),
        ...(assisted ? { sources: assisted.sources || [], check: assisted.check || null } : {}),
        // the feedback examples given to the model as guidance (ids of learn.state feedback)
        ...((assisted?.examples || learned?.examples || []).length ? { examples: assisted?.examples || learned.examples } : {}),
        ...(agent ? { agent: { id: agent.id, name: agent.name }, cites: agent.cites || [] } : {}),
        ...(ttc ? { ttc } : {}),
        ...(understood?.brief || assisted?.brief ? { brief: understood?.brief || assisted.brief } : {}),
        ...(understood?.question || assisted?.clarify ? { clarify: true } : {}),
        world: { clock: clockText, cards: live?.cards || [] },
        plan: { effort: p.effort, requested: p.requested, difficulty: p.difficulty, reasoning: p.reasoning, tools: p.tools, selfCheck: p.selfCheck },
        stats
      });
    } catch (err) {
      // What the style pass still holds (a trailing space) belongs to the partial answer.
      try { hs?.end(); } catch { /* the partial text stays as it is */ }
      if (turn.timedOut) {
        const e = Object.assign(new Error(TIMEOUT_TEXT[turn.timedOut]), { code: turn.timedOut, partial: text });
        fail(rec, e);
        throw e;
      }
      if (turn.ctrl.signal.aborted) return finish(rec, { reqId, text, stopped: true, ms: clock() - started, dropped: fit.dropped, cut: fit.cut, ...(thought ? { thought } : {}) });
      const code = PASS_CODES.has(err?.code) ? err.code : 'model_failed';
      const e = Object.assign(new Error(String(err?.message || err)), { code, partial: text || err?.partial || '' });
      fail(rec, e);
      throw e;
    } finally {
      clearInterval(watch);
      running.delete(reqId);
      bus.live('chat.done', { reqId });
    }
  }

  function finish(rec, result) {
    Object.assign(rec, { state: 'done', result, at: clock() });
    return result;
  }

  function fail(rec, err) {
    Object.assign(rec, { state: 'failed', error: { code: err.code || 'model_failed', message: String(err.message || err) }, at: clock() });
  }

  /**
   * assist.resume: a window that lost its connection in the middle of an answer asks again. running gives
   * the text and reasoning so far (the live frames go on); done gives the whole result; failed the error.
   */
  function resume(reqId) {
    const rec = recent.get(String(reqId || ''));
    if (!rec) return { state: 'unknown' };
    if (rec.state === 'done') return { state: 'done', result: rec.result };
    if (rec.state === 'failed') return { state: 'failed', error: rec.error, text: rec.text };
    return { state: 'running', text: rec.text, thought: rec.thought, status: rec.status };
  }

  /** Stop thinking and answer now: cuts the reasoning of a running turn short (false when it is not thinking). */
  function answerNow(reqId) {
    const turn = running.get(String(reqId || ''));
    if (!turn || turn.phase !== 'thinking' || turn.answerNow) return false;
    turn.answerNow = true;
    turn.thoughtEnd = clock();
    turn.ctrl.abort();
    return true;
  }

  /**
   * Prepares the model for a conversation while the person types: the system prompt and the turns so far go
   * into the KV cache of the chat's slot, so the answer starts sooner. Best effort, never queued behind a turn.
   */
  async function warm(d = {}) {
    if (!scheduler.hasBrain || running.size) return { warmed: false };
    const list = Array.isArray(d.messages) ? d.messages.slice(-MAX_MESSAGES) : [];
    const messages = list.filter((m) => m && (m.role === 'user' || m.role === 'assistant')).map((m) => ({ role: m.role, content: String(m.content || '').slice(0, MAX_CHARS) }));
    const task = TASK_IDS.includes(d.task) ? d.task : 'chat';
    const ctx = ctxSize();
    const kit = d.kit ? (o.kits || kitFor)(d.kit, { brief: ctx < 4096 }) : null;
    const agent = d.agent && o.agents ? await Promise.resolve(o.agents(String(d.agent).slice(0, 64), { text: '', brief: ctx < 4096 })).catch(() => null) : null;
    const at = o.now?.() || new Date();
    const st = { humanize: true, emoji: false, ...readStyle(o.style) };
    const extra = [joinExtra(kit?.extra, agent?.extra, d.instructions, ctx), st.humanize !== false ? styleRule({ emoji: st.emoji === true }) : ''].filter(Boolean).join('\n\n') || undefined;
    const system = systemPrompt({ task, lang: d.lang, profile: d.profile, now: at, clock: `${clockPrompt(at)} ${timeLine(at)}`, brief: ctx < 4096, extra });
    const fit = fitContext({ system, messages, ctx, reply: 1024 });
    const cacheKey = d.convId ? `chat:${String(d.convId).slice(0, 80)}` : undefined;
    for (const slot of scheduler.brains?.values?.() || []) {
      if (slot.busy || typeof slot.brain?.warm !== 'function') continue;
      try { return { warmed: !!(await slot.brain.warm(fit.messages, { cacheKey })) }; } catch { return { warmed: false }; }
    }
    return { warmed: false };
  }

  function stop(reqId) {
    const c = running.get(String(reqId || ''));
    if (!c) return false;
    c.answerNow = false;
    c.ctrl.abort();
    return true;
  }

  /** A short title for a conversation, asked to the model; the first words when it is busy or fails. */
  async function title(d = {}) {
    const first = String(d.text || '').slice(0, 2000);
    const fallback = quickTitle(first);
    if (!scheduler.hasBrain || !first.trim()) return { title: fallback };
    try {
      const r = await scheduler.turn({
        workerId: CHAT_WORKER,
        purpose: 'title',
        noRetry: true,
        messages: [
          { role: 'system', content: `Give a short title (2 to 6 words) for a conversation that starts with the user message below. Answer with the title only, no quotes, no period, in ${d.lang === 'pt-BR' ? 'Brazilian Portuguese' : 'the language of the message'}.` },
          { role: 'user', content: first }
        ],
        options: { maxTokens: 24, temperature: 0.2 }
      });
      const t = String(r?.text || '').split('\n')[0].replace(/^["'*#\s]+|["'*.\s]+$/g, '').slice(0, 60);
      return { title: t || fallback };
    } catch {
      return { title: fallback };
    }
  }

  /**
   * assist.understand: the brief of a request a chat feature runs (video, dev, computer control), before it
   * starts. Clear requests answer at once without a model turn; nothing is waited for when no model is ready.
   */
  async function understand(d = {}) {
    const text = String(d.text || '').slice(0, 4000);
    const st = { brief: true, ...readStyle(o.style) };
    const enabled = st.brief !== false && !!scheduler.hasBrain;
    const turnFn = (msgs, opts = {}) => scheduler.turn({ workerId: CHAT_WORKER, purpose: 'brief', noRetry: true, messages: msgs, signal: opts.signal, options: { maxTokens: opts.maxTokens || 360, temperature: opts.temperature ?? 0.2, reasoning: false, budget: 0 } });
    const u = await understandRequest({ turn: turnFn, text, mode: d.mode, lang: d.lang, history: Array.isArray(d.history) ? d.history.slice(-6) : [], today: new Date().toISOString().slice(0, 10), enabled, brief: d.brief, allowQuestion: false }).catch(() => null);
    return { brief: u?.brief || null, fixes: u?.fixes || [], request: u?.brief?.request || u?.normalized || text };
  }

  return { send, stop, answerNow, warm, plan, title, status, resume, understand, running };
}

/** The style settings of the learn plug-in (humanize, emoji, brief); defaults when it is missing or fails. */
function readStyle(fn) {
  try { const s = typeof fn === 'function' ? fn() : null; return s && typeof s === 'object' ? s : {}; } catch { return {}; }
}

/**
 * Time limits of one answer. firstTokenMs: a model turn that has not written anything yet (a long prompt on a
 * slow CPU takes minutes); idleMs: silence in the middle of an answer; totalMs: the whole answer, below the
 * window's own 45 minute limit so the engine's clear message arrives first; waitModelMs: waiting for a model
 * that downloads or loads.
 */
/**
 * The extra system text of a turn: a knowledge kit, a custom assistant and a project's instructions, the last
 * two capped so the question and the answer still fit a small context window.
 */
export function joinExtra(kit, agent, instructions, ctx = 4096) {
  const cap = Math.max(1200, Math.floor(ctx * 1.2));
  const proj = typeof instructions === 'string' && instructions.trim() ? `Context of the project this chat belongs to (shared instructions and files):\n${instructions.trim().slice(0, cap)}` : '';
  const parts = [kit, typeof agent === 'string' ? agent.slice(0, cap * 2) : '', proj].filter((x) => typeof x === 'string' && x.trim());
  return parts.length ? parts.join('\n\n') : undefined;
}

export const TIMEOUTS = { firstTokenMs: 300_000, idleMs: 120_000, totalMs: 40 * 60_000, waitModelMs: 60 * 60_000, pollMs: 500 };

const TIMEOUT_TEXT = {
  first_token_timeout: 'the model did not start answering in time',
  stalled: 'the answer stopped arriving',
  too_long: 'the answer took too long'
};

/** Error codes from the brain the chat passes on as they are (the window explains each one). */
const PASS_CODES = new Set(['no_memory', 'model_offline', 'stream_closed', 'loading', 'model_error', 'empty_answer', 'no_model', 'rate_limited', 'auth']);

const TTC_WORDS = {
  en: { sample: 'attempt', judge: 'comparing the answers', vote: 'answers that agree', plan: 'planning the steps', solve: 'solving', draft: 'first draft', critique: 'reviewing', revise: 'fixing', debate: 'debating', longer: 'this computer is slow: thinking longer, up to', cut: 'time is up: keeping the best answer so far' },
  'pt-BR': { sample: 'tentativa', judge: 'comparando as respostas', vote: 'respostas que concordam', plan: 'planejando os passos', solve: 'resolvendo', draft: 'primeiro rascunho', critique: 'revisando', revise: 'corrigindo', debate: 'debatendo', longer: 'este computador \u00e9 lento: pensando mais, at\u00e9', cut: 'tempo esgotado: fico com a melhor resposta at\u00e9 agora' },
  es: { sample: 'intento', judge: 'comparando las respuestas', vote: 'respuestas que coinciden', plan: 'planeando los pasos', solve: 'resolviendo', draft: 'primer borrador', critique: 'revisando', revise: 'corrigiendo', debate: 'debatiendo', longer: 'este equipo es lento: pensando m\u00e1s, hasta', cut: 'se acab\u00f3 el tiempo: me quedo con la mejor respuesta' },
  fr: { sample: 'essai', judge: 'comparaison des reponses', vote: 'reponses concordantes', plan: 'plan des etapes', solve: 'resolution', draft: 'premier jet', critique: 'relecture', revise: 'correction', debate: 'debat', longer: 'cet ordinateur est lent : reflexion plus longue, au plus', cut: 'temps ecoule : je garde la meilleure reponse' },
  de: { sample: 'Versuch', judge: 'Antworten vergleichen', vote: 'gleiche Antworten', plan: 'Schritte planen', solve: 'loesen', draft: 'erster Entwurf', critique: 'pruefen', revise: 'korrigieren', debate: 'abwaegen', longer: 'dieser Computer ist langsam: denkt laenger, bis zu', cut: 'Zeit um: die beste Antwort bisher bleibt' },
  it: { sample: 'tentativo', judge: 'confronto delle risposte', vote: 'risposte concordi', plan: 'pianificazione dei passi', solve: 'risoluzione', draft: 'prima bozza', critique: 'revisione', revise: 'correzione', debate: 'dibattito', longer: 'questo computer e lento: penso piu a lungo, fino a', cut: 'tempo scaduto: tengo la risposta migliore finora' },
  ja: { sample: '試行', judge: '回答を比較中', vote: '一致した回答', plan: '手順を計画中', solve: '解いています', draft: '最初の下書き', critique: '見直し中', revise: '修正中', debate: '検討中', longer: '\u3053\u306e\u30b3\u30f3\u30d4\u30e5\u30fc\u30bf\u30fc\u306f\u9045\u3044\u306e\u3067\u9577\u3081\u306b\u8003\u3048\u307e\u3059\u3002\u6700\u5927', cut: '\u6642\u9593\u5207\u308c\uff1a\u3053\u308c\u307e\u3067\u3067\u6700\u826f\u306e\u56de\u7b54\u3092\u4f7f\u3044\u307e\u3059' },
  ko: { sample: '시도', judge: '답변 비교 중', vote: '일치하는 답변', plan: '단계 계획 중', solve: '푸는 중', draft: '첫 초안', critique: '검토 중', revise: '수정 중', debate: '토론 중', longer: '\uc774 \ucef4\ud4e8\ud130\ub294 \ub290\ub824\uc11c \ub354 \uc624\ub798 \uc0dd\uac01\ud569\ub2c8\ub2e4. \ucd5c\ub300', cut: '\uc2dc\uac04 \ucd08\uacfc: \uc9c0\uae08\uae4c\uc9c0 \uac00\uc7a5 \uc88b\uc740 \ub2f5\ubcc0\uc744 \uc501\ub2c8\ub2e4' },
  zh: { sample: '尝试', judge: '比较答案', vote: '一致的答案', plan: '规划步骤', solve: '求解', draft: '初稿', critique: '审查', revise: '修正', debate: '辩论', longer: '\u8fd9\u53f0\u7535\u8111\u8f83\u6162\uff1a\u4f1a\u601d\u8003\u66f4\u4e45\uff0c\u6700\u591a', cut: '\u65f6\u95f4\u5230\uff1a\u4fdd\u7559\u76ee\u524d\u6700\u597d\u7684\u7b54\u6848' },
  ru: { sample: 'попытка', judge: 'сравнение ответов', vote: 'совпавшие ответы', plan: 'план шагов', solve: 'решение', draft: 'первый черновик', critique: 'проверка', revise: 'исправление', debate: 'обсуждение', longer: '\u044d\u0442\u043e\u0442 \u043a\u043e\u043c\u043f\u044c\u044e\u0442\u0435\u0440 \u043c\u0435\u0434\u043b\u0435\u043d\u043d\u044b\u0439: \u0434\u0443\u043c\u0430\u044e \u0434\u043e\u043b\u044c\u0448\u0435, \u0434\u043e', cut: '\u0432\u0440\u0435\u043c\u044f \u0432\u044b\u0448\u043b\u043e: \u043e\u0441\u0442\u0430\u0432\u043b\u044f\u044e \u043b\u0443\u0447\u0448\u0438\u0439 \u043e\u0442\u0432\u0435\u0442' }
};

/** The reasoning line of a test-time compute step: "[attempt 2/3]", "[tentativa 2/3]". */
export function ttcLabel(st, lang) {
  const l = String(lang || '');
  const w = TTC_WORDS[l.startsWith('pt') ? 'pt-BR' : l.slice(0, 2)] || TTC_WORDS.en;
  return `${w[st.step] || st.step}${st.n ? ` ${st.i}/${st.n}` : ''}${st.note ? ` ${st.note}` : ''}`;
}

/** The plug-in: assist.* commands (chat.* belongs to the crew chat) for the person at this computer (never for peers). */
export default function chatPlugin({ bus, scheduler, server, ctxSize, brainInfo, models, assisted, toolset, runJs, ttc, kits, agents, world, style, learned }) {
  const chat = createChat({ bus, scheduler, ctxSize, brainInfo, models, assisted, toolset, runJs, ttc, kits, agents, world, style, learned });
  const local = (fn) => (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user') throw Object.assign(new Error('the chat is for the person at this computer'), { code: 'forbidden' });
    return fn(d || {});
  };
  server.command('assist.send', local((d) => chat.send(d)), { local: true });
  server.command('assist.stop', local((d) => ({ stopped: chat.stop(d.reqId) })), { local: true });
  server.command('assist.answerNow', local((d) => ({ ok: chat.answerNow(d.reqId) })), { local: true });
  server.command('assist.warm', local((d) => chat.warm(d)), { local: true });
  server.command('assist.plan', local((d) => chat.plan(d)), { local: true });
  server.command('assist.title', local((d) => chat.title(d)), { local: true });
  server.command('assist.status', local(() => chat.status()), { local: true });
  server.command('assist.resume', local((d) => chat.resume(d.reqId)), { local: true });
  server.command('assist.understand', local((d) => chat.understand(d)), { local: true });
  // Smoke hooks over plain HTTP (token required like every /api route; briefs/contracts.md "smoke hooks"):
  //   GET  /api/assist/status   { ready, state, model, code?, actions? }  ready is true once the model answers
  //   POST /api/assist/ask      { text | messages, lang?, effort?, task? }  the whole answer as JSON, or with
  //        ?stream=1 the live frames as Server-Sent Events (status, token, thought, then done or error)
  if (typeof server.route === 'function') {
    server.route('GET', '/api/assist/status', (req, res) => sendJson(res, 200, chat.status()));
    server.route('POST', '/api/assist/ask', async (req, res, url) => {
      let d;
      try { d = JSON.parse((await readBody(req, 2_000_000)) || '{}'); } catch { return sendJson(res, 400, { error: { code: 'bad_request', message: 'expected a JSON body' } }); }
      const messages = Array.isArray(d.messages) ? d.messages : [{ role: 'user', content: String(d.text || '') }];
      const reqId = `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const stream = url.searchParams.get('stream') === '1';
      let off = null;
      if (stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' });
        const kinds = { 'assist.token': 'token', 'assist.thought': 'thought', 'assist.status': 'status' };
        off = bus.onLive((type, data) => { if (data?.reqId === reqId && kinds[type]) res.write(`event: ${kinds[type]}\ndata: ${JSON.stringify(data)}\n\n`); });
      }
      res.on('close', () => { if (!res.writableEnded) chat.stop(reqId); });
      try {
        const r = await chat.send({ reqId, messages, lang: d.lang, effort: d.effort, task: d.task, convId: d.convId, file: d.file });
        if (stream) res.end(`event: done\ndata: ${JSON.stringify(r)}\n\n`);
        else sendJson(res, 200, r);
      } catch (err) {
        const e = { code: err.code || 'model_failed', message: String(err.message || err), ...(err.partial ? { partial: err.partial } : {}) };
        if (stream) res.end(`event: error\ndata: ${JSON.stringify(e)}\n\n`);
        else sendJson(res, err.code === 'no_model' ? 503 : 500, { error: e });
      } finally {
        off?.();
      }
    });
  }
  return chat;
}

function sendJson(res, status, body) {
  if (res.headersSent) return;
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const parts = [];
    req.on('data', (c) => { n += c.length; if (n > max) { reject(new Error('too big')); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

/** The answer of a whole text without an inline <think> block. */
function splitInline(full) {
  const s = createThinkSplitter();
  const a = s.push(full);
  const b = s.end();
  return { thought: a.thought + b.thought, text: a.text + b.text };
}

/**
 * The conversation for "answer now": the last question with the reasoning so far, asking for the answer
 * without more thinking. Only the end changes, so the cached prefix of the conversation is reused.
 */
export function answerNowMessages(messages, thought) {
  const out = messages.map((m) => ({ ...m }));
  const i = out.map((m) => m.role).lastIndexOf('user');
  const notes = String(thought || '').trim().slice(-6000);
  const extra = notes
    ? `\n\n[Your reasoning so far, cut short by the user:\n${notes}\n]\nGive the final answer now, directly, without more reasoning.`
    : '\n\nGive the final answer now, directly, without more reasoning.';
  if (i >= 0) out[i] = { ...out[i], content: `${out[i].content}${extra}` };
  return out;
}

/**
 * Speed of one answer: time to the first token (thinking or text), tokens per second while streaming.
 * @returns {{ ttftMs: number|null, tps: number|null, tokens: number, promptTokens: number|null, cachedTokens: number|null, totalMs: number }}
 */
export function turnStats({ started, first, end, completionTokens, promptTokens, cachedTokens, tps, text = '', thought = '' }) {
  const tokens = Number(completionTokens) > 0 ? Number(completionTokens) : Math.max(1, Math.round((String(text).length + String(thought).length) / 4));
  const gen = first ? Math.max(1, end - first) : 0;
  const measured = Number(tps) > 0 ? Number(tps) : first && tokens > 1 ? Math.round(((tokens - 1) / (gen / 1000)) * 10) / 10 : null;
  return {
    ttftMs: first ? first - started : null,
    tps: measured,
    tokens,
    promptTokens: Number.isFinite(promptTokens) ? promptTokens : null,
    cachedTokens: Number.isFinite(cachedTokens) ? cachedTokens : null,
    totalMs: end - started
  };
}
