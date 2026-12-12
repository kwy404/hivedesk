// The speed of this computer: Settings shows what the speed test measured ("This computer writes about N words
// per second with the model X"), runs it ("Testar velocidade") with its progress and Cancel, warns when the model
// sits on a hard disk, and the Models window lists the bigger models (MoE, IQ2/IQ3/IQ4) this computer can still
// run with a speed predicted from that measurement. Engine side: src/brain/tune/service.js (models.tune.*) and
// BrainManager.biggerModels (models.analyze .bigger, .calibration).
import { h, icon, clear, fmtBytes } from '/js/dom.js';
import * as net from '/js/net.js';
import { notify } from '/js/notify.js';
import { t, fmtNumber, fmtDate, L } from '/js/i18n.js';

const V = window.V;
export const sp = V.reactive({ v: 0, status: null, error: null, starting: false });
const words = (tps) => (tps > 0 ? Math.max(1, Math.round(tps * 0.75)) : 0);
const VERDICT_TONE = { fast: 'ok', good: 'ok', slow: 'warn', too_slow: 'bad' };

export async function refresh() {
  try { sp.status = V.markRaw(await net.command('models.tune.status', {}, { timeout: 30_000 })); sp.error = null; } catch (err) { sp.status = null; sp.error = err.code === 'conflict' ? null : String(err.message || err); }
  sp.v++;
  return sp.status;
}

export async function runTest() {
  sp.starting = true;
  sp.error = null;
  sp.v++;
  try {
    await net.command('models.tune.run', {}, { timeout: 30_000 });
  } catch (err) { sp.error = String(err.message || err); }
  sp.starting = false;
  await refresh();
}

const cancelTest = () => net.command('models.tune.cancel', {}, { timeout: 10_000 }).catch(() => {});
const forget = async () => { await net.command('models.tune.forget', {}, { timeout: 10_000 }).catch(() => {}); refresh(); };

net.on('live', (f) => {
  if (!f?.type?.startsWith?.('models.tune.')) return;
  const s = sp.status || {};
  if (f.type === 'models.tune.progress') {
    sp.status = V.markRaw({ ...s, running: true, model: f.data.model || s.model, budgetMs: f.data.budgetMs || s.budgetMs, progress: f.data });
    sp.v++;
  } else if (f.type === 'models.tune.done') {
    const r = f.data.result || {};
    notify({ title: t('tune.done'), body: t('tune.result', { words: fmtNumber(r.words || words(r.tps)), model: r.model || r.name || '' }), tone: 'ok', icon: 'gpu' });
    refresh();
  } else if (f.type === 'models.tune.failed') {
    sp.error = f.data.code === 'cancelled' ? t('tune.cancelled') : t('tune.failed', { error: f.data.message || f.data.code });
    refresh();
  }
});

function progressLine(st) {
  const p = st.progress || {};
  const pct = st.budgetMs ? Math.min(100, Math.round(((p.elapsedMs || 0) / st.budgetMs) * 100)) : 0;
  const label = p.phase === 'restore' ? t('tune.restoring') : p.phase === 'start' || !p.n ? t('tune.starting') : t('tune.running', { i: fmtNumber(Math.max(1, p.i || 1)), n: fmtNumber(p.n) });
  return h('div', { class: 'sp-run', role: 'status', 'aria-live': 'polite' },
    h('div', { class: 'row small' }, h('span', { class: 'spin' }), h('span', { class: 'grow', text: label }),
      h('button', { type: 'button', class: 'btn btn-xs btn-quiet', text: t('tune.cancel'), on: { click: cancelTest } })),
    h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': label }, h('i', { style: `width:${pct}%` })),
    h('div', { class: 'small muted', text: t('tune.chatWaits') }));
}

/** The Settings section. */
export function speedSection() {
  const sec = h('section', { class: 'set-sec sp-sec', 'aria-labelledby': 'set-speed' });
  const render = () => {
    const st = sp.status;
    const prof = st?.profile;
    const kids = [h('h3', { id: 'set-speed', text: t('tune.title') })];
    if (!st?.model && !st?.running) kids.push(h('p', { class: 'small muted', text: sp.error || t('tune.noModel') }));
    else {
      if (prof && prof.tps > 0) {
        kids.push(h('div', { class: 'set-row' }, icon('gpu'),
          h('div', { class: 'grow' }, h('b', { text: t('tune.result', { words: fmtNumber(prof.words || words(prof.tps)), model: st.model }) }),
            h('span', { text: t('tune.measuredAt', { date: prof.at ? fmtDate(prof.at) : '', before: fmtNumber(words(prof.baseTps || prof.tps)) }) })),
          prof.verdict ? h('span', { class: `hchip hchip-${VERDICT_TONE[prof.verdict] || 'info'}`, text: t(`tune.verdict.${prof.verdict}`) }) : null));
        if (prof.gain && prof.gain >= 1.1) kids.push(h('p', { class: 'small muted', text: t('tune.gain', { x: fmtNumber(prof.gain, { maximumFractionDigits: 1 }) }) }));
      } else if (!st.running) kids.push(h('p', { class: 'small muted', text: t('tune.none') }));
      if (st.hdd) kids.push(h('div', { class: 'honest warn' }, icon('folder'), h('div', { text: t('tune.hdd') })));
      if (st.running) kids.push(progressLine(st));
      else {
        if (sp.error) kids.push(h('p', { class: 'small', style: 'color:var(--warn)', text: sp.error }));
        kids.push(h('div', { class: 'row sp-btns' },
          h('button', { type: 'button', class: 'btn btn-sm btn-primary', disabled: sp.starting, on: { click: runTest } }, icon('gpu', 'ico-sm'), prof ? t('tune.again') : t('tune.run')),
          prof ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: forget } }, t('tune.forget')) : null));
      }
    }
    clear(sec).append(...kids.filter(Boolean));
  };
  render();
  V.effect(() => { void sp.v; void L.v; render(); });
  refresh();
  return sec;
}

(globalThis.hivedeskSettingsSections ||= []).push(() => speedSection());

/**
 * The bigger models block of the Models window (catalog tab).
 * @param {any} a models.analyze result
 * @param {(id: string) => void} onGet opens the consent card of a model
 * @param {(id: string) => void} onUse switches to an installed model
 */
export function biggerBox(a, onGet, onUse) {
  const rows = a?.bigger || [];
  const cal = a?.calibration;
  const box = h('section', { class: 'sp-big', 'aria-labelledby': 'sp-big-t' },
    h('h3', { id: 'sp-big-t', class: 'sp-big-t' }, icon('sparkle', 'ico-sm'), t('tune.bigger.title')),
    h('p', { class: 'small muted', text: cal ? t('tune.bigger.desc') : t('tune.bigger.descEst') }));
  if (!rows.length) { box.append(h('p', { class: 'small muted', text: t('tune.bigger.none') })); return box; }
  const list = h('ul', { class: 'sp-big-l', role: 'list' });
  for (const r of rows) {
    const facts = [r.moe && r.activeParams && r.params ? t('tune.bigger.moe', { active: fmtNumber(r.activeParams), params: fmtNumber(Math.round(r.params)) }) : null,
      r.lowBit ? t('tune.bigger.lowbit', { quant: r.quant }) : null, fmtBytes(r.bytes)].filter(Boolean).join(' · ');
    const warn = (r.warnings || []).includes('hdd_stream') ? t('tune.bigger.hdd') : r.streamBytes > 0 ? t('tune.bigger.stream') : null;
    list.append(h('li', { class: 'sp-big-i' },
      h('div', { class: 'grow' },
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, h('b', { translate: false, text: r.name }),
          h('span', { class: `hchip hchip-${VERDICT_TONE[r.verdict] || 'info'}`, text: t('tune.bigger.speed', { words: fmtNumber(words(r.tps)) }) }),
          h('span', { class: 'tiny muted', text: r.basis === 'measured' ? t('tune.bigger.measured') : t('tune.bigger.estimated') })),
        h('div', { class: 'small muted', text: facts }),
        warn ? h('div', { class: 'small', style: 'color:var(--warn)', text: warn }) : null),
      r.installed
        ? h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => onUse?.(r.id) } }, t('tune.bigger.use'))
        : h('button', { type: 'button', class: 'btn btn-xs btn-primary', on: { click: () => onGet?.(r.id) } }, icon('download', 'ico-sm'), t('tune.bigger.get', { size: fmtBytes(r.bytes) }))));
  }
  box.append(list, h('p', { class: 'tiny muted', text: t('tune.bigger.limit') }));
  return box;
}
