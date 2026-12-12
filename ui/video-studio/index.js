// The video editor window ("Editor de video"): a timeline of video, picture, text and sound tracks, a preview
// with the networks' safe zones, an inspector with keyframes and color, exports for every social network,
// and tools that use the local models (captions, silences, reframe, voiceover, pictures, post texts). The
// engine side is src/video/studio. Reachable from the Dev dock, Ctrl K (also in Chat mode) and the chat tools.
import { t } from '../js/i18n.js';
import { definePanel, openPanel } from '../js/panel.js';
import { build } from './app.js';

let current = null;

definePanel({
  id: 'video-studio', titleKey: 'vs.title', icon: 'film', size: [1280, 800], min: [340, 480], css: '/video-studio/studio.css',
  build: (host, ctx, opts) => { current = build(host, ctx, opts); ctx.onDispose?.(() => { current?.dispose?.(); current = null; }); }
});

/**
 * Opens the editor: { id } a saved project, { preset } a new one, { imageIds, videoIds } a new project with
 * those gallery pictures and made videos on the timeline, or nothing for the start page.
 */
export function open(o = {}) {
  const live = current;
  const r = openPanel('video-studio', o);
  if (live && live === current && Object.keys(o).length) live.handle(o);
  return r;
}

let installed = false;
/** Called once by the desktop (ui/js/main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => {
    const group = t('vs.title');
    return [
      { group, label: t('vs.pal.open'), icon: 'film', chat: true, run: () => open() },
      { group, label: t('vs.pal.vertical'), icon: 'film', chat: true, run: () => open({ preset: 'instagram_reels' }) },
      { group, label: t('vs.pal.youtube'), icon: 'film', chat: true, run: () => open({ preset: 'youtube' }) },
    ];
  });
  window.hivedeskChat?.addFeatures?.({ videoStudio: () => open() });
  window.hivedeskVideoStudio = { open };
}
