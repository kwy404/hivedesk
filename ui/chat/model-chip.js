// The model chip of the composer: a small chip next to the effort chip that names the model answering
// ("Qwen 2.5 3B") and opens a short menu of the models already on this computer, plus "Manage models".
// Plain DOM, desktop only (the engine backend); the phone picks its model in its own settings.
import { h } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { ic } from './icons.js';

/** A short readable name from a model name or GGUF file name ("qwen2.5-3b-instruct-q4_k_m.gguf" to "qwen2.5 3b"). */
export function shortModelName(name) {
  let s = String(name || '').trim();
  if (!s) return '';
  s = s.replace(/^.*[\\/]/, '').replace(/\.gguf$/i, '').replace(/-0*\d+-of-\d+$/i, '');
  s = s.replace(/\s*\((?:[IQ]\d[\w_]*|F16|BF16|F32)\)\s*$/i, '');
  s = s.replace(/[-_.](?:[IQ]\d(?:_[A-Z0-9]+)*|F16|BF16|F32)$/i, '');
  s = s.replace(/[-_](?:instruct|chat|it|gguf)\b/gi, '');
  s = s.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length > 28 ? `${s.slice(0, 27)}…` : s;
}

/**
 * The installed models as menu entries: [{ id, name, on }] (catalog names, the current one marked).
 * @param {{ installed?: string[], current?: string|null, selected?: string|null }} analysis models.analyze
 * @param {{ models?: Array<{ id: string, name: string }> }} catalog models.catalog
 */
export function installedEntries(analysis, catalog) {
  const names = new Map((catalog?.models || []).map((m) => [m.id, m.name]));
  const current = analysis?.current || analysis?.selected || null;
  const seen = new Set();
  const out = [];
  for (const id of analysis?.installed || []) {
    if (seen.has(id)) continue;
    seen.add(id);
    const [modelId, quant] = String(id).split(':');
    const base = names.get(modelId) || shortModelName(modelId);
    out.push({ id, name: quant ? `${base} (${quant})` : base, on: id === current });
  }
  return out;
}

/**
 * @param {{ backend: { kind: string, status: () => Promise<any>, command?: Function }, popup: Function, close: Function,
 *   manage?: () => void, toast?: (s: string) => void }} o
 * @returns {{ el: HTMLElement|null, paint: () => Promise<void> }}
 */
export function createModelChip(o) {
  if (o.backend?.kind !== 'engine' || typeof o.backend.command !== 'function') return { el: null, paint: async () => {} };
  const label = h('span', { class: 'cx-eff-l' });
  const btn = h('button', { type: 'button', class: 'cx-eff cx-model', 'aria-haspopup': 'menu', on: { click: () => open() } }, ic('cube'), label, ic('down'));
  async function paint() {
    let name = '';
    try { const s = await o.backend.status(); name = shortModelName(s?.model); } catch { name = ''; }
    label.textContent = name || t('cx.model.chip');
    btn.title = name ? `${t('cx.model.chip')}: ${name}` : t('cx.model.chip');
    btn.setAttribute('aria-label', btn.title);
  }
  async function open() {
    const list = h('div', { class: 'cx-eff-list' }, h('div', { class: 'cx-eff-d cx-model-wait', tx: 'cx.model.loading' }));
    const box = h('div', { class: 'cx-menu cx-eff-menu cx-model-menu', role: 'menu' },
      h('div', { class: 'cx-eff-h', tx: 'cx.model.chip' }),
      list,
      h('div', { class: 'cx-eff-sep' }),
      o.manage ? h('button', { type: 'button', role: 'menuitem', class: 'cx-eff-i', on: { click: () => { o.close(); o.manage(); } } },
        h('span', { class: 'cx-eff-t' }, h('span', { tx: 'cx.model.manage' }))) : null);
    o.popup(btn, box, 'up');
    let entries = [];
    try {
      const [a, c] = await Promise.all([o.backend.command('models.analyze', {}), o.backend.command('models.catalog', {})]);
      entries = installedEntries(a, c);
    } catch { entries = []; }
    list.replaceChildren(...(entries.length ? entries.map((e) => h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(e.on), class: `cx-eff-i${e.on ? ' on' : ''}`, on: { click: () => { o.close(); choose(e); } } },
      h('span', { class: 'cx-eff-t' }, h('span', { class: 'cx-model-n', text: e.name }), e.on ? ic('check') : null))) : [h('div', { class: 'cx-eff-d', tx: 'cx.model.none' })]));
  }
  async function choose(e) {
    if (e.on) return;
    try {
      await o.backend.command('models.switch', { id: e.id });
      o.toast?.(t('cx.model.switching', { name: e.name }));
    } catch (err) { o.toast?.(err?.message || t('cx.model.failed')); }
    setTimeout(paint, 1500);
  }
  paint();
  return { el: btn, paint };
}
