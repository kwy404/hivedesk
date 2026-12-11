// Voice chat: hold to talk (one question by voice) and a hands free conversation (listen, answer out
// loud, listen again) with the phone's own speech recognition and text to speech. The answer is spoken
// sentence by sentence while it streams, so the reply starts as soon as the first sentence is there.

/**
 * Splits finished sentences off the front of a growing text.
 * @returns {{ sentences: string[], rest: string }}
 */
export function takeSentences(text, { final = false, min = 12 } = {}) {
  const s = String(text || '');
  const sentences = [];
  // A sentence ends at . ! ? followed by white space, at their CJK forms, or at a line break.
  const re = /[.!?](?=\s)|[\u3002\uff01\uff1f]|\n+/g;
  let from = 0;
  let cut = 0;
  let m;
  while ((m = re.exec(s)) !== null) {
    const end = m.index + m[0].length;
    const piece = speakable(s.slice(from, end));
    if (piece.length >= (/[\u3040-\u9fff\uac00-\ud7af]/.test(piece) ? 4 : min)) {
      sentences.push(piece);
      from = end;
      cut = end;
    }
  }
  let rest = s.slice(cut);
  if (final) {
    const last = speakable(rest);
    if (last) sentences.push(last);
    rest = '';
  }
  return { sentences, rest };
}

/** Markdown and code out of a sentence before it is read aloud. */
export function speakable(s) {
  return String(s || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>|]+/g, '')
    .replace(/^\s*[-+]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Speaks sentences in order as they arrive: push(piece) while the answer streams, end() when done.
 * @param {{ speak: (text: string) => Promise<void>, stop: () => Promise<void> }} tts
 */
export function createSpeaker(tts, opts = {}) {
  let buf = '';
  const queue = [];
  let playing = null;
  let stopped = false;
  let finish = null;
  const finished = new Promise((r) => { finish = r; });
  let ended = false;
  const pump = async () => {
    if (playing || stopped) return;
    const next = queue.shift();
    if (next === undefined) { if (ended) finish(); return; }
    playing = tts.speak(next, opts).catch(() => {});
    await playing;
    playing = null;
    pump();
  };
  return {
    push(piece) {
      if (stopped) return;
      buf += piece;
      const { sentences, rest } = takeSentences(buf);
      buf = rest;
      queue.push(...sentences);
      pump();
    },
    end() {
      ended = true;
      const { sentences } = takeSentences(buf, { final: true });
      buf = '';
      queue.push(...sentences);
      pump();
      return finished;
    },
    async stop() {
      stopped = true;
      queue.length = 0;
      await tts.stop();
      finish();
    },
    done: finished
  };
}

/**
 * The hands free loop. ask(text, onToken) sends a question and resolves when the answer is complete.
 * onState gets 'listening' | 'thinking' | 'speaking' | 'idle' and the text heard so far.
 * @param {{ speech: any, tts: any, ask: (text: string, onToken: Function) => Promise<any>, lang?: string, onState?: Function, onHeard?: Function }} o
 */
export function createConversation(o) {
  let on = false;
  let speaker = null;
  const state = (s, text) => o.onState?.(s, text);
  async function loop() {
    let quiet = 0;
    while (on) {
      state('listening', '');
      const heard = await o.speech.listen({ lang: o.lang, onPartial: (t) => state('listening', t) });
      if (!on) break;
      if (!heard) {
        // Two silent turns in a row end the conversation, so it does not listen forever.
        if (++quiet >= 2) break;
        continue;
      }
      quiet = 0;
      o.onHeard?.(heard);
      state('thinking', heard);
      speaker = createSpeaker(o.tts, { lang: o.lang });
      let first = true;
      try {
        await o.ask(heard, (piece) => {
          if (first) { first = false; state('speaking', heard); }
          speaker.push(piece);
        });
        await speaker.end();
      } catch {
        await speaker.stop();
      }
      speaker = null;
    }
    on = false;
    state('idle', '');
  }
  return {
    get on() { return on; },
    start() {
      if (on) return;
      on = true;
      loop();
    },
    async stop() {
      on = false;
      await o.speech.stop();
      await speaker?.stop();
      state('idle', '');
    }
  };
}
