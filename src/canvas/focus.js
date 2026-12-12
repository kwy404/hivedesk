// What a file change means on the canvas: which part of the page it touches (selectors the bridge finds
// in the rendered page), which layers pop in, which sections get a frame, or which file card it lands
// on when it is not part of the page (a server, a config, a test). Pure, no imports beyond this folder.
import { diffOutline } from './html.js';
import { changedSelectors, scriptSelectors, addedLines } from './css.js';

/** @typedef {{ css: string, n?: number, label?: string, tag?: string, text?: string, frame?: boolean }} Target */

/**
 * The kind of a file: page (HTML), style, script, component, server, config, data, doc, test or other.
 * @param {string} p
 */
export function fileKind(p) {
  const s = String(p || '').toLowerCase();
  const base = s.split('/').pop();
  if (/(^|\/)(tests?|__tests__|spec)\//.test(s) || /\.(test|spec)\.[a-z]+$/.test(base)) return 'test';
  if (/\.html?$/.test(base)) return 'page';
  if (/\.(css|scss|sass|less)$/.test(base)) return 'style';
  if (/\.(jsx|tsx|vue|svelte|astro)$/.test(base)) return 'component';
  if (/\.(m?js|cjs|ts)$/.test(base)) {
    if (/(^|\/)(server|api|routes?|backend|db|models?|functions)\//.test(s) || /^(server|db|api|routes)\.(m?js|cjs|ts)$/.test(base)) return 'server';
    if (/(^|\/)(vite|tailwind|postcss|eslint|webpack|rollup|babel)\.config\./.test(s)) return 'config';
    return 'script';
  }
  if (base === 'package.json' || base === 'package-lock.json' || /\.(toml|ya?ml|ini|lock)$/.test(base) || base.startsWith('.') || base === 'dockerfile') return 'config';
  if (/\.(json|csv|sql|xml)$/.test(base)) return 'data';
  if (/\.(md|txt|rst)$/.test(base)) return 'doc';
  if (/\.(png|jpe?g|gif|webp|svg|ico|avif)$/.test(base)) return 'asset';
  return 'other';
}

/** Kinds shown on the page itself; the rest get a card in the files lane. */
export const PAGE_KINDS = new Set(['page', 'style', 'script', 'component', 'asset']);

/**
 * The canvas meaning of one file change.
 * @param {{ path: string, op?: string, before?: string | null, after?: string | null }} change
 * @returns {{ kind: string, zone: 'page' | 'files', targets: Target[], pops: Target[], frames: Target[], removed: Target[], global: boolean, rules?: number }}
 */
export function focusOf({ path, op, before, after }) {
  const kind = fileKind(path);
  const out = { kind, zone: PAGE_KINDS.has(kind) ? 'page' : 'files', targets: [], pops: [], frames: [], removed: [], global: false };
  if (op === 'delete' || after == null) { out.global = out.zone === 'page'; return out; }
  if (kind === 'page') {
    const d = diffOutline(before || '', after);
    out.pops = d.added.slice(0, 12);
    out.frames = d.added.filter((l) => l.frame).slice(0, 6);
    out.removed = d.removed.slice(0, 12);
    out.targets = [...d.added, ...d.changed].slice(0, 8).map((l) => ({ css: l.css, n: l.n, label: l.label }));
    if (!out.targets.length) out.global = true;
    return out;
  }
  if (kind === 'style') {
    const c = changedSelectors(before || '', after);
    out.targets = c.selectors.map((css) => ({ css }));
    out.global = c.global || !c.selectors.length;
    out.rules = c.count;
    return out;
  }
  if (kind === 'script' || kind === 'component') {
    const fresh = before == null ? String(after) : addedLines(before, after).join('\n');
    out.targets = scriptSelectors(fresh).map((css) => ({ css }));
    out.global = !out.targets.length;
    return out;
  }
  if (kind === 'asset') {
    const name = String(path).split('/').pop().replace(/["\\]/g, '');
    out.targets = [{ css: `img[src$="${name}"]` }];
    return out;
  }
  return out;
}
