// What the terminal can show, for the CLI: ttyhawk reads NO_COLOR, FORCE_COLOR, CLICOLOR, TERM=dumb, pipes, CI
// and Windows builds. Fallback: color only on a TTY without NO_COLOR and not TERM=dumb (FORCE_COLOR wins).
import { loadLib, noteUse } from './index.js';

export function plainColorLevel(stream, env = process.env) {
  const force = env.FORCE_COLOR;
  if (force !== undefined && force !== '') return force === '0' || force === 'false' ? 0 : 1;
  if (env.NO_COLOR) return 0;
  if (!stream?.isTTY) return 0;
  if (env.TERM === 'dumb') return 0;
  return 1;
}

/**
 * 0 (no color) to 3 (truecolor) for the stream the CLI writes to.
 * @param {NodeJS.WriteStream | null} [stream]
 * @param {{ env?: object }} [o]
 */
export async function colorLevel(stream = process.stdout, o = {}) {
  const lib = await loadLib('ttyhawk');
  if (lib?.colorLevel) {
    try { noteUse('ttyhawk', 'cli colors'); return lib.colorLevel(stream, o.env ? { env: o.env } : undefined); } catch { /* fall back */ }
  }
  return plainColorLevel(stream, o.env || process.env);
}
