// The logic of talk mode in the window, without the DOM: one spoken turn goes to the engine (talk.reply), each
// sentence that streams back is spoken at once with its prosody, an order for the computer goes to computer
// control (live.say mode 'do') whose narration and spoken yes or no questions run through the same voice, and
// barge in stops both the voice and the engine turn. Dependencies are injected (unit tested with fakes).

const END_WORDS = {
  en: ['bye', 'goodbye', 'that is all', 'thats all', 'stop talking', 'see you'],
  'pt-BR': ['tchau', 'ate mais', 'ate logo', 'era isso', 'pode parar', 'encerrar', 'encerra'],
  es: ['adios', 'chao', 'hasta luego', 'eso es todo'],
  fr: ['au revoir', 'salut', 'cest tout', 'c est tout'],
  de: ['tschuss', 'tschuess', 'auf wiedersehen', 'das wars', 'das war s'],
  it: ['ciao ciao', 'arrivederci', 'e tutto'],
  ru: ['пока', 'до свидания', 'это все', 'это всё'],
  ja: ['さようなら', 'またね', 'バイバイ', 'じゃあね'],
  ko: ['안녕히', '잘가', '그만'],
  'zh-CN': ['再见', '拜拜', '就这样']
};

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[.,!?;:'"’]/g, ' ').replace(/\s+/g, ' ').trim();

/** True when a short sentence ends the conversation ("tchau", "that is all"). */
export function isGoodbye(text, lang = 'en') {
  const f = fold(text);
  if (!f || f.split(' ').length > 5) return false;
  const list = [...(END_WORDS[lang] || []), ...END_WORDS.en];
  return list.some((w) => f === w || f.startsWith(`${w} `) || f.endsWith(` ${w}`));
}

/**
 * @param {{
 *   command: (name: string, data?: object) => Promise<any>,
 *   on: (type: string, fn: (data: any) => void) => (() => void),
 *   speaker: { say: (text: string) => Promise<void>, stop: () => void, busy: boolean },
 *   lang: () => string, style: () => string, rate?: () => number, convId?: string,
 *   prosody?: Map<string, object>,
 *   onCaption?: (c: { who: 'user' | 'assistant', text: string, replyId?: string, final?: boolean }) => void,
 *   onError?: (code: string, err?: any) => void,
 *   onEnd?: () => void,
 *   say?: (key: string) => string,
 * }} o
 */
export function createTalkController(o) {
  const prosody = o.prosody || new Map();
  let seq = 0;
  let current = null;       // the replyId being answered
  let confirmWait = false;  // computer control waits for a spoken yes or no
  const said = new Map();   // replyId -> text so far
  const offs = [];
  const sub = (type, fn) => { const off = o.on(type, fn); if (typeof off === 'function') offs.push(off); };

  sub('talk.sentence', (d) => {
    if (!d || d.replyId !== current) return;
    const text = String(d.say || d.text || '').trim();
    if (!text) return;
    if (d.prosody) prosody.set(text, d.prosody);
    const shown = `${said.get(d.replyId) || ''} ${d.text || ''}`.trim();
    said.set(d.replyId, shown);
    o.onCaption?.({ who: 'assistant', text: shown, replyId: d.replyId });
    o.speaker.say(text);
  });

  // computer control narrates through the same voice, and asks its yes or no questions out loud
  sub('live.say', (d) => {
    if (!d?.text) return;
    o.onCaption?.({ who: 'assistant', text: String(d.text) });
    Promise.resolve(o.speaker.say(String(d.text))).finally(() => { o.command('live.spoken', { id: d.id }).catch(() => {}); });
  });
  sub('live.listen', () => { confirmWait = true; });
  sub('live.hush', () => o.speaker.stop());

  const speakLine = (key, fallback) => {
    const line = (o.say && o.say(key)) || fallback || '';
    if (line) { o.onCaption?.({ who: 'assistant', text: line, final: true }); o.speaker.say(line); }
  };

  /** One thing the user said (spoken or typed). Resolves when the engine is done with it. */
  async function turn(text) {
    const said0 = String(text || '').trim();
    if (!said0) return null;
    o.onCaption?.({ who: 'user', text: said0, final: true });
    const lang = o.lang();
    if (confirmWait) {
      confirmWait = false;
      return o.command('live.say', { text: said0, lang });
    }
    if (isGoodbye(said0, lang)) { o.onEnd?.(); return { kind: 'end' }; }
    const replyId = `tk${Date.now().toString(36)}${++seq}`;
    current = replyId;
    said.set(replyId, '');
    let r;
    try {
      r = await o.command('talk.reply', { text: said0, lang, style: o.style(), convId: o.convId || 'default', replyId, rate: o.rate?.() || 1 });
    } catch (err) {
      if (current === replyId) o.onError?.(err?.code === 'timeout' ? 'timeout' : 'failed', err);
      return null;
    } finally {
      said.delete(replyId);
    }
    if (current !== replyId) return r;
    current = null;
    if (r?.kind === 'answer') o.onCaption?.({ who: 'assistant', text: r.text, replyId, final: true });
    else if (r?.kind === 'control') {
      // "abre o Chrome e pesquisa...": computer control does it and narrates; the yes or no comes back here
      await o.command('live.say', { text: said0, lang, mode: 'do' }).catch((err) => o.onError?.('control', err));
    } else if (r?.kind === 'refused') speakLine(`policy.refusal.${r.rule}`, r.message);
    else if (r?.kind === 'noModel') { o.onError?.('noModel'); speakLine('talk.noModel'); }
    return r;
  }

  /** Barge in or the end: the voice stops and the engine stops writing. */
  function cancel() {
    o.speaker.stop();
    const id = current;
    current = null;
    if (id) o.command('talk.cancel', { replyId: id }).catch(() => {});
  }

  return {
    turn,
    cancel,
    get replying() { return !!current; },
    get confirming() { return confirmWait; },
    dispose() { cancel(); for (const off of offs.splice(0)) { try { off(); } catch { /* gone */ } } }
  };
}
