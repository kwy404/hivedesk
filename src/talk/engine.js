// Talk mode on the engine: a casual spoken conversation with memory. One turn = what the user said in, the
// reply streamed out sentence by sentence (live frames), so the window starts speaking the first sentence
// while the model still writes the rest. Barge in cancels the turn at once. The conversation is kept per
// conversation id in <home>/talk/<id>.json: the last turns verbatim and a short summary of older ones.
//
// Live frames: talk.token { replyId, text }, talk.sentence { replyId, i, text, say, prosody }, talk.done { replyId, text }.
// A long sentence is sent as its breath groups (src/talk/prosody.js breathGroups), each a talk.sentence.
import fs from 'node:fs';
import path from 'node:path';
import { checkContent } from '../policy/content.js';
import { talkSystem, spokenReply, styleOf, STYLES } from './styles.js';
import { normalizeForSpeech } from './normalize.js';
import { prosodyFor, breathGroups, breathMs } from './prosody.js';
import { wantsControl } from './intent.js';

const ID = /^[\w-]{1,40}$/;
export const KEEP_TURNS = 12;
const MAX_SUMMARY = 900;

export class TalkError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/**
 * Splits streamed text into speakable sentences. The first one may be cut early at a comma when it runs
 * long, so speech starts sooner.
 * @param {(sentence: string) => void} onSentence
 */
export function sentenceStream(onSentence, { minChars = 8, firstCutChars = 70 } = {}) {
  let buf = '';
  let count = 0;
  const END = /([.!?…]+["')\]»”]*)(\s+)|([。！？]+)|(\n+)/g;
  function emit(piece) {
    const s = piece.replace(/\s+/g, ' ').trim();
    if (s) { count++; onSentence(s); }
  }
  function drain(final) {
    let start = 0;
    END.lastIndex = 0;
    let m;
    while ((m = END.exec(buf))) {
      const cut = m.index + m[0].length;
      const piece = buf.slice(start, cut);
      // "3." of a number or "Sr." need more text; short bits join the next sentence
      if (piece.trim().length >= minChars || /[。！？]/.test(piece)) { emit(piece); start = cut; }
    }
    buf = buf.slice(start);
    if (!final && count === 0 && buf.length > firstCutChars) {
      const c = buf.lastIndexOf(', ');
      if (c > 20) { emit(buf.slice(0, c + 1)); buf = buf.slice(c + 2); }
    }
    if (final) { emit(buf); buf = ''; }
  }
  return { push(t) { buf += String(t || ''); drain(false); }, flush() { drain(true); } };
}

/** Older turns folded into one short line per user turn, newest last, capped. */
export function foldSummary(prev, turns) {
  const lines = turns.map((t) => `${t.role === 'user' ? 'they said' : 'you said'}: ${String(t.content).replace(/\s+/g, ' ').slice(0, 120)}`);
  let s = [prev, ...lines].filter(Boolean).join(' | ');
  if (s.length > MAX_SUMMARY) s = s.slice(s.length - MAX_SUMMARY).replace(/^[^|]*\|\s*/, '');
  return s;
}

/**
 * @param {{ home: string, bus: { live: Function, emit?: Function }, scheduler: any, workerId?: string, timeoutMs?: number, maxTokens?: number }} o
 */
export function createTalk(o) {
  const dir = path.join(o.home, 'talk');
  const running = new Map();

  const file = (id) => path.join(dir, `${id}.json`);
  function load(id) {
    try { const j = JSON.parse(fs.readFileSync(file(id), 'utf8')); return { turns: Array.isArray(j.turns) ? j.turns : [], summary: String(j.summary || ''), style: j.style }; } catch { return { turns: [], summary: '' }; }
  }
  function save(id, conv) {
    fs.mkdirSync(dir, { recursive: true });
    if (conv.turns.length > KEEP_TURNS) {
      const old = conv.turns.splice(0, conv.turns.length - KEEP_TURNS);
      conv.summary = foldSummary(conv.summary, old);
    }
    const tmp = `${file(id)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ turns: conv.turns, summary: conv.summary, style: conv.style, updated: Date.now() }));
    fs.renameSync(tmp, file(id));
  }

  /**
   * One spoken turn.
   * @param {{ text: string, lang?: string, style?: string, convId?: string, replyId?: string, rate?: number, name?: string }} d
   * @returns {Promise<{ kind: 'answer', text: string, sentences: number } | { kind: 'control', goal: string } | { kind: 'refused', rule: string, message: string } | { kind: 'noModel' } | { kind: 'cancelled' }>}
   */
  async function reply(d = {}) {
    const said = String(d.text || '').trim().slice(0, 2000);
    if (!said) throw new TalkError('bad_request', 'nothing was said');
    const convId = ID.test(String(d.convId || '')) ? d.convId : 'default';
    const replyId = ID.test(String(d.replyId || '')) ? d.replyId : `t_${Date.now().toString(36)}`;
    const lang = String(d.lang || 'en');
    const policy = checkContent(said, { kind: 'text' });
    if (policy.blocked) return { kind: 'refused', rule: policy.rule, message: policy.message };
    if (d.control !== false && wantsControl(said)) return { kind: 'control', goal: said };
    if (!o.scheduler?.hasBrain) return { kind: 'noModel' };
    const conv = load(convId);
    const style = styleOf(d.style || conv.style);
    conv.style = style;
    const messages = [
      { role: 'system', content: talkSystem({ style, lang, name: d.name, memory: conv.summary }) },
      ...conv.turns.map((t) => ({ role: t.role, content: t.content })),
      { role: 'user', content: said }
    ];
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 90000);
    timer.unref?.();
    running.set(replyId, ctrl);
    let streamed = '';
    let i = 0;
    const sentences = sentenceStream((s) => {
      const clean = spokenReply(s, { maxSentences: 99 });
      if (!clean) return;
      // a long sentence goes out as breath groups: speech starts sooner and pauses where a person breathes
      const groups = breathGroups(clean);
      groups.forEach((g, k) => {
        const prosody = prosodyFor(g, { style, rate: d.rate });
        if (k < groups.length - 1) prosody.pauseMs = breathMs(g, style);
        o.bus.live('talk.sentence', { replyId, i: i++, text: g, say: normalizeForSpeech(g, lang), prosody });
      });
    });
    try {
      const r = await o.scheduler.turn({
        workerId: o.workerId || 'chat', messages, signal: ctrl.signal,
        options: { maxTokens: o.maxTokens ?? 260, temperature: style === 'serio' ? 0.5 : 0.8, talk: true, signal: ctrl.signal,
          onToken: (t) => { if (ctrl.signal.aborted) return; streamed += t; o.bus.live('talk.token', { replyId, text: t }); sentences.push(t); } }
      });
      if (ctrl.signal.aborted) throw new Error('aborted');
      // a brain that did not stream: the whole text at once
      if (!streamed && r?.text) sentences.push(r.text);
      sentences.flush();
      const answer = spokenReply(r?.text || streamed);
      o.bus.live('talk.done', { replyId, text: answer });
      conv.turns.push({ role: 'user', content: said, ts: Date.now() }, { role: 'assistant', content: answer, ts: Date.now() });
      save(convId, conv);
      return { kind: 'answer', text: answer, sentences: i };
    } catch (err) {
      o.bus.live('talk.done', { replyId, cancelled: true });
      if (running.get(replyId) === null) {
        // barge in: keep what was already said, so the next turn knows where it stopped
        if (streamed.trim()) { conv.turns.push({ role: 'user', content: said, ts: Date.now() }, { role: 'assistant', content: `${spokenReply(streamed)} (interrupted)`, ts: Date.now() }); save(convId, conv); }
        return { kind: 'cancelled' };
      }
      if (ctrl.signal.aborted) throw new TalkError('timeout', 'the model took too long to answer');
      throw err;
    } finally {
      clearTimeout(timer);
      running.delete(replyId);
    }
  }

  return {
    reply,
    /** Barge in: stop this reply now. */
    cancel(replyId) {
      const c = running.get(String(replyId || ''));
      if (!c) return false;
      running.set(String(replyId), null);
      c.abort();
      return true;
    },
    history(convId = 'default') {
      if (!ID.test(String(convId))) throw new TalkError('bad_request', 'bad conversation id');
      const c = load(convId);
      return { turns: c.turns, summary: c.summary, style: c.style || null };
    },
    forget(convId = 'default') {
      if (!ID.test(String(convId))) throw new TalkError('bad_request', 'bad conversation id');
      try { fs.rmSync(file(convId), { force: true }); } catch { /* gone */ }
      return {};
    },
    styles: () => ({ styles: STYLES.slice() }),
    get running() { return running.size; }
  };
}

/** Registers talk.* commands on the engine's server. */
export function registerTalk({ server, talk, CommandErr = TalkError }) {
  const wrap = (fn) => async (d) => {
    if (d && typeof d === 'object' && d.as) throw new CommandErr('forbidden', 'talk mode is for the person at this computer');
    try { return await fn(d || {}); } catch (err) {
      throw new CommandErr(['bad_request', 'not_found', 'conflict', 'forbidden', 'timeout'].includes(err.code) ? err.code : 'internal', String(err.message || err));
    }
  };
  server.command('talk.reply', wrap((d) => talk.reply(d)));
  server.command('talk.cancel', wrap((d) => ({ cancelled: talk.cancel(d.replyId) })));
  server.command('talk.history', wrap((d) => talk.history(d.convId || 'default')));
  server.command('talk.forget', wrap((d) => talk.forget(d.convId || 'default')));
  server.command('talk.styles', wrap(() => talk.styles()));
}
