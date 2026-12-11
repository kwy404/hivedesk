// A system font for captions (drawtext needs a font file): one with the glyphs the text needs, per OS.
import fs from 'node:fs';
import path from 'node:path';

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/;
const CYRILLIC = /[\u0400-\u04ff]/;

/** Candidate font files, best first, for a script ('latin' | 'cyrillic' | 'cjk') on a platform. */
export function fontCandidates(platform = process.platform, script = 'latin', env = process.env) {
  if (platform === 'win32') {
    const dir = path.win32.join(env.SystemRoot || env.WINDIR || 'C:\\Windows', 'Fonts');
    const names = script === 'cjk' ? ['msyh.ttc', 'YuGothM.ttc', 'malgun.ttf', 'msgothic.ttc', 'simsun.ttc'] : ['segoeui.ttf', 'arial.ttf', 'tahoma.ttf'];
    return names.map((n) => path.win32.join(dir, n));
  }
  if (platform === 'darwin') {
    return script === 'cjk'
      ? ['/System/Library/Fonts/PingFang.ttc', '/System/Library/Fonts/Hiragino Sans GB.ttc', '/System/Library/Fonts/AppleSDGothicNeo.ttc', '/Library/Fonts/Arial Unicode.ttf']
      : ['/System/Library/Fonts/Helvetica.ttc', '/System/Library/Fonts/Supplemental/Arial.ttf', '/Library/Fonts/Arial.ttf', '/System/Library/Fonts/SFNS.ttf'];
  }
  const cjk = ['/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc', '/usr/share/fonts/google-noto-cjk/NotoSansCJK-Regular.ttc', '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc'];
  const latin = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/TTF/DejaVuSans.ttf', '/usr/share/fonts/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf', '/usr/share/fonts/noto/NotoSans-Regular.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf'];
  return script === 'cjk' ? [...cjk, ...latin] : latin;
}

export const scriptOf = (text) => (CJK.test(text) ? 'cjk' : CYRILLIC.test(text) ? 'cyrillic' : 'latin');

/**
 * The first font file that exists for this text, or null (then captions are left out and the result says so).
 * @param {string} text all captions together
 */
export function pickFont(text, { platform = process.platform, exists = fs.existsSync, env = process.env } = {}) {
  const script = scriptOf(String(text || ''));
  for (const f of fontCandidates(platform, script, env)) if (exists(f)) return f;
  if (script !== 'latin') for (const f of fontCandidates(platform, 'latin', env)) if (exists(f)) return f;
  return null;
}
