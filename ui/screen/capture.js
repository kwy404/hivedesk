// "See my screen", the screenshot path: pick the whole screen, a window or an area; mark it up (arrow,
// highlight box, pen, text, undo); ask. The screen share of the window is used when the shell has it,
// else the engine takes the screenshot (screen.capture). The picture stays on this computer.
import { h } from '../js/dom.js';
import { openDialog } from '../js/dialog.js';
import { canShare, engineCapture, grabFrame, loadImage, maxSide, reasonOf, scaledCanvas, askVision } from './client.js';
import { createAnnotator, TOOLS } from './annotate.js';
import { isRegion, normRect, toImage } from './geometry.js';
import { ensureCss, fill, modePicker, questionBox, answerBox } from './parts.js';
import { ensureReady } from './setup.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The dialog (and its scrim) out of the picture while the screenshot is taken. */
async function hidden(dlg, fn) {
  const els = [dlg.el, dlg.el.previousElementSibling].filter((x) => x?.classList?.contains('hd-dlg') || x?.classList?.contains('hd-scrim'));
  for (const e of els) e.style.visibility = 'hidden';
  try { await sleep(280); return await fn(); } finally { for (const e of els) e.style.visibility = ''; }
}

/**
 * One screenshot as a canvas. kind: 'screen' | 'window' | 'region' (a region starts from the whole screen).
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function takeScreenshot(kind, dlg) {
  if (canShare()) {
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: kind === 'window' ? 'window' : 'monitor' }, audio: false });
    } catch (err) {
      if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') throw err;
      stream = null; // not supported in this shell: the engine takes it
    }
    if (stream) {
      try { return await hidden(dlg, () => grabFrame(stream)); } finally { stream.getTracks().forEach((tr) => tr.stop()); }
    }
  }
  const shot = await hidden(dlg, () => engineCapture({ keep: false }));
  const img = await loadImage(shot.dataUrl);
  return scaledCanvas(img);
}

/**
 * Lets the person drag over an area of the picture.
 * @returns {Promise<{ x: number, y: number, w: number, h: number } | null>}  null: the whole picture
 */
function pickRegion(host, src) {
  return new Promise((resolve) => {
    const W = src.width;
    const H = src.height;
    const view = h('canvas', { class: 'sc-canvas sc-cross', width: W, height: H });
    const ctx = view.getContext('2d');
    let a = null;
    let r = null;
    const use = h('button', { type: 'button', class: 'btn btn-primary', tx: 'screen.region.use', disabled: true });
    const all = h('button', { type: 'button', class: 'btn btn-quiet', tx: 'screen.region.all' });
    const paint = () => {
      ctx.drawImage(src, 0, 0);
      if (!r) return;
      ctx.save();
      ctx.fillStyle = 'rgb(0 0 0 / .5)';
      ctx.fillRect(0, 0, W, r.y);
      ctx.fillRect(0, r.y + r.h, W, H - r.y - r.h);
      ctx.fillRect(0, r.y, r.x, r.h);
      ctx.fillRect(r.x + r.w, r.y, W - r.x - r.w, r.h);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(2, W / 800);
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.restore();
    };
    view.addEventListener('pointerdown', (e) => { view.setPointerCapture?.(e.pointerId); a = toImage(e, view.getBoundingClientRect(), W, H); r = null; paint(); });
    view.addEventListener('pointermove', (e) => { if (!a) return; r = normRect(a, toImage(e, view.getBoundingClientRect(), W, H), W, H); paint(); use.disabled = !isRegion(r); });
    view.addEventListener('pointerup', () => { a = null; use.disabled = !isRegion(r); });
    use.addEventListener('click', () => resolve(isRegion(r) ? r : null));
    all.addEventListener('click', () => resolve(null));
    host.replaceChildren(h('p', { class: 'sc-muted', tx: 'screen.region.hint' }), h('div', { class: 'sc-stage' }, view), h('div', { class: 'sc-actions' }, all, use));
    paint();
  });
}

/**
 * Opens the screenshot dialog.
 * @param {{ onAsk?: (q: { images: string[], question: string, mode: string }) => void, mode?: string }} [o]
 *   onAsk: the chat takes the picture and the question (and calls askVision with its own answer bubble).
 *   Without onAsk the answer streams inside the dialog.
 * @returns {{ close: () => void }}
 */
export function openScreenCapture(o = {}) {
  ensureCss();
  const body = h('div', { class: 'sc' });
  const dlg = openDialog({ titleKey: 'screen.shot.title', body, cls: 'sc-dlg', wide: true });

  const start = async () => {
    if (!(await ensureReady(body))) { dlg.close(); return; }
    source();
  };

  function source(errorText) {
    const pick = (kind) => async () => {
      body.replaceChildren(h('p', { class: 'sc-muted', tx: 'screen.shot.capturing' }));
      try {
        const shot = await takeScreenshot(kind, dlg);
        const region = kind === 'region' ? await pickRegion(body, shot) : null;
        edit(shot, region);
      } catch (err) {
        source(reasonOf(err));
      }
    };
    fill(body,
      h('div', { class: 'sc-sources' },
        h('button', { type: 'button', class: 'sc-src', on: { click: pick('screen') } }, h('span', { class: 'sc-src-i sc-i-screen', 'aria-hidden': 'true' }), h('span', { tx: 'screen.shot.whole' })),
        canShare() ? h('button', { type: 'button', class: 'sc-src', on: { click: pick('window') } }, h('span', { class: 'sc-src-i sc-i-window', 'aria-hidden': 'true' }), h('span', { tx: 'screen.shot.window' })) : null,
        h('button', { type: 'button', class: 'sc-src', on: { click: pick('region') } }, h('span', { class: 'sc-src-i sc-i-region', 'aria-hidden': 'true' }), h('span', { tx: 'screen.shot.region' }))),
      errorText ? h('p', { class: 'sc-err', role: 'alert', text: errorText }) : null,
      h('p', { class: 'sc-privacy', tx: 'screen.privacy' }));
  }

  async function edit(shot, region) {
    const side = await maxSide();
    const pic = scaledCanvas(shot, side, region || undefined);
    const view = h('canvas', { class: 'sc-canvas', width: pic.width, height: pic.height });
    const label = h('input', { type: 'text', class: 'sc-label', tp: 'screen.tool.textPrompt', maxLength: 80, hidden: true });
    const color = getComputedStyle(document.documentElement).getPropertyValue('--bad').trim() || '#E0695C';
    const ann = createAnnotator(view, pic, { color, askText: () => label.value || null, onChange: () => { undo.disabled = !ann.count; } });
    const toolBtns = TOOLS.map((tool) => h('button', {
      type: 'button', class: ['sc-tool', tool === ann.tool && 'on'], 'aria-pressed': String(tool === ann.tool), dataset: { tool }, tx: `screen.tool.${tool}`,
      on: { click: () => { ann.setTool(tool); for (const b of toolBtns) { const on = b.dataset.tool === tool; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); } label.hidden = tool !== 'text'; if (tool === 'text') label.focus(); } }
    }));
    const undo = h('button', { type: 'button', class: 'sc-tool', tx: 'screen.tool.undo', disabled: true, on: { click: () => ann.undo() } });
    const modes = modePicker(o.mode);
    const q = questionBox();
    const ask = h('button', { type: 'button', class: 'btn btn-primary', tx: 'screen.ask.send' });
    const retake = h('button', { type: 'button', class: 'btn btn-quiet', tx: 'screen.ask.retake', on: { click: () => { ann.destroy(); source(); } } });
    const answerHost = h('div');
    body.replaceChildren(
      h('div', { class: 'sc-tools', role: 'toolbar', ta: 'screen.tool.label' }, toolBtns, undo, label),
      h('div', { class: 'sc-stage' }, view),
      modes.el, q,
      h('div', { class: 'sc-actions' }, h('p', { class: 'sc-privacy', tx: 'screen.privacy' }), retake, ask),
      answerHost);
    q.focus();
    ask.addEventListener('click', async () => {
      const images = [view.toDataURL('image/jpeg', 0.88)];
      const question = q.value.trim();
      if (o.onAsk) { dlg.close(); o.onAsk({ images, question, mode: modes.value }); return; }
      ask.disabled = true;
      const box = answerBox();
      answerHost.replaceChildren(box.el);
      const ctrl = new AbortController();
      box.stop.addEventListener('click', () => ctrl.abort());
      try {
        const r = await askVision({ images, question, mode: modes.value, onToken: box.token, signal: ctrl.signal });
        if (r.refused) box.fail(r.message); else box.done(r.text);
      } catch (err) {
        box.fail(reasonOf(err));
      } finally { ask.disabled = false; }
    });
  }

  start();
  return { close: () => dlg.close() };
}

