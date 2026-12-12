// Engine plug-in for the owner's libraries and the error log.
//
// Commands (local user only):
//   libs.status {}          -> { libs: [{ name, use, loaded, version, dir, error, uses, last }] }
//   libs.errors { n? }      -> { file, errors: [record] }   the last structured errors of this run (src/libs/errors.js)
import { libsStatus, preloadLibs, RUNTIME_LIBS } from './index.js';
import { errorLog } from './errors.js';

export class LibsError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export default function libsPlugin({ server, config = {}, log } = {}) {
  if (!config.home) return null;
  const errors = errorLog({ home: config.home, line: log ? (s) => log(s) : undefined });
  // Sync callers (title truncation, number parsing) find these already loaded.
  preloadLibs(RUNTIME_LIBS.map((l) => l.name));
  const local = (fn) => async (d) => {
    if (d && typeof d === 'object' && d.as) throw new LibsError('forbidden', 'only the person at this computer can see this');
    return fn(d || {});
  };
  server.command('libs.status', local(() => libsStatus()));
  server.command('libs.errors', local((d) => ({ file: errors.file, errors: errors.recent(Math.max(1, Math.min(Number(d.n) || 20, 100))) })));
  return { errors, close() {} };
}
