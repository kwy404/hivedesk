// Auto reframe: where the interesting part of a picture is, so a wide video cropped to vertical keeps it.
// No model: small gray frames (from ffmpeg) are scored by edge energy (detail, faces and text have many
// edges, sky and walls few), the horizontal center of that energy is the focus, smoothed over the samples
// and pulled toward the middle when the frame is flat. Pure, unit tested.

/**
 * The horizontal (and vertical) focus of one gray frame, 0..1, with how sure it is (0 flat .. 1 strong).
 * @param {Uint8Array | Buffer} gray w*h luma bytes
 */
export function focusOf(gray, w, h) {
  let sum = 0, sx = 0, sy = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = gray[i + 1] - gray[i - 1];
      const gy = gray[i + w] - gray[i - w];
      const e = Math.abs(gx) + Math.abs(gy);
      // the middle third matters a little more (subjects are usually framed there)
      const wgt = e * (1 + 0.3 * (1 - Math.abs((x / w) * 2 - 1)));
      sum += wgt; sx += wgt * (x / (w - 1)); sy += wgt * (y / (h - 1));
    }
  }
  if (sum < (w * h) * 2) return { x: 0.5, y: 0.5, strength: 0 };
  return { x: sx / sum, y: sy / sum, strength: Math.min(1, sum / (w * h * 10)) };
}

/**
 * One focus for a clip from the focus of its sampled frames: weighted by strength, then pulled toward the
 * center by how flat the frames were, and limited so the crop stays inside the frame.
 */
export function clipFocus(samples) {
  if (!samples.length) return { x: 0.5, y: 0.5 };
  let w = 0, x = 0, y = 0;
  for (const s of samples) { const k = 0.05 + s.strength; w += k; x += k * s.x; y += k * s.y; }
  const avg = { x: x / w, y: y / w };
  const sure = Math.min(1, samples.reduce((n, s) => n + s.strength, 0) / samples.length * 2);
  const pull = (v) => 0.5 + (v - 0.5) * sure;
  return { x: Math.round(Math.min(1, Math.max(0, pull(avg.x))) * 1000) / 1000, y: Math.round(Math.min(1, Math.max(0, pull(avg.y))) * 1000) / 1000 };
}

/**
 * The crop offset fraction for transform.focusX: the crop window centered on the focus, clamped to the frame.
 * The render's crop uses x = (iw - ow) * focusX.
 */
export function cropOffset(focus, srcAspect, dstAspect) {
  if (dstAspect >= srcAspect) return 0.5;
  const win = dstAspect / srcAspect; // the crop window's width as a fraction of the source width
  const left = Math.min(1 - win, Math.max(0, focus - win / 2));
  return Math.round((left / (1 - win)) * 1000) / 1000;
}
