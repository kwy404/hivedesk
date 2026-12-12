// Providers: connect cloud models (paste a key, test it, pick a model), choose a brain per worker,
// and see the tokens used per brain in this session. Keys never come back to the browser.

import { h, icon, clear } from '../dom.js';
import { register } from '../wm.js';
import { S, ui, onEvent } from '../store.js';
import { command } from '../net.js';
import { notify } from '../notify.js';
import { track, btn } from './util.js';
import { t } from '../i18n.js';

const V = window.V;
const box = V.reactive({ v: 0 });
let usageTimer = null;
onEvent((ev) => {
  if (ev.type === 'providers.changed' || ev.type === 'settings.changed') box.v++;
  if (ev.type === 'turn.ended' && !usageTimer) usageTimer = setTimeout(() => { usageTimer = null; box.v++; }, 1500);
});

async function send(type, data, fail) {
  try { return await command(type, data, { timeout: 60000 }); } catch (err) { notify({ title: fail, body: err.message, tone: 'bad', sound: 'error' }); return null; }
}

function card(id, p, refresh) {
  const key = h('input', { class: 'field-in', type: 'password', autocomplete: 'off', placeholder: p.configured ? t('prov.keySaved') : p.keyHint || t('prov.key'), 'aria-label': t('prov.keyLabel', { name: p.label }) });
  const base = id === 'compatible' ? h('input', { class: 'field-in', placeholder: t('prov.baseUrl.placeholder'), value: p.baseUrl || '', 'aria-label': t('prov.baseUrl') }) : null;
  const model = h('select', { class: 'field-in', 'aria-label': t('prov.modelLabel', { name: p.label }) }, h('option', { value: p.model || '', text: p.model || t('prov.model') }));
  const status = h('span', { class: 'small muted grow', text: p.configured ? t('prov.configured') : t('prov.notConfigured') });
  const loadModels = async () => {
    const r = await send('provider.models', { provider: id }, t('prov.err.models'));
    if (!r) return;
    clear(model);
    for (const m of r.models) model.append(h('option', { value: m, text: m, selected: m === p.model }));
  };
  const save = async () => {
    const r = await send('provider.setKey', { provider: id, key: key.value || undefined, model: model.value || undefined, ...(base ? { baseUrl: base.value } : {}) }, t('prov.err.save'));
    if (r) { key.value = ''; notify({ title: t('prov.saved', { name: p.label }), tone: 'ok', timeout: 1600 }); refresh(); }
  };
  const test = async () => {
    status.textContent = t('prov.testing');
    const r = await send('provider.test', { provider: id, model: model.value || undefined }, t('prov.testFailed'));
    status.textContent = r ? (r.ok ? t('prov.testOk', { model: r.model, ms: r.ms }) : t('prov.testError', { error: r.error })) : t('prov.testFailed');
    status.className = `small grow ${r?.ok ? 'ok' : 'bad'}`;
  };
  const el = h('article', { class: 'appr prov' },
    h('div', { class: 'appr-h' }, h('div', { class: 'grow' }, h('div', { class: 'appr-t', text: id === 'compatible' ? t('settings.choice.fallback.openai') : p.label }), h('div', { class: 'small muted', text: id === 'compatible' ? t('prov.compatible') : '' }))),
    h('div', { class: 'prov-body' }, key, base, h('div', { class: 'row' }, model, btn(t('prov.models'), loadModels, 'btn btn-xs btn-quiet'))),
    h('div', { class: 'appr-a' }, status,
      p.configured ? btn(t('prov.removeKey'), async () => { if (await send('provider.removeKey', { provider: id }, t('prov.err.remove'))) refresh(); }, 'btn btn-xs btn-bad') : null,
      btn(t('prov.test'), test, 'btn btn-xs btn-quiet'),
      btn(t('prov.save'), save, 'btn btn-xs btn-ok')));
  if (ui.replay) for (const b of el.querySelectorAll('button, input, select')) b.disabled = true;
  return el;
}

register('providers', {
  title: () => t('prov.title'),
  glyph: () => icon('key'),
  size: [600, 640],
  min: [320, 280],
  cardH: 560,
  create(ctx) {
    const pane = h('div', { class: 'pane pane-pad' });
    ctx.body.append(pane);
    const refresh = () => box.v++;
    track(() => [box.v, ui.replay], async () => {
      const [list, state] = await Promise.all([command('provider.list', {}).catch((err) => ({ error: err })), fetch('/api/state').then((r) => r.json()).catch(() => null)]);
      clear(pane);
      pane.append(h('p', { class: 'small prov-note', text: t('prov.note') }));
      if (list.error) {
        pane.append(h('p', { class: 'small muted', text: list.error.code === 'conflict' ? t('prov.conflict') : t('prov.err.load', { error: list.error.message }) }));
        return;
      }
      const providers = list.providers;
      for (const [id, p] of Object.entries(providers)) pane.append(card(id, p, refresh));
      // Per worker brain.
      const wb = S().settings.workerBrains || {};
      const choices = [['default', t('prov.sameAsMain')], ...Object.entries(providers).filter(([, p]) => p.configured).map(([id, p]) => [id, `${p.label}: ${p.model}`])];
      pane.append(h('h4', { text: t('prov.perWorker') }), h('p', { class: 'tiny muted', text: t('prov.perWorkerHelp') }));
      const table = h('div', { class: 'prov-workers' });
      for (const w of S().crew) {
        const sel = h('select', { class: 'field-in', 'aria-label': t('prov.brainFor', { name: w.name }), disabled: !!ui.replay, on: { change: async (e) => { const r = await send('settings.set', { workerBrains: { ...wb, [w.id]: e.target.value } }, t('prov.err.brain')); if (r?.problems?.length) notify({ title: t('prov.notApplied'), body: r.problems.join('. '), tone: 'warn' }); } } },
          ...choices.map(([v, label]) => h('option', { value: v, text: label, selected: (wb[w.id] || 'default') === v })));
        table.append(h('span', { class: 'small', text: w.name }), sel);
      }
      pane.append(table);
      // Usage this session.
      const usage = state?.usage || {};
      pane.append(h('h4', { text: t('prov.usage') }));
      const rows = Object.entries(usage);
      pane.append(rows.length ? h('ul', { class: 'rep-list' }, ...rows.map(([brain, u]) => h('li', { class: 'small', text: t('prov.usageLine', { brain, prompt: u.prompt, completion: u.completion, turns: u.turns }) }))) : h('p', { class: 'small muted', text: t('prov.noTurns') }));
    });
  },
});

document.head.append(h('style', { text: `
.prov-note { padding: 10px; border: 1px solid var(--line-2); border-radius: 6px; background: var(--panel-2); box-shadow: inset 2px 0 0 var(--info); }
.prov-body { display: grid; gap: 8px; padding: 0 12px 10px; }
.prov-workers { display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; align-items: center; }
.prov .ok { color: var(--ok); } .prov .bad { color: var(--bad); }
` }));
