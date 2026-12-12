// The computer's side of "connected" chat for the Android app: the `ai` object the phone plug-in takes
// (src/phone/index.js, used by src/phone/ai.js). It answers with what this computer already has:
//   text      the everyday chat (src/chat/index.js createChat: send / stop / status, the assist.* commands),
//             tokens from the live 'assist.token' frames of that request
//   pictures  a question with a photo or a screenshot goes to the local vision model through the
//             vision.ask command (src/vision/plugin.js), tokens from 'vision.token'
//   images    image.generate (src/image/plugin.js), then the PNG from the gallery when 'image.done' comes
// Missing parts (no vision or image plug-in in this build) answer with a plain error code, never a crash.

import fs from 'node:fs';
import { Gallery } from '../image/gallery.js';

const fail = (code, message) => Object.assign(new Error(message), { code });

export const TASKS_FROM_PHONE = ['chat', 'explain', 'summarize', 'quiz', 'flashcards', 'solve', 'redacao', 'planner', 'slides', 'references', 'formal', 'translate', 'essay', 'talk'];
export const EFFORTS = ['auto', 'fast', 'balanced', 'think', 'max'];

let seq = 0;
const nextId = (p) => `${p}${Date.now().toString(36)}${(++seq).toString(36)}`;

/**
 * @param {{ chat: { send: Function, stop: Function, status?: Function }, bus: { onLive: Function },
 *   run?: (type: string, data: object) => Promise<any>, home?: string, readFile?: (file: string) => Buffer }} o
 */
export function createEngineAi(o) {
  const run = o.run || (async () => { throw fail('bad_request', 'unknown command'); });
  const gallery = o.home ? new Gallery(o.home) : null;
  const readFile = o.readFile || ((f) => fs.readFileSync(f));

  /** Resolves true when a command answers (the plug-in is there), false when it is unknown or fails. */
  const probe = (type) => run(type, {}).then((r) => r || {}, () => null);

  /** Waits for live frames of one request; returns an unsubscribe. */
  const listen = (fn) => o.bus.onLive((type, data) => fn(type, data || {}));

  async function status() {
    const s = (await o.chat.status?.()) || {};
    const [vision, image] = await Promise.all([probe('vision.status'), probe('image.status')]);
    return {
      ready: s.ready !== false,
      model: s.model || null,
      canSee: !!vision,
      canImage: !!image && !!gallery,
      detail: s.ready === false ? 'no_model' : 'ready'
    };
  }

  async function chatText({ messages, signal, onToken, options = {} }) {
    const reqId = nextId('ph');
    const off = listen((type, d) => {
      if (type === 'assist.token' && d.reqId === reqId && typeof d.text === 'string') onToken?.(d.text);
    });
    const onAbort = () => o.chat.stop(reqId);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const r = await o.chat.send({
        reqId,
        messages: messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content })),
        task: TASKS_FROM_PHONE.includes(options.task) ? options.task : undefined,
        lang: typeof options.lang === 'string' ? options.lang.slice(0, 12) : undefined,
        effort: EFFORTS.includes(options.effort) ? options.effort : undefined,
        maxTokens: options.maxTokens,
        temperature: options.temperature
      });
      if (r?.blocked) throw fail('policy', r.text || 'blocked');
      return { text: String(r?.text || '') };
    } finally {
      off();
      signal?.removeEventListener?.('abort', onAbort);
    }
  }

  async function chatImage({ messages, signal, onToken, options = {} }) {
    const last = [...messages].reverse().find((m) => m.role === 'user');
    const askId = nextId('pv');
    const off = listen((type, d) => {
      if (type === 'vision.token' && d.askId === askId && typeof d.text === 'string') onToken?.(d.text);
    });
    const onAbort = () => { run('vision.cancel', { askId }).catch(() => {}); };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      let r;
      try {
        r = await run('vision.ask', { askId, images: last.images, question: last.content || '', lang: options.lang, mode: 'free' });
      } catch (e) {
        if (/unknown command/.test(String(e?.message))) throw fail('no_vision', 'this computer cannot look at pictures yet');
        throw e;
      }
      if (r?.refused) throw fail('policy', r.message || 'blocked');
      return { text: String(r?.text || '') };
    } finally {
      off();
      signal?.removeEventListener?.('abort', onAbort);
    }
  }

  async function chat(req) {
    const last = [...(req.messages || [])].reverse().find((m) => m.role === 'user');
    if (last?.images?.length) return chatImage(req);
    return chatText(req);
  }

  async function image({ prompt, image: photo, signal }) {
    if (!gallery) throw fail('no_image', 'this computer cannot make pictures yet');
    let jobId = null;
    let settle;
    const done = new Promise((resolve, reject) => { settle = { resolve, reject }; });
    const early = [];
    const off = listen((type, d) => {
      if (type !== 'image.done' && type !== 'image.error') return;
      if (!jobId) { early.push([type, d]); return; }
      if (d.jobId !== jobId) return;
      if (type === 'image.done') settle.resolve(d.images || []);
      else settle.reject(fail(d.code || 'failed', d.message || 'the picture failed'));
    });
    const onAbort = () => { if (jobId) run('image.cancel', { jobId }).catch(() => {}); };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      let r;
      try {
        // a picture from the phone is changed by the words (image.edit mode words), else a new one is made
        r = photo ? await run('image.edit', { mode: 'words', image: photo, prompt }) : await run('image.generate', { prompt, count: 1 });
      } catch (e) {
        if (/unknown command/.test(String(e?.message))) throw fail('no_image', 'this computer cannot make pictures yet');
        throw e;
      }
      if (r?.refused) throw fail('policy', r.message || 'blocked');
      if (r?.needsInstall || r?.needsConsent) throw fail('needs_install', 'set up pictures on the computer first (HiveDesk, Create picture)');
      jobId = r?.jobId;
      if (!jobId) throw fail('failed', 'the computer did not start the picture');
      for (const [type, d] of early) if (d.jobId === jobId) settle[type === 'image.done' ? 'resolve' : 'reject'](type === 'image.done' ? d.images || [] : fail(d.code || 'failed', d.message || 'the picture failed'));
      const images = await done;
      const first = images[0];
      const id = typeof first === 'string' ? first : first?.id;
      const file = id && gallery.filePath(id);
      if (!file) throw fail('failed', 'no picture came back');
      return { mime: 'image/png', png: readFile(file) };
    } finally {
      off();
      signal?.removeEventListener?.('abort', onAbort);
    }
  }

  return { status, chat, image };
}
