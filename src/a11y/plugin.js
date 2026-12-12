// Accessibility choices of the person on this computer (ui/js/a11y.js): kept in <home>/a11y.json, so they stay
// when the app opens on another port or in another window. The UI keeps a copy in localStorage too.
//
// Commands (local user only):
//   a11y.get {}           -> { prefs, saved }    saved: false while nothing was chosen yet
//   a11y.set { prefs }    -> { prefs }           any partial set; normalized by ui/js/a11y-core.js
import fs from 'node:fs';
import path from 'node:path';
import { normalizePrefs, mergePrefs } from '../../ui/js/a11y-core.js';

export class A11yError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function createA11yStore(home) {
  const file = path.join(home, 'a11y.json');
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  return {
    file,
    get() { const raw = read(); return { prefs: normalizePrefs(raw), saved: !!raw }; },
    set(patch) {
      const prefs = mergePrefs(read(), patch);
      fs.mkdirSync(home, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(prefs, null, 2) + '\n');
      fs.renameSync(tmp, file);
      return { prefs };
    }
  };
}

export default function a11yPlugin({ server, config = {} }) {
  if (!config.home) return null;
  const store = createA11yStore(config.home);
  const local = (fn) => async (d) => {
    if (d && typeof d === 'object' && d.as) throw new A11yError('forbidden', 'these settings belong to the person at this computer');
    return fn(d || {});
  };
  server.command('a11y.get', local(() => store.get()));
  server.command('a11y.set', local((d) => {
    if (!d.prefs || typeof d.prefs !== 'object') throw new A11yError('bad_request', 'prefs is required');
    return store.set(d.prefs);
  }));
  return store;
}
