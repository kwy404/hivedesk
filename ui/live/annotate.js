// The fallback when there is no native overlay (Wayland, Linux without GTK or a compositor, a helper that
// could not start): the same overlay commands drawn on the captured screenshot, shown inside the chat.
// Commands come in physical pixels of the virtual desktop; the screenshot covers `display` of it.

/** A physical point in pixels of the screenshot image. Pure (unit tested). */
export function toImagePoint(x, y, f) {
  const d = f.display && f.display.w ? f.display : { x: 0, y: 0, w: f.width, h: f.height };
  return { x: ((x - d.x) * f.width) / d.w, y: ((y - d.y) * f.height) / d.h, k: f.width / d.w };
}

function accent() {
  try { return getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#F2A93B'; } catch { return '#F2A93B'; }
}

function pill(g, text, x, y, k) {
  if (!text) return;
  g.font = `600 ${Math.round(13 * k)}px system-ui, sans-serif`;
  const w = g.measureText(text).width + 20 * k;
  const h = 24 * k;
  g.fillStyle = 'rgba(22, 24, 29, .93)';
  g.strokeStyle = 'rgba(255, 255, 255, .27)';
  g.lineWidth = 1;
  g.beginPath();
  g.roundRect(x, y - h / 2, w, h, h / 2);
  g.fill();
  g.stroke();
  g.fillStyle = '#F5F5F7';
  g.textBaseline = 'middle';
  g.fillText(text, x + 10 * k, y + 0.5);
}

/**
 * Draws the commands (and the pointing mascot as a small tip) on a canvas over the screenshot.
 * @param {{ image: string, width: number, height: number, display?: object, cmds: any[], mascot?: any }} f
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function annotateCanvas(f) {
  const img = new Image();
  img.src = f.image;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = f.width;
  c.height = f.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, f.width, f.height);
  const A = accent();
  const k0 = Math.max(1, f.width / 1600);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const cmd of f.cmds || []) {
    if (cmd.t === 'circle') {
      const p = toImagePoint(cmd.x, cmd.y, f);
      const r = cmd.r * p.k;
      g.strokeStyle = A; g.globalAlpha = 0.25; g.lineWidth = 9 * k0;
      g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.stroke();
      g.globalAlpha = 1; g.lineWidth = 3.5 * k0; g.stroke();
    } else if (cmd.t === 'rect') {
      const p = toImagePoint(cmd.x, cmd.y, f);
      g.strokeStyle = A; g.lineWidth = 3 * k0;
      g.fillStyle = A; g.globalAlpha = 0.14;
      g.beginPath(); g.roundRect(p.x, p.y, cmd.w * p.k, cmd.h * p.k, 6 * k0); g.fill();
      g.globalAlpha = 1; g.stroke();
    } else if (cmd.t === 'arrow') {
      const a = toImagePoint(cmd.from[0], cmd.from[1], f);
      const b = toImagePoint(cmd.to[0], cmd.to[1], f);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const head = 16 * k0;
      g.strokeStyle = A; g.lineWidth = 4.5 * k0;
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x - Math.cos(ang) * head * 0.6, b.y - Math.sin(ang) * head * 0.6); g.stroke();
      g.fillStyle = A;
      g.beginPath(); g.moveTo(b.x, b.y);
      g.lineTo(b.x - Math.cos(ang - 0.45) * head, b.y - Math.sin(ang - 0.45) * head);
      g.lineTo(b.x - Math.cos(ang + 0.45) * head, b.y - Math.sin(ang + 0.45) * head);
      g.closePath(); g.fill();
    } else if (cmd.t === 'step') {
      const p = toImagePoint(cmd.x, cmd.y, f);
      g.fillStyle = '#fff'; g.beginPath(); g.arc(p.x, p.y, 15 * k0, 0, Math.PI * 2); g.fill();
      g.fillStyle = A; g.beginPath(); g.arc(p.x, p.y, 13 * k0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#14161A'; g.font = `700 ${Math.round(13 * k0)}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(cmd.n), p.x, p.y + 0.5);
      g.textAlign = 'left';
      pill(g, cmd.label, p.x + 22 * k0, p.y, k0);
    } else if (cmd.t === 'label') {
      const p = toImagePoint(cmd.x, cmd.y, f);
      pill(g, cmd.text, p.x, p.y, k0);
    }
  }
  return c;
}
