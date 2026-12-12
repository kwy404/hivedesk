// "Faz pra mim": voice only PC control. The user says what to do ("abre o Chrome e pesquisa passagem para
// Recife", "escreve um e-mail para o professor e me mostra antes de enviar", "organiza meus downloads por
// tipo"); hivedesk plans, narrates in short spoken sentences, acts through runControl of src/control/loop.js
// (or through a tool of the control helper when one fits better, like organizing files), shows the mascot
// where it is about to click, and asks a SPOKEN yes or no before anything irreversible (classifyAction of
// src/control/gate.js). No clear yes means no.
//
// The control and vision modules are written in parallel by other helpers: everything is injected, and
// the plug-in (src/live/plugin.js) loads them with a dynamic import, so a missing module is a clear
// "not available" instead of a crash.
import { checkContent } from '../policy/content.js';
import { parseYesNo, fold } from './yesno.js';
import { normToPhysical } from './coords.js';
import { sayer } from './strings.js';
import { quickCommand } from './commands.js';
import { hasProgram } from '../control/screen.js';

// "how do I" words: the user wants to learn (tutor mode), not to have it done.
const HOW = ['como', 'how', 'como se', 'comment', 'wie', 'come', 'как', 'どうやって', 'どうすれば', '方法', '怎么', '如何', '어떻게', 'me ensina', 'teach me', 'show me how', 'ensename', 'apprends moi', 'zeig mir wie', 'insegnami'];
// "do it" words: the user wants it done.
const DO = [
  'faz pra mim', 'faca pra mim', 'faz para mim', 'faca para mim', 'abre', 'abra', 'escreve', 'escreva', 'organiza', 'organize', 'pesquisa', 'pesquise', 'manda', 'envia', 'clica', 'clique', 'fecha', 'feche', 'digita', 'digite',
  'do it for me', 'open', 'write', 'organize', 'organise', 'search', 'send', 'click', 'close', 'type', 'sort',
  'hazlo por mi', 'abre', 'escribe', 'organiza', 'busca', 'envia', 'cierra',
  'fais le pour moi', 'ouvre', 'ecris', 'range', 'organise', 'cherche', 'envoie', 'ferme',
  'mach das fur mich', 'mach das fuer mich', 'offne', 'oeffne', 'schreib', 'schreibe', 'sortiere', 'organisiere', 'suche', 'sende', 'schliess',
  'fallo per me', 'apri', 'scrivi', 'organizza', 'cerca', 'invia', 'chiudi',
  'сделай за меня', 'открой', 'напиши', 'упорядочь', 'найди', 'отправь', 'закрой',
  '開いて', '書いて', '整理して', '検索して', '送って', 'やって',
  '열어', '써줘', '정리해', '검색해', '보내', '해줘',
  '打开', '写', '整理', '搜索', '发送', '帮我'
];
// goals a file tool does more reliably than clicking around
const FILES = ['download', 'downloads', 'pasta', 'pastas', 'arquivo', 'arquivos', 'folder', 'folders', 'files', 'carpeta', 'archivos', 'dossier', 'fichiers', 'ordner', 'dateien', 'cartella', 'file', 'папк', 'файл', 'フォルダ', 'ファイル', '폴더', '파일', '文件'];
const ORGANIZE = ['organiza', 'organize', 'organise', 'sort', 'ordena', 'range', 'sortiere', 'organisiere', 'organizza', 'riordina', 'упорядоч', 'рассортир', '整理', '정리'];

const cjk = (s) => /[぀-ヿ一-鿿가-힯]/.test(s);
function hasAny(text, list) {
  const f = fold(text);
  if (cjk(f)) return list.some((w) => f.replace(/\s/g, '').includes(fold(w).replace(/\s/g, '')));
  const padded = ` ${f} `;
  return list.some((w) => { const p = fold(w); return p && (padded.includes(` ${p} `) || (p.length >= 6 && padded.includes(` ${p}`))); });
}

/** 'teach' (show me how, step by step) or 'do' (do it for me). */
export function classifyIntent(text) {
  if (hasAny(text, HOW)) return 'teach';
  if (hasAny(text, DO)) return 'do';
  return 'teach';
}

/** 'tools' when a file tool fits more than clicking (organizing folders), else 'screen'. */
export function routeGoal(text) {
  return hasAny(text, ORGANIZE) && hasAny(text, FILES) ? 'tools' : 'screen';
}

/**
 * @param {{
 *   runControl?: Function, decide?: Function, input?: object, capture: () => Promise<any>,
 *   tools?: { runAgent?: Function }, classifyAction?: (a: any) => { irreversible: boolean, reason?: string, kind?: string },
 *   speak: (text: string) => Promise<void>, listen: (o: { timeoutMs: number }) => Promise<string>,
 *   overlay?: { draw: Function, clear: Function, mascot: Function },
 *   emit?: (type: string, data: object) => void, lang?: string, maxSteps?: number, log?: Function, strings?: Function
 * }} o
 */
export function createVoiceControl(o) {
  const emit = o.emit || (() => {});
  const log = o.log || (() => {});
  const s = o.strings || sayer(o.lang || 'en');
  const classify = o.classifyAction || ((a) => ({ irreversible: !!a?.irreversible, kind: 'other' }));
  let ctrl = null;
  let lastFrame = null;
  let running = false;
  const said = [];

  async function say(text) {
    const t = String(text || '').trim();
    if (!t) return;
    said.push(t);
    emit('live.transcript', { who: 'assistant', text: t });
    try { await o.speak(t); } catch (err) { log(`voice control speak: ${err.message}`); }
  }

  async function look() {
    lastFrame = await o.capture();
    return lastFrame;
  }

  /** The spoken confirmation: up to two tries for a clear yes or no; anything else is a no. */
  async function confirm(action) {
    const c = classify(action) || {};
    if (!c.irreversible && !action?.irreversible) return true;
    const what = String(action?.say || action?.text || c.reason || '').slice(0, 160);
    emit('live.confirm', { kind: c.kind || 'other', reason: c.reason || null, what });
    await say(s('live.say.confirm', { what }));
    for (let tries = 0; tries < 2; tries++) {
      if (ctrl?.signal.aborted) return false;
      let heard = '';
      try { heard = await o.listen({ timeoutMs: 15000 }); } catch { heard = ''; }
      emit('live.transcript', { who: 'user', text: heard });
      const yn = parseYesNo(heard, o.lang || 'en');
      if (yn === 'yes') { await say(s('live.say.confirmYes')); return true; }
      if (yn === 'no') break;
      if (tries === 0) await say(s('live.say.yesOrNo'));
    }
    await say(s('live.say.confirmNo'));
    return false;
  }

  async function onStep(ev = {}) {
    emit('live.control', { phase: ev.phase, action: ev.action ? { type: ev.action.type, say: ev.action.say || null } : null });
    try {
      if (ev.phase === 'point' && o.overlay) {
        const p = Number.isFinite(ev.px) && Number.isFinite(ev.py)
          ? { x: ev.px, y: ev.py }
          : normToPhysical({ x: ev.x ?? ev.action?.x, y: ev.y ?? ev.action?.y }, lastFrame || { width: 1000, height: 1000 });
        const r = Math.round(22 * (lastFrame?.scale || 1));
        await o.overlay.draw([{ t: 'circle', x: p.x, y: p.y, r }]);
        await o.overlay.mascot({ x: p.x, y: p.y, state: 'pointing' });
      } else if ((ev.phase === 'plan' || (ev.phase === 'check' && ev.action?.type === 'organize')) && ev.action?.say) {
        await say(ev.action.say);
      } else if (ev.phase === 'act' && o.overlay) {
        await o.overlay.clear();
      }
    } catch (err) { log(`voice control step: ${err.message}`); }
  }

  /**
   * Does one spoken goal.
   * @returns {Promise<{ done: boolean, stoppedBy?: string, via: 'screen' | 'tools' | null, steps?: any[] }>}
   */
  async function run(goal) {
    const g = String(goal || '').trim();
    if (!g) return { done: false, stoppedBy: 'error', via: null };
    if (running) stop();
    const policy = checkContent(g, { kind: 'text' });
    if (policy.blocked) {
      emit('live.refused', { rule: policy.rule, message: policy.message });
      await say(s('live.say.refused'));
      return { done: false, stoppedBy: 'refused', via: null };
    }
    ctrl = new AbortController();
    const mine = ctrl;
    running = true;
    // a short order ("abrir o bloco de notas", "salva", "apaga isso") is one input action: no screen loop
    const quick = o.input && o.quickCommands !== false ? (o.quickCommand || quickCommand)(g, { platform: o.platform, has: o.has || ((n) => hasProgram(n)) }) : null;
    if (quick) return runQuick(g, quick, mine);
    let via = routeGoal(g) === 'tools' && o.tools?.runAgent ? 'tools' : 'screen';
    emit('live.control', { phase: 'start', goal: g, via });
    await say(s('live.say.onIt'));
    let result;
    try {
      if (via === 'tools') {
        result = await o.tools.runAgent({ goal: g, confirm, onStep, signal: mine.signal });
        // the file tool did not recognize the goal: do it on the screen instead
        if (result?.reason === 'not_a_file_goal' && o.runControl && o.decide && o.input && !mine.signal.aborted) {
          via = 'screen';
          result = await o.runControl({ goal: g, look, decide: o.decide, input: o.input, confirm, onStep, signal: mine.signal, maxSteps: o.maxSteps ?? 30 });
        }
      } else {
        if (!o.runControl || !o.decide || !o.input) {
          await say(s('live.say.noControl'));
          emit('live.control', { phase: 'end', done: false, stoppedBy: 'error' });
          return { done: false, stoppedBy: 'error', via };
        }
        result = await o.runControl({ goal: g, look, decide: o.decide, input: o.input, confirm, onStep, signal: mine.signal, maxSteps: o.maxSteps ?? 30 });
      }
    } catch (err) {
      log(`voice control: ${err.message}`);
      result = { done: false, stoppedBy: mine.signal.aborted ? 'user' : 'error' };
    } finally {
      running = false;
      try { await o.overlay?.clear(); } catch { /* gone */ }
    }
    const r = result || { done: false, stoppedBy: 'error' };
    if (mine.signal.aborted || r.stoppedBy === 'user') await say(s('live.say.stopped'));
    else if (r.stoppedBy === 'refused') { /* the refusal was already said */ }
    else if (r.done) await say(s('live.say.finished'));
    else if (r.stoppedBy === 'limit') await say(s('live.say.tooLong'));
    else await say(s('live.say.controlFailed'));
    emit('live.control', { phase: 'end', done: !!r.done, stoppedBy: r.stoppedBy || null });
    return { ...r, via };
  }

  /** One mapped action through the same gate: a risky one waits for a spoken yes. */
  async function runQuick(goal, action, mine) {
    emit('live.control', { phase: 'start', goal, via: 'quick', action: { type: action.type, say: action.say } });
    let r;
    try {
      const yes = await confirm(action);
      if (mine.signal.aborted) r = { done: false, stoppedBy: 'user' };
      else if (!yes) r = { done: false, stoppedBy: 'refused', reason: classify(action)?.kind || 'other' };
      else {
        emit('live.control', { phase: 'act', action: { type: action.type, say: action.say } });
        if (action.type === 'open') await o.input.open(action.target);
        else if (action.type === 'type') await o.input.type(action.text);
        else if (action.type === 'key') await o.input.key(action.keys);
        else if (action.type === 'scroll') await o.input.scroll(0, action.dy || 0);
        r = { done: true };
      }
    } catch (err) {
      log(`voice control: ${err.message}`);
      r = { done: false, stoppedBy: mine.signal.aborted ? 'user' : 'error', error: String(err.message || err), code: err.code || null };
    } finally {
      running = false;
      try { o.input?.release?.(); } catch { /* nothing held */ }
    }
    if (r.stoppedBy === 'user') await say(s('live.say.stopped'));
    else if (r.stoppedBy === 'refused') { /* confirm already said it was not done */ }
    else if (r.done) await say(s('live.say.finished'));
    else await say(s('live.say.controlFailed'));
    emit('live.control', { phase: 'end', done: !!r.done, stoppedBy: r.stoppedBy || null, via: 'quick', ...(r.error ? { error: r.error } : {}) });
    return { ...r, via: 'quick', steps: [{ action, ...(r.stoppedBy === 'refused' ? { refused: true } : {}) }] };
  }

  function stop() {
    try { ctrl?.abort(); } catch { /* done */ }
    try { o.input?.release?.(); } catch { /* nothing held */ }
  }

  return { run, stop, confirm, get running() { return running; }, get said() { return said.slice(); } };
}
