// Human writing style for the assistant's own text: no em or en dash characters, no emoji unless the person
// turned them on, no filler openers ("Claro!", "Otima pergunta!"). Two layers: a rule for the system prompt and
// a light pass over the output that works on a whole text or on a token stream (same machine, so the streamed
// answer and the saved answer are identical).
// Safe by construction: fenced code blocks, inline code and display math are copied as they are; the ASCII
// hyphen is never touched, so ranges like 10-20, minus signs, flags and list markers stay; an en dash between
// numbers becomes a hyphen ("10\u201320" reads "10-20"). Isomorphic, no imports.

/** The system prompt rule (English, like the rest of the prompts; the model answers in the person's language). */
export function styleRule(o = {}) {
  const lines = [
    'Write like a careful human writer, not like a chatbot:',
    '- Never use the em dash or en dash characters. Use commas, periods, parentheses or colons instead. Ranges use a hyphen (10-20).',
    '- Start with the answer itself. No filler openers such as "Claro!", "Com certeza!", "Otima pergunta!", "Great question!" or "Sure!", and no closing offers like "Espero ter ajudado".',
    o.emoji ? '- Emoji are fine when they fit.' : '- No emoji unless the person asks for them.',
    '- In casual conversation write normal sentences and short paragraphs; use bullet lists only when the content really is a list or steps.'
  ];
  return lines.join('\n');
}

const DASHES = new Set(['\u2014', '\u2013', '\u2015', '\u2012']);
const ZW_JOIN = /[\u200D\uFE0F\uFE0E\u20E3]|[\u{1f3fb}-\u{1f3ff}]|[\u{e0020}-\u{e007f}]/u;
const PICTO = /\p{Extended_Pictographic}/u;
const REGIONAL = /[\u{1f1e6}-\u{1f1ff}]/u;

/** True for an emoji code point (symbols like the copyright sign, trademark and arrows used in text are kept). */
export function isEmoji(ch) {
  const cp = ch.codePointAt(0);
  if (REGIONAL.test(ch)) return true;
  return PICTO.test(ch) && cp >= 0x2300 && ch !== '\u2122';
}

// Filler openers, at the very start of an answer only, removed when more text follows.
const FILLER = new RegExp('^\\s*(?:'
  + [
    'claro(?: que sim)?', 'com certeza', 'certamente', 'perfeito', '(?:que )?(?:[oó]tima|boa|excelente) (?:pergunta|ideia|escolha)',
    'of course', 'sure(?: thing)?', 'certainly', 'absolutely', '(?:what a )?(?:great|good|excellent) (?:question|idea)',
    '[¡]?claro(?: que s[ií])?', 'por supuesto', '[¡]?(?:buena|excelente) pregunta', 'bien s[uû]r', '(?:tr[eè]s )?bonne question', 'excellente question',
    'nat[uü]rlich', 'gerne', 'gute frage', 'certo', 'ottima domanda', 'bella domanda', 'конечно', 'отличный вопрос'
  ].join('|')
  + ')\\s*[!.,]+[ \\t]*(?:(?:\\p{Extended_Pictographic}|[\\u200d\\ufe0f\\u{1f3fb}-\\u{1f3ff}])+[ \\t]*)*', 'iu');

/**
 * The streaming pass. push() takes raw tokens and calls emit with clean text as soon as it is safe; end() flushes.
 * @param {{ emoji?: boolean, filler?: boolean, emit?: (t: string) => void }} [o]
 */
export function createHumanizer(o = {}) {
  const emit = o.emit || (() => {});
  let buf = '';          // raw input not decided yet
  let out = '';          // everything emitted (the tail is read for context)
  let held = '';         // trailing spaces held back (a dash after them may remove them)
  let mode = 'text';     // text | fence | code | math
  let fence = '';        // the fence that opens the current block
  let ticks = 0;         // backticks of the current inline code
  let started = false;   // the filler opener check is done
  let lineStart = true;
  let ateEmoji = false;  // an emoji was just removed (eat one following space)
  let raw = '';
  const changes = { dashes: 0, emoji: 0, filler: 0 };

  const put = (s) => {
    if (!s) return;
    const all = held + s;
    held = '';
    out += all;
    if (out.length > 400) out = out.slice(-200);
    emit(all);
    lineStart = /\n[ \t]*$/.test(all) ? true : lineStart && /^[ \t]*$/.test(all);
  };
  const lastLine = () => {
    const t = out + held;
    const i = t.lastIndexOf('\n');
    return i >= 0 ? t.slice(i + 1) : t;
  };

  /** Decides what to do with the start of buf. Returns false when more input is needed. */
  function step(final) {
    if (!started) {
      if (o.filler === false) { started = true; return true; }
      const m = FILLER.exec(buf);
      if (m) {
        const rest = buf.slice(m[0].length);
        // Wait for a few characters after it: an emoji modifier or the second half of a pair may still come.
        if (rest.trim().length < 3 && !final) return false;
        if (rest.trim()) {
          changes.filler++;
          buf = rest.replace(/^\s+/, '');
          buf = buf.replace(/^\p{Ll}/u, (c) => c.toUpperCase());
          if (!buf && !final) return false;
        }
        started = true;
        return true;
      }
      if (!final && mayBeFiller(buf)) return false;
      started = true;
      return true;
    }
    const c = buf[0];
    if (mode === 'fence') {
      const end = buf.indexOf('\n');
      if (end < 0 && !final) {
        // A closing fence line can only be known when it is complete; plain code is copied at once.
        if (lineStart && fenceClose(buf, fence, true)) return false;
        put(buf); buf = ''; return false;
      }
      const line = end < 0 ? buf : buf.slice(0, end + 1);
      if (lineStart && fenceClose(line, fence, false)) mode = 'text';
      put(line); buf = buf.slice(line.length);
      return true;
    }
    if (mode === 'code') {
      const close = '`'.repeat(ticks);
      const i = buf.indexOf(close);
      const nl = buf.indexOf('\n\n');
      if (i < 0 && nl < 0) { if (!final) { const keep = buf.length - (buf.endsWith('`') ? ticks : 0); put(buf.slice(0, keep)); buf = buf.slice(keep); return false; } put(buf); buf = ''; mode = 'text'; return true; }
      const at = i >= 0 && (nl < 0 || i < nl) ? i + ticks : nl;
      put(buf.slice(0, at)); buf = buf.slice(at); mode = 'text';
      return true;
    }
    if (mode === 'math') {
      const i = buf.indexOf('$$');
      if (i < 0) { if (!final) { const keep = buf.length - (buf.endsWith('$') ? 1 : 0); put(buf.slice(0, keep)); buf = buf.slice(keep); return false; } put(buf); buf = ''; mode = 'text'; return true; }
      put(buf.slice(0, i + 2)); buf = buf.slice(i + 2); mode = 'text';
      return true;
    }
    // Text.
    if ((c === '`' || c === '~') && lineStart) {
      const m = /^(`{3,}|~{3,})/.exec(buf);
      if (m && (m[0].length < buf.length || final)) { mode = 'fence'; fence = m[0]; const end = buf.indexOf('\n'); if (end < 0 && !final) return false; const line = end < 0 ? buf : buf.slice(0, end + 1); put(line); buf = buf.slice(line.length); return true; }
      if (!m && /^[`~]{1,2}$/.test(buf) && !final) return false;
      if (m && !final) return false;
    }
    if (c === '`') {
      const m = /^`+/.exec(buf);
      if (m[0].length === buf.length && !final) return false;
      ticks = m[0].length; mode = 'code'; put(m[0]); buf = buf.slice(ticks);
      return true;
    }
    if (c === '$') {
      if (buf.length < 2 && !final) return false;
      if (buf[1] === '$') { mode = 'math'; put('$$'); buf = buf.slice(2); return true; }
      put('$'); buf = buf.slice(1); return true;
    }
    if (c === ' ' || c === '\t') {
      if (ateEmoji && /(^|[ \t\n(])$/.test(out + held)) { buf = buf.slice(1); return true; }
      held += c; buf = buf.slice(1); ateEmoji = false;
      return true;
    }
    if (DASHES.has(c)) return dash(final);
    // A surrogate pair split between two tokens: wait for its second half.
    if (!final && buf.length < 2 && /[\ud800-\udbff]/.test(c)) return false;
    const cp = buf.codePointAt(0);
    const ch = String.fromCodePoint(cp);
    if (!o.emoji && (isEmoji(ch) || (ateEmoji && ZW_JOIN.test(ch)) || ch === '\ufe0f' || ch === '\u20e3')) {
      changes.emoji += isEmoji(ch) ? 1 : 0;
      buf = buf.slice(ch.length);
      ateEmoji = true;
      return true;
    }
    // "glicose \u{1F331}." : no space is left before the punctuation that followed a removed emoji.
    // "Pronto! \u{1F389}" at the end of a line: the space before the removed emoji goes too.
    if (ateEmoji && /[.,!?;:)\]\n]/.test(ch)) held = '';
    ateEmoji = false;
    put(ch); buf = buf.slice(ch.length);
    return true;
  }

  /** One dash at buf[0]. */
  function dash(final) {
    // Look past the dash and any spaces after it.
    const m = /^.([ \t]*)([\s\S]?)/u.exec(buf);
    const next = m[2];
    if (!next && !final) return false;
    changes.dashes++;
    const before = (out + held).replace(/[ \t]+$/, '');
    const prev = before.slice(-1);
    const line = lastLine();
    const spaced = held.length > 0 || m[1].length > 0;
    buf = buf.slice(1 + m[1].length);
    // A range or a span between numbers: 10\u201320, 1990 \u2013 2000.
    if (/\d/.test(prev) && /\d/.test(next)) { held = ''; put(spaced ? ' - ' : '-'); return true; }
    // Dialogue or a dash at the start of a line: a hyphen marker.
    if (/^[ \t]*$/.test(line)) { put('- '); return true; }
    held = '';
    if (!next || next === '\n') { if (!/[.!?:;,]$/.test(before)) put('.'); return true; }
    if (/[,:;(\[]$/.test(before)) { put(' '); return true; }
    // "**Term** \u2014 explanation" or "- Item \u2014 explanation": a colon.
    const lead = line.replace(/[ \t]+$/, '');
    if (!lead.includes(':') && (/^\s*(?:[-*+]|\d+[.)])\s+\S/.test(lead) || /^\s*(?:\*\*|__)[^*_]+(?:\*\*|__)$/.test(lead) || /^\s*#{1,6}\s/.test(lead))) { put(': '); return true; }
    put(', ');
    return true;
  }

  function run(final) {
    while (buf.length) { if (!step(final)) break; }
    if (final && ateEmoji) held = '';
  }

  return {
    push(t) { if (!t) return; raw += t; buf += String(t); run(false); },
    end() { run(true); if (buf) { put(buf); buf = ''; } if (held) { const h = held; held = ''; out += h; emit(h); } return changes; },
    get raw() { return raw; },
    changes
  };
}

// The filler phrases as plain text, to know whether the start of an answer may still become one.
const FILLER_WORDS = ['claro que sim', 'com certeza', 'certamente', 'perfeito', 'que otima pergunta', 'que ótima pergunta', 'otima pergunta', 'ótima pergunta',
  'boa pergunta', 'excelente pergunta', 'otima ideia', 'ótima ideia', 'boa ideia', 'of course', 'sure thing', 'certainly', 'absolutely',
  'what a great question', 'great question', 'good question', 'excellent question', 'great idea', '¡claro que sí', 'claro que si', 'por supuesto',
  'buena pregunta', '¡buena pregunta', 'excelente pregunta', 'bien sûr', 'bien sur', 'très bonne question', 'bonne question', 'excellente question',
  'natürlich', 'naturlich', 'gerne', 'gute frage', 'certo', 'ottima domanda', 'bella domanda', 'конечно', 'отличный вопрос'];

function mayBeFiller(buf) {
  if (buf.length > 60 || buf.includes('\n')) return false;
  const t = buf.replace(/^\s+/, '').toLowerCase();
  return FILLER_WORDS.some((p) => p.startsWith(t) || (t.startsWith(p) && t.length <= p.length + 4));
}

function fenceClose(text, fence, partial) {
  const t = text.replace(/\n$/, '');
  const re = new RegExp(`^[ \\t]*${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`);
  if (partial) return /^[ \t]*[`~]*[ \t]*$/.test(t);
  return re.test(t);
}

/**
 * The whole text at once.
 * @param {string} text
 * @param {{ emoji?: boolean, filler?: boolean }} [o]
 * @returns {{ text: string, changes: { dashes: number, emoji: number, filler: number } }}
 */
export function humanize(text, o = {}) {
  let s = '';
  const h = createHumanizer({ ...o, emit: (t) => { s += t; } });
  h.push(String(text ?? ''));
  const changes = h.end();
  return { text: s, changes };
}

/** Shortcut: the clean text only. */
export const humanizeText = (text, o) => humanize(text, o).text;

/**
 * Wraps an onToken callback so the stream the person sees is already clean. Call end() when the turn is over.
 * @param {(t: string) => void} onToken
 * @param {{ emoji?: boolean, filler?: boolean }} [o]
 */
export function humanizeStream(onToken, o = {}) {
  let text = '';
  const make = () => createHumanizer({ ...o, emit: (t) => { text += t; try { onToken?.(t); } catch { /* the UI is optional */ } } });
  let h = make();
  return {
    push: (t) => h.push(t),
    /** Flushes and returns the clean text streamed so far. */
    end: () => { h.end(); return text; },
    get text() { return text; },
    /** A new answer starts (the old stream was thrown away by the UI). */
    reset() { text = ''; h = make(); }
  };
}
