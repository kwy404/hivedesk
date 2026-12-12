// The GIF studio ("Estudio de GIF"): GIFs from a video clip, pictures, a prompt, a screen recording or a GIF opened
// frame by frame, edited frame by frame and exported as GIF, animated WebP, APNG or MP4 for WhatsApp, Discord,
// Slack and others. Reachable from Ctrl K, the chat tools menu and the chat itself ("faz um gif disso").
import { t } from '../js/i18n.js';
import { definePanel, openPanel } from '../js/panel.js';
import { isVideoFile } from '../js/widgets/player.js';
import { build } from './app.js';

let current = null;

definePanel({
  id: 'gif-studio', titleKey: 'gif.title', icon: 'film', size: [1120, 760], min: [320, 420], css: '/gif/gif.css',
  build: (host, ctx, opts) => { current = build(host, ctx, opts); ctx.onDispose?.(() => { current?.dispose?.(); current = null; }); }
});

/**
 * Opens the studio: { src } a video address (clip picker), { file } a video file, { gifUrl } a GIF to edit,
 * { prompt, auto } frames from words, { screen: true } a recording, { images: [url] } a slideshow; nothing for the start page.
 */
export function open(o = {}) {
  const live = current;
  const r = openPanel('gif-studio', o);
  if (live && live === current && Object.keys(o).length) live.handle(o);
  return r;
}

/** The newest video of a conversation: a made video, a video file or a GIF. */
export function lastVideoOf(conv) {
  const msgs = conv?.messages || [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    for (const im of [...(m.images || [])].reverse()) {
      if (im?.kind === 'video' && im.id && !im.pending && !im.failed) return { src: `/api/video/file?id=${im.id}` };
      if (im?.url && /\.gif(?:$|\?)|\/api\/gif\/file/.test(im.url)) return { gifUrl: im.url };
    }
    for (const f of [...(m.files || [])].reverse()) if (isVideoFile(f) && f.url && !/^blob:/.test(f.url)) return { src: f.url, name: String(f.name || '').replace(/\.[^.]+$/, '') };
  }
  return null;
}

/** The chat's "faz um gif disso" / "make a gif of a cat dancing". */
function fromChat({ mode, prompt, files = [], chat } = {}) {
  if (mode === 'prompt') { open({ prompt, auto: true, chat }); return true; }
  const file = files.find((f) => isVideoFile({ name: f.name, mime: f.type }));
  if (file) { open({ file, chat }); return true; }
  const last = lastVideoOf(chat?.current);
  if (last) { chat?.toast?.(t('gif.chatOpening')); open({ ...last, chat }); return true; }
  chat?.toast?.(t('gif.chatNoVideo'));
  open({ chat });
  return true;
}

let installed = false;
/** Called once by the desktop (ui/js/main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => {
    const group = t('gif.title');
    return [
      { group, label: t('gif.pal.open'), icon: 'film', chat: true, run: () => open() },
      { group, label: t('gif.pal.screen'), icon: 'camera', chat: true, run: () => open({ screen: true }) },
    ];
  });
  window.hivedeskChat?.addFeatures?.({ gif: fromChat, gifStudio: ({ chat } = {}) => open({ chat }) });
  window.hivedeskGif = { open };
}
