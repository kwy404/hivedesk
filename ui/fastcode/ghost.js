// Ghost text in the code editor: while you type, a small coder model fills in the middle (llama.cpp /infill via
// the fastcode.fim command) and the suggestion shows in grey. Tab accepts it (Monaco's inline suggestions).
// Nothing is asked when no small coder model is installed; the request waits for a short pause in typing.
import * as net from '../js/net.js';

const PAUSE_MS = 280;
const PREFIX_CHARS = 6000;
const SUFFIX_CHARS = 2000;
const ACCEPT = 'hivedesk.fastcode.acceptFim';

let state = { available: false, checked: 0 };
let enabled = true;

/** Turns the ghost text on or off (the setting in the Fast code panel). */
export function setGhost(on) {
  enabled = !!on;
  try { localStorage.setItem('hivedesk.fastcode.ghost', enabled ? '1' : '0'); } catch { /* private mode */ }
}
export const ghostOn = () => enabled;

try { enabled = localStorage.getItem('hivedesk.fastcode.ghost') !== '0'; } catch { /* private mode */ }

async function available() {
  if (Date.now() - state.checked < 30000) return state.available;
  state.checked = Date.now();
  try { const s = await net.command('fastcode.status', {}, { timeout: 5000 }); state.available = !!s?.fim?.available; } catch { state.available = false; }
  return state.available;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The text before and after the cursor, cut to what the small model reads.
 * @param {{ getValue: () => string, getOffsetAt: (p: any) => number }} model
 */
export function around(model, position) {
  const all = model.getValue();
  const at = model.getOffsetAt(position);
  return { prefix: all.slice(Math.max(0, at - PREFIX_CHARS), at), suffix: all.slice(at, at + SUFFIX_CHARS) };
}

let registered = false;
/** Registers the provider once on the Monaco instance (called by ui/editor/monaco.js after it loads). */
export function registerGhost(monaco) {
  if (registered || !monaco?.languages?.registerInlineCompletionsProvider) return;
  registered = true;
  monaco.editor.registerCommand?.(ACCEPT, (_accessor, chars) => { net.command('fastcode.fim.accept', { chars: Number(chars) || 0 }).catch(() => {}); });
  monaco.languages.registerInlineCompletionsProvider('*', {
    async provideInlineCompletions(model, position, _context, token) {
      if (!enabled || !(await available())) return { items: [] };
      await sleep(PAUSE_MS);
      if (token?.isCancellationRequested) return { items: [] };
      const { prefix, suffix } = around(model, position);
      if (!prefix.trim()) return { items: [] };
      let r;
      try { r = await net.command('fastcode.fim', { prefix, suffix }, { timeout: 8000 }); } catch { return { items: [] }; }
      if (token?.isCancellationRequested || !r?.text) return { items: [] };
      return {
        items: [{
          insertText: r.text,
          range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
          command: { id: ACCEPT, title: '', arguments: [r.text.length] }
        }]
      };
    },
    freeInlineCompletions() {},
    disposeInlineCompletions() {}
  });
}
