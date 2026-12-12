#!/usr/bin/env node
// Pins one small static ffmpeg per platform for the video maker, with the SHA-256 the GitHub API
// reports for each release asset ("digest"). Source: the ffmpeg-static project, which republishes
// single file static builds (Windows from gyan.dev, Linux from johnvansickle.com, macOS builds), gzip
// compressed (20 to 30 MB each). A fixed tag is pinned: rolling "latest" builds would change their checksum.
//
//   node src/video/refresh-ffmpeg.mjs [tag]     writes src/video/ffmpeg-release.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'ffmpeg-release.json');
const REPO = 'eugeneware/ffmpeg-static';
const API = `https://api.github.com/repos/${REPO}/releases`;

/** platform key -> asset name, and the license of that build (its README and LICENSE assets say which). */
export const WANTED = {
  'win32-x64': { asset: 'ffmpeg-win32-x64.gz', license: 'GPL-3.0-or-later (gyan.dev essentials build)' },
  'linux-x64': { asset: 'ffmpeg-linux-x64.gz', license: 'GPL-3.0-or-later (johnvansickle.com static build)' },
  'linux-arm64': { asset: 'ffmpeg-linux-arm64.gz', license: 'GPL-3.0-or-later (johnvansickle.com static build)' },
  'darwin-x64': { asset: 'ffmpeg-darwin-x64.gz', license: 'LGPL-2.1-or-later or GPL-2.0-or-later, depending on the build options' },
  'darwin-arm64': { asset: 'ffmpeg-darwin-arm64.gz', license: 'LGPL-2.1-or-later or GPL-2.0-or-later, depending on the build options' }
};

/**
 * Platforms held on another release. The Linux builds of FFmpeg 6.1 (b6.1.1) have no drawtext filter (since 6.1
 * drawtext needs libharfbuzz, which those static builds leave out), so titles and captions had no font; the b6.0
 * builds have it. b6.0 predates the API digests: the SHA-256 below is of the downloaded asset.
 */
export const PINNED = {
  'linux-x64': { tag: 'b6.0', name: 'ffmpeg-linux-x64.gz', url: 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-linux-x64.gz', bytes: 28928723, sha256: '17c1ae10b52ac499180679fe6ba77e17642390c4eedb0f1e3b0ac045da55128f' },
  'linux-arm64': { tag: 'b6.0', name: 'ffmpeg-linux-arm64.gz', url: 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-linux-arm64.gz', bytes: 25131803, sha256: '2b708b2d15041d2a192c1db24c7a8a1d24f645a8242dce1c744ff2392b86ada1' }
};

export function pickAssets(rel) {
  const platforms = {};
  for (const [key, w] of Object.entries(WANTED)) {
    const pin = PINNED[key];
    if (pin) { platforms[key] = { name: pin.name, url: pin.url, bytes: pin.bytes, sha256: pin.sha256, gzip: true, license: w.license, tag: pin.tag }; continue; }
    const a = (rel.assets || []).find((x) => x.name === w.asset);
    if (!a || !/^sha256:[0-9a-f]{64}$/.test(a.digest || '')) return null;
    platforms[key] = { name: a.name, url: a.browser_download_url, bytes: a.size, sha256: a.digest.slice(7), gzip: true, license: w.license };
  }
  return platforms;
}

async function main() {
  const want = process.argv[2];
  const r = await fetch(want ? `${API}/tags/${want}` : `${API}?per_page=10`, { headers: { accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const j = await r.json();
  const list = Array.isArray(j) ? j : [j];
  for (const rel of list) {
    if (rel.draft || rel.prerelease) continue;
    const platforms = pickAssets(rel);
    if (!platforms) continue;
    const out = { tag: rel.tag_name, published: rel.published_at, source: rel.html_url, project: `https://github.com/${REPO}`, platforms };
    fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
    console.log(`wrote ${OUT}: ${rel.tag_name}, ${Object.keys(platforms).length} platforms`);
    return;
  }
  throw new Error('no release with every wanted asset and digest found');
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main().catch((err) => { console.error(err.message || err); process.exit(1); });
