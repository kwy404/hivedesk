// Live preview of the workspace. The page runs on the preview's own origin (src/tools/preview.js, another
// 127.0.0.1 port) so its styles, scripts and images load as they would on a real site; a running dev
// server (npm run dev) is shown instead, with a button to stop it. ui/editor/preview-source.js decides.

import { h, icon, clear, debounce } from '../dom.js';
import { register } from '../wm.js';
import * as wm from '../wm.js';
import { S, rev, ui, onEvent } from '../store.js';
import { provide } from '../menu.js';
import { t } from '../i18n.js';
import { track, stateBox } from './util.js';
import { skeleton } from '../fx.js';
import * as net from '../net.js';
import { previewSource, showAfterJob } from '../../editor/preview-source.js';

const V = window.V;
const pv = V.reactive({ path: '', device: 'desktop', auto: true, nonce: 0, origin: null, root: '', devServer: null, useDev: true });
try { const d = localStorage.getItem('hivedesk.preview.device'); if (d) pv.device = d; } catch {}

const DEVICES = ['desktop', 'tablet', 'phone'];

// The preview's origin comes with every hello; the root folder and a running dev server from preview.info
// and the dev.processes live frames.
net.on('hello', (f) => { pv.origin = f.previewOrigin || null; });
net.on('live', (f) => {
  if (f.type !== 'dev.processes') return;
  const list = Array.isArray(f.data?.processes) ? f.data.processes : [];
  const srv = list.filter((p) => p.background && p.url).pop();
  const started = srv?.url && srv.url !== pv.devServer;
  pv.devServer = srv?.url || null;
  // The crew just started a dev server: show its page, as the last step of the build.
  if (started && devMode() && showAfterJob({ devServer: srv.url, remote: net.isRemote() })) wm.open('preview');
});
const devMode = () => { try { return (window.hivedeskChat?.mode?.() || 'dev') === 'dev'; } catch { return true; } };
// A finished job in Dev mode ends on its page: the preview opens by itself when there is one to show.
onEvent((ev) => {
  if (ev.type !== 'job.done' || !devMode()) return;
  refreshInfo().then((info) => {
    if (showAfterJob({ info, devServer: pv.devServer, remote: net.isRemote() })) { pv.path = ''; pv.nonce++; wm.open('preview'); }
  });
});
async function refreshInfo() {
  try {
    const i = await net.command('preview.info', {}, { timeout: 8000 });
    if (i.origin) pv.origin = i.origin;
    pv.root = i.root || '';
    pv.devServer = i.devServer || null;
    return i;
  } catch { return null; /* an older engine: the /preview/ route */ }
}

export function previewPath(path) {
  pv.path = path === 'index.html' ? '' : path;
  pv.nonce++;
  wm.open('preview');
}

register('preview', {
  title: () => t('preview.title'),
  glyph: () => icon('preview'),
  size: [760, 560],
  min: [320, 240],
  cardH: 520,
  create(ctx) {
    const url = h('div', { class: 'url' }, icon('lock'), h('span', { class: 'ellipsis grow', translate: false }));
    const devSeg = h('div', { class: 'seg', role: 'group', ta: 'preview.deviceAria' },
      ...DEVICES.map((k) => h('button', { type: 'button', 'aria-pressed': String(pv.device === k), dataset: { k }, tx: `preview.device.${k}`, tip: `tip.preview.${k}`, on: { click: () => { pv.device = k; try { localStorage.setItem('hivedesk.preview.device', k); } catch {} } } })));
    const reload = h('button', { class: 'ibtn', type: 'button', ta: 'preview.reloadAria', tip: 'tip.preview.reload', on: { click: () => pv.nonce++ } },
      h('span', { html: '<svg class="ico" viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4.6h-4.6"/></svg>' }));
    const autoBtn = h('button', { class: 'ibtn', type: 'button', ta: 'preview.auto', tip: 'tip.preview.auto', 'aria-pressed': String(pv.auto), on: { click: () => { pv.auto = !pv.auto; autoBtn.setAttribute('aria-pressed', String(pv.auto)); } } }, icon('replay'));
    const ext = h('a', { class: 'ibtn', ta: 'preview.newTab', tip: 'tip.preview.newTab', target: '_blank', rel: 'noopener' },
      h('span', { html: '<svg class="ico" viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>' }));
    // While a dev server runs: a chip that says so, switches between it and the built files, and stops it.
    const devChip = h('button', { class: 'btn btn-xs btn-quiet', type: 'button', hidden: true, tip: 'tip.preview.devServer', on: { click: () => { pv.useDev = !pv.useDev; pv.nonce++; } } });
    const devStop = h('button', { class: 'btn btn-xs btn-quiet', type: 'button', hidden: true, tx: 'preview.dev.stop', tip: 'tip.preview.devStop', on: { click: async () => {
      try { await net.command('dev.stop', { id: (await net.command('dev.processes')).processes.filter((p) => p.background && p.url).pop()?.id }); } catch { /* already stopped */ }
      pv.devServer = null; pv.nonce++;
    } } });
    const wrap = h('div', { class: 'pv-wrap' });
    ctx.body.append(h('div', { class: 'tb' }, url, devChip, devStop, autoBtn, reload, devSeg, ext), wrap);
    refreshInfo();
    provide(wrap, () => [
      { label: t('preview.menu.reload'), icon: 'replay', action: () => pv.nonce++ },
      { label: t('preview.menu.device'), icon: 'preview', items: DEVICES.map((k) => ({ label: t(`preview.device.${k}`), checked: pv.device === k, action: () => { pv.device = k; } })) },
      { label: t('preview.auto'), checked: pv.auto, action: () => { pv.auto = !pv.auto; } },
      { label: t('preview.newTab'), icon: 'arrow', action: () => ext.click() },
    ]);

    // A new build (dist/) or a new project folder moves the root: ask again before the reload.
    const bumpLater = debounce(async () => { if (pv.auto && !ui.replay) { await refreshInfo(); pv.nonce++; } }, 900);
    const off = onEvent((ev) => { if (ev.type === 'file.changed') bumpLater(); });
    ctx.onDispose(off);

    let frame = null;
    let current = '';
    track(() => [rev.files, pv.nonce, pv.device, pv.path, ui.replay, pv.origin, pv.root, pv.devServer, pv.useDev], () => {
      const s = S();
      for (const b of devSeg.children) b.setAttribute('aria-pressed', String(b.dataset.k === pv.device));
      wrap.dataset.dev = pv.device;
      const hasIndex = !!s.files[pv.path || 'index.html'] || Object.keys(s.files).some((p) => /(^|\/)index\.html?$/i.test(p));
      const where = previewSource({ path: pv.path, root: pv.root, nonce: pv.nonce, origin: pv.origin, devServer: pv.devServer, useDevServer: pv.useDev, pageHost: location.hostname, remote: net.isRemote() });
      url.querySelector('span').textContent = where.kind === 'dev' ? where.shown : `workspace/${pv.path || (pv.root ? `${pv.root}/index.html` : 'index.html')}`;
      ext.href = where.shown;
      const hasDev = !!pv.devServer && where.kind !== 'route';
      devChip.hidden = !hasDev; devStop.hidden = !hasDev;
      if (hasDev) devChip.textContent = t(pv.useDev ? 'preview.dev.showing' : 'preview.dev.showBuild');
      ctx.setSub(ui.replay ? t('preview.sub.replay') : '');
      if (!hasIndex && where.kind !== 'dev') {
        frame = null; current = '';
        clear(wrap).append(stateBox({ icon: 'preview', title: t('preview.empty.title'), text: t('preview.empty.text') }));
        return;
      }
      if (frame) frame.title = t('preview.frameTitle');
      const key = `${where.src}#${pv.nonce}#${where.sandbox}`;
      if (frame && current === key) return;
      current = key;
      // The workspace is code written by the crew: it runs sandboxed, on another origin (another port, or an
      // opaque origin on the fallback route), so it can never call the hivedesk API with your session.
      // title names the frame for screen readers; data-no-tip keeps it out of the tooltips.
      // A new query string on every reload: the page and its styles are fetched again, never a stale copy.
      const first = !frame;
      frame = h('iframe', { title: t('preview.frameTitle'), 'data-no-tip': '', src: where.src, sandbox: where.sandbox, referrerpolicy: 'no-referrer' });
      const loading = skeleton([70, 92, 54, 80, 40], { label: t('preview.loading') });
      loading.classList.add('pv-loading');
      frame.addEventListener('load', () => loading.remove(), { once: true });
      clear(wrap).append(frame, loading);
      // The first page right after index.html appears can race the write on disk: load it once more.
      if (first) setTimeout(() => { if (frame && current === key) pv.nonce++; }, 1500);
    });
  },
});
