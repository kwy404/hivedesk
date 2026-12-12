// The picture gallery: every picture made on this computer, newest first, with open in the editor, save and
// delete. Pictures live in <home>/images on this computer only.
import { h } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { openDialog } from '../js/dialog.js';
import { ii } from './icons.js';
import { cmd, imageUrl } from './api.js';

const PAGE = 60;

/** Opens the gallery dialog. `onPick(rec)` (optional) is called instead of opening the editor. */
export function openGallery({ onPick } = {}) {
  const grid = h('div', { class: 'ig-grid', role: 'list' });
  const more = h('button', { type: 'button', class: 'btn btn-quiet', tx: 'im.gal.more', hidden: true });
  const count = h('span', { class: 'im-muted im-small' });
  const openFile = h('button', { type: 'button', class: 'im-btn im-btn-t' }, ii('open'), h('span', { tx: 'im.gal.openFile' }));
  const newPic = h('button', { type: 'button', class: 'im-btn im-btn-t' }, ii('spark'), h('span', { tx: 'im.gal.new' }));
  const body = h('div', { class: 'ig' }, h('div', { class: 'im-row' }, count, h('span', { class: 'im-grow' }), openFile, newPic), grid, h('div', { class: 'im-row im-end' }, more));
  const dlg = openDialog({ titleKey: 'im.gal.title', body, wide: true });
  let offset = 0;
  let total = 0;

  const item = (rec) => {
    const img = h('img', { src: imageUrl(rec.id), alt: rec.prompt || t('im.gal.untitled'), loading: 'lazy', title: rec.prompt || '' });
    const open = () => { dlg.close(); if (onPick) onPick(rec); else import('./editor.js').then((m) => m.openEditor({ imageId: rec.id, prompt: rec.prompt, fromPhoto: !!rec.fromPhoto })); };
    img.addEventListener('click', open);
    const del = h('button', { type: 'button', class: 'im-btn', title: t('im.gal.delete'), ta: 'im.gal.delete' }, ii('trash'));
    const fig = h('figure', { class: 'ig-item', role: 'listitem' }, img, h('div', { class: 'im-actions' },
      h('button', { type: 'button', class: 'im-btn', title: t('im.edit'), ta: 'im.edit', on: { click: open } }, ii('brush')),
      h('a', { class: 'im-btn', href: imageUrl(rec.id, true), download: `${rec.id}.png`, title: t('im.save'), 'aria-label': t('im.save') }, ii('download')),
      h('span', { class: 'im-grow' }), del));
    del.addEventListener('click', async () => {
      if (!del.classList.contains('on')) { del.classList.add('on'); del.title = t('im.gal.confirmDelete'); del.setAttribute('aria-label', t('im.gal.confirmDelete')); setTimeout(() => del.classList.remove('on'), 3000); return; }
      try { await cmd('image.remove', { id: rec.id }); fig.remove(); total = Math.max(0, total - 1); paintCount(); } catch { /* stays */ }
    });
    return fig;
  };
  const paintCount = () => {
    count.textContent = t('im.gal.count', { n: total });
    if (!grid.children.length) grid.replaceChildren(h('div', { class: 'ig-empty', tx: 'im.gal.empty' }));
  };
  const load = async () => {
    more.disabled = true;
    try {
      const r = await cmd('image.list', { limit: PAGE, offset });
      total = r.total || 0;
      if (offset === 0) grid.replaceChildren();
      grid.append(...(r.items || []).map(item));
      offset += (r.items || []).length;
      more.hidden = offset >= total;
    } catch {
      grid.replaceChildren(h('div', { class: 'ig-empty', tx: 'im.gal.failed' }));
    }
    more.disabled = false;
    paintCount();
  };
  more.addEventListener('click', load);
  openFile.addEventListener('click', () => { dlg.close(); import('./editor.js').then((m) => m.openEditor({ pickFile: true })); });
  newPic.addEventListener('click', () => {
    dlg.close();
    const c = window.hivedeskChat;
    if (c?.mode && c.mode() !== 'chat') c.setMode?.('chat');
    import('./chat.js').then((m) => m.chatFeatures().image({ chat: c?.chat }));
  });
  load();
  return dlg;
}
