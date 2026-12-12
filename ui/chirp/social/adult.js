// Adult mode of the Chirp world, on the window side: the settings card (off by default, turned on with an 18+
// confirmation, a PIN lock for shared computers, turned off any time) and the one step of the first run that asks
// "Voce tem 18 anos ou mais? Ativar o Modo Adulto no Mundo?" with Sim and Nao. The step is never shown to the
// study (school) profile, and never in a build without Adult mode (the engine answers available: false).
import { h, clear, icon } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { cmd, run, sheet, btn } from './common.js';

const ASKED_KEY = 'hivedesk.chirp.adultAsked';
const PENDING_KEY = 'hivedesk.chirp.adultPending';
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

/** Profiles that never see the question. */
export const NO_ADULT_PROFILES = ['study', 'school', 'minor', 'kids'];
export const mayAsk = (profile) => !NO_ADULT_PROFILES.includes(String(profile || ''));

/** The settings card: status, turn on (18+ confirmation), PIN lock, unlock, turn off. */
export function renderAdultCard(host) {
  const card = h('section', { class: 'cs-card cs-adult' });
  host.append(card);
  async function paint() {
    const s = await cmd('chirp.love.adult.status', {}).catch(() => null);
    clear(card);
    card.append(h('div', { class: 'cs-card-h' }, icon('lock'), h('b', { tx: 'chirp.social.adult.title' })));
    if (!s || !s.available) { card.append(h('p', { class: 'cs-sub', tx: 'chirp.social.adult.notInBuild' })); return; }
    card.append(h('p', { class: 'cs-sub', tx: 'chirp.social.adult.about' }), h('p', { class: 'cs-sub', tx: 'chirp.social.adult.rules' }));
    if (!s.enabled) {
      card.append(btn('chirp.social.adult.turnOn', 'check', async () => { if (await confirm18()) { await run('chirp.love.adult.enable', { confirm18: true }); paint(); } }, 'btn btn-sm btn-primary'));
      return;
    }
    card.append(h('p', { class: 'cs-state', tx: s.locked ? 'chirp.social.adult.locked' : 'chirp.social.adult.on' }));
    const row = h('div', { class: 'cs-row-btns' });
    if (s.locked) row.append(btn('chirp.social.adult.unlock', 'key', async () => { const pin = await askPin('chirp.social.adult.unlock'); if (pin) { await run('chirp.love.adult.unlock', { pin }); paint(); } }, 'btn btn-sm btn-primary'));
    else {
      row.append(btn(s.lock ? 'chirp.social.adult.lockNow' : 'chirp.social.adult.setPin', 'lock', async () => {
        if (s.lock) await run('chirp.love.adult.lockNow', {});
        else { const pin = await askPin('chirp.social.adult.setPin'); if (pin) await run('chirp.love.adult.lock', { pin }); }
        paint();
      }));
      if (s.lock) row.append(btn('chirp.social.adult.removePin', 'x', async () => { const oldPin = await askPin('chirp.social.adult.removePin'); if (oldPin) { await run('chirp.love.adult.lock', { pin: null, oldPin }); paint(); } }));
    }
    row.append(btn('chirp.social.adult.turnOff', 'power', async () => { await run('chirp.love.adult.disable', {}); paint(); }, 'btn btn-sm btn-bad'));
    card.append(row);
  }
  paint();
  return { refresh: paint };
}

/** The 18+ confirmation. */
export function confirm18() {
  return sheet(t('chirp.social.adult.confirmTitle'), (body, done) => {
    body.append(h('p', { tx: 'chirp.social.adult.confirmText' }),
      h('div', { class: 'cs-sheet-f' }, btn('chirp.social.adult.no', null, () => done(false)), btn('chirp.social.adult.yes18', 'check', () => done(true), 'btn btn-sm btn-primary')));
  });
}
function askPin(title) {
  return sheet(t(title), (body, done) => {
    const pin = h('input', { class: 'field-in', type: 'password', inputMode: 'numeric', autocomplete: 'off', maxLength: 8, tp: 'chirp.social.adult.pinHint', ta: 'chirp.social.adult.pinHint' });
    pin.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(pin.value.trim()); });
    body.append(pin, h('div', { class: 'cs-sheet-f' }, btn('chirp.social.save', 'check', () => done(pin.value.trim()), 'btn btn-sm btn-primary')));
  });
}

/** Sends an answer given before the engine was ready (first run while Chirp was still loading). */
export async function flushPending(profile) {
  const v = get(PENDING_KEY);
  if (!v) return;
  try { await cmd('chirp.love.adult.onboarding', { yes: v === 'yes', profile }); set(PENDING_KEY, ''); } catch { /* try again next time */ }
}

/**
 * The first run step: one card, two buttons. Resolves true (turned on), false (no), or null (not asked).
 * @param {{ profile?: string, force?: boolean }} o
 */
export async function askAdultOnboarding({ profile = 'all', force = false } = {}) {
  if (!mayAsk(profile)) return null;
  if (!force && get(ASKED_KEY)) return null;
  const s = await cmd('chirp.love.adult.status', {}).catch(() => ({ available: true, unknown: true }));
  if (s && s.available === false) return null;
  if (!force && s?.asked) { set(ASKED_KEY, '1'); return null; }
  return new Promise((resolve) => {
    const answer = async (yes) => {
      set(ASKED_KEY, '1');
      scrim.classList.add('out');
      setTimeout(() => scrim.remove(), 220);
      try { await cmd('chirp.love.adult.onboarding', { yes, profile }); } catch { set(PENDING_KEY, yes ? 'yes' : 'no'); }
      resolve(yes);
    };
    const scrim = h('div', { class: 'ob-scrim cs-ob', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'cs-ob-h' },
      h('div', { class: 'ob cs-ob-card' },
        h('div', { class: 'cs-ob-ic' }, icon('lock')),
        h('h1', { id: 'cs-ob-h', tx: 'chirp.social.adult.obTitle' }),
        h('p', { class: 'ob-sub', tx: 'chirp.social.adult.obText' }),
        h('div', { class: 'cs-ob-btns' },
          h('button', { type: 'button', class: 'btn btn-quiet', tx: 'chirp.social.adult.obNo', on: { click: () => answer(false) } }),
          h('button', { type: 'button', class: 'btn btn-primary', tx: 'chirp.social.adult.obYes', on: { click: () => answer(true) } })),
        h('p', { class: 'ob-foot', tx: 'chirp.social.adult.obFoot' })));
    document.body.append(scrim);
    requestAnimationFrame(() => scrim.classList.add('on'));
    scrim.querySelector('.btn-quiet')?.focus();
    scrim.addEventListener('keydown', (e) => { if (e.key === 'Escape') answer(false); });
  });
}
