// The editor's controller: the start page (projects, new project by shape), the editing screen (toolbar, media
// bin, preview, inspector, timeline), undo and redo, saving as you work, playback with J/K/L, and the
// keyboard. The project model and its edits come from the engine (lib.js), so every edit here is the same
// edit the engine knows.
import { h, icon, clear, ago } from '../js/dom.js';
import { t, onLocale, fmtBytes } from '../js/i18n.js';
import * as net from '../js/net.js';
import { call, ask } from '../js/panel.js';
import { notify } from '../js/notify.js';
import { lib } from './lib.js';
import { createPreview } from './preview.js';
import { createTimeline } from './timeline.js';
import { createInspector } from './inspector.js';
import { openExport, openTool, installCard } from './dialogs.js';
import { createSide, TOOLS, KEY_PRESETS, keyPreset, setKeyPreset } from './pro.js';

const SAVE_MS = 1500;
const HISTORY = 100;
const LONG = { timeout: 600000 };
const NEW_SHAPES = ['youtube', 'instagram_reels', 'instagram_feed_45', 'instagram_feed_11', 'tiktok', 'youtube_shorts'];
export const fmtTime = (s, fps = 30) => {
  const v = Math.max(0, Number(s) || 0);
  const m = Math.floor(v / 60), sec = Math.floor(v % 60), f = Math.floor((v % 1) * fps);
  return `${m}:${String(sec).padStart(2, '0')}.${String(f).padStart(2, '0')}`;
};

/**
 * Builds the editor in host. Returns { handle(o), dispose() }.
 * @param {HTMLElement} host
 * @param {{ setSub?: (s: string) => void, onDispose?: Function }} ctx
 * @param {object} opts see index.js open()
 */
export function build(host, ctx, opts = {}) {
  host.classList.add('vs');
  const S = {
    view: 'home', lib: null, status: null, project: null, history: [], future: [], coalesce: null, dirty: false,
    media: new Map(), sel: new Set(), t: 0, playing: false, rate: 1, pps: 60, safe: true, error: null, saving: null, projects: null,
    labels: [], tool: 'select', snap: true, inPoint: null, outPoint: null, clipboard: null, keys: keyPreset(),
    analysis: null // the last analysis (beats and best moments drawn on the ruler while its clip is unchanged)
  };
  const offs = [];
  let saveTimer = 0;
  let raf = 0;
  let clock = null;
  let parts = null;

  const ctl = {
    S,
    get lib() { return S.lib; },
    get project() { return S.project; },
    media: (id) => S.media.get(id),
    /** Replaces the project; a new history step unless coalesce matches the last one (slider drags). */
    commit(p, { coalesce = null, history = true, label = null } = {}) {
      if (!p || p === S.project) return;
      if (history) {
        const now = Date.now();
        if (!(coalesce && S.coalesce && S.coalesce.key === coalesce && now - S.coalesce.at < 900)) {
          S.history.push(S.project);
          S.labels.push(label || (coalesce ? 'adjust' : 'edit'));
          if (S.history.length > HISTORY) { S.history.shift(); S.labels.shift(); }
          S.future = [];
        }
        S.coalesce = coalesce ? { key: coalesce, at: now } : null;
      }
      S.project = p;
      for (const id of [...S.sel]) if (!p.clips.some((c) => c.id === id)) S.sel.delete(id);
      scheduleSave();
      refresh();
    },
    edit(fn, o) {
      try { ctl.commit(fn(S.project), o); } catch (err) { notify({ title: t('vs.cant'), body: String(err.message || err), tone: 'warn' }); }
    },
    /** Goes back to the state before history step i (several undos at once). */
    undoTo(i) { while (S.history.length > i) undo(); },
    redoN(n) { for (let k = 0; k < n; k++) redo(); },
    select(ids, { add = false } = {}) {
      if (!add) S.sel.clear();
      for (const id of [].concat(ids || [])) { if (add && S.sel.has(id)) S.sel.delete(id); else if (id) S.sel.add(id); }
      parts?.timeline.update();
      parts?.inspector.update();
    },
    selected: () => S.project?.clips.find((c) => S.sel.has(c.id)) || null,
    seek(time) {
      S.t = Math.max(0, Math.min(Number(time) || 0, duration() + 0.0001));
      if (S.playing) clock = { at: performance.now(), t: S.t };
      parts?.preview.draw(S.t, S.playing);
      parts?.side.frame();
      parts?.timeline.playhead();
      parts?.inspector.time();
      paintTime();
    },
    duration: () => duration(),
    refresh: () => refresh(),
    play, pause, toggle: () => (S.playing ? pause() : play()),
    addMedia: (m, at) => addMediaClip(m, at),
    run: runTool
  };

  const duration = () => (S.project && S.lib ? S.lib.model.projectDuration(S.project) : 0);

  /* ---------- loading ---------- */
  async function start() {
    clear(host);
    host.append(h('div', { class: 'wp-empty', role: 'status', tx: 'vs.loading' }));
    try { S.lib = await lib(); } catch (err) { S.error = String(err?.message || err); }
    S.status = await call('studio.status', {}, { quiet: true });
    offs.push(net.on('live', onLive));
    if (!S.lib) { paintError(); return; }
    await handle(opts);
  }

  async function handle(o = {}) {
    if (o.id) return openProject(o.id);
    if (o.preset || o.imageIds || o.videoIds) {
      await newProject(o.preset || 'youtube');
      for (const id of o.imageIds || []) { const m = await call('studio.media.add', { imageId: id }, LONG); if (m?.id) addMediaClip(m); }
      for (const id of o.videoIds || []) { const m = await call('studio.media.add', { videoId: id }, LONG); if (m?.id) addMediaClip(m); }
      return;
    }
    return home();
  }

  function onLive(f) {
    const type = f?.type || '';
    const d = f?.data || {};
    if (type === 'studio.media' && d.media) { S.media.set(d.media.id, d.media); parts?.bin.update(); parts?.timeline.update(); }
    if (type === 'video.download' && d.id === 'ffmpeg' && (d.done || d.error)) { call('studio.status', {}, { quiet: true }).then((s) => { if (s) { S.status = s; if (S.view === 'home') paintHome(); } }); }
  }

  function paintError() {
    clear(host);
    host.append(h('div', { class: 'wp' }, h('div', { class: 'wp-card', role: 'alert' }, h('h3', { tx: 'vs.noEngine' }), h('p', { class: 'wp-muted', text: S.error || '' }))));
  }

  /* ---------- start page ---------- */
  async function home() {
    await flush();
    disposeEditor();
    S.view = 'home';
    S.project = null;
    ctx.setSub?.('');
    paintHome();
    const r = await call('studio.project.list', {}, { quiet: true });
    S.projects = r?.projects || [];
    if (S.view === 'home') paintHome();
  }

  function paintHome() {
    clear(host);
    const presets = S.status?.presets || S.lib.presets.PRESETS.map(S.lib.presets.describePreset);
    const shape = (id) => {
      const p = presets.find((x) => x.id === id);
      if (!p) return null;
      const k = 40 / Math.max(p.width, p.height);
      return h('button', { type: 'button', class: 'vs-new', on: { click: () => newProject(id) } },
        h('span', { class: 'vs-new-f' }, h('i', { style: `width:${Math.round(p.width * k)}px;height:${Math.round(p.height * k)}px` })),
        h('span', { class: 'vs-new-n', text: p.name }), h('span', { class: 'wp-muted', text: `${p.aspect} · ${p.width}x${p.height}` }));
    };
    const ff = S.status?.ffmpeg;
    host.append(h('div', { class: 'wp vs-home' },
      ff && !ff.installed ? installCard(S.status, () => call('studio.status', {}, { quiet: true }).then((s) => { if (s) { S.status = s; paintHome(); } })) : null,
      h('section', { class: 'vs-sec' }, h('h3', { tx: 'vs.home.new' }), h('p', { class: 'wp-muted', tx: 'vs.home.newHint' }), h('div', { class: 'vs-news' }, NEW_SHAPES.map(shape))),
      h('section', { class: 'vs-sec' }, h('h3', { tx: 'vs.home.mine' }), projectsList())));
  }

  function projectsList() {
    if (!S.projects) return h('div', { class: 'wp-empty', role: 'status', tx: 'vs.loading' });
    if (!S.projects.length) return h('p', { class: 'wp-muted', tx: 'vs.home.none' });
    return h('div', { class: 'vs-projects' }, S.projects.map((p) => h('div', { class: 'vs-proj' },
      h('button', { type: 'button', class: 'vs-proj-open', on: { click: () => openProject(p.id) } },
        h('span', { class: 'vs-proj-i' }, icon('film')),
        h('span', { class: 'vs-proj-n', text: p.name || t('vs.untitled') }),
        h('span', { class: 'wp-muted', text: `${fmtTime(p.seconds)} · ${t('vs.clips', { n: p.clips })} · ${ago(p.updatedAt)}` })),
      h('button', { type: 'button', class: 'ibtn', ta: 'vs.remove', tip: 'vs.remove', on: { click: () => removeProject(p) } }, icon('trash')))));
  }

  async function removeProject(p) {
    if (!await ask({ title: t('vs.removeQ'), text: p.name || t('vs.untitled'), yes: t('vs.remove') })) return;
    await call('studio.project.remove', { id: p.id });
    home();
  }

  async function newProject(preset) {
    const r = await call('studio.project.new', { preset, name: '' });
    if (!r?.project) return;
    S.history = []; S.future = []; S.labels = []; S.futureLabels = [];
    await enterEditor(r.project);
    scheduleSave();
  }

  async function openProject(id) {
    const r = await call('studio.project.open', { id });
    if (!r?.project) return home();
    S.history = []; S.future = []; S.labels = []; S.futureLabels = [];
    await enterEditor(r.project);
  }

  /* ---------- editor ---------- */
  async function loadMedia() {
    const r = await call('studio.media.list', {}, { quiet: true });
    S.media = new Map((r?.items || []).map((m) => [m.id, m]));
  }

  async function enterEditor(project) {
    S.view = 'edit';
    S.project = project;
    S.sel.clear();
    S.t = 0;
    await loadMedia();
    paintEditor();
    ctx.setSub?.(project.name || t('vs.untitled'));
  }

  let timeEl = null;
  let nameEl = null;
  let toolsEl = null;
  let bin = null;
  function paintEditor() {
    disposeEditor();
    clear(host);
    const tb = (key, glyph, fn, kb) => h('button', { type: 'button', class: 'ibtn vs-tb', ta: key, tip: key, kb, on: { click: fn } }, icon(glyph));
    nameEl = h('input', { class: 'vs-name', value: S.project.name, tp: 'vs.untitled', ta: 'vs.name', on: { change: () => ctl.commit({ ...S.project, name: nameEl.value.trim().slice(0, 120) }) } });
    timeEl = h('span', { class: 'vs-time', 'aria-live': 'off' });
    const playBtn = h('button', { type: 'button', class: 'ibtn vs-play', ta: 'vs.play', tip: 'vs.play', kb: 'Space', on: { click: () => ctl.toggle() } }, icon('play'));
    const bar = h('div', { class: 'vs-bar' },
      tb('vs.back', 'arrow', () => home()), nameEl,
      h('span', { class: 'vs-sep' }),
      tb('vs.undo', 'undo', undo, 'Ctrl+Z'), tb('vs.redo', 'redo', redo, 'Ctrl+Shift+Z'),
      h('span', { class: 'vs-sep' }),
      tb('vs.split', 'scissors', split, 'S'), tb('vs.delete', 'trash', () => removeSel(false), 'Delete'),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'vs.ripple', tip: 'vs.rippleTip', kb: 'Shift+Delete', on: { click: () => removeSel(true) } }),
      h('span', { class: 'vs-sep' }),
      toolsEl = h('div', { class: 'vs-tools', role: 'radiogroup', 'aria-label': t('vs.pro.tools') }),
      h('button', { type: 'button', class: ['ibtn', 'vs-tb', S.snap && 'on'], 'aria-pressed': String(S.snap), ta: 'vs.pro.snap', tip: 'vs.pro.snap', on: { click: (e) => { S.snap = !S.snap; e.currentTarget.classList.toggle('on', S.snap); e.currentTarget.setAttribute('aria-pressed', String(S.snap)); } } }, icon('link')),
      h('button', { type: 'button', class: 'ibtn vs-tb', ta: 'vs.pro.more', tip: 'vs.pro.more', on: { click: (e) => moreMenu(e.currentTarget) } }, icon('more')),
      h('span', { class: 'wp-grow' }),
      h('button', { type: 'button', class: 'btn btn-sm', on: { click: (e) => toolsMenu(e.currentTarget) } }, icon('wand'), h('span', { tx: 'vs.tools' })),
      h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: () => openExport(ctl) } }, icon('download'), h('span', { tx: 'vs.export' })));
    const previewHost = h('div', { class: 'vs-preview' });
    const transport = h('div', { class: 'vs-transport' },
      tb('vs.toStart', 'arrow', () => ctl.seek(0), 'Home'), playBtn, timeEl,
      h('span', { class: 'wp-grow' }),
      h('label', { class: 'vs-check' }, h('input', { type: 'checkbox', checked: S.safe, on: { change: (e) => { S.safe = e.target.checked; parts.preview.safe(S.safe); } } }), h('span', { tx: 'vs.safe' })));
    bin = createBin();
    const inspectorHost = h('div', { class: 'vs-insp' });
    const timelineHost = h('div', { class: 'vs-tl-host' });
    const side = createSide(ctl, inspectorHost);
    host.append(h('div', { class: 'vs-ed' }, bar,
      h('div', { class: 'vs-mid' }, bin.el, h('div', { class: 'vs-center' }, previewHost, transport), side.el),
      timelineHost));
    const preview = createPreview(previewHost, ctl);
    const timeline = createTimeline(timelineHost, ctl);
    const inspector = createInspector(inspectorHost, ctl);
    parts = { preview, timeline, inspector, bin, playBtn, side };
    paintTools();
    preview.safe(S.safe);
    host.tabIndex = -1;
    host.addEventListener('keydown', onKey);
    refresh();
  }

  function disposeEditor() {
    pause();
    if (parts) { parts.preview.dispose(); parts.timeline.dispose?.(); parts = null; }
    host.removeEventListener('keydown', onKey);
  }

  function refresh() {
    if (!parts) return;
    if (nameEl && document.activeElement !== nameEl) nameEl.value = S.project.name;
    ctx.setSub?.(S.project.name || t('vs.untitled'));
    parts.timeline.update();
    parts.inspector.update();
    parts.preview.draw(S.t, S.playing);
    parts.side.update();
    paintTime();
  }

  function paintTools() {
    if (!toolsEl) return;
    clear(toolsEl);
    const glyphs = { select: 'mouse', ripple: 'arrow', roll: 'compare', slip: 'film', slide: 'loop' };
    for (const tool of TOOLS) {
      toolsEl.append(h('button', { type: 'button', role: 'radio', 'aria-checked': String(S.tool === tool), class: ['ibtn', 'vs-tb', S.tool === tool && 'on'], ta: `vs.tool.${tool}`, tip: `vs.tool.${tool}`,
        on: { click: () => { S.tool = tool; paintTools(); } } }, icon(glyphs[tool])));
    }
  }

  /** The editing menu: markers, regions, groups, nesting, sound apart, copy and paste, the shortcut preset. */
  function moreMenu(anchor) {
    const X = S.lib.edits;
    const ids = [...S.sel];
    const one = ctl.selected();
    const items = [
      ['marker', () => act('marker')], ['region', () => act('region')], ['group', () => act('group'), ids.length > 1], ['ungroup', () => act('ungroup'), ids.length > 0],
      ['nest', () => act('nest'), ids.length > 0], ['detachAudio', () => act('detachAudio'), one?.kind === 'video' && !one.link], ['reverse', () => act('reverse'), !!one && S.lib.model.SOURCED.has(one.kind)],
      ['copy', () => act('copy'), ids.length > 0], ['paste', () => act('paste'), !!S.clipboard], ['duplicate', () => act('duplicate'), ids.length > 0]
    ];
    void X;
    const keysSel = h('select', { 'aria-label': t('vs.pro.keys'), on: { change: (e) => { S.keys = e.target.value; setKeyPreset(S.keys); } } }, KEY_PRESETS.map((k) => h('option', { value: k, selected: k === S.keys, text: t(`vs.keys.${k}`) })));
    const menu = h('div', { class: 'vs-menu', role: 'menu' },
      items.map(([id, fn, ok = true]) => h('button', { type: 'button', role: 'menuitem', class: 'vs-menu-i', disabled: !ok, on: { click: () => { close(); fn(); } } },
        h('span', { class: 'vs-menu-t' }, h('b', { tx: `vs.act.${id}` }), h('span', { class: 'wp-muted', text: (S.lib.shortcuts.keysFor(S.keys, id)[0] || '').toUpperCase() })))),
      h('div', { class: 'vs-f vs-menu-keys' }, h('label', { class: 'vs-f-l', tx: 'vs.pro.keys' }), keysSel));
    const r = anchor.getBoundingClientRect();
    Object.assign(menu.style, { top: `${Math.round(r.bottom + 4)}px`, left: `${Math.max(8, Math.round(Math.min(r.left, window.innerWidth - 300)))}px` });
    const close = () => { menu.remove(); document.removeEventListener('pointerdown', away, true); };
    const away = (e) => { if (!menu.contains(e.target)) close(); };
    document.body.append(menu);
    setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
    menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    menu.querySelector('button:not([disabled])')?.focus();
  }

  /** Runs an editing action by name (from the keyboard preset or the menu). */
  function act(name) {
    const M = S.lib.model, X = S.lib.edits;
    const frame = 1 / (S.project?.fps || 30);
    const ids = [...S.sel];
    const one = ctl.selected();
    const label = { label: name };
    const fns = {
      play: () => ctl.toggle(), stop: () => pause(), shuttleBack: () => shuttle(-1), shuttleForward: () => shuttle(1), split: () => split(),
      delete: () => removeSel(false), rippleDelete: () => removeSel(true), undo, redo, selectAll: () => ctl.select(S.project.clips.map((c) => c.id)),
      frameBack: () => ctl.seek(S.t - frame), frameForward: () => ctl.seek(S.t + frame), secondBack: () => ctl.seek(S.t - 1), secondForward: () => ctl.seek(S.t + 1),
      toStart: () => ctl.seek(0), toEnd: () => ctl.seek(duration()),
      marker: () => ctl.edit((p) => X.addMarker(p, S.t, ''), label),
      region: () => {
        const a = S.inPoint ?? (one ? one.start : null), b = S.outPoint ?? (one ? M.clipEnd(one) : null);
        if (a == null || b == null) { notify({ title: t('vs.pro.regionHow'), tone: 'info' }); return; }
        ctl.edit((p) => X.addRegion(p, a, b, ''), label);
      },
      markIn: () => { S.inPoint = S.t; parts?.timeline.update(); }, markOut: () => { S.outPoint = S.t; parts?.timeline.update(); },
      nextEdit: () => ctl.seek(X.nextStop(S.project, S.t, 1)), prevEdit: () => ctl.seek(X.nextStop(S.project, S.t, -1)),
      group: () => ctl.edit((p) => X.groupClips(p, ids), label), ungroup: () => ctl.edit((p) => X.ungroupClips(p, ids), label),
      nest: () => ctl.edit((p) => X.nestClips(p, ids, ''), label), detachAudio: () => one && ctl.edit((p) => X.detachAudio(p, one.id), label),
      reverse: () => one && ctl.edit((p) => X.toggleReverse(p, one.id), label),
      zoomIn: () => parts?.timeline.zoomBy?.(1.5), zoomOut: () => parts?.timeline.zoomBy?.(1 / 1.5),
      toolSelect: () => { S.tool = 'select'; paintTools(); }, toolRipple: () => { S.tool = 'ripple'; paintTools(); }, toolRoll: () => { S.tool = 'roll'; paintTools(); },
      toolSlip: () => { S.tool = 'slip'; paintTools(); }, toolSlide: () => { S.tool = 'slide'; paintTools(); },
      copy: () => { S.clipboard = S.project.clips.filter((c) => S.sel.has(c.id)).map((c) => JSON.parse(JSON.stringify(c))); },
      paste: () => paste(S.clipboard, S.t),
      duplicate: () => { const list = S.project.clips.filter((c) => S.sel.has(c.id)); if (list.length) paste(list, Math.max(...list.map((c) => M.clipEnd(c)))); },
      snap: () => { S.snap = !S.snap; }, scopes: () => parts?.side.show('scopes'), mixer: () => parts?.side.show('mixer'), history: () => parts?.side.show('history')
    };
    const fn = fns[name];
    if (fn) fn();
  }

  function paste(list, at) {
    if (!list?.length) return;
    const M = S.lib.model;
    const t0 = Math.min(...list.map((c) => c.start));
    const tracks = new Set(S.project.tracks.map((x) => x.id));
    ctl.edit((p) => list.reduce((acc, c) => {
      const { id, group, link, ...rest } = c;
      void id; void group; void link;
      return tracks.has(c.track) ? M.addClip(acc, { ...rest, start: at + (c.start - t0) }) : acc;
    }, p), { label: 'paste' });
  }

  function paintTime() {
    if (timeEl) timeEl.textContent = `${fmtTime(S.t, S.project?.fps)} / ${fmtTime(duration(), S.project?.fps)}`;
    if (parts?.playBtn) { parts.playBtn.replaceChildren(icon(S.playing ? 'pause' : 'play')); parts.playBtn.setAttribute('aria-label', t(S.playing ? 'vs.pause' : 'vs.play')); }
  }

  /* ---------- media bin ---------- */
  function createBin() {
    const list = h('div', { class: 'vs-bin-list' });
    const input = h('input', { type: 'file', multiple: true, accept: 'video/*,image/*,audio/*,.cube', hidden: true, on: { change: () => { importFiles([...input.files]); input.value = ''; } } });
    const el = h('aside', { class: 'vs-bin', 'aria-label': t('vs.bin') },
      h('div', { class: 'vs-bin-h' }, h('h3', { tx: 'vs.bin' }),
        h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => input.click() } }, icon('upload'), h('span', { tx: 'vs.import' })), input),
      h('div', { class: 'vs-bin-more' },
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => openTool(ctl, 'gallery') } }, icon('image'), h('span', { tx: 'vs.fromGallery' })),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => addTitle() } }, icon('text'), h('span', { tx: 'vs.addTitle' }))),
      list);
    el.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); el.classList.add('drop'); } });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', (e) => { el.classList.remove('drop'); if (e.dataTransfer?.files?.length) { e.preventDefault(); importFiles([...e.dataTransfer.files]); } });
    function update() {
      clear(list);
      const items = [...S.media.values()].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      if (!items.length) { list.append(h('p', { class: 'wp-muted', tx: 'vs.binEmpty' })); return; }
      for (const m of items) {
        const item = h('div', { class: 'vs-media', draggable: m.kind !== 'lut', title: m.name, on: { dragstart: (e) => { e.dataTransfer.setData('application/x-hd-media', m.id); e.dataTransfer.effectAllowed = 'copy'; } } },
          h('span', { class: 'vs-media-t', style: m.thumbUrl ? `background-image:url("${net.withToken(m.thumbUrl)}")` : '' }, m.thumbUrl ? null : icon(m.kind === 'audio' ? 'volume' : m.kind === 'lut' ? 'sparkle' : m.kind === 'image' ? 'image' : 'film')),
          h('span', { class: 'vs-media-n', text: m.name }),
          h('span', { class: 'wp-muted', text: m.kind === 'lut' ? t('vs.kind.lut') : m.duration ? fmtTime(m.duration) : t(`vs.kind.${m.kind}`) }),
          m.kind === 'video' && !m.ready ? h('span', { class: 'vs-media-p', tx: 'vs.preparing' }) : null,
          m.kind !== 'lut' ? h('button', { type: 'button', class: 'ibtn', ta: 'vs.addToTimeline', tip: 'vs.addToTimeline', on: { click: () => addMediaClip(m) } }, icon('plus')) : null,
          m.kind === 'video' ? h('button', { type: 'button', class: 'ibtn', ta: 'pl.play', tip: 'pl.play', on: { click: () => playMedia(m) } }, icon('play')) : null,
          h('button', { type: 'button', class: 'ibtn', ta: 'vs.remove', tip: 'vs.remove', on: { click: () => removeMedia(m) } }, icon('trash')));
        list.append(item);
      }
    }
    update();
    return { el, update };
  }

  /** A media video in the player window (the original, the light proxy as a second quality). */
  function playMedia(m) {
    const sources = [{ label: t('pl.original'), src: m.url }];
    if (m.proxyUrl) sources.push({ label: t('pl.light'), src: m.proxyUrl });
    import('../player/index.js').then((p) => p.open({ src: m.url, sources, title: m.name }));
  }

  async function importFiles(files) {
    for (const f of files) {
      const n = notify({ title: t('vs.importing', { name: f.name }), tone: 'info', sticky: true });
      try {
        const r = await fetch(`/api/studio/upload?name=${encodeURIComponent(f.name)}`, {
          method: 'POST', body: f, headers: { 'content-type': 'application/octet-stream', ...(net.token ? { Authorization: `Bearer ${net.token}` } : {}) }
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.media) throw new Error(j.error?.message || `HTTP ${r.status}`);
        S.media.set(j.media.id, j.media);
        parts?.bin.update();
      } catch (err) {
        notify({ title: t('vs.importFailed', { name: f.name }), body: String(err.message || err), tone: 'bad' });
      } finally { n?.dismiss?.(); }
    }
  }

  async function removeMedia(m) {
    if (S.project?.clips.some((c) => c.media === m.id || c.color?.lut === m.id)) { notify({ title: t('vs.mediaInUse'), tone: 'warn' }); return; }
    if (!await ask({ title: t('vs.removeQ'), text: m.name, yes: t('vs.remove') })) return;
    if (await call('studio.media.remove', { id: m.id })) { S.media.delete(m.id); parts?.bin.update(); }
  }

  /** Puts a bin item on the timeline: at `at` on `track`, else after the last clip of the first fitting track. */
  function addMediaClip(m, at = {}) {
    if (!m || m.kind === 'lut' || !S.project) return;
    S.media.set(m.id, m);
    const M = S.lib.model;
    const kind = m.kind === 'video' ? 'video' : m.kind === 'image' ? 'image' : 'audio';
    let p = S.project;
    let track = at.track;
    if (!track || !M.fits(kind, p.tracks.find((x) => x.id === track)?.kind)) { const r = M.trackFor(p, kind); p = r.project; track = r.track; }
    const start = at.start ?? M.trackEnd(p, track);
    const out = kind === 'image' ? 4 : m.duration || 4;
    const clip = { kind, track, media: m.id, start, in: 0, out, name: m.name };
    ctl.edit(() => M.addClip(p, clip));
    parts?.bin.update();
  }

  function addTitle() {
    const M = S.lib.model;
    const r = M.trackFor(S.project, 'text');
    ctl.edit(() => M.addClip(r.project, { kind: 'text', track: r.track, start: S.t, out: 3, text: { value: t('vs.titleText'), size: 0.08, y: 0.5, anim: 'pop' } }));
    const added = S.project.clips[S.project.clips.length - 1];
    ctl.select(added.id);
  }

  /* ---------- edits ---------- */
  function undo() {
    if (!S.history.length) return;
    S.future.push(S.project);
    S.project = S.history.pop();
    (S.futureLabels ||= []).push(S.labels.pop());
    S.coalesce = null;
    scheduleSave();
    refresh();
  }
  function redo() {
    if (!S.future.length) return;
    S.history.push(S.project);
    S.labels.push((S.futureLabels || []).pop() || 'edit');
    S.project = S.future.pop();
    scheduleSave();
    refresh();
  }

  /** Splits the selected clips at the playhead, or every clip under it on unlocked tracks. */
  function split() {
    const M = S.lib.model;
    const locked = new Set(S.project.tracks.filter((x) => x.locked).map((x) => x.id));
    const under = M.clipsAt(S.project, S.t).filter((c) => !locked.has(c.track));
    const targets = S.sel.size ? under.filter((c) => S.sel.has(c.id)) : under;
    if (!targets.length) return;
    ctl.edit((p) => targets.reduce((acc, c) => { try { return M.splitClip(acc, c.id, S.t); } catch { return acc; } }, p));
  }

  function removeSel(ripple) {
    if (!S.sel.size) return;
    const ids = [...S.sel];
    ctl.edit((p) => (ripple ? S.lib.model.rippleDelete(p, ids) : S.lib.model.deleteClips(p, ids)));
  }

  /* ---------- tools (the engine does the work) ---------- */
  function toolsMenu(anchor) {
    const items = [
      ['prompt', 'wand'], ['analyze', 'chart'], ['captions', 'text'], ['silences', 'volume'], ['transcript', 'notes'], ['reframe', 'film'], ['voiceover', 'mic'], ['image', 'image'],
      ['broll', 'camera'], ['posts', 'sparkle']
    ];
    const menu = h('div', { class: 'vs-menu', role: 'menu' }, items.map(([id, g]) => h('button', { type: 'button', role: 'menuitem', class: 'vs-menu-i', on: { click: () => { close(); openTool(ctl, id); } } },
      icon(g), h('span', { class: 'vs-menu-t' }, h('b', { tx: `vs.tool.${id}` }), h('span', { class: 'wp-muted', tx: `vs.tool.${id}.d` })))));
    const r = anchor.getBoundingClientRect();
    Object.assign(menu.style, { top: `${Math.round(r.bottom + 4)}px`, left: `${Math.max(8, Math.round(Math.min(r.left, window.innerWidth - 340)))}px` });
    const close = () => { menu.remove(); document.removeEventListener('pointerdown', away, true); };
    const away = (e) => { if (!menu.contains(e.target)) close(); };
    document.body.append(menu);
    setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
    menu.querySelector('button')?.focus();
    menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  }

  /** Runs an engine tool that returns a project; the result is one undo step. */
  async function runTool(type, data, { busyKey } = {}) {
    const n = busyKey ? notify({ title: t(busyKey), tone: 'info', sticky: true }) : null;
    try {
      const r = await call(type, { project: S.project, ...data }, LONG);
      if (r?.needsInstall) { notify({ title: t(`vs.needs.${r.what}`) || r.message, body: r.message, tone: 'warn' }); return null; }
      if (r?.refused) { notify({ title: t('vs.refused'), body: r.message, tone: 'warn' }); return null; }
      if (r?.project) ctl.commit(r.project);
      if (r?.media) { S.media.set(r.media.id, r.media); parts?.bin.update(); }
      return r;
    } finally { n?.dismiss?.(); }
  }

  /* ---------- playback ---------- */
  function play() {
    if (S.playing || !S.project) return;
    if (S.t >= duration() - 0.01) S.t = 0;
    S.playing = true;
    clock = { at: performance.now(), t: S.t };
    const tick = () => {
      if (!S.playing) return;
      const now = performance.now();
      let tt = clock.t + ((now - clock.at) / 1000) * S.rate;
      if (tt >= duration()) { tt = duration(); S.t = tt; pause(); ctl.seek(tt); return; }
      if (tt <= 0 && S.rate < 0) { S.t = 0; pause(); ctl.seek(0); return; }
      S.t = tt;
      parts?.preview.draw(S.t, true, S.rate);
      parts?.side.frame();
      parts?.timeline.playhead(true);
      paintTime();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    paintTime();
  }
  function pause() {
    if (!S.playing) return;
    S.playing = false;
    S.rate = 1;
    cancelAnimationFrame(raf);
    parts?.preview.draw(S.t, false);
    parts?.inspector.time();
    paintTime();
  }
  /** J/K/L: L plays forward (again: faster), J plays backward (again: faster), K stops. */
  function shuttle(dir) {
    if (!S.playing) { S.rate = dir; play(); return; }
    if (Math.sign(S.rate) !== dir) { clock = { at: performance.now(), t: S.t }; S.rate = dir; return; }
    clock = { at: performance.now(), t: S.t };
    S.rate = Math.max(-8, Math.min(8, S.rate * 2));
  }

  function onKey(e) {
    if (S.view !== 'edit' || e.defaultPrevented) return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    const name = S.lib.shortcuts.keyName(e);
    const action = S.lib.shortcuts.actionFor(S.keys, name);
    if (action) { e.preventDefault(); act(action); return; }
    const k = e.key;
    const mod = e.ctrlKey || e.metaKey;
    const frame = 1 / (S.project?.fps || 30);
    const map = {
      ' ': () => ctl.toggle(), k: () => pause(), K: () => pause(), l: () => shuttle(1), L: () => shuttle(1), j: () => shuttle(-1), J: () => shuttle(-1),
      s: () => split(), S: () => split(), Delete: () => removeSel(e.shiftKey), Backspace: () => removeSel(e.shiftKey),
      ArrowLeft: () => ctl.seek(S.t - (e.shiftKey ? 1 : frame)), ArrowRight: () => ctl.seek(S.t + (e.shiftKey ? 1 : frame)),
      Home: () => ctl.seek(0), End: () => ctl.seek(duration())
    };
    if (mod && (k === 'z' || k === 'Z')) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && (k === 'y' || k === 'Y')) { e.preventDefault(); redo(); return; }
    if (mod && (k === 'a' || k === 'A')) { e.preventDefault(); ctl.select(S.project.clips.map((c) => c.id)); return; }
    if (mod) return;
    const fn = map[k];
    if (fn) { e.preventDefault(); fn(); }
  }

  /* ---------- saving ---------- */
  function scheduleSave() {
    S.dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, SAVE_MS);
  }
  async function save() {
    clearTimeout(saveTimer);
    if (!S.dirty || !S.project) return;
    S.dirty = false;
    const p = S.project;
    S.saving = call('studio.project.save', { project: p }, { quiet: true }).finally(() => { S.saving = null; });
    await S.saving;
  }
  async function flush() { if (S.dirty) await save(); else if (S.saving) await S.saving; }

  offs.push(onLocale(() => { if (S.view === 'home') paintHome(); else if (parts) { paintEditor(); } }));
  start();

  return {
    handle,
    dispose() { flush(); disposeEditor(); for (const off of offs) { try { off?.(); } catch { /* gone */ } } },
    ctl
  };
}

export { fmtBytes };
