// The SVG studio ("Estudio de SVG"): icons, icon sets, logos, illustrations, patterns, charts and diagrams from
// words, pictures traced into vectors, and a vector editor with SVG, PNG, PDF, ICO, favicon and Lottie export.
// Reachable from Ctrl K, the chat tools menu, the dock and the chat itself ("cria um icone svg de casa").
import { t } from '../js/i18n.js';
import { definePanel, openPanel } from '../js/panel.js';
import { build } from './app.js';

let current = null;

definePanel({
  id: 'svg-studio', titleKey: 'svg.title', icon: 'pen', size: [1180, 780], min: [320, 420], css: '/svg/svg.css',
  build: (host, ctx, opts) => { current = build(host, ctx, opts); ctx.onDispose?.(() => { current?.dispose?.(); current = null; }); }
});

/**
 * Opens the studio: { kind, prompt, auto } a drawing from words (icon, icons, logo, art, pattern, chart, diagram),
 * { kind: 'trace', images: [{ dataUrl }] } a picture to trace, { svg, name } a drawing to edit, { blank: true };
 * nothing for the start page.
 */
export function open(o = {}) {
  const live = current;
  const r = openPanel('svg-studio', o);
  if (live && live === current && Object.keys(o).length) live.handle(o);
  return r;
}

/** The chat's "cria um icone svg de casa" / "vetoriza essa imagem". */
function fromChat({ kind = 'icon', prompt = '', images = [], chat } = {}) {
  if (kind === 'trace') open({ kind, images, chat });
  else open({ kind, prompt, auto: true, chat });
  return true;
}

let installed = false;
/** Called once by the desktop (ui/js/main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => {
    const group = t('svg.title');
    return [
      { group, label: t('svg.pal.open'), icon: 'pen', chat: true, run: () => open() },
      { group, label: t('svg.pal.icon'), icon: 'pen', chat: true, run: () => open({ kind: 'icon' }) },
      { group, label: t('svg.pal.trace'), icon: 'wand', chat: true, run: () => open({ kind: 'trace' }) },
      { group, label: t('svg.pal.new'), icon: 'plus', chat: true, run: () => open({ blank: true }) }
    ];
  });
  window.hivedeskChat?.addFeatures?.({ svg: fromChat, svgStudio: ({ chat } = {}) => open({ chat }) });
  window.hivedeskSvg = { open };
}
