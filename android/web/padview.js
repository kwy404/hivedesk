// The phone as the computer's mouse, keyboard, air mouse and slide remote: the page (a full sheet with four tabs).
// The gestures and the batching are in pad.js; the events go to the paired computer with link.input(events),
// which needs the "Mouse, keyboard and slide remote" permission there (the computer shows a bar while it is used
// and Esc there pauses the phone). The phone screen stays on while the sheet is open.

import { Batcher, Touchpad, AirMouse, Laser, keyEvent, textDiff, SLIDES, MEDIA } from './pad.js';

const MEDIA_ICON = { prev_track: 'prev', play_pause: 'play', next_track: 'next', volume_down: 'minus', mute: 'mute', volume_up: 'plus' };

/**
 * Opens the sheet.
 * @param {{ h: Function, t: Function, ic: Function, sheet: Function, link: any, toast: Function, haptic?: Function, keepAwake?: Function }} o
 */
export function openPad(o) {
  const { h, t, ic, link } = o;
  const haptic = o.haptic || (() => {});
  const note = h('p', { class: 'ad-note pd-note', role: 'status', 'aria-live': 'polite' });
  const say = (key) => { note.textContent = key ? t(key) : ''; note.hidden = !key; };
  say(null);
  const batch = new Batcher({
    send: async (events) => {
      try {
        const r = await link.input(events);
        if (r?.paused) say('android.pad.paused');
        else if (note.textContent) say(null);
      } catch (err) {
        say(err?.code === 'not_granted' ? 'android.pad.notGranted' : err?.code === 'offline' ? 'android.pad.offline' : 'android.pad.offline');
        throw err;
      }
    }
  });
  const emit = (e) => batch.push(e);
  const offState = link.on?.('input.state', (b) => say(b?.paused ? 'android.pad.paused' : null));

  // ---- touchpad
  const pad = new Touchpad({ emit: (e) => { if (e.k === 'click' || e.k === 'btn') haptic('light'); emit(e); } });
  const surface = h('div', { class: 'pd-surface', role: 'application', 'aria-label': t('android.pad.tab.touchpad'), tabindex: '0' },
    h('span', { class: 'pd-hint', text: t('android.pad.hint') }));
  surface.addEventListener('touchstart', (e) => { e.preventDefault(); for (const c of e.changedTouches) pad.down(c.identifier, c.clientX, c.clientY); }, { passive: false });
  surface.addEventListener('touchmove', (e) => { e.preventDefault(); for (const c of e.changedTouches) pad.move(c.identifier, c.clientX, c.clientY); }, { passive: false });
  surface.addEventListener('touchend', (e) => { e.preventDefault(); for (const c of e.changedTouches) pad.up(c.identifier); }, { passive: false });
  surface.addEventListener('touchcancel', () => pad.cancel());
  const clickBtn = (b, key) => h('button', { type: 'button', class: 'cx-btn pd-click', tx: key, on: { click: () => { haptic('light'); emit({ k: 'click', b, n: 1 }); } } });
  const touchTab = h('div', { class: 'pd-tab' }, surface, h('div', { class: 'pd-row' }, clickBtn('left', 'android.pad.left'), clickBtn('right', 'android.pad.right')));

  // ---- keyboard: a text box whose changes are typed on the computer, a row of keys and shortcuts
  const mods = { ctrl: false, alt: false, meta: false };
  const box = h('textarea', { class: 'ad-input pd-type', rows: '3', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: t('android.pad.typeHere'), 'aria-label': t('android.pad.typeHere') });
  let before = '';
  box.addEventListener('input', () => {
    const d = textDiff(before, box.value);
    for (let i = 0; i < Math.min(d.erase, 200); i++) emit({ k: 'key', combo: 'backspace' });
    if (d.insert) {
      const parts = d.insert.split('\n');
      parts.forEach((p, i) => { if (p) emit({ k: 'text', text: p }); if (i < parts.length - 1) emit({ k: 'key', combo: 'enter' }); });
    }
    before = box.value;
    if (before.length > 500) { box.value = ''; before = ''; }
  });
  const modBtn = (m, label) => {
    const b = h('button', { type: 'button', class: 'cx-btn cx-btn-s pd-mod', 'aria-pressed': 'false', text: label, on: { click: () => { mods[m] = !mods[m]; b.setAttribute('aria-pressed', String(mods[m])); } } });
    return b;
  };
  const keyBtn = (key, label) => h('button', { type: 'button', class: 'cx-btn cx-btn-s', text: label, on: { click: () => {
    const e = keyEvent(key, mods);
    if (e) emit(e);
    for (const m of Object.keys(mods)) mods[m] = false;
    for (const b of keysRow.querySelectorAll('.pd-mod')) b.setAttribute('aria-pressed', 'false');
  } } });
  const letter = h('input', { class: 'ad-input pd-letter', maxlength: '1', 'aria-label': 'Ctrl / Alt +', placeholder: 'c' });
  letter.addEventListener('input', () => { const e = keyEvent(letter.value, mods); letter.value = ''; if (e) emit(e); });
  const keysRow = h('div', { class: 'pd-keys' },
    modBtn('ctrl', 'Ctrl'), modBtn('alt', 'Alt'), modBtn('meta', 'Win / Cmd'), letter,
    keyBtn('Escape', 'Esc'), keyBtn('Tab', 'Tab'), keyBtn('Enter', '↵'), keyBtn('Backspace', '⌫'),
    keyBtn('ArrowLeft', '←'), keyBtn('ArrowUp', '↑'), keyBtn('ArrowDown', '↓'), keyBtn('ArrowRight', '→'));
  const mediaRow = h('div', { class: 'pd-row pd-media', role: 'group', 'aria-label': t('android.pad.media') },
    ...MEDIA.map((m) => h('button', { type: 'button', class: 'cx-ib', ta: `android.pad.media.${m}`, on: { click: () => { haptic('light'); emit({ k: 'media', m }); } } }, ic(MEDIA_ICON[m] || 'play'))));
  const keysTab = h('div', { class: 'pd-tab', hidden: true }, box, keysRow, mediaRow);

  // ---- air mouse: hold the button and turn the phone
  const air = new AirMouse({ emit });
  let airOn = false;
  let lastMotion = 0;
  const onMotion = (e) => {
    const now = e.timeStamp || Date.now();
    const dt = lastMotion ? now - lastMotion : 0;
    lastMotion = now;
    if (airOn) air.rate(e.rotationRate, dt);
  };
  const hold = (on) => { airOn = on; lastMotion = 0; holdBtn.setAttribute('aria-pressed', String(on)); if (on) haptic('light'); };
  const holdBtn = h('button', { type: 'button', class: 'cx-btn pd-hold', 'aria-pressed': 'false', tx: 'android.pad.air.hold' });
  holdBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); hold(true); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) holdBtn.addEventListener(ev, () => hold(false));
  const noSensor = typeof globalThis.DeviceMotionEvent === 'undefined';
  const airTab = h('div', { class: 'pd-tab', hidden: true },
    h('p', { class: 'ad-note', tx: noSensor ? 'android.pad.air.none' : 'android.pad.air.hint' }),
    noSensor ? null : holdBtn,
    h('div', { class: 'pd-row' }, clickBtn('left', 'android.pad.left'), clickBtn('right', 'android.pad.right')));

  // ---- slides: next and previous, start and end, black screen, the laser dot
  const laser = new Laser({ emit });
  let laserOn = false;
  const onOrient = (e) => { if (laserOn) laser.aim({ alpha: e.alpha, beta: e.beta }); };
  const laserBtn = h('button', { type: 'button', class: 'cx-btn pd-hold', 'aria-pressed': 'false', tx: 'android.pad.laser' });
  laserBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); laserOn = true; laser.recenter(); laserBtn.setAttribute('aria-pressed', 'true'); haptic('light'); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) laserBtn.addEventListener(ev, () => { if (!laserOn) return; laserOn = false; laser.off(); laserBtn.setAttribute('aria-pressed', 'false'); });
  const slideBtn = (s, big) => h('button', { type: 'button', class: `cx-btn ${big ? 'pd-big' : 'cx-btn-s'}`, tx: `android.pad.slides.${s.id}`, on: { click: () => { haptic(big ? 'medium' : 'light'); emit({ k: 'gesture', g: s.g }); } } });
  const byId = Object.fromEntries(SLIDES.map((s) => [s.id, s]));
  const slidesTab = h('div', { class: 'pd-tab', hidden: true },
    h('div', { class: 'pd-row pd-slides' }, slideBtn(byId.prev, true), slideBtn(byId.next, true)),
    h('div', { class: 'pd-row' }, slideBtn(byId.start), slideBtn(byId.end), slideBtn(byId.black)),
    laserBtn);

  // ---- tabs
  const tabs = [['touchpad', touchTab], ['keyboard', keysTab], ['air', airTab], ['slides', slidesTab]];
  const bar = h('div', { class: 'pd-tabs', role: 'tablist' }, ...tabs.map(([id], i) => h('button', { type: 'button', role: 'tab', class: 'pd-tabbtn', 'aria-selected': String(i === 0), tx: `android.pad.tab.${id}`, on: { click: () => pick(id) } })));
  function pick(id) {
    tabs.forEach(([tid, el], i) => { el.hidden = tid !== id; bar.children[i].setAttribute('aria-selected', String(tid === id)); });
    if (id === 'keyboard') setTimeout(() => box.focus(), 50);
  }

  const body = h('div', { class: 'pd' }, bar, note, ...tabs.map(([, el]) => el));
  const s = o.sheet('android.pad.title', body, { full: true });
  globalThis.addEventListener?.('devicemotion', onMotion);
  globalThis.addEventListener?.('deviceorientation', onOrient);
  o.keepAwake?.(true);
  // the sheet has no close hook: stop the sensors once it left the page
  const watch = setInterval(() => {
    if (body.isConnected) return;
    clearInterval(watch);
    globalThis.removeEventListener?.('devicemotion', onMotion);
    globalThis.removeEventListener?.('deviceorientation', onOrient);
    pad.cancel();
    if (laserOn) laser.off();
    batch.flush().finally(() => batch.close());
    offState?.();
    o.keepAwake?.(false);
  }, 500);
  // a first check, so a phone without the permission sees why at once
  link.inputState?.().then((r) => say(r?.paused ? 'android.pad.paused' : null)).catch((err) => say(err?.code === 'not_granted' ? 'android.pad.notGranted' : 'android.pad.offline'));
  return s;
}
