// Installs pictures and videos in the desktop: the stylesheet, the chat features (make a picture, the editor,
// a video, picture cards and follow-up edits) and window.hivedeskImagine for other screens (dock, palette).
import { chatFeatures } from './chat.js';

let installed = false;

/** Called once by the desktop (ui/js/main.js). */
export function install() {
  if (installed) return;
  installed = true;
  if (!document.querySelector('link[href="/imagine/imagine.css"]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/imagine/imagine.css';
    document.head.append(link);
  }
  const add = () => window.hivedeskChat?.addFeatures?.(chatFeatures());
  if (window.hivedeskChat) add(); else setTimeout(add, 0);
  window.hivedeskImagine = {
    openEditor: (o) => import('./editor.js').then((m) => m.openEditor(o || {})),
    openGallery: (o) => import('./gallery.js').then((m) => m.openGallery(o || {}))
  };
}
