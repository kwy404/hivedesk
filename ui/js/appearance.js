// Appearance and use: starts the animation monitor (perf.js), restores the optional Matrix look (look.js)
// and its digital rain (rain.js), and adds the Settings section where a person picks:
//   - what they use hivedesk for (the first run choice: everyday chat, studies, programming, everything),
//     which sets the home screen and the mode hivedesk opens in,
//   - the animation quality (Automatic, Full, Light, Minimal) with what Automatic measured,
//   - the Matrix look (off by default).
// The same choices are in the Ctrl K palette. Imported once by main.js.
import { h, clear } from './dom.js';
import { t, onLocale, fmtNumber } from './i18n.js';
import { initPerf, setOverride, info, onTier, OVERRIDES } from './perf.js';
import { applyFx, savedFx, currentFx } from './look.js';
import { autoRain } from './rain.js';

const PROFILES = ['everyday', 'study', 'dev', 'all'];
const PROFILE_KEY = 'hivedesk.profile';

applyFx(savedFx(), { save: false });
initPerf().catch(() => { /* a monitor that cannot measure keeps the first guess */ });
autoRain();

const chatApi = () => globalThis.hivedeskChat || null;

function currentProfile() {
  const c = chatApi();
  if (c?.profile) return c.profile();
  try { const p = localStorage.getItem(PROFILE_KEY); return PROFILES.includes(p) ? p : 'all'; } catch { return 'all'; }
}

function changeProfile(p) {
  const c = chatApi();
  if (c?.setProfile) c.setProfile(p);
  else { try { localStorage.setItem(PROFILE_KEY, p); } catch { /* private mode */ } }
}

/** "Now: Light, 42 frames per second" for the Automatic row. */
export function tierLine(i = info()) {
  const tier = t(`look.tier.${i.tier}`);
  if (i.override !== 'auto') return t('look.tier.pinned', { tier });
  return i.fps > 0 ? t('look.tier.nowFps', { tier, fps: fmtNumber(Math.round(i.fps)) }) : t('look.tier.now', { tier });
}

function selectRow(id, title, desc, options, value, onChange, { note, action } = {}) {
  const sel = h('select', { class: 'input', id, on: { change: (e) => onChange(e.target.value) } },
    options.map(([v, label]) => h('option', { value: v, text: label, selected: v === value })));
  return h('div', { class: 'set-row' }, h('div', { class: 'grow' }, h('label', { for: id }, h('b', { text: title })), h('span', { text: desc }), note || null), action || null, sel);
}

function section(ctx) {
  const sec = h('section', { class: 'set-sec set-look', 'aria-labelledby': 'set-look-h' });
  const now = h('span', { class: 'set-look-now small muted', role: 'status' });
  const render = () => {
    const ae = document.activeElement;
    const keep = sec.contains(ae) ? ae.id : '';
    now.textContent = tierLine();
    const fxId = 'set-look-fx';
    clear(sec).append(
      h('h3', { id: 'set-look-h', text: t('look.title') }),
      selectRow('set-look-use', t('look.use'), t('look.useDesc'), PROFILES.map((p) => [p, t(`ob.${p}.title`)]), currentProfile(), (p) => { changeProfile(p); render(); },
        { action: h('button', { type: 'button', class: 'btn btn-xs btn-quiet set-look-again', text: t('look.useAgain'), on: { click: () => chatApi()?.chooseProfile?.() } }) }),
      selectRow('set-look-motion', t('look.anim'), t('look.animDesc'), OVERRIDES.map((o) => [o, t(`look.tier.${o}`)]), info().override, (v) => { setOverride(v); now.textContent = tierLine(); }, { note: now }),
      h('div', { class: 'set-row' },
        h('label', { class: 'grow', for: fxId }, h('b', { text: t('look.matrix') }), h('span', { text: t('look.matrixDesc') })),
        h('input', { type: 'checkbox', class: 'toggle toggle-primary', id: fxId, checked: currentFx() === 'matrix', on: { change: (e) => applyFx(e.target.checked ? 'matrix' : 'none') } })));
    if (keep) document.getElementById(keep)?.focus();
  };
  render();
  const offTier = onTier(() => { now.textContent = tierLine(); });
  const offLocale = onLocale(render);
  const offProfile = chatApi()?.onProfile?.(render);
  ctx?.onDispose?.(() => { offTier(); offLocale(); offProfile?.(); });
  return sec;
}

(globalThis.hivedeskSettingsSections ||= []).unshift(section);

// Ctrl K: the same switches without opening Settings.
(globalThis.hivedeskPalette ||= []).push((q = '') => {
  const group = t('look.title');
  const all = [
    { group, label: currentFx() === 'matrix' ? t('look.pal.matrixOff') : t('look.pal.matrixOn'), icon: 'design', chat: true, run: () => applyFx(currentFx() === 'matrix' ? 'none' : 'matrix') },
    ...OVERRIDES.map((o) => ({ group, label: t('look.pal.motion', { tier: t(`look.tier.${o}`) }), icon: 'sparkle', chat: true, run: () => setOverride(o) })),
    { group, label: t('look.useAgain'), icon: 'compass', chat: true, run: () => chatApi()?.chooseProfile?.() },
  ];
  const s = String(q).toLowerCase();
  return s ? all.filter((c) => c.label.toLowerCase().includes(s)) : all;
});

/**
 * The same section as a small dialog, for Chat mode (the Settings window lives on the Dev desk).
 * "All settings" moves to Dev mode and opens the full window.
 */
export async function openAppearance() {
  const { openDialog } = await import('./dialog.js');
  const offs = [];
  const sec = section({ onDispose: (fn) => offs.push(fn) });
  const all = h('div', { class: 'row set-look-foot' },
    h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: t('look.allSettings'), on: { click: async () => {
      dlg.close();
      chatApi()?.setMode?.('dev');
      const wm = await import('./wm.js');
      wm.open('settings');
    } } }));
  const dlg = openDialog({ title: t('look.title'), body: h('div', { class: 'set set-look-dlg' }, sec, all), cls: 'look-dlg', onClose: () => offs.forEach((fn) => fn()) });
  return dlg;
}

/** A quiet settings button in the top bar, shown in Chat mode only (Dev mode has the full window). */
function installButton() {
  const right = document.querySelector('.topbar .bar-right');
  if (!right || right.querySelector('.look-btn')) return !!right;
  const btn = h('button', { type: 'button', class: 'ibtn look-btn', ta: 'look.open', on: { click: () => openAppearance() } },
    h('span', { html: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>' }));
  btn.title = t('look.open');
  onLocale(() => { btn.title = t('look.open'); });
  right.prepend(btn);
  return true;
}
if (globalThis.document && !installButton()) {
  // the top bar is built after this module runs: wait for it once
  const mo = new MutationObserver(() => { if (installButton()) mo.disconnect(); });
  mo.observe(document.body || document.documentElement, { childList: true, subtree: true });
}
