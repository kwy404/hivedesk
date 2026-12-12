// The llama-server binary of the pinned llama.cpp build (src/brain/pool/release.js), when one is installed.
import fs from 'node:fs';
import path from 'node:path';
import { RELEASE, findBinaries } from '../brain/pool/release.js';

/** The path of an installed llama-server (any of the verified builds), or null. */
export function findLlamaServer(home) {
  const dir = path.join(home, 'runtime');
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return null; }
  // CPU builds last: a GPU build runs the small FIM model faster
  const builds = names.filter((n) => n.startsWith(`llama-${RELEASE.tag}-`)).sort((a, b) => /cpu|linux-x64$|arm64/.test(a) - /cpu|linux-x64$|arm64/.test(b));
  for (const n of builds) {
    const d = path.join(dir, n);
    if (!fs.existsSync(path.join(d, '.verified'))) continue;
    const b = findBinaries(d);
    if (b?.server) return b.server;
  }
  return null;
}
