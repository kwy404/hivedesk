// Giant model downloads: every file is cut into fixed chunks fetched in parallel with HTTP Range requests and
// written in place; a small state file next to the part records the finished chunks, so a pause, a crash or
// a dropped connection loses at most the chunks in flight. When every chunk is in, the whole file is hashed
// and must match the SHA-256 of the repository's LFS pointer before it is moved into place. Multi-part GGUF
// sets download part after part; llama.cpp loads the first part and finds the others next to it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DownloadError, MAX_PART_BYTES } from '../models.js';
import { diskFree, formatBytes } from '../hardware.js';
import { authHeaders } from './search.js';

export const CHUNK = 32 * 1024 * 1024;
export const SEGMENTS = 4;
const RETRIES = 4;

const sleep = (ms, signal) => new Promise((resolve) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

/** The state file of a part: which chunks are done. */
export function readState(file, bytes, sha256, chunk) {
  try {
    const s = JSON.parse(fs.readFileSync(`${file}.part.json`, 'utf8'));
    if (s.bytes === bytes && s.sha256 === sha256 && s.chunk === chunk && Array.isArray(s.done)) return { ...s, done: new Set(s.done) };
  } catch { /* fresh */ }
  return { bytes, sha256, chunk, done: new Set() };
}

function writeState(file, st) {
  const tmp = `${file}.part.json.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ bytes: st.bytes, sha256: st.sha256, chunk: st.chunk, done: [...st.done].sort((a, b) => a - b) }));
  fs.renameSync(tmp, `${file}.part.json`);
}

function statusError(status, name) {
  if (status === 401 || status === 403) return new DownloadError('forbidden', `Hugging Face refused ${name} (HTTP ${status}).`, 'This model may be gated: accept its terms on huggingface.co and add your token in the Models window.', { status });
  if (status === 404 || status === 410) return new DownloadError('not_found', `${name} is no longer on Hugging Face (HTTP ${status}).`, 'Search again; the repository may have moved.', { status });
  if (status === 429) return new DownloadError('rate_limited', 'Hugging Face asks to wait before downloading more (HTTP 429).', 'Resume in a few minutes; finished pieces are kept.', { status });
  if (status >= 500) return new DownloadError('server', `Hugging Face had a problem sending ${name} (HTTP ${status}).`, 'Resume in a few minutes; finished pieces are kept.', { status });
  return new DownloadError('http', `The download of ${name} failed with HTTP ${status}.`, 'Resume later.', { status });
}

async function hashFile(file, onBytes, signal) {
  const hash = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    const s = fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 });
    const stop = () => s.destroy(new DownloadError('aborted', 'The download was paused.', 'Resume to continue.'));
    signal?.addEventListener('abort', stop, { once: true });
    s.on('data', (c) => { hash.update(c); onBytes?.(c.length); }).on('end', resolve).on('error', reject);
  });
  return hash.digest('hex');
}

/**
 * Downloads one file in parallel chunks with resume.
 * @param {{ file: string, bytes: number, sha256: string, url: string }} p
 * @param {string} final the target path
 * @param {{ fetchImpl?: typeof fetch, token?: string, signal?: AbortSignal, segments?: number, chunk?: number,
 *   onBytes?: (n: number) => void, onVerify?: (n: number) => void, retryDelayMs?: number, name?: string }} o
 */
export async function downloadChunked(p, final, o = {}) {
  const f = o.fetchImpl || fetch;
  const chunk = o.chunk || CHUNK;
  const name = o.name || p.file;
  const part = `${final}.part`;
  const st = readState(final, p.bytes, p.sha256, chunk);
  const count = Math.max(1, Math.ceil(p.bytes / chunk));
  // A part without its state cannot be trusted chunk by chunk: start it over.
  if (!fs.existsSync(`${final}.part.json`) || !fs.existsSync(part)) st.done.clear();
  let fd;
  try {
    fd = fs.openSync(part, fs.existsSync(part) && st.done.size ? 'r+' : 'w');
  } catch (err) {
    throw new DownloadError(/EBUSY|EPERM|EACCES/.test(err.code || '') ? 'locked' : 'io', `Could not write ${part} (${err.code || err.message}).`, 'Check that the folder can be written, then resume.');
  }
  try {
    if (fs.fstatSync(fd).size !== p.bytes) fs.ftruncateSync(fd, p.bytes);
    if (!st.done.size) writeState(final, st);
    for (const i of st.done) o.onBytes?.(Math.min(chunk, p.bytes - i * chunk));
    const todo = [];
    for (let i = 0; i < count; i++) if (!st.done.has(i)) todo.push(i);
    let failure = null;
    const inner = new AbortController();
    const onAbort = () => inner.abort();
    o.signal?.addEventListener('abort', onAbort, { once: true });
    const worker = async () => {
      while (todo.length && !failure && !inner.signal.aborted) {
        const i = todo.shift();
        try {
          await fetchChunk(i);
          st.done.add(i);
          writeState(final, st);
        } catch (err) {
          failure ||= err;
          inner.abort();
        }
      }
    };
    const fetchChunk = async (i) => {
      const start = i * chunk;
      const end = Math.min(p.bytes, start + chunk) - 1;
      for (let tries = 0; ; tries++) {
        let got = 0;
        try {
          const res = await f(p.url, { headers: { ...authHeaders(o.token), range: `bytes=${start}-${end}` }, redirect: 'follow', signal: inner.signal });
          if (res.status !== 206) {
            await res.body?.cancel?.().catch(() => {});
            if (res.status === 200) throw new DownloadError('http', `The server of ${name} does not send pieces, so it cannot be resumed.`, 'Try again later.');
            const e = statusError(res.status, name);
            if ((res.status === 429 || res.status >= 500) && tries < RETRIES) { await sleep((o.retryDelayMs ?? 1000) * 2 ** tries, inner.signal); continue; }
            throw e;
          }
          const cr = /bytes (\d+)-(\d+)/.exec(res.headers?.get?.('content-range') || '');
          if (cr && (Number(cr[1]) !== start || Number(cr[2]) !== end)) throw new DownloadError('http', `The server sent the wrong piece of ${name}.`, 'Resume to try again.');
          let pos = start;
          for await (const c of res.body) {
            const buf = Buffer.from(c);
            if (pos + buf.length > end + 1) throw new DownloadError('checksum', `The server sent more than asked for ${name}.`, 'Resume to try again.');
            let off = 0;
            while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off, pos + off);
            pos += buf.length;
            got += buf.length;
            o.onBytes?.(buf.length);
          }
          if (pos !== end + 1) throw Object.assign(new Error('short'), { retry: true });
          return;
        } catch (err) {
          // Bytes of a failed chunk are fetched again: take them back out of the progress.
          if (got) o.onBytes?.(-got);
          if (inner.signal.aborted) throw failure || new DownloadError('aborted', 'The download was paused.', 'Resume to continue.');
          if (err?.code === 'ENOSPC') throw new DownloadError('no_disk', 'The disk is full.', 'Free some space and resume; finished pieces are kept.');
          if (err instanceof DownloadError) throw err;
          if (tries >= RETRIES) throw new DownloadError('no_network', `The connection to Hugging Face keeps dropping while downloading ${name}.`, 'Check the connection and resume; finished pieces are kept.');
          await sleep((o.retryDelayMs ?? 1000) * 2 ** tries, inner.signal);
        }
      }
    };
    const n = Math.max(1, Math.min(o.segments || SEGMENTS, 16, todo.length || 1));
    await Promise.all(Array.from({ length: n }, worker));
    o.signal?.removeEventListener('abort', onAbort);
    if (failure) throw failure;
    if (o.signal?.aborted) throw new DownloadError('aborted', 'The download was paused.', 'Resume to continue.');
  } finally {
    try { fs.closeSync(fd); } catch { /* closed */ }
  }
  const digest = await hashFile(part, o.onVerify, o.signal);
  if (digest !== String(p.sha256).toLowerCase()) {
    fs.rmSync(part, { force: true });
    fs.rmSync(`${final}.part.json`, { force: true });
    throw new DownloadError('checksum', `The downloaded file ${name} is corrupt (checksum mismatch).`, 'It was deleted; download it again.');
  }
  fs.renameSync(part, final);
  fs.rmSync(`${final}.part.json`, { force: true });
  return final;
}

/** Bytes already on disk for a file (finished, or finished chunks of a part). */
export function haveBytes(final, p, chunk = CHUNK) {
  try { if (fs.statSync(final).size === p.bytes) return p.bytes; } catch { /* not yet */ }
  if (!fs.existsSync(`${final}.part.json`)) return 0;
  const st = readState(final, p.bytes, p.sha256, chunk);
  let n = 0;
  for (const i of st.done) n += Math.min(chunk, p.bytes - i * chunk);
  return n;
}

/** Checks a variant before anything is written: every part has a SHA-256, a sane size and a safe name. */
export function checkVariant(v) {
  if (!v || !Array.isArray(v.files) || !v.files.length) throw new DownloadError('io', 'Nothing to download.', 'Pick a file.');
  if (v.complete === false) throw new DownloadError('io', `${v.name} is missing parts on Hugging Face.`, 'Pick another file.');
  for (const p of v.files) {
    if (!/^[0-9a-f]{64}$/i.test(p.sha256 || '')) throw new DownloadError('checksum', `${p.file} has no SHA-256 on Hugging Face, so it is not downloaded.`, 'Pick another file.');
    if (!Number.isSafeInteger(p.bytes) || p.bytes <= 0 || p.bytes > MAX_PART_BYTES) throw new DownloadError('too_big', `${p.file} has no size or one over ${formatBytes(MAX_PART_BYTES)}.`, 'Pick another file.');
    if (typeof p.file !== 'string' || p.file !== path.basename(p.file) || p.file.startsWith('.') || !/\.gguf$/i.test(p.file)) throw new DownloadError('io', 'A file has a bad name.', 'Pick another file.');
    if (!/^https:\/\/huggingface\.co\//.test(p.url || '')) throw new DownloadError('io', 'Only files from huggingface.co are downloaded here.', 'Pick another file.');
  }
}

/** The folder of a repository's files: <models>/hf/<owner>__<name>. */
export function repoDir(modelsDir, repo) {
  return path.join(modelsDir, 'hf', String(repo).replace('/', '__'));
}

/**
 * The download queue: jobs with pause, resume and cancel, progress through onEvent.
 * @param {{ modelsDir: string, fetchImpl?: typeof fetch, token?: () => string|null, freeBytes?: (dir: string) => number|null,
 *   onEvent?: (job: any) => void, segments?: number, chunk?: number, retryDelayMs?: number, stateFile?: string }} o
 *   stateFile: the job list kept across restarts (a giant download paused today resumes tomorrow from the list)
 */
export function createDownloads(o) {
  /** @type {Map<string, any>} */
  const jobs = new Map();
  const chunk = o.chunk || CHUNK;
  let savedKey = '';
  /** Writes the job list when a job is added, removed or changes state (not on every progress tick). */
  const persist = () => {
    if (!o.stateFile) return;
    const list = [...jobs.values()].filter((j) => j.state !== 'cancelled').map((j) => ({ id: j.id, repo: j.repo, variant: j.variant, state: j.state, path: j.path || null }));
    const key = JSON.stringify(list.map((j) => [j.id, j.state]));
    if (key === savedKey) return;
    savedKey = key;
    try {
      fs.mkdirSync(path.dirname(o.stateFile), { recursive: true });
      fs.writeFileSync(`${o.stateFile}.tmp`, JSON.stringify({ jobs: list }));
      fs.renameSync(`${o.stateFile}.tmp`, o.stateFile);
    } catch { /* the list is a convenience; the parts on disk are the truth */ }
  };
  const pub = (j) => ({ id: j.id, repo: j.repo, variant: j.variant.id, name: j.variant.name, quant: j.variant.quant, parts: j.variant.files.length, part: j.part, state: j.state, received: Math.max(0, j.received), total: j.total, verified: j.verified, bps: Math.round(j.bps), etaS: j.bps > 0 && j.state === 'running' ? Math.round((j.total - j.received) / j.bps) : null, error: j.error || null, path: j.path || null });
  const emit = (j) => { persist(); o.onEvent?.(pub(j)); };
  // The jobs of an earlier run: unfinished ones come back paused with the bytes already on disk.
  if (o.stateFile) {
    try {
      const saved = JSON.parse(fs.readFileSync(o.stateFile, 'utf8'))?.jobs || [];
      for (const s of saved) {
        if (!s?.id || !s.variant?.files?.length) continue;
        try { checkVariant(s.variant); } catch { continue; }
        const dir = repoDir(o.modelsDir, s.repo);
        const total = s.variant.files.reduce((n, p) => n + p.bytes, 0);
        const received = s.variant.files.reduce((n, p) => n + haveBytes(path.join(dir, p.file), p, chunk), 0);
        const done = s.state === 'done' && received === total;
        if (s.state === 'done' && !done) continue;
        jobs.set(s.id, { id: s.id, repo: s.repo, variant: s.variant, total, received, verified: done ? total : 0, bps: 0, part: 1, state: done ? 'done' : 'paused', path: done ? path.join(dir, s.variant.files[0].file) : null });
      }
      savedKey = JSON.stringify([...jobs.values()].map((j) => [j.id, j.state]));
    } catch { /* no list yet */ }
  }

  async function run(j) {
    const dir = repoDir(o.modelsDir, j.repo);
    fs.mkdirSync(dir, { recursive: true });
    j.ctrl = new AbortController();
    j.state = 'running';
    j.error = null;
    j.received = j.variant.files.reduce((n, p) => n + haveBytes(path.join(dir, p.file), p, chunk), 0);
    const need = j.total - j.received + 200e6;
    const free = o.freeBytes ? o.freeBytes(dir) : diskFree(dir);
    if (free != null && free < need) {
      j.state = 'error';
      j.error = { code: 'no_disk', message: `Needs ${formatBytes(need)} free, ${formatBytes(free)} left.`, need, free };
      emit(j);
      return;
    }
    emit(j);
    // Speed over the last few seconds.
    let winBytes = 0;
    let winStart = Date.now();
    let last = 0;
    const tick = (n) => {
      j.received += n;
      winBytes += n;
      const now = Date.now();
      if (now - winStart > 2000) { j.bps = winBytes / ((now - winStart) / 1000); winBytes = 0; winStart = now; }
      if (now - last > 400) { last = now; emit(j); }
    };
    try {
      let offset = 0;
      for (let i = 0; i < j.variant.files.length; i++) {
        const p = j.variant.files[i];
        const final = path.join(dir, p.file);
        j.part = i + 1;
        let have = 0;
        try { have = fs.statSync(final).size; } catch { /* not yet */ }
        if (have !== p.bytes) {
          // downloadChunked reports finished chunks again: start this file's count from the offset.
          j.received = offset;
          await downloadChunked(p, final, {
            fetchImpl: o.fetchImpl, token: o.token?.(), signal: j.ctrl.signal, segments: o.segments, chunk, retryDelayMs: o.retryDelayMs, name: p.file,
            onBytes: tick,
            onVerify: (n) => { j.verified += n; if (j.state !== 'verifying') { j.state = 'verifying'; emit(j); } }
          });
          j.state = 'running';
        } else {
          j.verified += p.bytes;
        }
        offset += p.bytes;
        j.received = offset;
      }
      j.state = 'done';
      j.bps = 0;
      j.path = path.join(dir, j.variant.files[0].file);
    } catch (err) {
      j.bps = 0;
      if (err?.code === 'aborted' && j.wanted === 'paused') j.state = 'paused';
      else if (j.wanted === 'cancelled') j.state = 'cancelled';
      else { j.state = 'error'; j.error = { code: err?.code || 'io', message: String(err?.message || err), hint: err?.hint || null }; }
    }
    j.ctrl = null;
    j.promise = null;
    if (j.state === 'cancelled') {
      for (const p of j.variant.files) {
        const final = path.join(dir, p.file);
        fs.rmSync(`${final}.part`, { force: true });
        fs.rmSync(`${final}.part.json`, { force: true });
      }
      jobs.delete(j.id);
    }
    emit(j);
  }


  const start = (j) => { j.wanted = 'running'; j.verified = 0; j.promise = run(j); return j.promise; };

  return {
    /** Queues and starts a variant; the same variant twice returns the running job. */
    add(repo, variant) {
      checkVariant(variant);
      const id = `${repo}:${variant.id}`;
      const old = jobs.get(id);
      if (old && (old.state === 'running' || old.state === 'verifying')) return pub(old);
      const j = old || { id, repo, variant, total: variant.files.reduce((n, p) => n + p.bytes, 0), received: 0, verified: 0, bps: 0, part: 1, state: 'queued' };
      jobs.set(id, j);
      start(j);
      return pub(j);
    },
    pause(id) {
      const j = jobs.get(id);
      if (!j) return null;
      j.wanted = 'paused';
      if (j.ctrl) j.ctrl.abort(); else if (j.state !== 'done') { j.state = 'paused'; emit(j); }
      return pub(j);
    },
    resume(id) {
      const j = jobs.get(id);
      if (!j || j.state === 'running' || j.state === 'verifying' || j.state === 'done') return j ? pub(j) : null;
      start(j);
      return pub(j);
    },
    cancel(id) {
      const j = jobs.get(id);
      if (!j) return false;
      j.wanted = 'cancelled';
      if (j.ctrl) j.ctrl.abort();
      else { j.state = 'cancelled'; for (const p of j.variant.files) { const f = path.join(repoDir(o.modelsDir, j.repo), p.file); fs.rmSync(`${f}.part`, { force: true }); fs.rmSync(`${f}.part.json`, { force: true }); } jobs.delete(id); emit(j); }
      return true;
    },
    /** Takes a finished job off the list (the file stays). */
    dismiss(id) {
      const j = jobs.get(id);
      if (!j || (j.state !== 'done' && j.state !== 'error')) return false;
      jobs.delete(id);
      persist();
      return true;
    },
    list: () => [...jobs.values()].map(pub),
    get: (id) => (jobs.has(id) ? pub(jobs.get(id)) : null),
    /** Resolves when the job ends (tests, the CLI). */
    wait: (id) => jobs.get(id)?.promise || Promise.resolve(),
    pauseAll() { for (const j of jobs.values()) if (j.ctrl) { j.wanted = 'paused'; j.ctrl.abort(); } }
  };
}
