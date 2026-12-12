#!/usr/bin/env node
// Compares every pinned download of the catalogs (chat models, voices, speech models, picture models) with what
// Hugging Face publishes today: the size and, for files kept in Git LFS, the SHA-256. Files of the voice catalog that
// come from a GitHub release (the natural voices: sherpa-onnx and its model packs) are compared with the release's
// own size and SHA-256 digest (GitHub API). A file the publisher
// replaced makes the download fail for everyone ("the server sent more than..."), so this runs in the smoke
// workflow and on a schedule. Needs the network. Usage: node scripts/check-downloads.mjs [--json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const imp = (p) => import(new URL(`file://${path.join(ROOT, p)}`).href);

/** Every { id, url, bytes, sha256 } a catalog pins. */
async function pinned() {
  const out = [];
  const add = (id, f) => { if (f && f.url && /^https:\/\/huggingface\.co\//.test(f.url) && f.bytes) out.push({ id, url: f.url, bytes: f.bytes, sha256: f.sha256 || null }); };
  const { allPicks } = await imp('src/brain/catalog/index.js');
  for (const p of allPicks()) for (const f of p.files || [p]) add(p.id, f);
  const { MODELS, modelParts } = await imp('src/brain/models.js');
  for (const m of MODELS) for (const f of modelParts(m)) add(m.id, f);
  const voice = await imp('src/voice/catalog.js');
  for (const list of Object.values(voice)) if (Array.isArray(list)) for (const e of list) for (const f of e.files || [e]) add(e.id || e.name, f);
  for (const list of Object.values(voice)) if (Array.isArray(list)) for (const e of list) for (const f of e.files || [e]) if (/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//.test(f.url || '') && f.bytes) out.push({ id: e.id || e.name, url: f.url, bytes: f.bytes, sha256: f.sha256 || null, gh: true });
  const img = path.join(ROOT, 'src/image/models.json');
  if (fs.existsSync(img)) {
    const walk = (v, id) => {
      if (Array.isArray(v)) return v.forEach((x) => walk(x, id));
      if (v && typeof v === 'object') { if (v.url && v.bytes) add(v.id || id, v); for (const [k, x] of Object.entries(v)) walk(x, v.id || id || k); }
    };
    walk(JSON.parse(fs.readFileSync(img, 'utf8')));
  }
  const seen = new Set();
  return out.filter((f) => !seen.has(f.url) && seen.add(f.url));
}

async function head(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(20000) });
      return { status: r.status, size: +(r.headers.get('x-linked-size') || r.headers.get('content-length') || 0), lfs: (r.headers.get('x-linked-etag') || '').replace(/"/g, '') };
    } catch (err) { if (i === 2) return { error: err.message }; }
  }
}

// GitHub release assets: one API call per release, then each file's published size and digest
const releases = new Map();
async function ghAsset(url) {
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/download\/([^/]+)\/(.+)$/.exec(url);
  if (!m) return { error: 'not a release asset link' };
  const key = `${m[1]}@${m[2]}`;
  if (!releases.has(key)) {
    releases.set(key, (async () => {
      for (let i = 0; i < 3; i++) {
        try {
          const r = await fetch(`https://api.github.com/repos/${m[1]}/releases/tags/${m[2]}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'hivedesk-check-downloads' }, signal: AbortSignal.timeout(30000) });
          if (r.status === 404) return { status: 404 };
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return { assets: (await r.json()).assets || [] };
        } catch (err) { if (i === 2) return { error: err.message }; }
      }
    })());
  }
  const rel = await releases.get(key);
  if (rel.error) return { error: rel.error };
  if (rel.status === 404) return { status: 404 };
  const a = rel.assets.find((x) => x.name === decodeURIComponent(m[3]));
  if (!a) return { status: 404 };
  return { status: 200, size: a.size, lfs: String(a.digest || '').replace(/^sha256:/, '') };
}

const files = await pinned();
const problems = [];
let i = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  while (i < files.length) {
    const f = files[i++];
    const h = f.gh ? await ghAsset(f.url) : await head(f.url);
    if (h.error) { problems.push({ ...f, problem: `not reachable: ${h.error}` }); continue; }
    if (h.status >= 400) { problems.push({ ...f, problem: `HTTP ${h.status}` }); continue; }
    if (h.size && h.size !== f.bytes) problems.push({ ...f, problem: `size ${f.bytes} in the catalog, ${h.size} published` });
    else if (f.sha256 && /^[0-9a-f]{64}$/.test(h.lfs) && h.lfs !== f.sha256) problems.push({ ...f, problem: `SHA-256 ${f.sha256.slice(0, 12)} in the catalog, ${h.lfs.slice(0, 12)} published` });
    else if (/piper-voices\/.*\.onnx\.json$/.test(f.url)) {
      // the shipped Piper runtime (2023.11.14-2) stops on a voice whose phonemes have more than one character
      try {
        const j = await (await fetch(f.url, { signal: AbortSignal.timeout(20000) })).json();
        const long = Object.keys(j.phoneme_id_map || {}).filter((k) => [...k].length !== 1);
        if (long.length) problems.push({ ...f, problem: `phonemes the shipped Piper cannot read: ${long.slice(0, 5).join(' ')}` });
      } catch (err) { problems.push({ ...f, problem: `voice settings not readable: ${err.message}` }); }
    }
  }
}));

if (process.argv.includes('--json')) console.log(JSON.stringify({ checked: files.length, problems }, null, 1));
else {
  for (const p of problems) console.log(`${p.id}: ${p.url.split('/').pop()}: ${p.problem}`);
  console.log(`downloads: ${files.length} files checked, ${problems.length} problems`);
}
process.exit(problems.length ? 1 : 0);
