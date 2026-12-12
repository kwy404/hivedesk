// The small static ffmpeg the video maker uses (ffmpeg-release.json, rebuilt by refresh-ffmpeg.mjs):
// downloaded on demand after a yes, SHA-256 verified (the GitHub release digest of the .gz), unpacked
// with node:zlib and marked executable. What the build can do (H.264 encoders, drawtext) is probed once.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { downloadModel } from '../brain/models.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FFMPEG_RELEASE = JSON.parse(fs.readFileSync(path.join(HERE, 'ffmpeg-release.json'), 'utf8'));

/** The build for this machine, or null (Windows on ARM and 32 bit systems have none here). */
export function ffmpegKey({ os = process.platform, arch = process.arch } = {}, release = FFMPEG_RELEASE) {
  const key = `${os}-${arch === 'arm64' ? 'arm64' : arch === 'x64' ? 'x64' : arch}`;
  return release.platforms[key] ? key : null;
}

/** The tag of the build of a platform: a platform can pin another release than the rest (its own "tag"). */
export const buildTag = (release = FFMPEG_RELEASE, key = ffmpegKey(undefined, release)) => release.platforms?.[key]?.tag || release.tag;

export function ffmpegDir(home, release = FFMPEG_RELEASE, key = ffmpegKey(undefined, release)) {
  return path.join(home, 'runtime', `ffmpeg-${buildTag(release, key)}`);
}

const exeName = (platform = process.platform) => (platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');

export function ffmpegInstalled(home, release = FFMPEG_RELEASE) {
  const dir = ffmpegDir(home, release);
  const bin = path.join(dir, exeName());
  return fs.existsSync(path.join(dir, '.verified')) && fs.existsSync(bin) ? bin : null;
}

/**
 * Downloads and unpacks the build. `consented` must be true (the card showed size, source and license).
 * @returns {Promise<string>} the program path
 */
export async function installFfmpeg(home, key, { consented, fetchImpl, onProgress, signal, release = FFMPEG_RELEASE } = {}) {
  if (consented !== true) throw Object.assign(new Error('installing ffmpeg needs a yes'), { code: 'needs_consent' });
  const f = release.platforms[key];
  if (!f) throw Object.assign(new Error(`no ffmpeg build for ${key}`), { code: 'no_build' });
  const have = ffmpegInstalled(home, release);
  if (have) return have;
  const dir = ffmpegDir(home, release, key);
  const dl = path.join(dir, 'download');
  fs.mkdirSync(dl, { recursive: true });
  await downloadModel({ id: `ffmpeg:${f.name}`, name: f.name, files: [{ file: f.name, bytes: f.bytes, sha256: f.sha256, url: f.url }], bytes: f.bytes }, { home, dir: dl, fetchImpl, onProgress, signal });
  const bin = path.join(dir, exeName());
  const tmp = `${bin}.tmp`;
  if (f.gzip) await pipeline(fs.createReadStream(path.join(dl, f.name)), zlib.createGunzip(), fs.createWriteStream(tmp));
  else fs.copyFileSync(path.join(dl, f.name), tmp);
  fs.renameSync(tmp, bin);
  if (process.platform !== 'win32') fs.chmodSync(bin, 0o755);
  fs.writeFileSync(path.join(dir, '.verified'), JSON.stringify({ tag: buildTag(release, key), name: f.name, sha256: f.sha256 }));
  fs.rmSync(dl, { recursive: true, force: true });
  return bin;
}

/**
 * What the ffmpeg build can do: the H.264 encoder to use (libx264, else the OS encoder, else mpeg4 as
 * a last resort, which is not H.264) and whether drawtext (captions) is there.
 * @returns {Promise<{ encoder: string, h264: boolean, drawtext: boolean, subtitles: boolean }>}
 */
export function probeFfmpeg(bin, { execImpl, platform = process.platform } = {}) {
  const run = (args) => new Promise((resolve) => {
    const ex = execImpl || execFile;
    ex(bin, args, { timeout: 20000, windowsHide: true, maxBuffer: 8 << 20 }, (err, stdout) => resolve(err ? '' : String(stdout)));
  });
  return Promise.all([run(['-hide_banner', '-encoders']), run(['-hide_banner', '-filters'])]).then(([enc, fil]) => {
    const has = (name) => new RegExp(`^\\s*V[.A-Z]*\\s+${name}\\b`, 'm').test(enc);
    let encoder = 'mpeg4';
    if (has('libx264')) encoder = 'libx264';
    else if (platform === 'darwin' && has('h264_videotoolbox')) encoder = 'h264_videotoolbox';
    else if (platform === 'win32' && has('h264_mf')) encoder = 'h264_mf';
    return { encoder, h264: encoder !== 'mpeg4', drawtext: /\bdrawtext\b/.test(fil), subtitles: /\bsubtitles\b/.test(fil) };
  });
}
