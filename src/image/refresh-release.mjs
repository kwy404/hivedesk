#!/usr/bin/env node
// Pins one stable-diffusion.cpp build for local pictures (and, on capable GPUs, short video clips) and
// stores its official release assets with their SHA-256 (the "digest" field of the GitHub release assets).
// The project publishes a build for every commit on master; the newest release with every wanted asset wins.
//
//   node src/image/refresh-release.mjs [master-NNNN-hash]     writes src/image/sd-release.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'sd-release.json');
const API = 'https://api.github.com/repos/leejet/stable-diffusion.cpp/releases';

/**
 * Platform key -> asset name patterns. The CUDA build needs the CUDA runtime zip next to it.
 * There is no macOS Intel, Linux ARM or Windows ARM build in the releases: those machines get no picture engine.
 * The Windows CPU build picks AVX2 or AVX-512 at run time (one zip for every x64 CPU).
 */
export const WANTED = {
  'win-cuda-x64': [/^sd-.+-bin-win-cuda12-x64\.zip$/, /^cudart-sd-bin-win-cu12-x64\.zip$/],
  'win-vulkan-x64': [/^sd-.+-bin-win-vulkan-x64\.zip$/],
  'win-cpu-x64': [/^sd-.+-bin-win-cpu-x64\.zip$/],
  'macos-arm64': [/^sd-.+-bin-Darwin-macOS-[\d.]+-arm64\.zip$/],
  'linux-vulkan-x64': [/^sd-.+-bin-Linux-Ubuntu-[\d.]+-x86_64-vulkan\.zip$/],
  'linux-x64': [/^sd-.+-bin-Linux-Ubuntu-[\d.]+-x86_64\.zip$/]
};

/** The pinned files of a release object from the GitHub API, or null when one is missing or has no digest. */
export function pickAssets(rel) {
  const platforms = {};
  for (const [key, patterns] of Object.entries(WANTED)) {
    const files = [];
    for (const re of patterns) {
      const a = (rel.assets || []).find((x) => re.test(x.name));
      if (!a || !/^sha256:[0-9a-f]{64}$/.test(a.digest || '')) return null;
      files.push({ name: a.name, url: a.browser_download_url, bytes: a.size, sha256: a.digest.slice(7) });
    }
    platforms[key] = files;
  }
  return platforms;
}

async function main() {
  const want = process.argv[2];
  const r = await fetch(want ? `${API}/tags/${want}` : `${API}?per_page=10`, { headers: { accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const j = await r.json();
  const list = Array.isArray(j) ? j : [j];
  let rel = null;
  let platforms = null;
  for (const x of list) {
    if (x.draft || x.prerelease) continue;
    platforms = pickAssets(x);
    if (platforms) { rel = x; break; }
  }
  if (!rel) throw new Error('no release with every wanted asset and digest found');
  const out = { tag: rel.tag_name, published: rel.published_at, source: rel.html_url, license: 'MIT', platforms };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
  console.log(`wrote ${OUT}: ${rel.tag_name}, ${Object.keys(platforms).length} platforms`);
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main().catch((err) => { console.error(err.message || err); process.exit(1); });
