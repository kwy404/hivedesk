// Plain chat with this computer's model for a paired phone (the HiveDesk Android app in "computer"
// mode). The phone sends ai.* commands over its encrypted session (src/phone/hub.js checks the grant
// phone.crew, the rate limits and the session first); the answer streams back as session messages:
//   cmd ai.status                      -> { ready, model, canImage, canSee }
//   cmd ai.chat  { messages, options: { maxTokens?, temperature?, task?, lang?, effort? } } -> { streamId }, then 'ai.delta' { streamId, text } ...,
//                                         then 'ai.done' { streamId, text } or 'ai.error' { streamId, code, message }
//   cmd ai.stop  { streamId? }         -> { stopped }
//   cmd ai.image { prompt, parts?, image? } -> { streamId }, then 'ai.image' { streamId, mime, data (base64) } or 'ai.error'
//                                         image (a JPEG or PNG data URL under 256 KB): the phone's picture changed by the
//                                         words in prompt on the computer (image.edit mode words: editor or close redraw)
//                                         A phone that sends parts: true gets a large picture as 'ai.image.part' { streamId, i, n, data }
//                                         frames of at most IMAGE_PART_CHARS, then 'ai.image' { streamId, mime, parts: n } (no data).
//                                         One frame used to carry the whole picture, so pictures over about 1.1 MB never arrived.
// The engine passes `ai` to the phone plug-in: { status(), chat({ messages, signal, onToken, options }),
// image?({ prompt, signal }) }. Nothing is stored here; chat text never goes to the audit log.

import { checkContent } from '../policy/content.js';

export const AI_LIMITS = Object.freeze({ messages: 80, chars: 24_000, images: 4, imageChars: 6_000_000, maxTokens: 4096 });
/** Base64 characters per picture part: under the 256 KB string bound of ui/phone/core/messages.js. */
export const IMAGE_PART_CHARS = 240_000;
export const IMAGE_MAX_PARTS = 100;

/**
 * The session messages that carry one picture to the phone: [type, body] pairs. A phone that understands
 * parts gets anything over one part in pieces, then the closing 'ai.image'; an older phone gets the one frame.
 */
export function imageFrames(streamId, mime, data, parts = false) {
  if (!parts || data.length <= IMAGE_PART_CHARS) return [['ai.image', { streamId, mime, data }]];
  const n = Math.ceil(data.length / IMAGE_PART_CHARS);
  if (n > IMAGE_MAX_PARTS) throw fail('too_big', 'the picture is too large to send to the phone');
  const out = [];
  for (let i = 0; i < n; i++) out.push(['ai.image.part', { streamId, i, n, data: data.slice(i * IMAGE_PART_CHARS, (i + 1) * IMAGE_PART_CHARS) }]);
  out.push(['ai.image', { streamId, mime, parts: n }]);
  return out;
}
const ROLES = new Set(['system', 'user', 'assistant']);

const fail = (code, message) => Object.assign(new Error(message), { code });

/** Checks and normalizes the messages a phone sent. Throws code 'bad_request'. */
export function cleanMessages(list) {
  if (!Array.isArray(list) || !list.length) throw fail('bad_request', 'messages are required');
  if (list.length > AI_LIMITS.messages) list = list.slice(-AI_LIMITS.messages);
  return list.map((m) => {
    if (!m || typeof m !== 'object' || !ROLES.has(m.role)) throw fail('bad_request', 'bad message');
    const content = typeof m.content === 'string' ? m.content.slice(0, AI_LIMITS.chars) : '';
    const images = Array.isArray(m.images)
      ? m.images.filter((s) => typeof s === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s) && s.length <= AI_LIMITS.imageChars).slice(0, AI_LIMITS.images)
      : [];
    return images.length ? { role: m.role, content, images } : { role: m.role, content };
  });
}

/**
 * @param {{ ai?: { status?: Function, chat: Function, image?: Function } | null, check?: typeof checkContent, now?: () => number }} o
 */
export function createPhoneAi(o = {}) {
  const check = o.check || checkContent;
  const streams = new Map(); // streamId -> { ctrl, sessionId }
  let n = 0;

  const send = (rec, type, body) => {
    if (rec.session?.state !== 'open') return false;
    try { rec.session.send(type, body); return true; } catch { return false; }
  };

  function begin(rec) {
    // One answer at a time per phone session: a new question stops the previous one.
    for (const [id, s] of streams) if (s.sessionId === rec.id) { s.ctrl.abort(); streams.delete(id); }
    const streamId = `as_${(++n).toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const ctrl = new AbortController();
    streams.set(streamId, { ctrl, sessionId: rec.id });
    return { streamId, ctrl };
  }

  async function status() {
    if (!o.ai) return { ready: false, model: null, canImage: false, canSee: false, detail: 'no_model' };
    const s = (await o.ai.status?.()) || {};
    return { ready: s.ready !== false, model: typeof s.model === 'string' ? s.model.slice(0, 120) : null, canImage: !!(o.ai.image && s.canImage !== false), canSee: !!s.canSee, detail: typeof s.detail === 'string' ? s.detail.slice(0, 80) : 'ready' };
  }

  function chat(a, rec) {
    if (!o.ai?.chat) throw fail('no_model', 'this computer has no model ready for chat');
    const messages = cleanMessages(a.messages);
    const last = [...messages].reverse().find((m) => m.role === 'user');
    const verdict = last ? check(last.content, { kind: 'text' }) : { blocked: false };
    if (verdict.blocked) throw fail('policy', verdict.message);
    const opts = a.options && typeof a.options === 'object' ? a.options : {};
    const options = {
      maxTokens: Math.min(AI_LIMITS.maxTokens, Math.max(16, Number(opts.maxTokens) || 1024)),
      ...(Number.isFinite(opts.temperature) ? { temperature: Math.min(2, Math.max(0, opts.temperature)) } : {}),
      // The chat focus, the language and the thinking effort the phone chose (short words only).
      ...(typeof opts.task === 'string' && /^[a-z]{2,20}$/.test(opts.task) ? { task: opts.task } : {}),
      ...(typeof opts.lang === 'string' && /^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/.test(opts.lang) ? { lang: opts.lang } : {}),
      ...(typeof opts.effort === 'string' && /^[a-z]{2,12}$/.test(opts.effort) ? { effort: opts.effort } : {})
    };
    const { streamId, ctrl } = begin(rec);
    let pending = '';
    let timer = null;
    const flush = () => {
      timer = null;
      if (pending) { send(rec, 'ai.delta', { streamId, text: pending }); pending = ''; }
    };
    const onToken = (piece) => {
      if (ctrl.signal.aborted || typeof piece !== 'string') return;
      pending += piece;
      // About 20 frames a second at most: smooth on the phone, cheap on the data channel.
      timer ??= setTimeout(flush, 50);
    };
    Promise.resolve()
      .then(() => o.ai.chat({ messages, signal: ctrl.signal, onToken, options }))
      .then((r) => {
        clearTimeout(timer);
        flush();
        send(rec, 'ai.done', { streamId, text: typeof r?.text === 'string' ? r.text : '', stopped: ctrl.signal.aborted });
      })
      .catch((err) => {
        clearTimeout(timer);
        flush();
        if (ctrl.signal.aborted) return send(rec, 'ai.done', { streamId, text: '', stopped: true });
        send(rec, 'ai.error', { streamId, code: typeof err?.code === 'string' ? err.code.slice(0, 40) : 'failed', message: String(err?.message || err).slice(0, 300) });
      })
      .finally(() => streams.delete(streamId));
    return { streamId };
  }

  function image(a, rec) {
    if (!o.ai?.image) throw fail('no_image', 'this computer cannot make pictures yet');
    const prompt = typeof a.prompt === 'string' ? a.prompt.trim().slice(0, 2000) : '';
    if (!prompt) throw fail('bad_request', 'prompt is required');
    const image = typeof a.image === 'string' && a.image ? a.image : null;
    if (image && !(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image) && image.length <= AI_LIMITS.imageChars)) throw fail('bad_request', 'the picture must be a PNG, JPEG or WebP data URL');
    const verdict = check(prompt, { kind: 'image', withPhoto: !!image });
    if (verdict.blocked) throw fail('policy', verdict.message);
    const { streamId, ctrl } = begin(rec);
    Promise.resolve()
      .then(() => o.ai.image(image ? { prompt, image, signal: ctrl.signal } : { prompt, signal: ctrl.signal }))
      .then((r) => {
        const bytes = r?.png || r?.bytes;
        const data = typeof r?.data === 'string' ? r.data : bytes ? Buffer.from(bytes).toString('base64') : '';
        if (!data) throw fail('failed', 'no picture came back');
        for (const [type, body] of imageFrames(streamId, typeof r?.mime === 'string' ? r.mime : 'image/png', data, a.parts === true)) {
          if (ctrl.signal.aborted || !send(rec, type, body)) break;
        }
      })
      .catch((err) => send(rec, 'ai.error', { streamId, code: ctrl.signal.aborted ? 'stopped' : (typeof err?.code === 'string' ? err.code.slice(0, 40) : 'failed'), message: String(err?.message || err).slice(0, 300) }))
      .finally(() => streams.delete(streamId));
    return { streamId };
  }

  function stop(a, rec) {
    let stopped = 0;
    for (const [id, s] of streams) {
      if (s.sessionId !== rec.id || (a.streamId && a.streamId !== id)) continue;
      s.ctrl.abort();
      streams.delete(id);
      stopped += 1;
    }
    return { stopped };
  }

  return {
    /** Runs one ai.* op for a session record ({ id, session }). */
    run(op, a, rec) {
      switch (op) {
        case 'ai.status': return status();
        case 'ai.chat': return chat(a || {}, rec);
        case 'ai.image': return image(a || {}, rec);
        case 'ai.stop': return stop(a || {}, rec);
        default: throw fail('bad_request', 'unknown command');
      }
    },
    /** A session ended: stop its answers. */
    closed(rec) { stop({}, rec); },
    get active() { return streams.size; }
  };
}
