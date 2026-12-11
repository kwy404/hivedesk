// Marks on a screenshot before asking: an arrow, a highlight box, a pen line, a text label, with undo.
// The marks are drawn into the picture the model sees, so "what is this?" can point at something.
import { arrowHead, normRect, toImage } from './geometry.js';

export const TOOLS = ['arrow', 'box', 'pen', 'text'];

/**
 * Draws the marks on a 2D context, in image pixels. `unit` scales line widths to the picture size.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array<object>} shapes
 * @param {{ color?: string, unit?: number }} [o]
 */
export function renderShapes(ctx, shapes, o = {}) {
  const color = o.color || '#E0695C';
  const u = o.unit || 1;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  for (const s of shapes) {
    ctx.lineWidth = 4 * u;
    if (s.t === 'arrow') {
      ctx.beginPath();
      ctx.moveTo(s.from.x, s.from.y);
      ctx.lineTo(s.to.x, s.to.y);
      ctx.stroke();
      const [a, b] = arrowHead(s.from, s.to, 18 * u);
      ctx.beginPath();
      ctx.moveTo(s.to.x, s.to.y);
      ctx.lineTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.closePath();
      ctx.fill();
    } else if (s.t === 'box') {
      ctx.globalAlpha = 0.16;
      ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.globalAlpha = 1;
      ctx.lineWidth = 3 * u;
      ctx.strokeRect(s.x, s.y, s.w, s.h);
    } else if (s.t === 'pen' && s.pts.length) {
      ctx.lineWidth = 3 * u;
      ctx.beginPath();
      ctx.moveTo(s.pts[0].x, s.pts[0].y);
      for (const p of s.pts.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.stroke();
    } else if (s.t === 'text' && s.text) {
      const size = Math.round(20 * u);
      ctx.font = `600 ${size}px system-ui, sans-serif`;
      const w = ctx.measureText(s.text).width;
      const pad = 6 * u;
      ctx.fillStyle = color;
      ctx.fillRect(s.x - pad, s.y - size - pad, w + pad * 2, size + pad * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(s.text, s.x, s.y - pad / 2);
      ctx.fillStyle = color;
    }
  }
  ctx.restore();
}

/**
 * The interactive layer: draws `image` and the marks on `canvas` (sized to the image), takes pointer input.
 * @param {HTMLCanvasElement} canvas
 * @param {HTMLCanvasElement | HTMLImageElement} image
 * @param {{ color?: string, askText: () => Promise<string | null> | string | null, onChange?: () => void }} o
 */
export function createAnnotator(canvas, image, o) {
  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext('2d');
  const unit = Math.max(1, Math.max(W, H) / 1400);
  /** @type {object[]} */
  const shapes = [];
  let tool = 'arrow';
  let draft = null;

  const paint = () => {
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(image, 0, 0, W, H);
    renderShapes(ctx, draft ? [...shapes, draft] : shapes, { color: o.color, unit });
  };
  const at = (e) => toImage(e, canvas.getBoundingClientRect(), W, H);

  const down = async (e) => {
    if (e.button != null && e.button !== 0) return;
    const p = at(e);
    if (tool === 'text') {
      const text = await o.askText();
      if (text && text.trim()) { shapes.push({ t: 'text', x: p.x, y: p.y, text: text.trim().slice(0, 80) }); paint(); o.onChange?.(); }
      return;
    }
    canvas.setPointerCapture?.(e.pointerId);
    draft = tool === 'arrow' ? { t: 'arrow', from: p, to: p } : tool === 'box' ? { t: 'box', ...normRect(p, p, W, H), a: p } : { t: 'pen', pts: [p] };
    paint();
  };
  const move = (e) => {
    if (!draft) return;
    const p = at(e);
    if (draft.t === 'arrow') draft.to = p;
    else if (draft.t === 'box') Object.assign(draft, normRect(draft.a, p, W, H));
    else draft.pts.push(p);
    paint();
  };
  const up = () => {
    if (!draft) return;
    const d = draft;
    draft = null;
    const long = d.t === 'arrow' ? Math.hypot(d.to.x - d.from.x, d.to.y - d.from.y) > 6 : d.t === 'box' ? d.w > 4 && d.h > 4 : d.pts.length > 1;
    if (long) { if (d.t === 'box') delete d.a; shapes.push(d); o.onChange?.(); }
    paint();
  };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  paint();

  return {
    get tool() { return tool; },
    setTool(t) { if (TOOLS.includes(t)) tool = t; },
    undo() { shapes.pop(); paint(); o.onChange?.(); },
    get count() { return shapes.length; },
    shapes,
    destroy() {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
    }
  };
}
