// The one time setup of screen vision: the size first, then the download after a yes, with progress.
import { h } from '../js/dom.js';
import { on } from '../js/net.js';
import { t, fmtBytes } from '../js/i18n.js';
import { installVision, visionStatus, reasonOf } from './client.js';

/**
 * Resolves true when the vision model is ready, false when the person said not now. Renders into `host`.
 * @param {HTMLElement} host
 * @returns {Promise<boolean>}
 */
export async function ensureReady(host) {
  let s;
  try { s = await visionStatus({ fresh: true }); } catch (err) {
    host.replaceChildren(h('p', { class: 'sc-err', text: reasonOf(err) }));
    return false;
  }
  if (s.ready) return true;
  return new Promise((resolve) => {
    const bar = h('i', { style: { width: '0%' } });
    const progress = h('div', { class: 'sc-progress', hidden: true }, h('div', { class: 'sc-bar' }, bar), h('p', { class: 'sc-muted sc-progress-t' }));
    const err = h('p', { class: 'sc-err', hidden: true });
    const go = h('button', { type: 'button', class: 'btn btn-primary', tx: 'screen.setup.download', txArgs: { size: fmtBytes(s.download.bytes) } });
    const later = h('button', { type: 'button', class: 'btn btn-quiet', tx: 'screen.setup.later' });
    const card = h('div', { class: 'sc-setup' },
      h('h3', { class: 'sc-h', tx: 'screen.setup.title' }),
      h('p', { tx: 'screen.setup.lead', txArgs: { size: fmtBytes(s.download.bytes) } }),
      h('p', { class: 'sc-muted', tx: 'screen.setup.model', txArgs: { name: s.model.name, license: s.model.license?.name || s.model.license?.id || '' } }),
      s.slow ? h('p', { class: 'sc-note', tx: 'screen.setup.slow' }) : null,
      h('p', { class: 'sc-muted', tx: 'screen.privacy' }),
      progress, err,
      h('div', { class: 'sc-actions' }, later, go));
    host.replaceChildren(card);
    let off = null;
    const done = (v) => { off?.(); resolve(v); };
    later.addEventListener('click', () => done(false));
    go.addEventListener('click', async () => {
      go.disabled = true;
      err.hidden = true;
      progress.hidden = false;
      off?.();
      off = on('live', (f) => {
        if (f.type !== 'vision.download') return;
        const d = f.data || {};
        if (d.error) { err.textContent = t('screen.setup.failed', { reason: d.hint || d.error }); err.hidden = false; go.disabled = false; return; }
        const pct = d.total ? Math.min(100, (d.received / d.total) * 100) : 0;
        bar.style.width = `${pct.toFixed(1)}%`;
        progress.querySelector('.sc-progress-t').textContent = t('screen.setup.progress', { done: fmtBytes(d.received || 0), total: fmtBytes(d.total || 0) });
        if (d.done) done(true);
      });
      try { await installVision(); } catch (e) { err.textContent = t('screen.setup.failed', { reason: reasonOf(e) }); err.hidden = false; go.disabled = false; }
    });
  });
}
