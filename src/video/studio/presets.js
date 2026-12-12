// Export presets for the social networks and plain files: frame size, frame rate, bitrates, length limits and
// the safe zones (where the app's own buttons and texts cover the video). Pure and import free (the editor
// window uses this file too, at /api/studio/lib/presets.js).
//
// Numbers follow each network's published upload guidance as of late 2025. Limits change often, so a length
// over a limit is a warning, never a block. Safe zones are fractions of the frame (top, bottom, left, right)
// measured on the networks' own phone apps; they are guides, not exact pixels.

export const PRESETS = [
  { id: 'instagram_reels', network: 'instagram', name: 'Instagram Reels', width: 1080, height: 1920, fps: 30, vbr: 8000, abr: 128, maxSeconds: 180, bestSeconds: 90, safe: { top: 0.13, bottom: 0.22, left: 0.06, right: 0.16 } },
  { id: 'instagram_feed_45', network: 'instagram', name: 'Instagram Feed 4:5', width: 1080, height: 1350, fps: 30, vbr: 8000, abr: 128, maxSeconds: 3600, safe: { top: 0.04, bottom: 0.04, left: 0.04, right: 0.04 } },
  { id: 'instagram_feed_11', network: 'instagram', name: 'Instagram Feed 1:1', width: 1080, height: 1080, fps: 30, vbr: 8000, abr: 128, maxSeconds: 3600, safe: { top: 0.04, bottom: 0.04, left: 0.04, right: 0.04 } },
  { id: 'instagram_stories', network: 'instagram', name: 'Instagram Stories', width: 1080, height: 1920, fps: 30, vbr: 8000, abr: 128, maxSeconds: 60, safe: { top: 0.14, bottom: 0.2, left: 0.05, right: 0.05 } },
  { id: 'tiktok', network: 'tiktok', name: 'TikTok', width: 1080, height: 1920, fps: 30, vbr: 8000, abr: 128, maxSeconds: 600, bestSeconds: 60, safe: { top: 0.1, bottom: 0.26, left: 0.06, right: 0.14 } },
  { id: 'youtube', network: 'youtube', name: 'YouTube', width: 1920, height: 1080, fps: 30, vbr: 10000, abr: 192, maxSeconds: 43200, safe: { top: 0.05, bottom: 0.12, left: 0.05, right: 0.05 } },
  { id: 'youtube_shorts', network: 'youtube', name: 'YouTube Shorts', width: 1080, height: 1920, fps: 30, vbr: 8000, abr: 128, maxSeconds: 180, safe: { top: 0.1, bottom: 0.22, left: 0.05, right: 0.15 } },
  { id: 'x', network: 'x', name: 'X', width: 1280, height: 720, fps: 30, vbr: 5000, abr: 128, maxSeconds: 140, safe: { top: 0.04, bottom: 0.1, left: 0.04, right: 0.04 } },
  { id: 'linkedin', network: 'linkedin', name: 'LinkedIn', width: 1920, height: 1080, fps: 30, vbr: 8000, abr: 192, minSeconds: 3, maxSeconds: 900, safe: { top: 0.04, bottom: 0.1, left: 0.04, right: 0.04 } },
  { id: 'facebook_feed', network: 'facebook', name: 'Facebook Feed 4:5', width: 1080, height: 1350, fps: 30, vbr: 8000, abr: 128, maxSeconds: 14400, safe: { top: 0.04, bottom: 0.08, left: 0.04, right: 0.04 } },
  { id: 'facebook_reels', network: 'facebook', name: 'Facebook Reels', width: 1080, height: 1920, fps: 30, vbr: 8000, abr: 128, minSeconds: 3, maxSeconds: 90, safe: { top: 0.14, bottom: 0.35, left: 0.06, right: 0.14 } },
  { id: 'whatsapp_status', network: 'whatsapp', name: 'WhatsApp Status', width: 720, height: 1280, fps: 30, vbr: 1800, abr: 96, maxSeconds: 60, maxBytes: 16 * 1024 * 1024, safe: { top: 0.1, bottom: 0.14, left: 0.04, right: 0.04 } },
  { id: 'pinterest', network: 'pinterest', name: 'Pinterest', width: 1000, height: 1500, fps: 30, vbr: 6000, abr: 128, minSeconds: 4, maxSeconds: 900, safe: { top: 0.08, bottom: 0.18, left: 0.05, right: 0.05 } },
  { id: 'kwai', network: 'kwai', name: 'Kwai', width: 1080, height: 1920, fps: 30, vbr: 6000, abr: 128, maxSeconds: 600, bestSeconds: 60, safe: { top: 0.1, bottom: 0.24, left: 0.05, right: 0.15 } },
  { id: 'file_1080p', network: 'file', name: 'Full HD 1080p', width: 1920, height: 1080, fps: 30, vbr: 12000, abr: 192, maxSeconds: 0, safe: null },
  { id: 'file_720p', network: 'file', name: 'HD 720p', width: 1280, height: 720, fps: 30, vbr: 6000, abr: 160, maxSeconds: 0, safe: null },
  { id: 'file_vertical', network: 'file', name: 'Vertical 1080x1920', width: 1080, height: 1920, fps: 30, vbr: 10000, abr: 192, maxSeconds: 0, safe: null },
  { id: 'file_square', network: 'file', name: 'Square 1080x1080', width: 1080, height: 1080, fps: 30, vbr: 8000, abr: 192, maxSeconds: 0, safe: null },
  { id: 'draft', network: 'file', name: 'Draft 360p', width: 640, height: 360, fps: 24, vbr: 900, abr: 96, maxSeconds: 0, safe: null, draft: true }
];

export const FORMATS = {
  mp4: { ext: 'mp4', mime: 'video/mp4', video: 'h264', audio: 'aac' },
  webm: { ext: 'webm', mime: 'video/webm', video: 'vp9', audio: 'opus' },
  mov: { ext: 'mov', mime: 'video/quicktime', video: 'h264', audio: 'aac' }
};

export const presetById = (id) => PRESETS.find((p) => p.id === id) || null;

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
/** "9:16" style aspect of a size. */
export function aspectOf(w, h) {
  const g = gcd(Math.round(w), Math.round(h)) || 1;
  const a = `${Math.round(w) / g}:${Math.round(h) / g}`;
  const known = { '16:9': 16 / 9, '9:16': 9 / 16, '4:5': 0.8, '1:1': 1, '2:3': 2 / 3 };
  for (const [k, v] of Object.entries(known)) if (Math.abs(w / h - v) < 0.01) return k;
  return a;
}

/** The preset with its aspect written out. */
export const describePreset = (p) => ({ ...p, aspect: aspectOf(p.width, p.height) });

/**
 * What to tell the person before an export: too long, too short, a different shape (it will be cropped or
 * padded), the file may be too big for the network.
 * @returns {Array<{ code: string, limit?: number, value?: number }>}
 */
export function checkExport(preset, { seconds, width, height, estimatedBytes } = {}) {
  const out = [];
  if (!preset) return out;
  if (preset.maxSeconds && seconds > preset.maxSeconds + 0.05) out.push({ code: 'too_long', limit: preset.maxSeconds, value: Math.round(seconds) });
  else if (preset.bestSeconds && seconds > preset.bestSeconds + 0.05) out.push({ code: 'long_for_network', limit: preset.bestSeconds, value: Math.round(seconds) });
  if (preset.minSeconds && seconds < preset.minSeconds) out.push({ code: 'too_short', limit: preset.minSeconds, value: Math.round(seconds * 10) / 10 });
  if (width && height && Math.abs(width / height - preset.width / preset.height) > 0.01) out.push({ code: 'reframe', from: aspectOf(width, height), to: aspectOf(preset.width, preset.height) });
  if (preset.maxBytes && estimatedBytes && estimatedBytes > preset.maxBytes) out.push({ code: 'too_big', limit: preset.maxBytes, value: estimatedBytes });
  if (!seconds) out.push({ code: 'empty' });
  return out;
}

/** The file size an export will have, roughly: bitrates times length, plus the container. */
export const estimateBytes = (preset, seconds) => Math.round(((preset.vbr + preset.abr) * 1000 / 8) * seconds * 1.03 + 4096);

/**
 * The safe zone as rectangles in pixels of a frame: the inner box where text and faces are never covered,
 * and the covered bands (top, bottom, left, right) the editor shades.
 */
export function safeZones(preset, width = preset?.width, height = preset?.height) {
  if (!preset?.safe) return null;
  const s = preset.safe;
  const top = Math.round(height * s.top), bottom = Math.round(height * s.bottom);
  const left = Math.round(width * s.left), right = Math.round(width * s.right);
  return {
    inner: { x: left, y: top, w: width - left - right, h: height - top - bottom },
    bands: [
      { side: 'top', x: 0, y: 0, w: width, h: top },
      { side: 'bottom', x: 0, y: height - bottom, w: width, h: bottom },
      { side: 'left', x: 0, y: top, w: left, h: height - top - bottom },
      { side: 'right', x: width - right, y: top, w: right, h: height - top - bottom }
    ].filter((b) => b.w > 0 && b.h > 0)
  };
}
