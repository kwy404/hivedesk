// The pinned stable-diffusion.cpp build (sd-release.json, rebuilt by refresh-release.mjs): which official
// release asset fits this machine, and its install with consent, resume and SHA-256 (the GitHub digests).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadModel } from '../brain/models.js';
import { unzip } from './unzip.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SD_RELEASE = JSON.parse(fs.readFileSync(path.join(HERE, 'sd-release.json'), 'utf8'));

/**
 * The build for this machine: CUDA for NVIDIA on Windows, Vulkan for other GPUs on Windows and Linux (and
 * NVIDIA on Linux, where the release has no CUDA build), Metal on Apple Silicon, the CPU build otherwise.
 * Null when the project publishes no build for the machine (Intel Macs, ARM Linux, ARM Windows).
 * @param {{ os?: string, arch?: string, gpu?: { backend?: string } | null }} hw
 * @param {object} [release]
 * @returns {string | null}
 */
export function sdPlatformKey(hw = {}, release = SD_RELEASE) {
  const os = hw.os || process.platform;
  const arch = (hw.arch || process.arch) === 'arm64' ? 'arm64' : 'x64';
  const backend = hw.gpu?.backend || null;
  let key = null;
  if (os === 'darwin') key = arch === 'arm64' ? 'macos-arm64' : null;
  else if (os === 'win32') {
    if (arch === 'arm64') key = null;
    else if (backend === 'cuda') key = 'win-cuda-x64';
    else if (backend === 'vulkan') key = 'win-vulkan-x64';
    else key = 'win-cpu-x64';
  } else if (os === 'linux') {
    if (arch === 'arm64') key = null;
    else key = backend === 'cuda' || backend === 'vulkan' ? 'linux-vulkan-x64' : 'linux-x64';
  }
  return key && release.platforms[key] ? key : null;
}

/** The download size of a build. */
export function buildBytes(key, release = SD_RELEASE) {
  return (release.platforms[key] || []).reduce((n, f) => n + f.bytes, 0);
}

export function sdDir(home, key, release = SD_RELEASE) {
  return path.join(home, 'runtime', `sd-${release.tag}-${key}`);
}

/** The sd program in an unpacked build (sd-cli in current builds, sd in older ones). */
export function findSdBinary(dir, platform = process.platform) {
  const names = platform === 'win32' ? ['sd-cli.exe', 'sd.exe'] : ['sd-cli', 'sd'];
  let found = null;
  const walk = (d, depth) => {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const name of names) {
      const e = list.find((x) => x.isFile() && x.name === name);
      if (e && !found) { found = path.join(d, e.name); return; }
    }
    for (const e of list) if (e.isDirectory() && depth < 3 && !found) walk(path.join(d, e.name), depth + 1);
  };
  walk(dir, 0);
  return found;
}

/** The operating system a build key names (win-x64 is a Windows build wherever it was unpacked). */
const keyPlatform = (key) => (/^win/.test(String(key)) ? 'win32' : /^(mac|darwin)/.test(String(key)) ? 'darwin' : 'linux');

export function sdInstalled(home, key, release = SD_RELEASE) {
  if (!key) return null;
  const dir = sdDir(home, key, release);
  return fs.existsSync(path.join(dir, '.verified')) ? findSdBinary(dir, keyPlatform(key)) : null;
}

/**
 * Downloads (resume, SHA-256), unpacks and marks the build. `consented` must be true: the install card showed
 * the size, the source and the MIT license first.
 * @returns {Promise<{ binary: string, dir: string, tag: string }>}
 */
export async function installSd(home, key, { consented, fetchImpl, onProgress, signal, release = SD_RELEASE } = {}) {
  if (consented !== true) throw Object.assign(new Error('installing the picture engine needs a yes'), { code: 'needs_consent' });
  const files = release.platforms[key];
  if (!files) throw Object.assign(new Error(`no stable-diffusion.cpp build for ${key}`), { code: 'no_build' });
  const dir = sdDir(home, key, release);
  const have = sdInstalled(home, key, release);
  if (have) return { binary: have, dir, tag: release.tag };
  fs.mkdirSync(dir, { recursive: true });
  const dl = path.join(dir, 'download');
  const total = buildBytes(key, release);
  let offset = 0;
  for (const f of files) {
    const base = offset;
    await downloadModel({ id: `sd:${f.name}`, name: f.name, files: [{ file: f.name, bytes: f.bytes, sha256: f.sha256, url: f.url }], bytes: f.bytes },
      { home, dir: dl, fetchImpl, signal, onProgress: (p) => onProgress?.({ ...p, received: base + p.received, total }) });
    await unzip(path.join(dl, f.name), dir);
    offset += f.bytes;
  }
  const binary = findSdBinary(dir, keyPlatform(key));
  if (!binary) throw Object.assign(new Error('the stable-diffusion.cpp archive has no sd program'), { code: 'bad_build' });
  if (process.platform !== 'win32') { try { fs.chmodSync(binary, 0o755); } catch { /* read only */ } }
  fs.writeFileSync(path.join(dir, '.verified'), JSON.stringify({ tag: release.tag, files: files.map((f) => ({ name: f.name, sha256: f.sha256 })) }));
  fs.rmSync(dl, { recursive: true, force: true });
  return { binary, dir, tag: release.tag };
}
