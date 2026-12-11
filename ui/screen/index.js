// Screen vision for the chat: "See my screen" (a screenshot with marks, or a short recording with key
// moments and optional narration) asked to the local vision model. Everything stays on this computer.
//
// Used by the chat:
//   openScreenCapture({ onAsk })      onAsk({ images: [dataUrl], question, mode })
//   openScreenRecorder({ onAnalyze }) onAnalyze({ frames: [frameId], thumbs: [{ id, url, t }], transcript, question, mode })
//   askVision({ images?, frames?, question, transcript?, mode, onToken, signal }) -> { text, refused?, message? }
//   askAboutImage(dataUrl, question, { mode?, onToken?, signal? })   an image attached to a chat message
//   frameStrip(frames, { onPick })    the pictures used, a click asks about one
//   screenButton({ onAsk, onAnalyze }) the "See my screen" button with its two choices
import { h } from '../js/dom.js';
import { openScreenCapture } from './capture.js';
import { openScreenRecorder } from './recorder.js';
import { ensureCss, frameStrip } from './parts.js';

export { openScreenCapture, openScreenRecorder, frameStrip };
export { askVision, askAboutImage, visionStatus, installVision, uploadFrame, engineCapture } from './client.js';
export { ensureReady } from './setup.js';

/**
 * The "See my screen" button for the chat composer: a small menu with Screenshot and Record.
 * @param {{ onAsk?: Function, onAnalyze?: Function }} [o]
 * @returns {HTMLElement}
 */
export function screenButton(o = {}) {
  ensureCss();
  const menu = h('div', { class: 'sc-menu', role: 'menu', hidden: true });
  const btn = h('button', { type: 'button', class: 'btn btn-quiet sc-btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
    h('span', { class: 'sc-btn-i', 'aria-hidden': 'true' }), h('span', { tx: 'screen.button' }));
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', outside, true); };
  const outside = (e) => { if (!wrap.contains(e.target)) close(); };
  const item = (key, fn) => h('button', { type: 'button', role: 'menuitem', class: 'sc-menu-i', tx: key, on: { click: () => { close(); fn(); } } });
  menu.append(
    item('screen.menu.shot', () => openScreenCapture({ onAsk: o.onAsk })),
    item('screen.menu.record', () => openScreenRecorder({ onAnalyze: o.onAnalyze })),
    h('p', { class: 'sc-menu-note', tx: 'screen.privacy' }));
  btn.addEventListener('click', () => {
    const open = menu.hidden;
    if (!open) { close(); return; }
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside, true);
    menu.querySelector('button')?.focus();
  });
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { close(); btn.focus(); } });
  const wrap = h('div', { class: 'sc-btn-wrap' }, btn, menu);
  return wrap;
}
