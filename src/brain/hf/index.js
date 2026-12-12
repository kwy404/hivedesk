// Giant model downloads from Hugging Face, for the person at this computer:
//   models.hf.search { query, sort? }            -> { results }                 GGUF repositories (public API, no key)
//   models.hf.variants { repo }                  -> { repo, variants, ... }     every quantization with its plan on this machine
//   models.hf.download { repo, variant }         -> { job }                     resumable, parallel segments, SHA-256 checked
//   models.hf.pause / resume / cancel { id }     -> { job }
//   models.hf.jobs {}                            -> { jobs }
//   models.hf.token { token }                    -> { hasToken }                optional, for gated repositories; kept in this computer only
// Live frames: models.hf.job { job } while a download runs.
// The plan of each variant (where it runs, expected tokens per second, a verdict) comes from src/brain/tune/plan.js,
// so the person sees the RAM and VRAM it needs and how fast it will be before anything downloads.
import fs from 'node:fs';
import path from 'node:path';
import { searchGguf, repoVariants, HfError } from './search.js';
import { createDownloads } from './download.js';
import { rankVariants } from '../tune/plan.js';

const bad = (msg) => new HfError('bad_request', msg);

/**
 * @param {{ bus: any, server: { command: Function }, config: { home: string }, fetchImpl?: typeof fetch,
 *   hardware?: () => Promise<any>, modelsDir?: string }} o
 */
export default function hfPlugin(o) {
  const home = o.config?.home;
  if (!home) return null;
  const dir = o.modelsDir || path.join(home, 'models', 'hf');
  const tokenFile = path.join(home, 'hf-token.json');
  const readToken = () => { try { return JSON.parse(fs.readFileSync(tokenFile, 'utf8')).token || null; } catch { return null; } };
  let token = readToken();
  const fetchImpl = o.fetchImpl;
  const live = (type, data) => { try { o.bus?.live?.(type, data); } catch { /* no window */ } };
  const downloads = createDownloads({ modelsDir: dir, fetchImpl, token: () => token, onEvent: (job) => live('models.hf.job', { job }) });
  const variantsCache = new Map();

  const hardware = async () => {
    if (o.hardware) return o.hardware();
    return (await import('../hardware.js')).detectHardware({ home });
  };

  const local = (fn) => async (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user') throw new HfError('forbidden', 'Model downloads are for the person at this computer.');
    return fn(d && typeof d === 'object' ? d : {});
  };
  const cmd = (type, fn) => o.server.command(type, local(fn), { local: true });

  cmd('models.hf.search', async (d) => ({ results: await searchGguf(String(d.query || ''), { sort: d.sort, limit: d.limit, fetchImpl, token }) }));
  cmd('models.hf.variants', async (d) => {
    const repo = String(d.repo || '');
    const r = await repoVariants(repo, { fetchImpl, token });
    variantsCache.set(repo, r);
    let hw = null;
    try { hw = await hardware(); } catch { /* plans need the hardware; without it the list still shows */ }
    const ranked = hw ? rankVariants(r.variants, hw, { params: r.params, activeParams: r.activeParams, ctx: Number(d.ctx) || 8192 }) : r.variants;
    return { ...r, variants: ranked.map((v) => ({ ...v, files: v.files.map((f) => ({ file: f.file, bytes: f.bytes, verified: !!f.sha256 })) })) };
  });
  cmd('models.hf.download', async (d) => {
    const repo = String(d.repo || '');
    const r = variantsCache.get(repo) || await repoVariants(repo, { fetchImpl, token });
    const v = r.variants.find((x) => x.id === d.variant);
    if (!v) throw bad('That file is not in this repository.');
    if (!v.complete) throw bad('Some parts of this model are missing in the repository, so it cannot be used.');
    if (r.gated && !token) throw new HfError('denied', 'This model asks you to accept its terms on Hugging Face first. Add your Hugging Face token in Settings, then try again.');
    return { job: downloads.add(repo, v) };
  });
  cmd('models.hf.pause', (d) => ({ job: downloads.pause(String(d.id || '')) }));
  cmd('models.hf.resume', (d) => ({ job: downloads.resume(String(d.id || '')) }));
  cmd('models.hf.cancel', (d) => ({ cancelled: downloads.cancel(String(d.id || '')) }));
  cmd('models.hf.jobs', () => ({ jobs: downloads.list() }));
  cmd('models.hf.token', (d) => {
    const t = String(d.token || '').trim();
    if (t && !/^hf_[A-Za-z0-9]{20,}$/.test(t)) throw bad('A Hugging Face token starts with hf_.');
    token = t || null;
    fs.mkdirSync(home, { recursive: true });
    if (token) fs.writeFileSync(tokenFile, JSON.stringify({ token }), { mode: 0o600 });
    else fs.rmSync(tokenFile, { force: true });
    return { hasToken: !!token };
  });
  cmd('models.hf.status', () => ({ hasToken: !!token, dir }));

  return {
    downloads,
    close() { downloads.pauseAll(); }
  };
}
