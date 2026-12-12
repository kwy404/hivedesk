// Find any GGUF model on Hugging Face and download it: search (public API, no key), the quantizations of a
// repository with the memory each needs and the speed expected on this computer (src/brain/tune/plan.js) before
// anything downloads, then resumable downloads with pause, resume, cancel and SHA-256 checks. An optional
// Hugging Face token (kept on this computer) opens gated repositories. Engine side: src/brain/hf/index.js
// (commands models.hf.*, live frame models.hf.job).
import { h, clear, fmtBytes, fmtDuration } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale, fmtNumber } from '../js/i18n.js';
import { notify } from '../js/notify.js';
import { definePanel, openPanel, call, ask } from '../js/panel.js';

const SORTS = ['downloads', 'likes', 'trendingScore', 'lastModified'];
const VERDICT_TONE = { fast: 'ok', good: 'ok', slow: 'warn', too_slow: 'bad' };
const tps = (n) => fmtNumber(n, { maximumFractionDigits: 1 });
const words = (n) => fmtNumber(n > 0 ? Math.max(1, Math.round(n * 0.75)) : 0);
const params = (n) => (n ? `${fmtNumber(n / 1e9, { maximumFractionDigits: 1 })}B` : '');

function build(host, ctx, opts = {}) {
  host.classList.add('wp');
  const S = { q: opts.query || '', sort: 'downloads', results: null, repo: null, jobs: new Map(), hasToken: false, loading: false };
  const q = h('input', { class: 'wp-in wp-grow', type: 'search', value: S.q, tp: 'wiring.hf.search', 'aria-label': t('wiring.hf.search') });
  const sort = h('select', { class: 'wp-sel', 'aria-label': t('wiring.hf.sort'), on: { change: (e) => { S.sort = e.target.value; search(); } } },
    SORTS.map((s) => h('option', { value: s, text: t(`wiring.hf.sort.${s}`) })));
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });
  const jobsEl = h('div', { class: 'wp-list' });
  const body = h('div', { class: 'wp-list' });
  host.append(
    h('p', { class: 'wp-muted', tx: 'wiring.hf.intro' }),
    h('div', { class: 'wp-row' }, q, sort, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.hf.find', on: { click: () => search() } })),
    jobsEl, body, tokenBox());

  async function search() {
    S.q = q.value.trim();
    S.repo = null;
    S.loading = true;
    paint();
    const r = await call('models.hf.search', { query: S.q, sort: S.sort, limit: 30 }, { timeout: 60000 });
    S.loading = false;
    S.results = r?.results || [];
    paint();
  }

  async function openRepo(id) {
    S.loading = true;
    paint();
    const r = await call('models.hf.variants', { repo: id }, { timeout: 90000 });
    S.loading = false;
    if (r) S.repo = r;
    paint();
  }

  function paint() {
    clear(body);
    if (S.loading) { body.append(h('div', { class: 'wp-empty', role: 'status', tx: 'wiring.working' })); return; }
    if (S.repo) { paintRepo(); return; }
    if (!S.results) return;
    if (!S.results.length) { body.append(h('div', { class: 'wp-empty', tx: 'wiring.hf.none' })); return; }
    for (const m of S.results) {
      body.append(h('div', { class: 'wp-item' },
        h('div', { class: 'wp-grow' }, h('b', { translate: false, text: m.id }),
          h('span', { class: 'wp-muted', text: [params(m.params), m.activeParams && m.activeParams !== m.params ? t('wiring.hf.active', { n: params(m.activeParams) }) : '', m.license || '', t('wiring.hf.dl', { n: fmtNumber(m.downloads || 0) })].filter(Boolean).join(' · ') })),
        m.gated ? h('span', { class: 'hchip hchip-warn', tx: 'wiring.hf.gated' }) : null,
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.hf.files', on: { click: () => openRepo(m.id) } })));
    }
  }

  function paintRepo() {
    const r = S.repo;
    body.append(h('div', { class: 'wp-row' },
      h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.back', on: { click: () => { S.repo = null; paint(); } } }),
      h('h3', { class: 'wp-grow', text: r.repo })));
    if (!r.variants?.length) { body.append(h('div', { class: 'wp-empty', tx: 'wiring.hf.noFiles' })); return; }
    for (const v of r.variants) {
      const p = v.plan;
      body.append(h('div', { class: 'wp-item' },
        h('div', { class: 'wp-grow' },
          h('div', { class: 'wp-row' }, h('b', { text: v.quant || v.name }), v.recommended ? h('span', { class: 'hchip hchip-honey', tx: 'wiring.hf.best' }) : null,
            p ? h('span', { class: `hchip hchip-${VERDICT_TONE[p.verdict] || 'info'}`, text: t(`wiring.hf.verdict.${p.verdict}`, { tps: tps(p.tps) }) }) : null),
          h('span', { class: 'wp-muted', text: [fmtBytes(v.bytes), v.parts > 1 ? t('wiring.hf.parts', { n: v.parts }) : '', v.verified ? t('wiring.hf.sha') : ''].filter(Boolean).join(' · ') }),
          p ? h('span', { class: 'wp-muted', text: t('wiring.hf.needs', { ram: fmtBytes(p.ramBytes || 0), vram: fmtBytes(p.vramBytes || 0), where: t(`wiring.hf.where.${p.where}`) }) }) : null,
          // The speed on this computer: from its speed test when there is one, else an estimate (said plainly).
          p ? h('span', { class: 'wp-muted', text: p.basis === 'measured' ? t('tune.hf.measured', { words: words(p.predictedTps ?? p.tps) }) : t('tune.hf.estimated', { words: words(p.tps) }) }) : null,
          p?.warnings?.includes('hdd_stream') ? h('span', { class: 'wp-err', text: t('tune.bigger.hdd') }) : p?.streamBytes > 0 ? h('span', { class: 'wp-err', text: t('tune.bigger.stream') }) : p?.warnings?.includes('hdd_load') ? h('span', { class: 'wp-err', text: t('tune.hdd') }) : null,
          p?.verdict === 'too_slow' ? h('span', { class: 'wp-err', tx: 'wiring.hf.tooSlow' }) : null,
          v.fitsDisk === false ? h('span', { class: 'wp-err', text: t('tune.hf.noDisk', { need: fmtBytes(v.bytes), free: fmtBytes(r.freeBytes || 0) }) }) : null,
          v.complete === false ? h('span', { class: 'wp-err', tx: 'wiring.hf.incomplete' }) : null),
        h('button', { type: 'button', class: 'btn btn-xs btn-primary', disabled: v.complete === false || v.fitsDisk === false, tx: 'wiring.hf.download', on: { click: () => download(r, v) } })));
    }
  }

  async function download(r, v) {
    const yes = await ask({ title: t('wiring.hf.download'), text: t('wiring.hf.ask', { name: `${r.repo} ${v.quant || v.name}`, size: fmtBytes(v.bytes) }), yes: t('wiring.hf.download') });
    if (!yes) return;
    const j = await call('models.hf.download', { repo: r.repo, variant: v.id }, { timeout: 60000 });
    if (j?.job) { S.jobs.set(j.job.id, j.job); paintJobs(); }
  }

  function paintJobs() {
    clear(jobsEl);
    for (const j of S.jobs.values()) {
      if (j.state === 'cancelled') continue;
      const pct = j.total ? Math.round((j.received / j.total) * 100) : 0;
      const act = (type, key) => h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: key, on: { click: async () => { const r = await call(type, { id: j.id }); if (r?.job) S.jobs.set(j.id, r.job); else if (r?.cancelled) S.jobs.delete(j.id); paintJobs(); } } });
      jobsEl.append(h('div', { class: 'wp-card' },
        h('div', { class: 'wp-row' }, h('b', { class: 'wp-grow', text: `${j.repo} ${j.quant || j.name}` }), h('span', { class: 'hchip', tx: `wiring.hf.state.${j.state}` })),
        h('div', { class: 'wp-bar' }, h('i', { style: `width:${pct}%` })),
        h('div', { class: 'wp-row' },
          h('span', { class: 'wp-muted wp-grow', text: `${fmtBytes(j.received)} / ${fmtBytes(j.total)}${j.etaS ? ` · ${fmtDuration(j.etaS * 1000)}` : ''}` }),
          j.state === 'running' ? act('models.hf.pause', 'wiring.hf.pause') : null,
          ['paused', 'error'].includes(j.state) ? act('models.hf.resume', 'wiring.hf.resume') : null,
          j.state !== 'done' ? act('models.hf.cancel', 'wiring.cancel') : null),
        j.error ? h('p', { class: 'wp-err', text: j.error.message || '' }) : null,
        j.state === 'done' && j.path ? h('p', { class: 'wp-muted', text: t('wiring.hf.saved', { path: j.path }) }) : null,
        j.state === 'done' && j.path ? h('div', { class: 'wp-row' },
          h('button', { type: 'button', class: 'btn btn-xs btn-primary', text: t('tune.hf.use'), on: { click: async () => {
            const r = await call('models.useFile', { path: j.path }, { timeout: 30000 });
            if (r) notify({ title: t('tune.hf.loading'), body: `${j.repo} ${j.quant || ''}`, tone: 'info' });
          } } }),
          h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.remove', on: { click: async () => { const r = await call('models.hf.dismiss', { id: j.id }); if (r?.dismissed) { S.jobs.delete(j.id); paintJobs(); } } } })) : null));
    }
  }

  function tokenBox() {
    const inp = h('input', { class: 'wp-in wp-grow', type: 'password', autocomplete: 'off', placeholder: 'hf_...', 'aria-label': t('wiring.hf.token') });
    const state = h('span', { class: 'wp-muted' });
    const paintState = () => { state.textContent = t(S.hasToken ? 'wiring.hf.tokenSet' : 'wiring.hf.tokenNone'); };
    call('models.hf.status', {}, { quiet: true }).then((r) => { S.hasToken = !!r?.hasToken; paintState(); });
    return h('details', { class: 'wp-card' }, h('summary', { tx: 'wiring.hf.token' }), h('p', { class: 'wp-muted', tx: 'wiring.hf.tokenText' }), state,
      h('div', { class: 'wp-row' }, inp, h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.save', on: { click: async () => {
        const r = await call('models.hf.token', { token: inp.value.trim() });
        if (r) { S.hasToken = r.hasToken; inp.value = ''; paintState(); }
      } } })));
  }

  const off = net.on('live', (f) => {
    if (f.type !== 'models.hf.job' || !f.data?.job) return;
    const j = f.data.job;
    const was = S.jobs.get(j.id);
    S.jobs.set(j.id, j);
    if (j.state === 'done' && was?.state !== 'done') notify({ title: t('wiring.hf.done'), body: `${j.repo} ${j.quant || ''}`, tone: 'ok' });
    paintJobs();
  });
  const offL = onLocale(() => { paint(); paintJobs(); });
  ctx.onDispose?.(() => { off(); offL(); });
  call('models.hf.jobs', {}, { quiet: true }).then((r) => { for (const j of r?.jobs || []) S.jobs.set(j.id, j); paintJobs(); });
  if (S.q) search();
}

definePanel({ id: 'hf-models', titleKey: 'wiring.hf.title', icon: 'model', size: [820, 640], build });

/** Opens the model search. */
export const open = (query) => openPanel('hf-models', { query });

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => [{ group: t('wiring.group'), label: t('wiring.hf.title'), icon: 'model', run: () => open() }]);
  window.hivedeskHf = { open };
}
