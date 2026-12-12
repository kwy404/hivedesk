// The terms of use and the privacy policy: which version the person accepted and when, kept in
// <home>/legal.json on this computer (nothing is sent anywhere). The texts are TERMS.md and PRIVACY.md at the
// root of the project, the site pages (docs/terms, docs/privacy) and the in-app screen (ui/legal).
//   legal.state {}                 -> { version, accepted: { version, at, via } | null, needed }
//   legal.accept { version, via }  -> the same state (via: first-run | update | settings | android)
import fs from 'node:fs';
import path from 'node:path';

/** The version of the texts; a new version asks again. */
export const LEGAL_VERSION = '2026-12-12';
const VIA = new Set(['first-run', 'update', 'settings', 'android', 'smoke']);

export function createLegal({ home = null, now = Date.now } = {}) {
  const file = home ? path.join(home, 'legal.json') : null;
  let accepted = null;
  if (file) { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && typeof j.version === 'string') accepted = j; } catch { /* not yet */ } }
  const state = () => ({ version: LEGAL_VERSION, accepted: accepted ? { ...accepted } : null, needed: accepted?.version !== LEGAL_VERSION });
  return {
    state,
    accept(d = {}) {
      if (d.version && d.version !== LEGAL_VERSION) throw Object.assign(new Error('These are not the current terms; read them again.'), { code: 'stale' });
      accepted = { version: LEGAL_VERSION, at: new Date(now()).toISOString(), via: VIA.has(d.via) ? d.via : 'settings' };
      if (file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(accepted, null, 1)); }
      return state();
    }
  };
}

export default function legalPlugin({ bus, server, config = {} } = {}) {
  const legal = createLegal({ home: config.home || null });
  const local = (fn) => (d, client, ctx) => {
    if ((ctx?.origin?.kind || 'user') !== 'user') throw Object.assign(new Error('This is for the person at this computer.'), { code: 'forbidden' });
    return fn(d || {});
  };
  server.command('legal.state', local(() => legal.state()), { local: true });
  server.command('legal.accept', local((d) => { const s = legal.accept(d); try { bus?.live?.('legal.changed', s); } catch { /* fine */ } return s; }), { local: true });
  return legal;
}
