// Reasoning traces in a streamed answer. Some models write their thinking inline, between <think> and
// </think> (Ollama, LM Studio and other OpenAI compatible servers pass it through as text). The splitter
// separates that part from the answer while it streams, holding back only a possible half tag.
// Isomorphic, no imports: the engine (src/chat) and the chat window share it.

const OPEN = ['<think>', '<thinking>', '<reasoning>'];
const CLOSE = { '<think>': '</think>', '<thinking>': '</thinking>', '<reasoning>': '</reasoning>' };

/** True when `s` is the start of one of `tags` (so more text may complete it). */
function partialOf(s, tags) {
  return tags.some((t) => t.startsWith(s) && s.length < t.length);
}

/** The length of the longest end of `s` that may be the start of `tag`. */
function tailOverlap(s, tag) {
  for (let n = Math.min(tag.length - 1, s.length); n > 0; n--) if (tag.startsWith(s.slice(-n))) return n;
  return 0;
}

/**
 * A streaming splitter: push(chunk) returns the new thought text and the new answer text.
 * @returns {{ push(chunk: string): { thought: string, text: string }, end(): { thought: string, text: string }, readonly state: 'start'|'think'|'text' }}
 */
export function createThinkSplitter() {
  let state = 'start';
  let buf = '';
  let close = '</think>';
  function run(final) {
    let thought = '';
    let text = '';
    for (;;) {
      if (state === 'start') {
        const lead = buf.replace(/^\s+/, '');
        if (!lead) { if (final) buf = ''; break; }
        const open = OPEN.find((t) => lead.startsWith(t));
        if (open) { state = 'think'; close = CLOSE[open]; buf = lead.slice(open.length); continue; }
        if (!final && partialOf(lead, OPEN)) break;
        state = 'text';
        continue;
      }
      if (state === 'think') {
        const i = buf.indexOf(close);
        if (i >= 0) {
          thought += buf.slice(0, i);
          buf = buf.slice(i + close.length).replace(/^\s+/, '');
          state = 'text';
          continue;
        }
        const keep = final ? 0 : tailOverlap(buf, close);
        thought += buf.slice(0, buf.length - keep);
        buf = buf.slice(buf.length - keep);
        break;
      }
      text += buf;
      buf = '';
      break;
    }
    return { thought, text };
  }
  return {
    push(chunk) { buf += String(chunk || ''); return run(false); },
    end() { return run(true); },
    get state() { return state; }
  };
}

/**
 * Splits a whole answer into its reasoning and the answer itself.
 * @param {string} full
 * @returns {{ thought: string, text: string }}
 */
export function splitThinking(full) {
  const s = createThinkSplitter();
  const a = s.push(full);
  const b = s.end();
  return { thought: (a.thought + b.thought).trim(), text: a.text + b.text };
}

