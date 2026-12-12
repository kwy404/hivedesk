// One view, two places: on the Dev desk it is a window (ui/js/wm.js); in Chat mode, which has no desk, the same
// view opens as a large panel over the chat (ui/matrix/sheet.js). Used by the MCP servers and store, Just talk,
// Study, What I learned about you, the agent browser and the Hugging Face model search.
import { h, icon } from './dom.js';
import { openDialog } from './dialog.js';
import * as wm from './wm.js';
import { t } from './i18n.js';
import * as net from './net.js';
import { notify } from './notify.js';
import { explain } from './plain-error.js';
import { openSheet, inChat, ensureCss } from '../matrix/sheet.js';

export { inChat, ensureCss };

/**
 * An engine command; a failure shows a plain notice (unless quiet) and gives null.
 * @param {string} type
 * @param {object} [data]
 * @param {{ timeout?: number, quiet?: boolean }} [o]
 */
export async function call(type, data = {}, { timeout = 30000, quiet = false } = {}) {
  try { return await net.command(type, data, { timeout }); } catch (err) {
    if (!quiet) notify({ title: t('wiring.failed'), body: explain(err, t).text, tone: 'bad', sound: 'error' });
    return null;
  }
}

const defs = new Map();
const pending = new Map();

/**
 * Registers a view once.
 * @param {{ id: string, titleKey: string, icon?: string, size?: [number, number], min?: [number, number], css?: string,
 *   build: (host: HTMLElement, ctx: { setSub: (s: string) => void, onDispose: (fn: Function) => void, close?: () => void }, opts: object) => void }} def
 */
export function definePanel(def) {
  if (defs.has(def.id)) return;
  defs.set(def.id, def);
  wm.register(def.id, {
    title: () => t(def.titleKey), glyph: () => icon(def.icon || 'sparkle'), icon: def.icon || 'sparkle',
    size: def.size || [760, 560], min: def.min || [320, 320], cardH: (def.size || [0, 560])[1],
    create: (ctx) => {
      const o = pending.get(def.id) || {};
      pending.delete(def.id);
      if (def.css) ensureCss(def.css);
      ensureCss('/css/panels.css');
      def.build(ctx.body, ctx, o);
    }
  });
}

/** Opens a registered view where the person is: a window on the desk, a panel over the chat. */
export function openPanel(id, opts = {}) {
  const def = defs.get(id);
  if (!def) return null;
  if (inChat()) {
    if (def.css) ensureCss(def.css);
    ensureCss('/css/panels.css');
    return openSheet({ id, titleKey: def.titleKey, build: (host, ctx) => def.build(host, ctx, opts) });
  }
  pending.set(id, opts);
  const w = wm.open(id);
  // an open window keeps its own state (the caller hands it the request); a request left here would reopen the
  // old file the next time the window is made from the dock
  pending.delete(id);
  return w;
}

/**
 * A yes or no question before something that cannot be undone. Resolves true on yes.
 * @param {{ title: string, text: string, yes: string }} o already translated
 */
export function ask(o) {
  return new Promise((resolve) => {
    let done = false;
    const end = (v) => { if (done) return; done = true; resolve(v); dlg.close(); };
    const body = h('div', { class: 'wp' },
      h('p', { text: o.text }),
      h('div', { class: 'wp-row', style: 'justify-content:flex-end' },
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: t('wiring.cancel'), on: { click: () => end(false) } }),
        h('button', { type: 'button', class: 'btn btn-sm btn-primary', 'data-autofocus': '', text: o.yes, on: { click: () => end(true) } })));
    const dlg = openDialog({ title: o.title, body, onClose: () => { if (!done) { done = true; resolve(false); } } });
  });
}

/** Saves text as a file the person downloads. */
export function saveText(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
