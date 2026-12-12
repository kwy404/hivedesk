// The live build canvas window: the page the crew is building, shown live from its own origin (the frame
// server of src/canvas/frame-server.js, with ui/canvas/bridge.js inside), and over it every agent as a
// named, colored cursor that glides to the part it works on, selection frames on the sections, parts that
// pop in as they are written, speech bubbles with the agents' real thoughts, a layers panel and a
// timeline that replays the real versions of the files. A click on a part (or a drag over an area) asks
// an agent to change it. Fed only by real crew events (canvas.step live frames, canvas.timeline).

import { h, icon, clear } from '../js/dom.js';
import { register } from '../js/wm.js';
import * as wm from '../js/wm.js';
import { roleName } from '../js/store.js';
import * as net from '../js/net.js';
import { notify } from '../js/notify.js';
import { createCursor, typingDelays } from '../js/cursor.js';
import { tr, loadCanvasStrings, onLocale } from './strings.js';
import {
  fold, owners, ownerOf, ticks, indexAt, versionIndex, motionTier, pageUrl, toStage, union,
  stepWords, initials, pageAt, laneAt, parkAt
} from './logic.js';

const PAGE_W = 1280;
const AUTO_KEY = 'hivedesk.canvas.auto';
const FRAMES_KEY = 'hivedesk.canvas.frames';
const SPEED = { full: 'normal', light: 'fast', minimal: 'instant' };
const PLAY_MS = { full: 900, light: 500, minimal: 350 };
const GREY = '#8A8F98';

let cssAdded = false;
function addCss() {
  if (cssAdded || document.querySelector('link[data-canvas-css]')) return;
  cssAdded = true;
  document.head.append(h('link', { rel: 'stylesheet', href: new URL('./canvas.css', import.meta.url).href, dataset: { canvasCss: '1' } }));
}

const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* storage off */ } return null; };
const tier = () => motionTier(document.documentElement.dataset.motion, !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

// Opens the canvas once per job when the crew writes its first page (unless the user turned it off).
const autoOpened = new Set();
net.on('live', (f) => {
  if (f?.type !== 'canvas.step') return;
  const s = f.data?.step;
  if (!s || s.kind !== 'write' || s.zone !== 'page' || !s.jobId || autoOpened.has(s.jobId)) return;
  autoOpened.add(s.jobId);
  if (store(AUTO_KEY) === 'off' || wm.get('canvas')) return;
  wm.open('canvas', null, { focus: false });
});

/** Opens the canvas window (dock, menu, palette, a "watch it being built" button). */
export function openCanvas() { return wm.open('canvas'); }

register('canvas', {
  title: () => tr('canvas.title'),
  glyph: () => icon('preview'),
  size: [1040, 680],
  min: [420, 320],
  cardH: 620,
  create(ctx) {
    addCss();
    const offs = [];
    let disposed = false;
    ctx.onDispose(() => { disposed = true; for (const f of offs.splice(0)) f(); stopPlay(); for (const a of agents.values()) a.cur.destroy(); });

    // ---- state ----
    let data = { job: null, steps: [], agents: [], files: [], entry: null, jobs: [], origin: null, rootRel: '' };
    let live = true;
    let idx = -1;
    let src = '';
    let frameReady = false;
    let layout = { layers: [], docH: 0, sx: 0, sy: 0, vw: PAGE_W, vh: 0 };
    let scale = 1;
    let pendingPop = null;
    let showFrames = store(FRAMES_KEY) !== 'off';
    let selection = null;
    let playTimer = 0;
    let reqId = 0;
    const pending = new Map();
    /** workerId -> { info, cur, bubble, shown, at: { zone, x, y } } */
    const agents = new Map();
    const roster = new Map();

    // ---- view ----
    const jobSel = h('select', { class: 'cv-job', ta: 'canvas.jobAria', on: { change: () => load(jobSel.value || undefined) } });
    const statusChip = h('span', { class: 'cv-status' });
    const legend = h('div', { class: 'cv-legend', role: 'list' });
    const framesBtn = h('button', { type: 'button', class: 'ibtn cv-tog', 'aria-pressed': String(showFrames), on: { click: () => { showFrames = !showFrames; store(FRAMES_KEY, showFrames ? 'on' : 'off'); framesBtn.setAttribute('aria-pressed', String(showFrames)); drawFrames(); } } },
      h('span', { html: '<svg class="ico" viewBox="0 0 24 24"><path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/></svg>' }), h('span', { class: 'cv-tog-l' }));
    const autoBox = h('input', { type: 'checkbox', checked: store(AUTO_KEY) !== 'off', on: { change: () => store(AUTO_KEY, autoBox.checked ? 'on' : 'off') } });
    const autoLbl = h('label', { class: 'cv-auto small' }, autoBox, h('span'));
    const previewBtn = h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => wm.open('preview') } });
    const top = h('div', { class: 'cv-top' }, jobSel, statusChip, legend, h('span', { class: 'grow' }), autoLbl, framesBtn, previewBtn);

    const layersList = h('div', { class: 'cv-layers-list', role: 'tree' });
    const layersHead = h('div', { class: 'cv-layers-h' });
    const layersEl = h('aside', { class: 'cv-layers' }, layersHead, layersList);

    const iframe = h('iframe', { class: 'cv-frame', title: '', sandbox: 'allow-scripts allow-same-origin allow-forms', attrs: { tabindex: '-1' } });
    const framesLayer = h('div', { class: 'cv-frames', 'aria-hidden': 'true' });
    const dragEl = h('div', { class: 'cv-drag', hidden: true });
    const hoverEl = h('div', { class: 'cv-hover', hidden: true });
    const selEl = h('div', { class: 'cv-sel', hidden: true }, h('span', { class: 'cv-sel-l' }));
    const over = h('div', { class: 'cv-over', tabindex: '0' }, framesLayer, hoverEl, selEl, dragEl);
    const emptyEl = h('div', { class: 'cv-empty', hidden: true }, h('div', { class: 'cv-empty-t' }), h('div', { class: 'cv-empty-p' }));
    const pageEl = h('div', { class: 'cv-page' }, iframe, over, emptyEl);
    const lane = h('div', { class: 'cv-lane' }, h('span', { class: 'cv-lane-h tiny muted' }));
    const stage = h('div', { class: 'cv-stage' }, pageEl, lane);
    const askEl = h('form', { class: 'cv-ask', hidden: true });
    const main = h('div', { class: 'cv-main' }, layersEl, h('div', { class: 'cv-stage-wrap' }, stage, askEl));

    const playBtn = h('button', { type: 'button', class: 'ibtn', on: { click: () => (playTimer ? stopPlay() : play()) } });
    const range = h('input', { type: 'range', class: 'cv-range', min: '0', max: '0', value: '0', step: '1', ta: 'canvas.scrubAria', on: { input: () => scrub(Number(range.value)) } });
    const marks = h('div', { class: 'cv-marks', 'aria-hidden': 'true' });
    const liveBtn = h('button', { type: 'button', class: 'btn btn-sm cv-live', on: { click: () => goLive() } });
    const caption = h('div', { class: 'cv-cap small' });
    // Restore this step: the project's files go back to how they were at the step on screen (a backup is kept
    // and the notice offers Undo).
    const restoreBtn = h('button', { type: 'button', class: 'btn btn-sm cv-restore', hidden: true, on: { click: () => restoreHere() } });
    const time = h('div', { class: 'cv-time' }, playBtn, h('div', { class: 'cv-scrub' }, marks, range), liveBtn, restoreBtn, caption);
    const root = h('div', { class: 'cv' }, top, main, time);
    ctx.body.append(root);
    ctx.body.classList.add('cv-body');

    function paintStatic() {
      framesBtn.title = tr('canvas.framesAria');
      framesBtn.setAttribute('aria-label', tr('canvas.framesAria'));
      framesBtn.querySelector('.cv-tog-l').textContent = tr('canvas.frames');
      autoLbl.querySelector('span').textContent = tr('canvas.autoOpen');
      previewBtn.textContent = tr('canvas.openPreview');
      layersHead.textContent = tr('canvas.layers');
      lane.querySelector('.cv-lane-h').textContent = tr('canvas.files');
      iframe.title = tr('canvas.frameTitle');
      over.setAttribute('aria-label', tr('canvas.hint'));
      over.title = tr('canvas.hint');
      range.setAttribute('aria-label', tr('canvas.scrubAria'));
      jobSel.setAttribute('aria-label', tr('canvas.jobAria'));
      ctx.setTitle(tr('canvas.title'));
    }

    // ---- bridge ----
    const frameOrigin = () => { try { return new URL(data.origin).origin; } catch { return null; } };
    function post(msg) {
      const o = frameOrigin();
      if (!o || !iframe.contentWindow) return;
      try { iframe.contentWindow.postMessage({ ...msg, __hdc: 1 }, o); } catch { /* navigating */ }
    }
    function ask(msg, ms = 1500) {
      return new Promise((resolve) => {
        const id = ++reqId;
        pending.set(id, resolve);
        post({ ...msg, id });
        setTimeout(() => { if (pending.delete(id)) resolve(null); }, ms);
      });
    }
    const onMessage = (e) => {
      if (e.source !== iframe.contentWindow || e.origin !== frameOrigin()) return;
      const d = e.data;
      if (!d || d.__hdc !== 1) return;
      if (d.id && pending.has(d.id)) { const r = pending.get(d.id); pending.delete(d.id); r(d); return; }
      if (d.t === 'ready') {
        frameReady = true;
        if (pendingPop) { const p = pendingPop; pendingPop = null; setTimeout(() => popIn(p), 60); }
      } else if (d.t === 'layout') {
        layout = { layers: d.layers || [], docH: d.docH || 0, sx: d.sx || 0, sy: d.sy || 0, vw: d.vw || PAGE_W, vh: d.vh || 0 };
        drawLayers();
        drawFrames();
        placeAgents(false);
      } else if (d.t === 'scroll') {
        layout.sx = d.sx || 0;
        layout.sy = d.sy || 0;
        drawFrames();
        replaceCursors();
        if (selection) showSel(selection.node);
      }
    };
    window.addEventListener('message', onMessage);
    offs.push(() => window.removeEventListener('message', onMessage));

    const frameBox = () => ({ x: 0, y: 0, scale, sx: layout.sx, sy: layout.sy });
    const stageOf = (rect) => toStage(rect, frameBox());

    // ---- sizing ----
    function fit() {
      const w = pageEl.clientWidth || 1;
      const hgt = pageEl.clientHeight || 1;
      scale = Math.min(1, w / PAGE_W);
      iframe.style.width = `${PAGE_W}px`;
      iframe.style.height = `${Math.ceil(hgt / scale)}px`;
      iframe.style.transform = `scale(${scale})`;
      drawFrames();
      replaceCursors();
    }
    const ro = new ResizeObserver(() => fit());
    ro.observe(pageEl);
    offs.push(() => ro.disconnect());

    // ---- agents ----
    function infoOf(id) {
      return roster.get(id) || { id, name: id === 'user' ? tr('canvas.you') : id, role: '', color: GREY };
    }
    function agentOf(id) {
      let a = agents.get(id);
      if (a) return a;
      const info = infoOf(id);
      const cur = createCursor(stage, { label: info.name, color: info.color, speed: SPEED[tier()], hidden: true });
      const bubble = h('div', { class: 'cv-bub', hidden: true });
      cur.el.append(bubble);
      a = { info, cur, bubble, shown: '', at: null, typing: 0 };
      agents.set(id, a);
      return a;
    }

    async function sayIn(a, text, kind) {
      if (a.shown === text + kind) return;
      a.shown = text + kind;
      const my = ++a.typing;
      a.bubble.hidden = !text;
      a.bubble.className = `cv-bub${kind === 'review' ? ' cv-bub-review' : ''}`;
      if (!text) return;
      a.bubble.style.setProperty('--c', a.info.color);
      if (tier() !== 'full' || !live) { a.bubble.textContent = text; return; }
      const delays = typingDelays(text, { speed: 'fast' });
      let out = '';
      const chars = Array.from(text);
      for (let i = 0; i < chars.length; i++) {
        if (my !== a.typing || disposed) return;
        out += chars[i];
        a.bubble.textContent = out;
        if (delays[i]) await new Promise((r) => setTimeout(r, Math.min(delays[i], 60)));
      }
    }

    function bubbleText(state) {
      const b = state.bubble;
      if (!b) return '';
      if (b.kind === 'review') return b.passed ? tr('canvas.do.reviewOk') : `${tr('canvas.do.reviewIssues', { count: b.count })}${b.text ? `: ${b.text}` : ''}`;
      return b.text;
    }

    /** Where a cursor goes for its target: a part of the page, a card in the lane, or its resting spot. */
    async function targetPoint(id, state, order, scroll) {
      const t = state.target;
      if (t && t.zone === 'page' && t.targets.length && frameReady) {
        const r = await ask({ t: 'focus', targets: t.targets.slice(0, 6), pop: false, scroll, motion: tier() });
        const rects = (r?.rects || []).map((x) => x.rect);
        if (rects.length) {
          const first = rects[0];
          const label = t.targets[0].label || t.targets[0].css;
          return { zone: 'page', doc: { x: first.x + Math.min(28, first.w / 2), y: first.y + Math.min(20, first.h / 2) }, box: union(rects), label };
        }
      }
      if (t && (t.zone === 'files' || t.zone === 'terminal')) {
        const card = lane.querySelector(`[data-key="${CSS.escape(t.zone === 'terminal' ? 'terminal' : t.path || '')}"]`);
        if (card) {
          const s = stage.getBoundingClientRect();
          const c = card.getBoundingClientRect();
          return { zone: 'lane', pt: { x: c.left - s.left + c.width / 2, y: c.top - s.top + c.height / 2 }, box: { x: c.left - s.left, y: c.top - s.top, w: c.width, h: c.height }, label: '' };
        }
      }
      return { zone: 'park', pt: parkAt(order, pageEl.clientWidth), box: null, label: '' };
    }

    function pointOf(at) {
      if (!at) return null;
      if (at.zone === 'page') return stageOf({ ...at.doc, w: 0, h: 0 });
      return at.pt;
    }

    let placing = 0;
    /** Moves every agent to where it works at the current step (glide when following live). */
    async function placeAgents(fromStep) {
      const my = ++placing;
      const i = idx;
      const states = fold(data.steps, i, live ? { now: Date.now() } : {});
      const lastId = data.steps[i]?.workerId;
      const ids = [...states.keys()].filter((id) => id !== 'user' || states.get(id).target);
      for (const [id, a] of agents) if (!states.has(id)) { a.cur.hide(); a.cur.highlight(null); a.bubble.hidden = true; a.shown = ''; }
      const speed = SPEED[tier()];
      await Promise.all(ids.map(async (id, order) => {
        const st = states.get(id);
        const a = agentOf(id);
        a.cur.setSpeed(fromStep && live ? speed : 'instant');
        a.cur.el.classList.toggle('cv-idle', !st.active);
        const at = await targetPoint(id, st, order, fromStep && live && id === lastId);
        if (my !== placing || disposed) return;
        a.at = at;
        const p = pointOf(at);
        const box = at.box ? (at.zone === 'page' ? stageOf(at.box) : at.box) : null;
        a.cur.highlight(st.active && box ? box : null, st.active && at.label ? at.label : '');
        sayIn(a, bubbleText(st), st.bubble?.kind || '');
        if (fromStep && live && id === lastId && data.steps[i]?.kind === 'write' && tier() !== 'minimal') await a.cur.click(p.x, p.y);
        else await a.cur.moveTo(p.x, p.y);
      }));
      drawLegend(states);
    }

    function replaceCursors() {
      for (const a of agents.values()) {
        const p = pointOf(a.at);
        if (!p) continue;
        a.cur.set(p.x, p.y);
        if (a.at.zone === 'page' && a.at.box && !a.cur.el.classList.contains('cv-idle')) a.cur.highlight(stageOf(a.at.box), a.at.label);
      }
    }

    function drawLegend(states) {
      clear(legend);
      for (const id of states.keys()) {
        if (id === 'user') continue;
        const info = infoOf(id);
        const st = states.get(id);
        legend.append(h('span', { class: `cv-chip${st.active ? ' on' : ''}`, role: 'listitem', title: (info.role && roleName(info.role)) || info.name, style: { '--c': info.color } },
          h('span', { class: 'cv-dot', text: initials(info.name) }), h('span', { class: 'cv-chip-n', text: info.name })));
      }
    }

    // ---- page, frames, layers, lane ----
    function shownPage() { return pageAt(data.steps, idx, data.entry); }

    function setFrame() {
      const page = shownPage();
      if (!data.origin) { iframe.removeAttribute('src'); src = ''; return; }
      let seq = null;
      if (!live) {
        const v = versionIndex(data.steps, idx);
        seq = v >= 0 ? data.steps[v].seq : (data.job?.seq ?? 0);
      }
      const next = data.origin + pageUrl(page, data.rootRel, seq);
      emptyEl.hidden = !!page;
      if (!page) {
        emptyEl.querySelector('.cv-empty-t').textContent = data.job ? tr('canvas.noPage.title') : tr('canvas.empty.title');
        emptyEl.querySelector('.cv-empty-p').textContent = data.job ? tr('canvas.noPage.text') : tr('canvas.empty.text');
      }
      if (next === src) return;
      src = next;
      frameReady = false;
      layout = { layers: [], docH: 0, sx: 0, sy: 0, vw: PAGE_W, vh: 0 };
      drawLayers();
      drawFrames();
      if (page) iframe.src = next; else iframe.removeAttribute('src');
    }

    function drawFrames() {
      clear(framesLayer);
      if (!showFrames || !layout.layers.length) return;
      const own = owners(data.steps, idx);
      for (const l of layout.layers) {
        if (!l.frame || l.rect.w < 4 || l.rect.h < 4) continue;
        const o = ownerOf(own, l);
        if (!o) continue;
        const info = infoOf(o.workerId);
        const r = stageOf(l.rect);
        framesLayer.append(h('div', { class: 'cv-fr', style: { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`, '--c': info.color } },
          h('span', { class: 'cv-fr-l', text: `${l.label} · ${info.name}` })));
      }
    }

    function drawLayers() {
      clear(layersList);
      if (!layout.layers.length) { layersList.append(h('div', { class: 'cv-layers-empty tiny muted', text: tr('canvas.layersEmpty') })); return; }
      const own = owners(data.steps, idx);
      layout.layers.forEach((l) => {
        const o = ownerOf(own, l);
        const info = o ? infoOf(o.workerId) : null;
        const row = h('button', { type: 'button', class: 'cv-layer', role: 'treeitem', style: { paddingLeft: `${8 + Math.min(l.depth, 6) * 12}px` },
          title: info ? tr('canvas.madeBy', { name: info.name }) : l.css,
          on: {
            click: () => select(l, true),
            mouseenter: () => hoverBox(l.rect),
            mouseleave: () => hoverBox(null)
          } },
        h('span', { class: 'cv-layer-dot', style: { background: info ? info.color : 'transparent' } }),
        h('span', { class: 'cv-layer-n ellipsis', text: l.label }),
        h('span', { class: 'cv-layer-t tiny muted', text: l.tag }));
        if (selection && selection.node.css === l.css && selection.node.n === l.n) row.classList.add('on');
        layersList.append(row);
      });
    }

    function drawLane() {
      const cards = laneAt(data.steps, idx);
      lane.classList.toggle('empty', !cards.length);
      for (const el of [...lane.querySelectorAll('.cv-card')]) if (!cards.some((c) => c.key === el.dataset.key)) el.remove();
      for (const c of cards) {
        let el = lane.querySelector(`.cv-card[data-key="${CSS.escape(c.key)}"]`);
        const info = infoOf(c.workerId);
        if (!el) {
          el = h('div', { class: 'cv-card', dataset: { key: c.key } }, h('span', { class: 'cv-card-k tiny' }), h('span', { class: 'cv-card-n ellipsis' }));
          lane.append(el);
          if (tier() === 'full' && live) el.animate([{ opacity: 0, transform: 'translateY(6px) scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.16,1,.3,1)' });
        }
        el.style.setProperty('--c', info.color);
        el.classList.toggle('del', c.op === 'delete');
        el.querySelector('.cv-card-k').textContent = c.kind === 'terminal' ? tr('canvas.terminal') : tr(`canvas.kind.${c.kind}`);
        el.querySelector('.cv-card-n').textContent = c.path ? c.path.split('/').pop() : '';
        el.title = c.path || tr('canvas.terminal');
      }
    }

    async function popIn(step) {
      if (!step || disposed) return;
      const list = [...(step.pops || []), ...(step.targets || [])].slice(0, 12);
      if (!list.length) return;
      await ask({ t: 'focus', targets: list, pop: tier() !== 'minimal', scroll: true, motion: tier() });
      placeAgents(false);
    }

    // ---- timeline ----
    function drawTimeline() {
      const tk = ticks(data.steps);
      range.max = String(Math.max(0, tk.length - 1));
      const pos = tk.findIndex((k) => k >= idx);
      range.value = String(pos < 0 ? tk.length - 1 : pos);
      range.disabled = tk.length < 2;
      clear(marks);
      const n = tk.length;
      const every = Math.max(1, Math.ceil(n / 400));
      for (let j = 0; j < n; j += every) {
        const s = data.steps[tk[j]];
        const big = s.kind === 'write' || s.kind === 'job' || s.kind === 'end';
        marks.append(h('i', { class: big ? 'big' : '', style: { left: `${n > 1 ? (j / (n - 1)) * 100 : 0}%`, background: infoOf(s.workerId).color } }));
      }
      liveBtn.classList.toggle('on', live);
      liveBtn.textContent = live ? tr('canvas.live') : tr('canvas.backLive');
      liveBtn.disabled = live;
      restoreBtn.hidden = live || !data.steps[idx] || idx >= data.steps.length - 1 || data.job?.status === 'running';
      restoreBtn.textContent = tr('canvas.restore');
      restoreBtn.title = tr('canvas.restoreTip');
      playBtn.replaceChildren(h('span', { html: playTimer ? '<svg class="ico" viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>' : '<svg class="ico" viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>' }));
      const pl = playTimer ? tr('canvas.pause') : tr('canvas.play');
      playBtn.setAttribute('aria-label', pl);
      playBtn.title = pl;
      playBtn.disabled = tk.length < 2;
      const s = data.steps[idx];
      if (!s) { caption.textContent = ''; return; }
      const w = stepWords(s);
      const who = infoOf(s.workerId).name;
      caption.replaceChildren(
        h('span', { class: 'cv-cap-who', style: { color: infoOf(s.workerId).color }, text: who }),
        h('span', { class: 'ellipsis', text: ` ${tr(w.key, w.params)}` }),
        h('span', { class: 'tiny muted cv-cap-n', text: live ? '' : ` · ${tr('canvas.stepOf', { n: (pos < 0 ? n : pos + 1), total: n })}` }));
    }

    function drawStatus() {
      const st = data.job?.status;
      statusChip.textContent = st ? tr(`canvas.status.${st}`) : '';
      statusChip.dataset.s = st || '';
      clear(jobSel);
      for (const j of data.jobs) jobSel.append(h('option', { value: j.id, text: (j.request || j.id).slice(0, 60), selected: j.id === data.job?.id }));
      jobSel.hidden = !data.jobs.length;
    }

    function render(fromStep = false) {
      setFrame();
      drawLane();
      drawTimeline();
      drawStatus();
      drawFrames();
      drawLayers();
      placeAgents(fromStep);
    }

    async function restoreHere() {
      const s = data.steps[idx];
      if (!s) return;
      const pos = ticks(data.steps).findIndex((k) => k >= idx) + 1;
      restoreBtn.disabled = true;
      try {
        const r = await net.command('canvas.restore', { jobId: data.job?.id, seq: s.seq }, { timeout: 30000 });
        const n = r.written.length + r.removed.length;
        notify({
          tone: n ? 'ok' : 'info',
          title: n ? tr('canvas.restored', { n, step: pos }) : tr('canvas.restoreNone'),
          ...(r.unknown.length ? { body: tr('canvas.restoreUnknown', { n: r.unknown.length }) } : {}),
          ...(n ? { actions: [{ label: tr('canvas.restoreUndo'), run: async () => {
            try { await net.command('canvas.restore.undo', { backup: r.backup }, { timeout: 30000 }); notify({ tone: 'ok', title: tr('canvas.restoreUndone') }); } catch (err) { notify({ tone: 'bad', title: tr('canvas.restoreFail'), body: err?.message }); }
          } }] } : {})
        });
      } catch (err) {
        notify({ tone: 'bad', title: tr('canvas.restoreFail'), body: err?.message });
      } finally {
        restoreBtn.disabled = false;
      }
    }

    function scrub(pos) {
      stopPlay(true);
      const tk = ticks(data.steps);
      if (!tk.length) return;
      const k = tk[Math.max(0, Math.min(pos, tk.length - 1))];
      live = k === data.steps.length - 1 && data.job?.status !== 'running' ? live : false;
      idx = k;
      closeAsk();
      render(false);
    }

    function goLive() {
      stopPlay(true);
      live = true;
      idx = data.steps.length - 1;
      render(false);
    }

    function play() {
      const tk = ticks(data.steps);
      if (tk.length < 2) return;
      let pos = tk.findIndex((k) => k >= idx);
      if (live || pos < 0 || pos >= tk.length - 1) pos = 0;
      live = false;
      idx = tk[pos];
      const stepOnce = () => {
        pos++;
        if (pos >= tk.length) { goLive(); return; }
        idx = tk[pos];
        render(false);
        const nextStep = data.steps[idx];
        if (nextStep?.kind === 'write' && nextStep.zone === 'page') pendingPop = nextStep;
        playTimer = setTimeout(stepOnce, PLAY_MS[tier()]);
      };
      playTimer = setTimeout(stepOnce, PLAY_MS[tier()]);
      render(false);
    }

    function stopPlay(quiet) {
      if (!playTimer) return;
      clearTimeout(playTimer);
      playTimer = 0;
      if (!quiet) drawTimeline();
    }

    // ---- live steps ----
    function onStep(step, agent) {
      if (!step) return;
      if (agent?.id) roster.set(agent.id, { ...roster.get(agent.id), ...agent });
      if (step.kind === 'job' && step.jobId !== data.job?.id && (live || !data.job)) { load(step.jobId); return; }
      if (!data.job || step.jobId !== data.job.id) { if (data.jobs.every((j) => j.id !== step.jobId)) refreshJobs(); return; }
      if (data.steps.length && data.steps[data.steps.length - 1].seq >= step.seq) return;
      data.steps.push(step);
      if (step.kind === 'end') data.job.status = step.status;
      if (step.kind === 'plan') data.job.status = 'running';
      if (step.kind === 'write' && step.fileKind === 'page' && !data.entry && step.op !== 'delete') data.entry = step.path;
      if (!live) { drawTimeline(); return; }
      idx = data.steps.length - 1;
      if (step.kind === 'write' && step.zone === 'page') {
        const page = shownPage();
        const was = src;
        setFrame();
        if (src && src === was) {
          if (step.fileKind === 'style') { post({ t: 'reload', kind: 'style' }); setTimeout(() => popIn(step), 250); }
          else { frameReady = false; pendingPop = step; post({ t: 'reload', kind: 'page' }); }
        } else if (page) pendingPop = step;
      }
      drawLane();
      drawTimeline();
      drawStatus();
      placeAgents(true);
    }

    async function refreshJobs() {
      try { data.jobs = (await net.command('canvas.timeline', { jobId: data.job?.id }, { timeout: 15000 })).jobs || data.jobs; drawStatus(); } catch { /* offline */ }
    }

    async function load(jobId) {
      stopPlay(true);
      closeAsk();
      try {
        const r = await net.command('canvas.timeline', jobId ? { jobId } : {}, { timeout: 20000 });
        if (disposed) return;
        data = { job: r.job, steps: r.steps || [], agents: r.agents || [], files: r.files || [], entry: r.entry || null, jobs: r.jobs || [], origin: r.origin || null, rootRel: r.rootRel || '' };
        for (const a of data.agents) roster.set(a.id, { ...a, ...roster.get(a.id) });
        for (const [id, a] of agents) { a.cur.destroy(); agents.delete(id); }
        live = true;
        idx = data.steps.length - 1;
        src = '';
        render(false);
      } catch (err) {
        if (disposed) return;
        data = { ...data, origin: null };
        emptyEl.hidden = false;
        emptyEl.querySelector('.cv-empty-t').textContent = tr('canvas.offline');
        emptyEl.querySelector('.cv-empty-p').textContent = String(err?.message || '');
      }
    }

    offs.push(net.on('live', (f) => {
      if (f?.type === 'canvas.step') onStep(f.data?.step, f.data?.agent);
      else if (f?.type === 'canvas.asked' && f.data?.jobId && f.data.jobId !== data.job?.id && live) load(f.data.jobId);
    }));
    offs.push(net.on('hello', () => load(data.job?.id)));
    // Old bubbles fade on their own while following live.
    const tick = setInterval(() => { if (live && !disposed && data.job?.status === 'running') placeAgents(false); }, 4000);
    offs.push(() => clearInterval(tick));
    offs.push(onLocale(() => loadCanvasStrings().then(() => { paintStatic(); render(false); })));

    // ---- pointing at the page: hover, click, drag ----
    const toFrame = (e) => {
      const r = pageEl.getBoundingClientRect();
      return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale, sx: e.clientX - r.left, sy: e.clientY - r.top };
    };
    function hoverBox(rect) {
      if (!rect) { hoverEl.hidden = true; return; }
      const r = stageOf(rect);
      Object.assign(hoverEl.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
      hoverEl.hidden = false;
    }
    function showSel(node) {
      if (!node) { selEl.hidden = true; return; }
      const r = stageOf(node.rect);
      Object.assign(selEl.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
      selEl.querySelector('.cv-sel-l').textContent = node.label;
      selEl.hidden = false;
    }
    let hoverBusy = false;
    let down = null;
    over.addEventListener('pointermove', async (e) => {
      if (down) {
        const p = toFrame(e);
        if (!down.drag && Math.hypot(p.sx - down.sx, p.sy - down.sy) > 6) down.drag = true;
        if (down.drag) {
          const x = Math.min(p.sx, down.sx);
          const y = Math.min(p.sy, down.sy);
          Object.assign(dragEl.style, { left: `${x}px`, top: `${y}px`, width: `${Math.abs(p.sx - down.sx)}px`, height: `${Math.abs(p.sy - down.sy)}px` });
          dragEl.hidden = false;
        }
        return;
      }
      if (hoverBusy || !frameReady) return;
      hoverBusy = true;
      const p = toFrame(e);
      const r = await ask({ t: 'hit', x: p.x, y: p.y }, 600);
      hoverBusy = false;
      hoverBox(r?.node ? r.node.rect : null);
    });
    over.addEventListener('pointerleave', () => { if (!down) hoverBox(null); });
    over.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const p = toFrame(e);
      down = { ...p, drag: false };
      over.setPointerCapture?.(e.pointerId);
    });
    over.addEventListener('pointerup', async (e) => {
      if (!down) return;
      const d = down;
      down = null;
      dragEl.hidden = true;
      if (!frameReady) return;
      const p = toFrame(e);
      if (d.drag) {
        const rect = { x: Math.min(p.x, d.x), y: Math.min(p.y, d.y), w: Math.abs(p.x - d.x), h: Math.abs(p.y - d.y) };
        const r = await ask({ t: 'area', rect });
        const nodes = r?.nodes || [];
        const docArea = { x: rect.x + layout.sx, y: rect.y + layout.sy, w: rect.w, h: rect.h };
        selection = { node: { css: '', n: 0, label: tr('canvas.ask.area', { count: nodes.length }), rect: docArea }, nodes, area: docArea };
        showSel(selection.node);
        openAsk();
      } else {
        const r = await ask({ t: 'hit', x: p.x, y: p.y });
        if (r?.node) select(r.node, false);
        else { selection = null; showSel(null); closeAsk(); }
      }
    });
    over.addEventListener('wheel', (e) => { e.preventDefault(); post({ t: 'scrollBy', dx: e.deltaX, dy: e.deltaY }); }, { passive: false });
    over.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { selection = null; showSel(null); closeAsk(); }
      else if (e.key === 'PageDown' || e.key === 'ArrowDown') { e.preventDefault(); post({ t: 'scrollBy', dy: e.key === 'PageDown' ? 400 : 60 }); }
      else if (e.key === 'PageUp' || e.key === 'ArrowUp') { e.preventDefault(); post({ t: 'scrollBy', dy: e.key === 'PageUp' ? -400 : -60 }); }
    });

    async function select(node, scroll) {
      selection = { node };
      if (scroll) {
        const r = await ask({ t: 'focus', targets: [{ css: node.css, n: node.n }], scroll: true, motion: tier() });
        if (r?.rects?.[0]) selection.node = { ...node, rect: r.rects[0].rect };
      }
      showSel(selection.node);
      drawLayers();
      openAsk();
    }

    // ---- ask an agent ----
    function crewIds() {
      const ids = new Set();
      for (const a of roster.values()) if (a.id !== 'user') ids.add(a.id);
      return [...ids];
    }
    function closeAsk() { askEl.hidden = true; askEl.replaceChildren(); }
    function openAsk() {
      if (!selection) return;
      const node = selection.node;
      const own = node.css ? ownerOf(owners(data.steps, idx), node) : null;
      const who = h('select', { class: 'cv-ask-who' }, h('option', { value: '', text: own ? `${tr('canvas.ask.auto')} (${infoOf(own.workerId).name})` : tr('canvas.ask.auto') }),
        ...crewIds().map((id) => h('option', { value: id, text: infoOf(id).name })));
      const text = h('textarea', { class: 'cv-ask-text', rows: 3, placeholder: tr('canvas.ask.placeholder'), maxLength: 1500 });
      const status = h('div', { class: 'cv-ask-st tiny', role: 'status' });
      const send = h('button', { type: 'submit', class: 'btn btn-sm btn-primary', text: tr('canvas.ask.send') });
      askEl.replaceChildren(
        h('div', { class: 'cv-ask-h small' }, h('span', { class: 'cv-ask-label ellipsis', text: node.label }), node.text ? h('span', { class: 'tiny muted ellipsis', text: node.text }) : null),
        h('label', { class: 'cv-ask-row tiny' }, h('span', { text: tr('canvas.ask.agent') }), who),
        text,
        h('div', { class: 'cv-ask-foot' }, status, h('span', { class: 'grow' }),
          h('button', { type: 'button', class: 'btn btn-sm btn-quiet', text: tr('canvas.ask.cancel'), on: { click: () => { selection = null; showSel(null); closeAsk(); } } }), send));
      askEl.onsubmit = async (e) => {
        e.preventDefault();
        const words = text.value.trim();
        if (!words) { text.focus(); return; }
        send.disabled = true;
        const body = { text: words, path: shownPage() || undefined, jobId: data.job?.id };
        if (who.value) body.workerId = who.value;
        if (selection?.nodes) {
          body.targets = selection.nodes.map((n) => ({ css: n.css, n: n.n, label: n.label }));
          body.area = selection.area;
        } else body.target = { css: node.css, n: node.n, label: node.label, text: node.text };
        try {
          const r = await net.command('canvas.ask', body, { timeout: 20000 });
          const name = infoOf(r.workerId).name;
          notify({ title: tr('canvas.title'), body: tr(r.mode === 'note' ? 'canvas.ask.sentNote' : 'canvas.ask.sentJob', { name }), tone: 'ok', icon: 'check' });
          selection = null;
          showSel(null);
          closeAsk();
        } catch (err) {
          status.textContent = tr('canvas.ask.failed', { error: err?.message || '' });
          send.disabled = false;
        }
      };
      // Place the card next to the selection, inside the stage.
      const r = stageOf(node.rect);
      const sw = stage.clientWidth;
      const sh = stage.clientHeight;
      askEl.hidden = false;
      const w = askEl.offsetWidth || 300;
      const hh = askEl.offsetHeight || 180;
      const left = Math.max(8, Math.min(sw - w - 8, r.x));
      const below = r.y + r.h + 10;
      const topPx = below + hh < sh ? below : Math.max(8, r.y - hh - 10);
      Object.assign(askEl.style, { left: `${left}px`, top: `${Math.min(topPx, sh - hh - 8)}px` });
      text.focus();
    }

    loadCanvasStrings().then(() => {
      if (disposed) return;
      paintStatic();
      fit();
      load();
    });
  }
});
