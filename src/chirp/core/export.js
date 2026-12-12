// Export a moment: a thread or a fight as a vertical video script (speakers, lines, captions as SRT) that the
// person can post on their real social networks, always marked as AI generated. When the video maker
// (src/video) is installed, the same script becomes a vertical MP4: one card per chirp with its caption and
// a narration read by the local voice. The cards are plain colored frames drawn here (no picture model needed),
// or the chirp's own picture when it has one.
// TODO: per character voices in the video (today one narration voice reads the whole thread) and a music bed.
import { encodePng } from '../../image/png.js';
import { hashOf } from './characters.js';
import { ME } from './world.js';

const AI_MARK = { en: 'AI generated: every account here is a fictional AI character (Chirp, hivedesk).', pt: 'Gerado por IA: todas as contas aqui sao personagens ficticios de IA (Chirp, hivedesk).' };
const srtTime = (s) => { const ms = Math.round(s * 1000); const h = Math.floor(ms / 3600e3); const m = Math.floor((ms % 3600e3) / 60e3); const sec = Math.floor((ms % 60e3) / 1000); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };

/** The script of a thread: { title, lines: [{ who, name, handle, text, seconds }], srt, text, mark }. */
export function threadScript(chirp, id, { max = 14 } = {}) {
  const th = chirp.thread(id);
  if (!th) return null;
  const root = th.ancestors[0] || th.post;
  const all = [...th.ancestors, th.post, ...th.replies, ...th.deeper].filter((p, i, a) => a.indexOf(p) === i && !p.deleted).slice(0, max);
  const lang = String(chirp.settings.lang).startsWith('pt') ? 'pt' : 'en';
  const lines = all.map((p) => {
    const who = chirp.person(p.authorId);
    const text = p.text.replace(/\s+/g, ' ').trim();
    return { postId: p.id, who: p.authorId, name: who?.name || p.authorId, handle: who?.handle || p.authorId, ai: p.authorId !== ME, text, imageId: p.media?.status === 'ready' ? p.media.imageId : null, seconds: Math.max(2.5, Math.min(9, text.split(/\s+/).length * 0.42 + 1)) };
  });
  let t = 0;
  const srt = lines.map((l, i) => { const a = t; t += l.seconds; return `${i + 1}\n${srtTime(a)} --> ${srtTime(t)}\n@${l.handle}: ${l.text}\n`; }).join('\n');
  const title = `@${chirp.person(root.authorId)?.handle || ''}: ${root.text.slice(0, 60)}`;
  const text = [title, AI_MARK[lang], '', ...lines.map((l) => `@${l.handle}${l.ai ? ' (AI)' : ''}: ${l.text}`)].join('\n');
  return { title, lines, srt, text, mark: AI_MARK[lang], seconds: t };
}

/** A plain vertical card in the speaker's color (720x1280), as PNG. */
export function cardPng(seed, width = 360, height = 640) {
  const h = hashOf(String(seed)) % 360;
  const [r1, g1, b1] = hsl(h, 0.28, 0.16);
  const [r2, g2, b2] = hsl((h + 40) % 360, 0.35, 0.28);
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const k = y / height;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = r1 + (r2 - r1) * k; data[i + 1] = g1 + (g2 - g1) * k; data[i + 2] = b1 + (b2 - b1) * k; data[i + 3] = 255;
    }
  }
  return encodePng({ width, height, data });
}

function hsl(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/**
 * Makes the vertical video when the video maker is there: { jobId, videoId } or { needsInstall } or { script only }.
 * @param {{ chirp: any, video?: any, image?: any, id: string }} o
 */
export async function threadVideo({ chirp, video, image, id }) {
  const s = threadScript(chirp, id);
  if (!s) throw Object.assign(new Error('That chirp is gone.'), { code: 'not_found' });
  if (!video?.make || !image?.gallery?.add) return { script: s, video: null, reason: 'no_video' };
  const scenes = [];
  for (const l of s.lines) {
    let imageId = l.imageId;
    if (!imageId) {
      imageId = `img_chirpcard${hashOf(l.who).toString(36)}`;
      try { if (!image.get?.(imageId)) image.gallery.add(imageId, cardPng(l.who), { mode: 'upload', fromPhoto: false, width: 360, height: 640 }); } catch { imageId = null; }
    }
    if (imageId) scenes.push({ imageId, caption: `@${l.handle}${l.ai ? ' (AI)' : ''}: ${l.text}`.slice(0, 300), seconds: Math.round(l.seconds) });
  }
  if (!scenes.length) return { script: s, video: null, reason: 'no_cards' };
  scenes[0].caption = `${s.mark}\n${scenes[0].caption}`.slice(0, 300);
  const lang = String(chirp.settings.lang).startsWith('pt') ? 'pt-BR' : 'en';
  try {
    const r = await video.make({ scenes, size: 'portrait', narration: s.lines.map((l) => `${l.name}: ${l.text}`).join(' ... ').slice(0, 4800), lang, voice: lang });
    if (r?.promise) delete r.promise;
    return { script: s, video: r };
  } catch (err) {
    if (err?.code === 'needs_install') return { script: s, video: { needsInstall: true, what: err.what || 'ffmpeg' } };
    return { script: s, video: null, reason: String(err?.message || err) };
  }
}
