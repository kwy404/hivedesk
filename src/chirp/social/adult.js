// Adult mode of the Chirp world: OFF by default, turned on only with an 18+ confirmation (in Settings or in the
// first run step "Voce tem 18 anos ou mais?"), and hidden behind a PIN lock on shared devices. A build without
// it (the store build) answers available: false and never turns it on.
// Hard rules stay on in every mode: all characters are adults drawn clearly adult, never real people, and the
// two hard blocks of src/policy/content.js run before every text and picture.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail, stateBox, HOUR } from './util.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const UNLOCK_MS = 2 * HOUR;

/**
 * Does this build include Adult mode? Off when HIVEDESK_FLAVOR=play, HIVEDESK_NO_ADULT=1, or build-flavor.json
 * at the app root says { "adult": false } (the store packaging writes it).
 */
export function adultBuildAllowed({ env = process.env, root = ROOT } = {}) {
  if (String(env.HIVEDESK_FLAVOR || '').toLowerCase() === 'play') return false;
  if (env.HIVEDESK_NO_ADULT === '1') return false;
  try {
    const f = JSON.parse(fs.readFileSync(path.join(root, 'build-flavor.json'), 'utf8'));
    if (f && f.adult === false) return false;
  } catch { /* no flavor file: the full build */ }
  return true;
}

const hashPin = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString('hex');
const okPin = (pin) => /^\d{4,8}$/.test(String(pin || ''));

/**
 * @param {any} chirp
 * @param {{ now?: () => number, buildAllowed?: boolean }} [o]
 */
export function createAdult(chirp, o = {}) {
  const now = o.now || (() => Date.now());
  const available = o.buildAllowed ?? adultBuildAllowed();
  const box = stateBox(chirp, 'social.adult', () => ({ enabled: false, confirmedAt: null, pin: null, salt: null, askedAt: null, answer: null }));
  let unlockedUntil = 0;

  const mirror = (s) => {
    // the core keeps chirp.settings.adult: { enabled, confirmedAt, lock }
    try { chirp?.setSettings?.({ adult: { enabled: s.enabled, confirmed: s.enabled, lock: !!s.pin } }); } catch { /* the core keeps its own copy */ }
  };

  async function status() {
    const s = await box.load();
    const locked = !!s.pin && now() >= unlockedUntil;
    return { available, enabled: available && s.enabled, confirmedAt: s.confirmedAt, lock: !!s.pin, locked, active: available && s.enabled && !locked, asked: !!s.askedAt, answer: s.answer };
  }

  return {
    available,
    status,
    /** True when adult content may be produced right now (on, confirmed, and unlocked). */
    async active() { return (await status()).active; },
    /** Turns it on. confirm18 must be true (the person said they are 18 or older). */
    async enable({ confirm18 = false, from = 'settings' } = {}) {
      if (!available) throw fail('forbidden', 'Adult mode is not part of this build.');
      if (confirm18 !== true) throw fail('bad_request', 'Adult mode needs the 18+ confirmation.');
      const s = await box.load();
      Object.assign(s, { enabled: true, confirmedAt: new Date(now()).toISOString(), askedAt: s.askedAt || new Date(now()).toISOString(), answer: from === 'onboarding' ? 'yes' : s.answer });
      mirror(s); await box.save();
      unlockedUntil = now() + UNLOCK_MS;
      return status();
    },
    async disable() {
      const s = await box.load();
      s.enabled = false; mirror(s); await box.save();
      return status();
    },
    /** The first run answer: yes turns it on (with the confirmation the question itself is), no just records it. */
    async answerOnboarding({ yes = false, profile = 'all' } = {}) {
      if (profile === 'study' || profile === 'school' || profile === 'minor') throw fail('forbidden', 'Not offered to this profile.');
      const s = await box.load();
      s.askedAt = new Date(now()).toISOString(); s.answer = yes ? 'yes' : 'no';
      await box.save();
      if (yes && available) return this.enable({ confirm18: true, from: 'onboarding' });
      return status();
    },
    /** Sets (pin) or removes (pin: null, with the old pin) the lock. */
    async setLock({ pin, oldPin } = {}) {
      const s = await box.load();
      if (s.pin && hashPin(oldPin ?? '', s.salt) !== s.pin) throw fail('forbidden', 'Wrong PIN.');
      if (pin === null || pin === '') { s.pin = null; s.salt = null; }
      else {
        if (!okPin(pin)) throw fail('bad_request', 'The PIN is 4 to 8 digits.');
        s.salt = crypto.randomBytes(16).toString('hex'); s.pin = hashPin(pin, s.salt);
        unlockedUntil = 0;
      }
      mirror(s); await box.save();
      return status();
    },
    async unlock({ pin } = {}) {
      const s = await box.load();
      if (!s.pin) return status();
      if (hashPin(pin ?? '', s.salt) !== s.pin) throw fail('forbidden', 'Wrong PIN.');
      unlockedUntil = now() + UNLOCK_MS;
      return status();
    },
    lockNow() { unlockedUntil = 0; return status(); },
  };
}
