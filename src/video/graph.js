// The ffmpeg command for a video made of scenes (pure, unit tested): each picture gets a slow pan or zoom
// (zoompan), each AI clip is fitted to the frame and held to its length, each scene can carry a caption
// (drawtext from a text file, so no text escaping is needed), scenes fade in and out and are joined with
// concat, and an optional narration track is padded or cut to the video length. MP4, H.264, yuv420p, faststart.

export const SIZES = {
  landscape: { width: 1280, height: 720, aspect: '16:9' },
  portrait: { width: 720, height: 1280, aspect: '9:16' },
  square: { width: 1080, height: 1080, aspect: '1:1' },
  hd: { width: 1920, height: 1080, aspect: '16:9' }
};
export const MOTIONS = ['zoom_in', 'pan_right', 'zoom_out', 'pan_left'];
export const MAX_SCENES = 30;
export const MAX_SECONDS = 300;

/** A value inside a filter option: forward slashes, colons and quotes escaped, in single quotes. */
export function filterPath(p) {
  return `'${String(p).replace(/\\/g, '/').replace(/'/g, "'\\''").replace(/:/g, '\\:')}'`;
}

/**
 * Wraps a caption into at most maxLines lines that fit the width (CJK counts one em per character).
 * @returns {string}
 */
export function wrapCaption(text, { width, fontSize, maxLines = 3 }) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const cjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(t);
  const perLine = Math.max(8, Math.floor((width * 0.86) / (fontSize * (cjk ? 1 : 0.52))));
  const lines = [];
  if (cjk && !/\s/.test(t)) {
    for (let i = 0; i < t.length; i += perLine) lines.push(t.slice(i, i + perLine));
  } else {
    let cur = '';
    for (const w of t.split(' ')) {
      const next = cur ? `${cur} ${w}` : w;
      if (next.length <= perLine) { cur = next; continue; }
      if (cur) lines.push(cur);
      cur = w.length > perLine ? w.slice(0, perLine) : w;
    }
    if (cur) lines.push(cur);
  }
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1].slice(0, Math.max(1, perLine - 3)).trim()}...`;
    return kept.join('\n');
  }
  return lines.join('\n');
}

/** Scene lengths stretched so the video lasts at least as long as the narration. */
export function fitScenes(scenes, narrationSeconds = 0) {
  const total = scenes.reduce((n, s) => n + s.seconds, 0);
  if (!narrationSeconds || narrationSeconds <= total) return scenes.map((s) => ({ ...s }));
  const k = (narrationSeconds + 0.5) / total;
  return scenes.map((s) => ({ ...s, seconds: Math.round(s.seconds * k * 100) / 100 }));
}

function motionExpr(kind, frames) {
  const p = `on/${Math.max(1, frames - 1)}`;
  const center = { x: "iw/2-(iw/zoom/2)", y: "ih/2-(ih/zoom/2)" };
  switch (kind) {
    case 'zoom_out': return { z: `1.15-0.15*${p}`, ...center };
    case 'pan_right': return { z: '1.12', x: `(iw-iw/zoom)*${p}`, y: center.y };
    case 'pan_left': return { z: '1.12', x: `(iw-iw/zoom)*(1-${p})`, y: center.y };
    default: return { z: `1+0.15*${p}`, ...center };
  }
}

/**
 * @param {{
 *   scenes: Array<{ kind: 'image' | 'clip', file: string, seconds: number, captionFile?: string, motion?: string }>,
 *   width: number, height: number, fps?: number, output: string, narration?: string | null,
 *   encoder?: string, fontFile?: string | null, captions?: boolean
 * }} o
 * @returns {{ args: string[], graph: string, total: number }}
 */
export function buildVideoArgs(o) {
  const W = o.width, H = o.height, fps = o.fps || 30;
  if (!o.scenes?.length) throw Object.assign(new Error('a video needs at least one scene'), { code: 'bad_request' });
  const inputs = [];
  const chains = [];
  const fontSize = Math.round(Math.min(W, H) / 18);
  const margin = Math.round(H / 14);
  let total = 0;
  o.scenes.forEach((s, i) => {
    const sec = Math.max(0.5, Number(s.seconds) || 4);
    total += sec;
    const frames = Math.max(1, Math.round(sec * fps));
    let chain;
    if (s.kind === 'clip') {
      inputs.push('-i', s.file);
      chain = `[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},tpad=stop_mode=clone:stop_duration=${sec},trim=duration=${sec},setpts=PTS-STARTPTS`;
    } else {
      inputs.push('-i', s.file);
      // work at a larger size first: zoompan moves in whole pixels, so this keeps the motion smooth
      const k = W * H > 1280 * 720 ? 1.5 : 2;
      const w2 = Math.round((W * k) / 2) * 2, h2 = Math.round((H * k) / 2) * 2;
      const m = motionExpr(s.motion || MOTIONS[i % MOTIONS.length], frames);
      chain = `[${i}:v]scale=${w2}:${h2}:force_original_aspect_ratio=increase,crop=${w2}:${h2},zoompan=z='${m.z}':x='${m.x}':y='${m.y}':d=${frames}:s=${W}x${H}:fps=${fps},trim=duration=${sec},setpts=PTS-STARTPTS`;
    }
    chain += ',setsar=1,format=yuv420p';
    if (sec > 1.2) chain += `,fade=t=in:st=0:d=0.35,fade=t=out:st=${Math.round((sec - 0.35) * 100) / 100}:d=0.35`;
    if (s.captionFile && o.captions !== false && o.fontFile) {
      chain += `,drawtext=fontfile=${filterPath(o.fontFile)}:textfile=${filterPath(s.captionFile)}:expansion=none:fontsize=${fontSize}:fontcolor=white:line_spacing=${Math.round(fontSize / 4)}`
        + `:box=1:boxcolor=black@0.45:boxborderw=${Math.round(fontSize / 2)}:x=(w-text_w)/2:y=h-text_h-${margin}`;
    }
    chains.push(`${chain}[v${i}]`);
  });
  total = Math.round(total * 100) / 100;
  const n = o.scenes.length;
  chains.push(`${o.scenes.map((_, i) => `[v${i}]`).join('')}concat=n=${n}:v=1:a=0[vout]`);
  if (o.narration) {
    inputs.push('-i', o.narration);
    chains.push(`[${n}:a]aresample=48000,apad,atrim=duration=${total}[aout]`);
  }
  const graph = chains.join(';');
  const enc = o.encoder || 'libx264';
  const vcodec = enc === 'libx264' ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high']
    : enc === 'mpeg4' ? ['-c:v', 'mpeg4', '-q:v', '3'] : ['-c:v', enc, '-b:v', W * H > 1280 * 720 ? '8M' : '5M'];
  const args = ['-hide_banner', '-nostdin', '-y', ...inputs, '-filter_complex', graph, '-map', '[vout]'];
  if (o.narration) args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '160k');
  args.push(...vcodec, '-pix_fmt', 'yuv420p', '-r', String(fps), '-t', String(total), '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', o.output);
  return { args, graph, total };
}

/** Progress from `-progress pipe:1` (out_time_us / out_time_ms lines) as a fraction of the total. */
export function createFfmpegProgress(total, onProgress) {
  let buf = '';
  let last = 0;
  return {
    push(chunk) {
      buf += String(chunk);
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const l of lines) {
        const m = /^out_time_(us|ms)=(\d+)/.exec(l.trim());
        if (m) {
          // ffmpeg writes microseconds in both keys (out_time_ms is misnamed)
          const sec = Number(m[2]) / 1e6;
          const f = Math.min(0.999, total ? sec / total : 0);
          if (f > last) { last = f; onProgress?.({ seconds: sec, fraction: Number(f.toFixed(4)) }); }
        } else if (/^progress=end/.test(l.trim())) { last = 1; onProgress?.({ seconds: total, fraction: 1 }); }
      }
    },
    get fraction() { return last; }
  };
}
