// The browser HiveDesk downloads when none is installed: the official Chrome for Testing build pinned in
// chromium-release.json (version, size and the SHA-256 of each archive), downloaded with resume and checked
// by downloadModel, unpacked with the same zip reader the picture engine uses. Only after a yes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadModel } from '../brain/models.js';
import { unzip } from '../image/unzip.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CHROMIUM_RELEASE = JSON.parse(fs.readFileSync(path.join(HERE, 'chromium-release.json'), 'utf8'));

/**
 * The build for this machine, or null (32 bit Windows, ARM Windows).
 * @param {{ platform?: string, arch?: string }} [hw]
 */
export function chromiumKey(hw = {}, release = CHROMIUM_RELEASE) {
  const os = hw.platform || process.platform;
  const arch = hw.arch || process.arch;
  let key = null;
  if (os === 'win32') key = arch === 'x64' ? 'win64' : null;
  else if (os === 'darwin') key = arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
  else if (os === 'linux') key = arch === 'arm64' ? 'linux-arm64' : arch === 'x64' ? 'linux64' : null;
  return key && release.platforms[key] ? key : null;
}

export function chromiumDir(home, key, release = CHROMIUM_RELEASE) {
  return path.join(home, 'runtime', `chrome-${release.version}-${key}`);
}

/** The program of the downloaded build when it is installed and verified, else null. */
export function chromiumInstalled(home, o = {}, release = CHROMIUM_RELEASE) {
  if (!home) return null;
  const key = chromiumKey(o, release);
  if (!key) return null;
  const exists = o.exists || fs.existsSync;
  const dir = chromiumDir(home, key, release);
  const exe = path.join(dir, release.platforms[key].exe);
  return exists(path.join(dir, '.verified')) && exists(exe) ? exe : null;
}

/** What the install card shows before asking: size, version, source and license. */
export function chromiumOffer(o = {}, release = CHROMIUM_RELEASE) {
  const key = chromiumKey(o, release);
  if (!key) return null;
  const f = release.platforms[key];
  return { key, version: release.version, bytes: f.bytes, source: release.source, license: release.license };
}

/**
 * Downloads, checks and unpacks the build. consented must be true.
 * @param {string} home
 * @param {{ consented?: boolean, fetchImpl?: typeof fetch, onProgress?: Function, signal?: AbortSignal, platform?: string, arch?: string, freeBytes?: number | null }} [o]
 * @returns {Promise<{ exe: string, dir: string, version: string }>}
 */
export async function installChromium(home, o = {}, release = CHROMIUM_RELEASE) {
  if (o.consented !== true) throw Object.assign(new Error('downloading the browser needs a yes'), { code: 'needs_consent' });
  const key = chromiumKey(o, release);
  if (!key) throw Object.assign(new Error('there is no browser build for this computer'), { code: 'no_build' });
  const have = chromiumInstalled(home, o, release);
  const dir = chromiumDir(home, key, release);
  if (have) return { exe: have, dir, version: release.version };
  const f = release.platforms[key];
  const dl = path.join(dir, 'download');
  fs.mkdirSync(dl, { recursive: true });
  await downloadModel({ id: `chrome:${f.name}`, name: `Chrome for Testing ${release.version}`, files: [{ file: f.name, bytes: f.bytes, sha256: f.sha256, url: f.url }], bytes: f.bytes },
    { home, dir: dl, fetchImpl: o.fetchImpl, signal: o.signal, onProgress: o.onProgress, ...(o.freeBytes !== undefined ? { freeBytes: o.freeBytes } : {}) });
  await unzip(path.join(dl, f.name), dir);
  const exe = path.join(dir, f.exe);
  if (!fs.existsSync(exe)) throw Object.assign(new Error('the browser archive has no browser program'), { code: 'bad_build' });
  if ((o.platform || process.platform) !== 'win32') { try { fs.chmodSync(exe, 0o755); } catch { /* read only */ } }
  fs.writeFileSync(path.join(dir, '.verified'), JSON.stringify({ version: release.version, name: f.name, sha256: f.sha256 }));
  fs.rmSync(dl, { recursive: true, force: true });
  return { exe, dir, version: release.version };
}
