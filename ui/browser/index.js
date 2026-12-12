// The agent browser live view: what the assistant's own browser shows right now (live frames), its cursor that
// glides to each target with the highlighted element, the step log, the URL bar and tabs, a goal box, and the
// controls to pause, take over (click, scroll and type in the picture) and hand back. A CAPTCHA, 2FA or login
// wall pauses the task with "I need you here". The engine side is src/browser/plugin.js (commands browser.*,
// live frames browser.state, browser.frame, browser.cursor, browser.target, browser.step, browser.needs_you,
// browser.done, browser.install, browser.blocked, browser.filters); its questions before purchases, logins and
// sending go through ui/mcp/confirm.js. The ad and tracker blocker shows how many requests it stopped on this
// page and offers the full EasyList and EasyPrivacy lists (downloaded only after a yes).
import { h, icon, clear, fmtBytes } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale } from '../js/i18n.js';
import { notify } from '../js/notify.js';
import { createCursor, SPEEDS } from '../js/cursor.js';
import { initConfirm } from '../mcp/confirm.js';
import { definePanel, openPanel, call } from '../js/panel.js';

/** Page coordinates of a point in the picture (the picture keeps the page's aspect ratio). */
/** The step kinds of the agent (src/browser/agent.js stepOf), each with its words in i18n wiring.browser.step.<kind>. */
export const STEP_KINDS = ['open', 'search', 'click', 'type', 'fill', 'select', 'press', 'scroll', 'scroll_up', 'read', 'extract', 'download', 'tab_new', 'tab_switch', 'tab_close', 'back', 'wait',
  'needs_you', 'resumed', 'think', 'done', 'ask', 'confirm', 'refused', 'error'];
/** The words for a step kind in the app language (an unknown kind is "Step"). */
export const stepName = (kind) => t(STEP_KINDS.includes(kind) ? `wiring.browser.step.${kind}` : 'wiring.browser.step.other');

export function toPage(px, py, shown, page) {
  if (!shown.w || !shown.h) return { x: 0, y: 0 };
  return { x: Math.round((px / shown.w) * page.w), y: Math.round((py / shown.h) * page.h) };
}

function build(host, ctx, opts = {}) {
  host.classList.add('wp');
  const S = { st: null, status: null, steps: [], page: { w: 1280, h: 800 }, needs: null, installing: null, ads: null, adsBusy: false, adsFailed: false };
  const url = h('input', { class: 'wp-in wp-grow', type: 'url', tp: 'wiring.browser.url', 'aria-label': t('wiring.browser.url') });
  const goal = h('input', { class: 'wp-in wp-grow', tp: 'wiring.browser.goal', value: opts.goal || '' });
  const tabs = h('select', { class: 'wp-sel', 'aria-label': t('wiring.browser.tabs'), on: { change: (e) => call('browser.tab', { action: 'switch', index: +e.target.value }) } });
  const img = h('img', { alt: '', draggable: false });
  const msg = h('div', { class: 'wp-shot-msg' });
  const stage = h('div', { class: 'wp-shot', tabindex: '0', 'aria-label': t('wiring.browser.view') }, img, msg);
  const cursor = createCursor(stage, { hidden: true });
  const steps = h('div', { class: 'wp-steps', 'aria-live': 'polite' });
  const needs = h('div', { class: 'wp-needs', hidden: true, role: 'alert' });
  const ctl = h('div', { class: 'wp-row' });
  const offer = h('div');
  const ads = h('div', { class: 'wp-row ab-ads' });
  const adsCount = h('span', { class: 'hchip ab-count', 'aria-live': 'polite' });
  const adsCard = h('div');
  const speed = h('select', { class: 'wp-sel', 'aria-label': t('wiring.browser.speed'), on: { change: (e) => call('browser.settings', { speed: e.target.value }) } },
    SPEEDS.map((s) => h('option', { value: s, text: t(`wiring.browser.speed.${s}`) })));

  const go = () => { const v = url.value.trim(); if (v) call('browser.open', { url: v }, { timeout: 60000 }); };
  url.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const start = async () => {
    const g = goal.value.trim();
    if (!g) return;
    S.steps = [];
    paintSteps();
    await call('browser.start', { goal: g }, { timeout: 60000 });
    refresh();
  };
  goal.addEventListener('keydown', (e) => { if (e.key === 'Enter') start(); });

  host.append(
    h('div', { class: 'wp-row' },
      h('button', { type: 'button', class: 'ibtn', ta: 'wiring.back', title: t('wiring.back'), on: { click: () => call('browser.back') } }, icon('replay')),
      url, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'wiring.browser.go', on: { click: go } }), tabs),
    h('div', { class: 'wp-row' }, goal, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.browser.start', on: { click: start } })),
    offer, needs, stage, ctl, ads, adsCard,
    h('div', { class: 'wp-row' }, h('h3', { class: 'wp-grow', tx: 'wiring.browser.steps' }), h('span', { class: 'wp-muted', tx: 'wiring.browser.speed' }), speed),
    steps);

  const mode = () => S.st?.mode || 'idle';
  const busy = () => !!S.status?.task;

  function paintCtl() {
    clear(ctl);
    const m = mode();
    const you = m === 'takeover' || m === 'needs_you';
    stage.classList.toggle('you', you);
    ctl.append(h('span', { class: `hchip ${you ? 'hchip-warn' : busy() ? 'hchip-info' : ''}`, tx: `wiring.browser.mode.${['agent', 'paused', 'takeover', 'needs_you'].includes(m) ? m : 'idle'}` }), h('span', { class: 'wp-grow' }));
    if (busy() && m === 'agent') ctl.append(h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.browser.pause', on: { click: () => call('browser.pause').then(refresh) } }));
    if (m !== 'takeover' && m !== 'needs_you') ctl.append(h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.browser.takeover', on: { click: () => call('browser.takeover').then(() => { refresh(); stage.focus(); }) } }));
    if (busy() && m !== 'agent') ctl.append(h('button', { type: 'button', class: 'btn btn-xs btn-primary', tx: 'wiring.browser.handBack', on: { click: () => call('browser.resume').then(refresh) } }));
    if (busy()) ctl.append(h('button', { type: 'button', class: 'btn btn-xs btn-bad', tx: 'wiring.browser.stop', on: { click: () => call('browser.stop').then(refresh) } }));
    msg.hidden = !!img.src;
    msg.textContent = t(S.status?.available?.found === false ? 'wiring.browser.none' : 'wiring.browser.empty');
  }

  function paintState() {
    const st = S.st;
    if (!st) return;
    if (document.activeElement !== url) url.value = st.url || '';
    clear(tabs);
    (st.tabs || []).forEach((tb, i) => tabs.append(h('option', { value: i, selected: tb.active, text: tb.title || tb.url || t('wiring.browser.newTab') })));
    tabs.hidden = (st.tabs || []).length < 2;
    if (st.speed && speed.value !== st.speed) speed.value = st.speed;
    ctx.setSub?.(st.title || '');
    if (mode() !== 'needs_you') needs.hidden = true;
    paintCtl();
  }

  function paintSteps() {
    clear(steps);
    if (!S.steps.length) { steps.append(h('div', { class: 'wp-muted', tx: 'wiring.browser.noSteps' })); return; }
    // the kind of step in the app language, then what it touched on the page (a link name, an address, a query)
    for (const s of S.steps.slice(-80)) {
      const what = s.label || s.text || '';
      steps.append(h('div', {}, h('i', { text: String(s.n) }), h('span', {}, h('b', { text: stepName(s.kind) }), what ? ' ' : null, what ? h('span', { 'data-user-content': '', translate: false, text: what }) : null)));
    }
    steps.scrollTop = steps.scrollHeight;
  }

  function paintOffer() {
    clear(offer);
    const av = S.status?.available;
    if (!av || av.found || !av.offer) return;
    const o = av.offer;
    offer.append(h('div', { class: 'wp-card' },
      h('p', { text: t('wiring.browser.offer', { version: o.version, size: fmtBytes(o.bytes), license: o.license || '' }) }),
      S.installing ? h('div', { class: 'wp-bar' }, h('i', { style: `width:${S.installing.total ? Math.round((S.installing.received / S.installing.total) * 100) : 0}%` })) : null,
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', disabled: !!S.installing, tx: 'wiring.browser.install', on: { click: async () => {
        S.installing = { received: 0, total: o.bytes };
        paintOffer();
        await call('browser.install', { consent: true }, { timeout: 3600000 });
        S.installing = null;
        refresh();
      } } }))));
  }

  function paintCount() {
    const b = S.st?.blocked || { page: S.ads?.page || 0, total: S.ads?.session || 0 };
    adsCount.hidden = !(S.ads?.enabled ?? S.st?.adblock ?? true);
    adsCount.textContent = t('wiring.browser.ads.count', { page: b.page || 0, total: b.total || 0 });
  }

  function paintAds() {
    clear(ads);
    clear(adsCard);
    const a = S.ads;
    const on = h('input', { type: 'checkbox', checked: a ? a.enabled : true, on: { change: async () => { const r = await call('browser.adblock', { enabled: on.checked }); if (r) { S.ads = r; paintAds(); } } } });
    ads.append(icon('lock'), h('label', { class: 'wp-grow' }, on, ' ', h('span', { tx: 'wiring.browser.ads.on' })), adsCount);
    paintCount();
    if (!a || !a.enabled) return;
    const lists = a.lists || [];
    const have = lists.filter((l) => l.installed);
    const stale = have.some((l) => l.stale);
    const size = lists.reduce((n, l) => n + (l.approxBytes || 0), 0);
    const get = async () => {
      S.adsBusy = true;
      S.adsFailed = false;
      paintAds();
      const r = await call('browser.adblock.update', { consent: true }, { timeout: 600000 });
      S.adsBusy = false;
      S.adsFailed = !r || !r.updated?.length;
      if (r?.status) S.ads = { ...S.ads, ...r.status };
      paintAds();
    };
    const card = h('div', { class: 'wp-card' });
    if (have.length === lists.length && lists.length) {
      card.append(h('p', { class: 'wp-muted', text: t('wiring.browser.ads.ready', { rules: a.rules || 0 }) }));
      if (stale) card.append(h('p', { tx: 'wiring.browser.ads.stale' }), h('button', { type: 'button', class: 'btn btn-sm btn-quiet', disabled: S.adsBusy, tx: 'wiring.browser.ads.update', on: { click: get } }));
    } else {
      card.append(
        h('p', { class: 'wp-muted', text: t('wiring.browser.ads.builtin', { rules: a.builtin || a.rules || 0 }) }),
        h('p', { text: t('wiring.browser.ads.offer', { size: fmtBytes(size), license: lists[0]?.license || '' }) }),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', disabled: S.adsBusy, tx: S.adsBusy ? 'wiring.browser.ads.getting' : 'wiring.browser.ads.get', on: { click: get } }));
    }
    if (S.adsFailed) card.append(h('p', { class: 'wp-err', tx: 'wiring.browser.ads.failed' }));
    adsCard.append(card);
  }

  async function refreshAds() {
    const r = await call('browser.adblock', {}, { quiet: true });
    if (r) { S.ads = r; paintAds(); }
  }

  const scale = () => ({ x: stage.clientWidth / S.page.w, y: stage.clientHeight / S.page.h });

  async function refresh() {
    const r = await call('browser.status', {}, { quiet: true });
    if (!r) { msg.hidden = false; msg.textContent = t('wiring.browser.unavailable'); return; }
    S.status = r;
    S.st = r.state || S.st;
    if (r.steps?.length) { S.steps = r.steps; paintSteps(); }
    paintOffer();
    paintState();
    paintCtl();
  }

  const off = net.on('live', (f) => {
    const d = f.data || {};
    switch (f.type) {
      case 'browser.state': S.st = d; paintState(); paintCount(); break;
      case 'browser.blocked': S.st = { ...(S.st || {}), blocked: { total: d.total, page: d.page } }; paintCount(); break;
      case 'browser.frame':
        if (d.w && d.h && (d.w !== S.page.w || d.h !== S.page.h)) { S.page = { w: d.w, h: d.h }; stage.style.aspectRatio = `${d.w} / ${d.h}`; }
        img.src = `data:image/jpeg;base64,${d.data}`;
        msg.hidden = true;
        break;
      case 'browser.cursor': {
        const k = scale();
        if (d.phase === 'hide') { cursor.hide(); break; }
        if (d.phase === 'click') cursor.click(d.x * k.x, d.y * k.y);
        else cursor.moveTo(d.x * k.x, d.y * k.y, { duration: d.ms, path: d.path?.map((p) => ({ x: p.x * k.x, y: p.y * k.y, t: p.t })) });
        break;
      }
      case 'browser.target': {
        const k = scale();
        cursor.highlight(d.box ? { x: d.box.x * k.x, y: d.box.y * k.y, w: d.box.w * k.x, h: d.box.h * k.y } : null, d.label || '');
        break;
      }
      case 'browser.step': S.steps.push(d); if (S.steps.length > 200) S.steps.shift(); paintSteps(); break;
      case 'browser.needs_you':
        needs.hidden = false;
        needs.textContent = t('wiring.browser.needsYou', { reason: d.reason || '' });
        break;
      case 'browser.done': refresh(); break;
      case 'browser.install': if (S.installing && !d.done) { S.installing = { received: d.received, total: d.total }; paintOffer(); } break;
      default: break;
    }
  });

  // Taking over: clicks, the wheel and keys in the picture go to the page.
  stage.addEventListener('click', (e) => {
    if (!stage.classList.contains('you')) return;
    const r = stage.getBoundingClientRect();
    const p = toPage(e.clientX - r.left, e.clientY - r.top, { w: r.width, h: r.height }, S.page);
    call('browser.input', { kind: 'click', x: p.x, y: p.y }, { quiet: true });
  });
  stage.addEventListener('wheel', (e) => {
    if (!stage.classList.contains('you')) return;
    e.preventDefault();
    call('browser.input', { kind: 'wheel', dy: e.deltaY }, { quiet: true });
  }, { passive: false });
  stage.addEventListener('keydown', (e) => {
    if (!stage.classList.contains('you') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length === 1) { e.preventDefault(); call('browser.input', { kind: 'text', text: e.key }, { quiet: true }); }
    else if (['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); call('browser.input', { kind: 'key', key: e.key.toLowerCase() }, { quiet: true }); }
  });

  const offL = onLocale(() => { paintCtl(); paintSteps(); paintOffer(); paintAds(); });
  ctx.onDispose?.(() => { off(); offL(); cursor.destroy(); });
  paintSteps();
  paintAds();
  refreshAds();
  refresh().then(() => { if (S.status?.available?.found !== false) call('browser.view', {}, { quiet: true, timeout: 60000 }).then((r) => { if (r) { S.status = r; S.st = r.state || S.st; paintState(); } }); });
  if (opts.goal) start();
}

definePanel({ id: 'agent-browser', titleKey: 'wiring.browser.title', icon: 'globe', size: [980, 700], min: [320, 420], build });

/** Opens the live view; with a goal the assistant starts on it. */
export const open = (o = {}) => openPanel('agent-browser', o);

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  initConfirm();
  (globalThis.hivedeskPalette ||= []).push((q = '') => {
    const group = t('wiring.browser.title');
    const out = [{ group, label: t('wiring.browser.open'), icon: 'globe', run: () => open() }];
    if (q && q.trim().length > 8) out.push({ group, label: t('wiring.browser.do', { goal: q.trim().slice(0, 60) }), icon: 'globe', run: () => open({ goal: q.trim() }) });
    return out;
  });
  window.hivedeskChat?.addFeatures?.({ browser: ({ text } = {}) => open({ goal: text || '' }) });
  net.on('live', (f) => {
    if (f.type === 'browser.needs_you') notify({ title: t('wiring.browser.needsTitle'), body: f.data?.reason || '', tone: 'warn', sound: 'approval', sticky: true, key: 'browser-needs', actions: [{ label: t('wiring.open'), primary: true, run: () => open() }] });
  });
  window.hivedeskBrowser = { open };
}
