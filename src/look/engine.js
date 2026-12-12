// The engine of "Olha essa tela" and "Assiste comigo".
//   look()   one capture (the whole screen, the window in front, or a region the person dragged), privacy
//            checks, OCR with secrets masked, the vision model (or the chat model on the OCR text), an opinion
//            by kind, and the overlay drawing boxes and arrows where the opinion points.
//   watch    looks every few seconds while it is visibly on, and speaks up only when something worth saying
//            happened (how often depends on the talkativeness the person picked).
import { checkContent, refusalKey } from '../policy/content.js';
import { mayCapture, maskSecrets } from './privacy.js';
import { guessKind, buildLookPrompt, OPINION_SCHEMA, readOpinion, pointsToOverlay } from './opinion.js';
import { createChangeDetector } from '../live/frames.js';
import { LANGUAGE } from '../vision/prompts.js';

export class LookError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** Talkativeness: how often it looks, how sure it must be that a comment helps, and the quiet time after one. */
export const TALK = Object.freeze({
  quiet: { everyMs: 15000, min: 0.8, gapMs: 120000 },
  normal: { everyMs: 9000, min: 0.6, gapMs: 45000 },
  chatty: { everyMs: 6000, min: 0.4, gapMs: 20000 }
});
export const TARGETS = Object.freeze(['screen', 'window', 'region']);

const WATCH_SCHEMA = {
  type: 'object',
  properties: { useful: { type: 'boolean' }, importance: { type: 'number' }, comment: { type: 'string' }, points: OPINION_SCHEMA.properties.points },
  required: ['useful', 'importance', 'comment']
};

/**
 * @param {{
 *   capture: (opts: object) => Promise<{ png: Buffer, width: number, height: number, scale?: number, display?: { x: number, y: number, w: number, h: number } }>,
 *   front?: () => Promise<{ rect: { x, y, w, h }, password: boolean, units: string } | null>,
 *   window?: () => Promise<{ app: string, title: string }>,
 *   ocr?: ((png: Buffer) => Promise<string>) | null,
 *   vision?: { status?: () => any, ask: Function } | null,
 *   turn?: ((req: object) => Promise<{ text: string, json?: any }>) | null,
 *   overlay?: { available?: () => Promise<boolean>, draw: Function, clear: Function, badge?: Function } | null,
 *   live?: (type: string, data: object) => void,
 *   scale?: () => Promise<number> | number, now?: () => number, setTimer?: Function, clearTimer?: Function
 * }} o
 */
export function createLook(o) {
  const live = o.live || (() => {});
  const now = o.now || Date.now;
  let seq = 0;
  let last = null;

  const visionReady = () => { try { return !!o.vision?.status?.()?.ready; } catch { return false; } };

  /** Captures what the person asked for, after the privacy checks. */
  async function grab(target, region) {
    const win = o.window ? await o.window().catch(() => null) : null;
    const front = o.front ? await o.front().catch(() => null) : null;
    const gate = mayCapture(win, front);
    if (!gate.ok) throw new LookError('private', gate.why);
    let opts = {};
    if (target === 'region') {
      if (!region || !(region.w > 4 && region.h > 4)) throw new LookError('bad_request', 'drag a region first');
      opts = { region: { x: Math.round(region.x), y: Math.round(region.y), w: Math.round(region.w), h: Math.round(region.h) } };
    } else if (target === 'window' && front?.rect) {
      // macOS gives points: the capture works in pixels of the display
      const k = front.units === 'points' && o.scale ? (await Promise.resolve(o.scale()).catch(() => 1)) || 1 : 1;
      opts = { region: { x: Math.round(front.rect.x * k), y: Math.round(front.rect.y * k), w: Math.round(front.rect.w * k), h: Math.round(front.rect.h * k) } };
    }
    const shot = await o.capture(opts);
    const png = Buffer.isBuffer(shot.png) ? shot.png : Buffer.from(shot.png);
    const origin = opts.region ? { x: opts.region.x, y: opts.region.y } : { x: shot.display?.x || 0, y: shot.display?.y || 0 };
    return { png, width: shot.width, height: shot.height, origin, window: win, target: opts.region ? (target === 'region' ? 'region' : 'window') : 'screen' };
  }

  async function readText(png) {
    if (!o.ocr) return { text: '', masked: 0 };
    try { return maskSecrets(await o.ocr(png)); } catch { return { text: '', masked: 0 }; }
  }

  /**
   * One look and an opinion.
   * @param {{ target?: 'screen'|'window'|'region', region?: object, question?: string, lang?: string, draw?: boolean, signal?: AbortSignal, onToken?: (t: string) => void }} d
   */
  async function look(d = {}) {
    const id = `look_${now().toString(36)}${++seq}`;
    const question = String(d.question || '').slice(0, 2000);
    if (question) {
      const c = checkContent(question, { kind: 'text' });
      if (c.blocked) return { id, refused: true, rule: c.rule, key: refusalKey(c.rule), message: c.message };
    }
    const target = TARGETS.includes(d.target) ? d.target : 'screen';
    live('look.state', { id, phase: 'capture', target });
    const f = await grab(target, d.region);
    live('look.state', { id, phase: 'read' });
    const ocr = await readText(f.png);
    const kind = guessKind(ocr.text, f.window);
    const useVision = visionReady();
    const { system, user } = buildLookPrompt({ kind, question, lang: d.lang, ocr: ocr.text, window: f.window, vision: useVision });
    live('look.state', { id, phase: 'think', kind, via: useVision ? 'vision' : 'ocr' });
    let r;
    if (useVision) {
      r = await o.vision.ask({ images: [`data:image/png;base64,${f.png.toString('base64')}`], system, prompt: user, schema: OPINION_SCHEMA, maxTokens: 900, temperature: 0.3, signal: d.signal, onToken: d.onToken });
    } else if (o.turn && ocr.text) {
      r = await o.turn({ workerId: 'chat', purpose: 'look', noRetry: true, signal: d.signal, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], options: { schema: OPINION_SCHEMA, maxTokens: 700, temperature: 0.3 } });
    } else {
      throw new LookError(useVision ? 'no_model' : 'needs_vision', 'install the screen vision model (or system OCR) so I can read the screen');
    }
    const op = readOpinion(r, kind);
    const cmds = useVision ? pointsToOverlay(op.points, { origin: f.origin, width: f.width, height: f.height }) : [];
    let drawn = false;
    if (cmds.length && d.draw !== false && o.overlay) {
      try { drawn = !!(await o.overlay.available?.()); if (drawn) { o.overlay.clear(); o.overlay.draw([...cmds, { t: 'fade', ms: 20000 }]); } } catch { drawn = false; }
    }
    last = { id, png: f.png, width: f.width, height: f.height, origin: f.origin };
    const out = {
      id, kind: op.kind, title: op.title, opinion: op.opinion, verdict: op.verdict, points: op.points, overlay: cmds, drawn,
      via: useVision ? 'vision' : 'ocr', target: f.target, window: f.window, width: f.width, height: f.height, origin: f.origin, masked: ocr.masked,
      // the picture with the marks for the chat when the overlay cannot draw on the screen (Wayland, no helper)
      ...(cmds.length && !drawn ? { image: `data:image/png;base64,${f.png.toString('base64')}` } : {})
    };
    live('look.result', { id, kind: out.kind, drawn, points: out.points.length });
    return out;
  }

  // ---------- "assiste comigo" ----------
  let watching = null;

  function watchState() {
    return watching ? { on: true, talk: watching.talk, since: watching.since, comments: watching.comments, looks: watching.looks, lastWhy: watching.lastWhy } : { on: false };
  }

  async function tick() {
    const w = watching;
    if (!w || w.busy) return;
    w.busy = true;
    try {
      let f;
      try { f = await grab('screen'); } catch (err) { w.lastWhy = err.code === 'private' ? err.message : 'capture_failed'; live('look.watch', watchState()); return; }
      const ch = w.det.check(f.png);
      w.looks++;
      if (!ch.changed && w.looks > 1) { w.lastWhy = 'no_change'; return; }
      w.det.accept(ch.thumb);
      const p = TALK[w.talk];
      if (now() - w.lastComment < p.gapMs) { w.lastWhy = 'quiet_time'; return; }
      if (!visionReady()) { w.lastWhy = 'needs_vision'; live('look.watch', watchState()); return; }
      const ocr = await readText(f.png);
      const lang = w.lang;
      const r = await o.vision.ask({
        images: [`data:image/png;base64,${f.png.toString('base64')}`],
        system: `You watch the person's screen with them while they work or watch something. Speak up only when it really helps: an error they may not have seen, a mistake in what they write, a risky click, a scam sign, a key moment worth a note, a better way to do what they are doing. Otherwise say nothing (useful false). Answer in ${LANGUAGE[lang] || 'English'}, one or two short sentences. JSON: useful, importance (0 to 1), comment, points (optional places, 0 to 1000).`,
        prompt: `${w.previous ? `Your last comment was: ${w.previous}\n` : ''}${ocr.text ? `Screen text (OCR):\n${ocr.text.slice(0, 2500)}` : ''}`,
        schema: WATCH_SCHEMA, maxTokens: 260, temperature: 0.3
      });
      const j = r?.json || {};
      const importance = Math.max(0, Math.min(1, Number(j.importance) || 0));
      if (!j.useful || importance < p.min || !String(j.comment || '').trim()) { w.lastWhy = 'nothing_useful'; return; }
      w.lastComment = now();
      w.comments++;
      w.previous = String(j.comment).slice(0, 300);
      const points = readOpinion({ json: { opinion: j.comment, points: j.points } }, 'other').points;
      const cmds = pointsToOverlay(points, { origin: f.origin, width: f.width, height: f.height });
      if (cmds.length && o.overlay) { try { if (await o.overlay.available?.()) o.overlay.draw([...cmds, { t: 'fade', ms: 12000 }]); } catch { /* text only */ } }
      live('look.comment', { text: w.previous, importance, points, at: now() });
    } catch (err) {
      w.lastWhy = err.code || 'failed';
    } finally {
      w.busy = false;
      if (watching === w) live('look.watch', watchState());
    }
  }

  function watchStart(d = {}) {
    const talk = TALK[d.talk] ? d.talk : 'normal';
    if (watching) { watching.talk = talk; restart(); return watchState(); }
    watching = { talk, lang: typeof d.lang === 'string' ? d.lang : 'en', since: now(), looks: 0, comments: 0, lastComment: -Infinity, det: createChangeDetector({ global: 0.03 }), busy: false, timer: null, previous: '', lastWhy: null };
    restart();
    // visibly on: the badge of the overlay and the app's own indicator
    Promise.resolve(o.overlay?.badge?.(true, d.badgeText || '')).catch(() => {});
    live('look.watch', watchState());
    return watchState();
  }

  function restart() {
    const set = o.setTimer || setInterval;
    const clr = o.clearTimer || clearInterval;
    if (watching.timer) clr(watching.timer);
    watching.timer = set(() => { tick(); }, TALK[watching.talk].everyMs);
    watching.timer?.unref?.();
  }

  function watchStop() {
    if (!watching) return { on: false };
    (o.clearTimer || clearInterval)(watching.timer);
    watching = null;
    Promise.resolve(o.overlay?.badge?.(false)).catch(() => {});
    live('look.watch', { on: false });
    return { on: false };
  }

  return {
    look, watchStart, watchStop, watchState, tick,
    clear() { try { o.overlay?.clear(); } catch { /* none */ } return {}; },
    lastFrame: () => last,
    status() { return { vision: visionReady(), ocr: !!o.ocr, overlay: !!o.overlay, watch: watchState(), talk: Object.keys(TALK) }; },
    close() { watchStop(); }
  };
}
