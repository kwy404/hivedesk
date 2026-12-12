// The video player as a window of its own ("Play a video file", Ctrl K): a video picked or dropped plays on this
// computer (nothing is uploaded), or an app address ({ src }) with every engine feature (seek previews, chapters,
// tracks, transcript). Other modules make players with ui/js/widgets/player.js; window.hivedeskPlayer.open lets a
// module without an import open one.
import { h, icon } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { definePanel, openPanel } from '../js/panel.js';
import { createPlayer, isVideoFile } from '../js/widgets/player.js';

let current = null;

definePanel({
  id: 'player', titleKey: 'pl.player', icon: 'play', size: [960, 620], min: [320, 300], css: '/js/widgets/player.css',
  build: (host, ctx, opts = {}) => {
    let player = null;
    let blobUrl = '';
    const input = h('input', { type: 'file', accept: 'video/*,.mkv,.mov,.m4v,.webm', hidden: true, on: { change: () => { if (input.files?.[0]) playFile(input.files[0]); input.value = ''; } } });
    const empty = h('div', { class: 'hp-empty' },
      icon('film'), h('p', { tx: 'pl.drop' }),
      h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => input.click() } }, icon('upload'), h('span', { tx: 'pl.pick' })), input);
    const wrap = h('div', { class: 'hp-window' }, empty);
    host.append(wrap);

    function show(o) {
      player?.destroy();
      player = createPlayer({ autoplay: true, ...o });
      wrap.replaceChildren(player.el, h('div', { class: 'hp-window-f' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => input.click() } }, icon('upload'), h('span', { tx: 'pl.pick' })), input));
      ctx.setSub?.(o.title || '');
      player.el.focus({ preventScroll: true });
    }
    function playFile(f) {
      if (!isVideoFile({ name: f.name, mime: f.type })) return;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      blobUrl = URL.createObjectURL(f);
      show({ src: blobUrl, title: f.name, engine: false });
    }
    wrap.addEventListener('dragover', (e) => { e.preventDefault(); wrap.classList.add('drag'); });
    wrap.addEventListener('dragleave', () => wrap.classList.remove('drag'));
    wrap.addEventListener('drop', (e) => { e.preventDefault(); wrap.classList.remove('drag'); const f = e.dataTransfer?.files?.[0]; if (f) playFile(f); });

    current = { show };
    if (opts.src) show(opts);
    ctx.onDispose?.(() => { player?.destroy(); if (blobUrl) URL.revokeObjectURL(blobUrl); current = null; });
  }
});

/** Opens the player window: { src, title?, subtitles?, chapters? } or nothing for the picker. */
export function open(o = {}) {
  const live = current;
  const r = openPanel('player', o);
  if (live && live === current && o.src) live.show(o);
  return r;
}

let installed = false;
/** Called once by the desktop (ui/js/main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => [{ group: t('pl.player'), label: t('pl.open'), icon: 'play', chat: true, run: () => open() }]);
  window.hivedeskPlayer = { open, create: createPlayer };
}
