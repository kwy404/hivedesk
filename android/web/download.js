// The model download manager: checks the free space before it starts, resumes where it stopped (the
// HiveNative plugin keeps a .part file and asks the server for the rest), retries a dropped connection
// a few times by itself, and when it gives up says why in plain words, with the numbers, so the screen
// can show a "Try again" button. The SHA-256 check stays in the plugin. Pure: the plugin, the phone's
// info and the clock are passed in.

const MB = 2 ** 20;
/** What the plugin keeps free besides the file (it refuses below this too). */
export const SPACE_MARGIN = 64 * MB;
/** Errors worth trying again at once; the rest need the person (space, a refused request). */
const TRANSIENT = new Set(['network', 'incomplete', 'http', 'bad_checksum']);
export const RETRY_DELAYS = Object.freeze([2000, 5000, 15000]);
/** A download that keeps moving gets a fresh set of retries after each drop, up to this many tries in all. */
export const MAX_ATTEMPTS = 40;

const err = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

/**
 * The space check: { ok, need, free } in bytes. `part` is what an earlier, stopped download already saved.
 * @param {{ size: number }} m
 * @param {{ freeDisk?: number }} info
 */
export function spaceCheck(m, info = {}, part = 0) {
  const free = Number(info.freeDisk);
  const need = Math.max(0, m.size - (part || 0)) + SPACE_MARGIN;
  if (!Number.isFinite(free) || free <= 0) return { ok: true, need, free: null };
  return { ok: free >= need, need, free };
}

/**
 * @param {{ hive: any, info: () => Promise<any>, url: (m: any) => string, sleep?: (ms: number) => Promise<void>, delays?: number[] }} o
 */
export function createDownloads(o) {
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const delays = o.delays || RETRY_DELAYS;
  let current = null; // { file, cancelled }
  let state = { phase: 'idle' };
  const listeners = new Set();
  const set = (s) => {
    state = s;
    for (const fn of listeners) { try { fn(s); } catch { /* a listener */ } }
  };

  async function partOf(m) {
    const r = await o.hive.models().catch(() => null);
    const p = (r?.models || []).find((x) => x.file === `${m.file}.part`);
    return p?.size || 0;
  }

  /**
   * Downloads one model (resolves when the file is complete and checked). Rejects with err.code:
   * no_space { need, free }, cancelled, network, http, incomplete, bad_checksum, bad_request, io.
   * @param {any} m a models.js entry
   * @param {{ onProgress?: (p: { phase: string, received?: number, total?: number, attempt?: number }) => void }} [opts]
   */
  async function get(m, opts = {}) {
    const job = { file: m.file, cancelled: false };
    current = job;
    set({ phase: 'checking', file: m.file, total: m.size });
    try {
      const space = spaceCheck(m, await o.info().catch(() => ({})), await partOf(m));
      if (!space.ok) throw err('no_space', 'there is not enough free space on the phone for this model', { need: space.need, free: space.free });
      const sub = await o.hive.addListener('download', (p) => {
        if (p?.file !== m.file || job.cancelled) return;
        set({ phase: 'downloading', file: m.file, received: p.received, total: p.total });
        opts.onProgress?.({ phase: 'download', received: p.received, total: p.total });
      });
      try {
        // On a phone network a big file drops now and then: the retries start again after every drop that came
        // after some progress (the plugin resumes the .part), and only a download that stays stuck gives up.
        let tries = 0;
        let lastGot = -1;
        for (let attempt = 0; ; attempt++) {
          try {
            set({ phase: 'downloading', file: m.file, received: state.received || 0, total: m.size, attempt });
            const r = await o.hive.download({ url: o.url(m), file: m.file, size: m.size, sha256: m.sha256 });
            set({ phase: 'done', file: m.file, total: m.size });
            return r;
          } catch (e) {
            if (job.cancelled || e?.code === 'cancelled') throw err('cancelled', 'the download was stopped');
            const code = e?.code || 'network';
            const got = state.received || 0;
            if (got > lastGot) tries = 0;
            lastGot = got;
            const status = Number(e?.data?.status) || undefined;
            // a refused request (403, 404...) does not get better by asking again; a busy server (429, 5xx) may
            const refused = code === 'http' && status >= 400 && status < 500 && status !== 408 && status !== 429;
            if (!TRANSIENT.has(code) || refused || tries >= delays.length || attempt + 1 >= MAX_ATTEMPTS) {
              throw err(code, e?.message || 'the download failed', { attempts: attempt + 1, status });
            }
            set({ phase: 'retrying', file: m.file, attempt: attempt + 1, code, received: got, total: m.size, message: e?.message || '' });
            opts.onProgress?.({ phase: 'retry', attempt: attempt + 1, message: e?.message || '' });
            await sleep(delays[tries]);
            tries++;
            if (job.cancelled) throw err('cancelled', 'the download was stopped');
          }
        }
      } finally {
        await sub?.remove?.();
      }
    } catch (e) {
      set({ phase: e.code === 'cancelled' ? 'idle' : 'failed', file: m.file, code: e.code, need: e.need, free: e.free, message: e.message });
      throw e;
    } finally {
      if (current === job) current = null;
    }
  }

  return {
    get,
    get state() { return state; },
    get busy() { return !!current; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Stops the download; the part already saved stays, so the next start continues from there. */
    async cancel() {
      if (!current) return;
      current.cancelled = true;
      await o.hive.cancelDownload().catch(() => {});
    }
  };
}
