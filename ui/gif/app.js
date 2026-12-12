// The GIF studio window: frames from a video clip (trim, crop, speed, loop or boomerang), from pictures, from a
// prompt (the picture engine), from a screen recording, or from a GIF opened frame by frame; then reorder, delete,
// duplicate, per frame delays, captions and stickers, and export to GIF, animated WebP, APNG or MP4 with a size
// target (WhatsApp, Discord, Slack, X, Telegram). Frames live in the window; the GIF is encoded here
// (src/gif/codec.js), the engine makes clips, pictures and the other formats.
import { h, icon, clear } from '../js/dom.js';
import { t, fmtBytes } from '../js/i18n.js';
import * as net from '../js/net.js';
import { call } from '../js/panel.js';
import { openDialog } from '../js/dialog.js';
import { notify } from '../js/notify.js';
import { createPlayer, clock } from '../js/widgets/player.js';

let libP = null;
/** { codec, frames } from the engine (tests set globalThis.hivedeskGifLib). */
export function lib() {
  if (globalThis.hivedeskGifLib) return Promise.resolve(globalThis.hivedeskGifLib);
  if (!libP) {
    const get = (n) => import(/* @vite-ignore */ `/api/gif/lib/${n}.js`);
    libP = Promise.all([get('codec'), get('frames')]).then(([codec, frames]) => ({ codec, frames })).catch((e) => { libP = null; throw e; });
  }
  return libP;
}

const MAX_SIDE = 720; // frames are kept at most this big in the window
const TARGET_IDS = ['none', 'whatsapp', 'discord', 'discordEmoji', 'slack', 'slackEmoji', 'x', 'telegram'];
const uid = () => Math.random().toString(36).slice(2, 9);
const mkCanvas = (w, hh) => { const c = document.createElement('canvas'); c.width = w; c.height = hh; return c; };

export function build(host, ctx, opts = {}) {
  const S = {
    L: null, frames: [], w: 0, h: 0, sel: new Set(), cur: 0, playing: false, timer: 0,
    captions: [], stickers: [], crop: null, out: { width: 0, target: 'none', colors: 256, dither: 0.75, loop: 0, format: 'gif' },
    past: [], future: [], name: 'animation'
  };
  const root = h('div', { class: 'gs', tabindex: '-1' });
  host.append(root);

  /* ---------- history ---------- */
  const snap = () => ({ frames: S.frames.slice(), captions: S.captions.map((c) => ({ ...c })), stickers: S.stickers.map((s) => ({ ...s })), crop: S.crop && { ...S.crop }, w: S.w, h: S.h });
  function edit(fn) {
    S.past.push(snap()); if (S.past.length > 80) S.past.shift();
    S.future = [];
    fn();
    S.cur = Math.min(S.cur, S.frames.length - 1);
    paint();
  }
  function undo() { if (!S.past.length) return; S.future.push(snap()); Object.assign(S, S.past.pop()); S.sel.clear(); S.cur = Math.min(S.cur, S.frames.length - 1); paint(); }
  function redo() { if (!S.future.length) return; S.past.push(snap()); Object.assign(S, S.future.pop()); S.sel.clear(); paint(); }

  /* ---------- frames in ---------- */
  /** Replaces the frames: [{ img: ImageData|ImageBitmap|HTMLImageElement|HTMLCanvasElement, delay }]. */
  function setFrames(list, { name, keepEdits = false } = {}) {
    if (!list.length) return;
    const first = list[0].img;
    let w = first.width, hh = first.height;
    const k = Math.min(1, MAX_SIDE / Math.max(w, hh));
    w = Math.max(2, Math.round(w * k)); hh = Math.max(2, Math.round(hh * k));
    const frames = list.slice(0, 600).map((f) => ({ id: uid(), canvas: fitInto(f.img, w, hh), delay: Math.max(20, Math.round(f.delay || 100)) }));
    edit(() => {
      S.frames = frames; S.w = w; S.h = hh;
      if (!keepEdits) { S.captions = []; S.stickers = []; S.crop = null; }
    });
    if (name) S.name = name;
    S.sel.clear(); S.cur = 0;
    showEditor();
  }
  function fitInto(img, w, hh) {
    const c = mkCanvas(w, hh);
    const g = c.getContext('2d');
    if (img instanceof ImageData || (img && img.data && img.width && !img.getContext)) {
      const tmp = mkCanvas(img.width, img.height);
      tmp.getContext('2d').putImageData(img instanceof ImageData ? img : new ImageData(img.data, img.width, img.height), 0, 0);
      img = tmp;
    }
    const k = Math.min(w / img.width, hh / img.height);
    const dw = img.width * k, dh = img.height * k;
    g.fillStyle = '#000';
    if (Math.abs(dw - w) > 1 || Math.abs(dh - hh) > 1) g.fillRect(0, 0, w, hh);
    g.drawImage(img, (w - dw) / 2, (hh - dh) / 2, dw, dh);
    return c;
  }
  async function fromGifBytes(bytes, name) {
    const { codec } = await lib();
    const d = codec.decodeGif(new Uint8Array(bytes));
    setFrames(d.frames.map((f) => ({ img: new ImageData(new Uint8ClampedArray(f.rgba), d.width, d.height), delay: f.delay })), { name });
    if (d.loop != null) S.out.loop = d.loop;
  }
  const loadImage = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('image')); im.src = src; });
  async function fromImages(files) {
    const imgs = [];
    for (const f of files) {
      if (/\.gif$/i.test(f.name) && files.length === 1) return fromGifBytes(await f.arrayBuffer(), f.name.replace(/\.gif$/i, ''));
      try { const u = URL.createObjectURL(f); imgs.push(await loadImage(u)); URL.revokeObjectURL(u); } catch { /* not a picture */ }
    }
    if (!imgs.length) return;
    setFrames(imgs.map((img) => ({ img, delay: 500 })), { name: 'slideshow' });
  }

  /* ---------- rendering ---------- */
  function outSize(scale = 1) {
    const c = S.crop || { x: 0, y: 0, w: 1, h: 1 };
    let w = Math.round(S.w * c.w), hh = Math.round(S.h * c.h);
    const want = S.out.width && S.out.width < w ? S.out.width / w : 1;
    const k = want * scale;
    return { w: Math.max(2, Math.round(w * k)), h: Math.max(2, Math.round(hh * k)), src: { x: S.w * c.x, y: S.h * c.y, w: S.w * c.w, h: S.h * c.h } };
  }
  const active = (item, i) => i >= (item.from || 0) && (item.to == null || item.to < 0 || i <= item.to);
  /** Draws frame i with crop, stickers and captions at the output size times scale. */
  function draw(g, i, W, H, src) {
    const f = S.frames[i];
    g.clearRect(0, 0, W, H);
    g.drawImage(f.canvas, src.x, src.y, src.w, src.h, 0, 0, W, H);
    for (const s of S.stickers) {
      if (!active(s, i)) continue;
      const size = s.size * Math.min(W, H);
      g.save();
      g.translate(s.x * W - size / 2, s.y * H - size / 2);
      g.scale(size / 24, size / 24);
      const p = new Path2D(S.L.frames.STICKERS[s.shape] || S.L.frames.STICKERS.star);
      g.fillStyle = s.color; g.strokeStyle = '#111'; g.lineWidth = 1.2; g.lineJoin = 'round';
      g.fill(p); g.stroke(p);
      g.restore();
    }
    for (const c of S.captions) {
      if (!active(c, i) || !c.text.trim()) continue;
      const font = (px) => `700 ${px}px Impact, "Arial Black", system-ui, sans-serif`;
      const L = S.L.frames.captionLayout(c.text, W, H, { size: c.size, pos: c.pos, measure: (s, px) => { g.font = font(px); return g.measureText(s).width; } });
      g.font = font(L.px); g.textAlign = 'center'; g.textBaseline = 'top'; g.lineJoin = 'round';
      g.lineWidth = L.stroke; g.strokeStyle = c.color === '#111111' ? '#ffffff' : '#111111'; g.fillStyle = c.color;
      L.lines.forEach((line, k) => { const y = L.y + k * L.lineHeight; g.strokeText(line, L.x, y); g.fillText(line, L.x, y); });
    }
  }

  /* ---------- the start page ---------- */
  function showStart() {
    stop();
    clear(root);
    const tile = (ic, key, fn) => h('button', { type: 'button', class: 'gs-src', on: { click: fn } }, icon(ic), h('span', { class: 'gs-src-n', tx: `gif.src.${key}` }), h('span', { class: 'gs-muted', tx: `gif.src.${key}.d` }));
    const pick = h('input', { type: 'file', accept: 'image/*,.gif', multiple: true, hidden: true, on: { change: () => { if (pick.files?.length) fromImages([...pick.files]); pick.value = ''; } } });
    const recent = h('div', { class: 'gs-recent' });
    root.append(h('div', { class: 'gs-home' },
      h('h2', { tx: 'gif.title' }), h('p', { class: 'gs-muted', tx: 'gif.intro' }),
      h('div', { class: 'gs-srcs' },
        tile('film', 'video', () => videoSource()),
        tile('image', 'images', () => pick.click()),
        tile('sparkle', 'prompt', () => promptSource()),
        tile('camera', 'screen', () => screenSource()),
        tile('upload', 'open', () => pick.click())),
      pick, h('h3', { tx: 'gif.recent' }), recent));
    root.addEventListener('dragover', (e) => e.preventDefault());
    root.addEventListener('drop', (e) => { e.preventDefault(); const fs = [...(e.dataTransfer?.files || [])]; const v = fs.find((f) => /^video\//.test(f.type)); if (v) uploadVideo(v); else if (fs.length) fromImages(fs); });
    call('gif.list', {}, { quiet: true }).then((r) => {
      clear(recent);
      const items = (r?.items || []).slice(0, 24);
      if (!items.length) { recent.append(h('p', { class: 'gs-muted', tx: 'gif.none' })); return; }
      for (const it of items) {
        const thumb = it.format === 'mp4' ? h('span', { class: 'gs-rec-i' }, icon('film')) : h('img', { src: net.withToken(it.url), alt: '', loading: 'lazy' });
        recent.append(h('div', { class: 'gs-rec' }, thumb, h('span', { class: 'gs-rec-n', text: `${it.name}.${it.format === 'apng' ? 'png' : it.format}` }), h('span', { class: 'gs-muted', text: fmtBytes(it.bytes) }),
          h('div', { class: 'gs-rec-a' },
            it.format === 'gif' ? h('button', { type: 'button', class: 'ibtn', ta: 'gif.edit', tip: 'gif.edit', on: { click: async () => fromGifBytes(await (await fetch(net.withToken(it.url))).arrayBuffer(), it.name) } }, icon('writer')) : null,
            h('a', { class: 'ibtn', href: net.withToken(it.downloadUrl), download: '', 'aria-label': t('gif.download'), title: t('gif.download') }, icon('download')),
            h('button', { type: 'button', class: 'ibtn', ta: 'gif.remove', tip: 'gif.remove', on: { click: async () => { await call('gif.remove', { id: it.id }); showStart(); } } }, icon('trash')))));
      }
    });
  }

  /* ---------- sources ---------- */
  async function uploadVideo(file) {
    const n = notify({ title: t('gif.uploading'), tone: 'info', sticky: true });
    try {
      const r = await fetch(`/api/studio/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream', ...(net.token ? { Authorization: `Bearer ${net.token}` } : {}) } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.media) throw new Error(j.error?.message || `HTTP ${r.status}`);
      clipDialog({ src: j.media.url, name: file.name.replace(/\.[^.]+$/, '') });
    } catch (err) { notify({ title: t('gif.failed'), body: String(err.message || err), tone: 'bad' }); } finally { n?.dismiss?.(); }
  }
  async function videoSource() {
    const pick = h('input', { type: 'file', accept: 'video/*,.mkv,.mov', hidden: true, on: { change: () => { if (pick.files?.[0]) { dlg.close(); uploadVideo(pick.files[0]); } } } });
    const list = h('div', { class: 'gs-vlist' }, h('p', { class: 'gs-muted', tx: 'gif.loading' }));
    const body = h('div', { class: 'gs-dlg' }, h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => pick.click() } }, icon('upload'), h('span', { tx: 'gif.pickVideo' })), pick, h('h4', { tx: 'gif.recentVideos' }), list);
    const dlg = openDialog({ titleKey: 'gif.src.video', body });
    const [media, made] = await Promise.all([call('studio.media.list', {}, { quiet: true }), call('video.list', {}, { quiet: true })]);
    clear(list);
    const items = [
      ...(media?.items || []).filter((m) => m.kind === 'video').map((m) => ({ name: m.name, src: m.url, thumb: m.thumbUrl })),
      ...(made?.items || made?.videos || []).filter((v) => v.id).map((v) => ({ name: v.title || v.prompt || v.id, src: `/api/video/file?id=${v.id}` }))
    ].slice(0, 30);
    if (!items.length) list.append(h('p', { class: 'gs-muted', tx: 'gif.noVideos' }));
    for (const it of items) list.append(h('button', { type: 'button', class: 'gs-vitem', on: { click: () => { dlg.close(); clipDialog({ src: it.src, name: it.name }); } } }, it.thumb ? h('img', { src: net.withToken(it.thumb), alt: '' }) : icon('film'), h('span', { text: it.name })));
  }

  /** Picks the part of a video: start and end from the player, fps, width, speed, loop kind, crop. */
  function clipDialog({ src, name }) {
    const p = createPlayer({ src, title: name, noResume: true, compact: true });
    const st = { start: 0, end: 0, fps: 12, width: 480, speed: 1, mode: 'loop', crop: 'none' };
    const startL = h('span', { class: 'gs-tc', text: '0:00' });
    const endL = h('span', { class: 'gs-tc', text: '-' });
    const len = h('span', { class: 'gs-muted' });
    const upd = () => { startL.textContent = clock(st.start); endL.textContent = st.end ? clock(st.end) : '-'; const d = (st.end || st.start + 4) - st.start; len.textContent = t('gif.clipLen', { s: (d / st.speed).toFixed(1) }); };
    p.video.addEventListener('loadedmetadata', () => { if (!st.end) { st.end = Math.min(p.video.duration, st.start + 4); upd(); } });
    const sel = (key, vals, cur, fn) => h('label', { class: 'gs-field' }, h('span', { tx: key }), h('select', { on: { change: (e) => fn(e.target.value) } }, ...vals.map(([v, label]) => h('option', { value: String(v), selected: String(v) === String(cur), text: label }))));
    const err = h('p', { class: 'gs-err', hidden: true });
    const make = h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: go } }, icon('sparkle'), h('span', { tx: 'gif.makeFrames' }));
    const body = h('div', { class: 'gs-dlg gs-clip' }, p.el,
      h('div', { class: 'gs-row' },
        h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => { st.start = p.video.currentTime; if (st.end <= st.start) st.end = Math.min(p.video.duration || st.start + 4, st.start + 4); upd(); } } }, h('span', { tx: 'gif.setStart' })), startL,
        h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => { st.end = Math.max(st.start + 0.2, p.video.currentTime); upd(); } } }, h('span', { tx: 'gif.setEnd' })), endL, len),
      h('div', { class: 'gs-grid' },
        sel('gif.fps', [[8, '8'], [10, '10'], [12, '12'], [15, '15'], [20, '20'], [25, '25']], st.fps, (v) => { st.fps = Number(v); }),
        sel('gif.width', [[240, '240'], [320, '320'], [480, '480'], [640, '640'], [720, '720']], st.width, (v) => { st.width = Number(v); }),
        sel('gif.speed', [[0.5, '0.5x'], [1, '1x'], [1.5, '1.5x'], [2, '2x'], [3, '3x']], st.speed, (v) => { st.speed = Number(v); upd(); }),
        sel('gif.mode', [['loop', t('gif.mode.loop')], ['boomerang', t('gif.mode.boomerang')], ['reverse', t('gif.mode.reverse')]], st.mode, (v) => { st.mode = v; }),
        sel('gif.crop', [['none', t('gif.crop.none')], ['square', t('gif.crop.square')], ['vertical', t('gif.crop.vertical')], ['wide', t('gif.crop.wide')]], st.crop, (v) => { st.crop = v; })),
      err, h('div', { class: 'gs-row gs-end' }, make));
    const dlg = openDialog({ titleKey: 'gif.clipTitle', body, wide: true, onClose: () => p.destroy() });
    upd();
    async function go() {
      const vw = p.video.videoWidth || 16, vh = p.video.videoHeight || 9;
      const box = (ar) => { const k = vw / vh; return k > ar ? { x: (1 - ar / k) / 2, y: 0, w: ar / k, h: 1 } : { x: 0, y: (1 - k / ar) / 2, w: 1, h: k / ar }; };
      const crop = st.crop === 'square' ? box(1) : st.crop === 'vertical' ? box(9 / 16) : st.crop === 'wide' ? box(16 / 9) : null;
      make.disabled = true; err.hidden = true;
      make.lastChild.textContent = t('gif.making');
      const dur = Math.max(0.2, (st.end || st.start + 4) - st.start);
      const r = await call('gif.fromVideo', { src, name, start: st.start, duration: Math.min(30 * st.speed, dur), fps: st.fps, width: st.width, speed: st.speed, boomerang: st.mode === 'boomerang', reverse: st.mode === 'reverse', crop, colors: 256 }, { timeout: 600000, quiet: true });
      make.disabled = false; make.lastChild.textContent = t('gif.makeFrames');
      if (!r?.file) { err.hidden = false; err.textContent = r?.needsInstall ? t('gif.needFfmpeg') : t('gif.failed'); return; }
      const bytes = await (await fetch(net.withToken(r.file.url))).arrayBuffer();
      dlg.close();
      await fromGifBytes(bytes, name || 'clip');
    }
  }

  function promptSource(prefill = '', auto = false) {
    const area = h('textarea', { class: 'gs-prompt', rows: 3, tp: 'gif.promptPh', value: prefill });
    const count = h('select', {}, ...[2, 3, 4, 6, 8].map((n) => h('option', { value: String(n), selected: n === 4, text: String(n) })));
    const note = h('p', { class: 'gs-muted', tx: 'gif.promptNote' });
    const status = h('p', { class: 'gs-muted', hidden: true });
    const go = h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: run } }, icon('sparkle'), h('span', { tx: 'gif.makeFrames' }));
    const body = h('div', { class: 'gs-dlg' }, area, h('label', { class: 'gs-field' }, h('span', { tx: 'gif.frames' }), count), note, status, h('div', { class: 'gs-row gs-end' }, go));
    const dlg = openDialog({ titleKey: 'gif.src.prompt', body });
    let off = null;
    async function run() {
      const prompt = area.value.trim();
      if (!prompt) { area.focus(); return; }
      go.disabled = true; status.hidden = false; status.textContent = t('gif.drawing', { n: 0, count: count.value });
      const r = await call('gif.fromPrompt', { prompt, count: Number(count.value) }, { timeout: 60000, quiet: true });
      if (!r || r.refused || r.needsInstall) {
        go.disabled = false;
        status.textContent = r?.refused ? t(`policy.refusal.${r.rule}`) : r?.needsInstall ? t('gif.needImage') : t('gif.failed');
        return;
      }
      off = net.on('live', async (f) => {
        if (f?.data?.jobId !== r.jobId) return;
        if (f.type === 'gif.progress') status.textContent = t('gif.drawing', { n: f.data.done, count: f.data.count });
        if (f.type === 'gif.error') { off?.(); go.disabled = false; status.textContent = f.data.code === 'refused' ? f.data.message : t('gif.failed'); }
        if (f.type === 'gif.done') {
          off?.();
          const imgs = [];
          for (const u of f.data.images) { try { imgs.push(await loadImage(net.withToken(u))); } catch { /* skip */ } }
          dlg.close();
          setFrames(imgs.map((img) => ({ img, delay: 250 })), { name: prompt.slice(0, 40) });
        }
      });
    }
    if (auto && prefill) run();
  }

  async function screenSource() {
    const secs = h('select', {}, ...[5, 10, 15, 30].map((n) => h('option', { value: String(n), selected: n === 10, text: `${n} s` })));
    const status = h('p', { class: 'gs-muted', tx: 'gif.screenNote' });
    const go = h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: run } }, icon('camera'), h('span', { tx: 'gif.record' }));
    const body = h('div', { class: 'gs-dlg' }, h('label', { class: 'gs-field' }, h('span', { tx: 'gif.length' }), secs), status, h('div', { class: 'gs-row gs-end' }, go));
    const dlg = openDialog({ titleKey: 'gif.src.screen', body });
    async function run() {
      go.disabled = true;
      status.textContent = t('gif.recording');
      const r = await call('screen.record', { seconds: Number(secs.value), fps: 10 }, { timeout: (Number(secs.value) + 120) * 1000, quiet: true });
      go.disabled = false;
      if (!r?.video?.id) { status.textContent = r?.video?.skipped === 'no_ffmpeg' ? t('gif.needFfmpeg') : t('gif.screenFailed'); return; }
      dlg.close();
      clipDialog({ src: `/api/screen/recording?id=${r.video.id}`, name: 'screen' });
    }
  }

  /* ---------- the editor ---------- */
  let E = null; // the editor's elements
  function showEditor() {
    if (E && E.root.isConnected) return paint();
    stop();
    clear(root);
    const canvas = mkCanvas(2, 2);
    canvas.className = 'gs-canvas';
    const btn = (ic, key, fn, kb) => h('button', { type: 'button', class: 'ibtn', ta: key, tip: key, kb, on: { click: fn } }, icon(ic));
    const playB = btn('play', 'gif.play', () => (S.playing ? stop() : play()), 'Space');
    const counter = h('span', { class: 'gs-count' });
    const nameIn = h('input', { class: 'gs-name', value: S.name, ta: 'gif.name', on: { change: (e) => { S.name = e.target.value.trim() || 'animation'; } } });
    const bar = h('div', { class: 'gs-bar' },
      btn('chevronL', 'gif.back', () => showStart()), nameIn, h('span', { class: 'gs-sp' }),
      btn('undo', 'gif.undo', undo, 'Ctrl Z'), btn('redo', 'gif.redo', redo, 'Ctrl Shift Z'),
      h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => exportDialog() } }, icon('download'), h('span', { tx: 'gif.export' })));
    const stage = h('div', { class: 'gs-stage' }, canvas);
    const transport = h('div', { class: 'gs-transport' }, btn('chevronL', 'gif.prev', () => go(S.cur - 1), 'Left'), playB, h('button', { type: 'button', class: 'ibtn gs-next', ta: 'gif.next', tip: 'gif.next', kb: 'Right', on: { click: () => go(S.cur + 1) } }, icon('arrow')), counter);
    const side = h('div', { class: 'gs-side' });
    const strip = h('div', { class: 'gs-strip', role: 'listbox', 'aria-multiselectable': 'true', ta: 'gif.frames' });
    E = { root: h('div', { class: 'gs-ed' }, bar, h('div', { class: 'gs-main' }, h('div', { class: 'gs-view' }, stage, transport), side), strip), canvas, playB, counter, side, strip, stage };
    root.append(E.root);
    stage.addEventListener('pointerdown', stickerDrag);
    paint();
  }

  function go(i) { if (!S.frames.length) return; S.cur = (i + S.frames.length) % S.frames.length; paintCanvas(); paintStrip(true); }
  function play() {
    if (S.playing || S.frames.length < 2) return;
    S.playing = true;
    E.playB.replaceChildren(icon('pause'));
    const step = () => { if (!S.playing) return; go(S.cur + 1); S.timer = setTimeout(step, S.frames[S.cur].delay); };
    S.timer = setTimeout(step, S.frames[S.cur].delay);
  }
  function stop() { S.playing = false; clearTimeout(S.timer); E?.playB?.replaceChildren(icon('play')); }

  function paint() {
    if (!E || !E.root.isConnected || !S.frames.length) return;
    paintCanvas(); paintStrip(); paintSide();
  }
  function paintCanvas() {
    const o = outSize();
    const box = E.stage.getBoundingClientRect();
    const k = Math.min(1.5, Math.max(0.1, Math.min((box.width || o.w) / o.w, (box.height || o.h) / o.h)));
    const W = Math.max(2, Math.round(o.w * k)), H = Math.max(2, Math.round(o.h * k));
    if (E.canvas.width !== W || E.canvas.height !== H) { E.canvas.width = W; E.canvas.height = H; }
    draw(E.canvas.getContext('2d'), S.cur, W, H, o.src);
    E.counter.textContent = `${S.cur + 1} / ${S.frames.length} · ${(S.L.frames.totalMs(S.frames) / 1000).toFixed(1)} s · ${o.w}x${o.h}`;
  }

  /* the film strip: click selects, Shift adds a range, Ctrl toggles; drag to reorder */
  let dragFrom = -1;
  function paintStrip(onlySel) {
    const items = E.strip.children;
    if (onlySel && items.length === S.frames.length) {
      [...items].forEach((el, i) => { el.classList.toggle('on', S.sel.has(i)); el.classList.toggle('cur', i === S.cur); el.setAttribute('aria-selected', String(S.sel.has(i))); });
      items[S.cur]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      return;
    }
    clear(E.strip);
    S.frames.forEach((f, i) => {
      const th = mkCanvas(Math.max(2, Math.round(64 * (S.w / S.h))), 64);
      th.getContext('2d').drawImage(f.canvas, 0, 0, th.width, th.height);
      const el = h('div', { class: ['gs-fr', S.sel.has(i) && 'on', i === S.cur && 'cur'], role: 'option', tabindex: '-1', draggable: true, 'aria-selected': String(S.sel.has(i)), title: `${i + 1}` },
        th, h('span', { class: 'gs-fr-d', text: `${f.delay} ms` }), h('span', { class: 'gs-fr-n', text: String(i + 1) }));
      el.addEventListener('click', (e) => pickFrame(i, e));
      el.addEventListener('dragstart', (e) => { dragFrom = i; e.dataTransfer?.setData('text/plain', String(i)); });
      el.addEventListener('dragover', (e) => e.preventDefault());
      el.addEventListener('drop', (e) => { e.preventDefault(); if (dragFrom >= 0 && dragFrom !== i) { const from = dragFrom; edit(() => { S.frames = S.L.frames.moveFrame(S.frames, from, i); }); S.cur = i; S.sel.clear(); paint(); } dragFrom = -1; });
      E.strip.append(el);
    });
  }
  function pickFrame(i, e) {
    stop();
    if (e?.shiftKey && S.sel.size) { const a = Math.min(...S.sel, i), b = Math.max(...S.sel, i); for (let k = a; k <= b; k++) S.sel.add(k); } else if (e?.ctrlKey || e?.metaKey) { if (S.sel.has(i)) S.sel.delete(i); else S.sel.add(i); } else { S.sel.clear(); S.sel.add(i); }
    S.cur = i;
    paintCanvas(); paintStrip(true); paintSide();
  }
  const selected = () => (S.sel.size ? [...S.sel].sort((a, b) => a - b) : [S.cur]);

  /* ---------- the side panel ---------- */
  function section(key, ...kids) { return h('section', { class: 'gs-sec' }, h('h4', { tx: key }), ...kids); }
  function paintSide() {
    const F = S.L.frames;
    clear(E.side);
    const ids = selected();
    const delay = h('input', { type: 'number', min: '20', max: '60000', step: '10', value: String(S.frames[ids[0]]?.delay || 100), class: 'gs-num', ta: 'gif.delay' });
    const act = (key, ic, fn) => h('button', { type: 'button', class: 'btn btn-sm', on: { click: fn } }, icon(ic), h('span', { tx: key }));
    E.side.append(section('gif.sel', h('p', { class: 'gs-muted', text: t('gif.selN', { n: ids.length }) }),
      h('label', { class: 'gs-field' }, h('span', { tx: 'gif.delay' }), delay, act('gif.apply', 'check', () => edit(() => { S.frames = F.setDelay(S.frames, ids, Number(delay.value)); }))),
      h('div', { class: 'gs-acts' },
        act('gif.duplicate', 'copy', () => edit(() => { S.frames = F.duplicateFrames(S.frames, ids, (f) => ({ ...f, id: uid() })); })),
        act('gif.delete', 'trash', () => { edit(() => { S.frames = F.removeFrames(S.frames, ids); }); S.sel.clear(); paint(); }),
        act('gif.allDelay', 'clock', () => edit(() => { S.frames = F.setDelay(S.frames, [], Number(delay.value)); })))));
    E.side.append(section('gif.whole', h('div', { class: 'gs-acts' },
      act('gif.reverse', 'loop', () => edit(() => { S.frames = F.reverseFrames(S.frames); })),
      act('gif.boomerang', 'loop', () => edit(() => { S.frames = F.boomerang(S.frames).map((f) => ({ ...f, id: uid() })); })),
      act('gif.faster', 'arrow', () => edit(() => { S.frames = F.speedFrames(S.frames, 1.5); })),
      act('gif.slower', 'clock', () => edit(() => { S.frames = F.speedFrames(S.frames, 1 / 1.5); })),
      act('gif.trimHere', 'scissors', () => { const a = Math.min(...ids), b = Math.max(...ids); if (b > a) edit(() => { S.frames = F.trimFrames(S.frames, a, b); }); S.sel.clear(); paint(); }),
      act('gif.addImages', 'plus', () => addImages()))));
    // crop
    const cropSel = h('select', { ta: 'gif.crop', on: { change: (e) => { const v = e.target.value; edit(() => { S.crop = cropOf(v); }); } } },
      ...['none', 'square', 'vertical', 'wide'].map((v) => h('option', { value: v, text: t(`gif.crop.${v}`) })));
    E.side.append(section('gif.crop', cropSel));
    // captions
    const caps = h('div', { class: 'gs-list' });
    S.captions.forEach((c) => caps.append(captionRow(c)));
    E.side.append(section('gif.captions', caps, act('gif.addCaption', 'text', () => edit(() => { S.captions.push({ id: uid(), text: t('gif.captionSample'), pos: 'bottom', size: 'm', color: '#ffffff', from: 0, to: -1 }); }))));
    // stickers
    const st = h('div', { class: 'gs-list' });
    S.stickers.forEach((s) => st.append(stickerRow(s)));
    const shapes = h('div', { class: 'gs-shapes' }, ...Object.keys(F.STICKERS).map((k) => {
      const svg = h('svg', { attrs: { viewBox: '0 0 24 24', width: '20', height: '20', 'aria-hidden': 'true' } }, h('svg:path', { attrs: { d: F.STICKERS[k], fill: 'currentColor' } }));
      return h('button', { type: 'button', class: 'ibtn', ta: `gif.sticker.${k}`, tip: `gif.sticker.${k}`, on: { click: () => edit(() => { S.stickers.push({ id: uid(), shape: k, color: '#f2c14e', x: 0.8, y: 0.25, size: 0.22, from: 0, to: -1 }); }) } }, svg);
    }));
    E.side.append(section('gif.stickers', h('p', { class: 'gs-muted', tx: 'gif.stickerHint' }), shapes, st));
  }
  function cropOf(v) {
    const ar = { square: 1, vertical: 9 / 16, wide: 16 / 9 }[v];
    if (!ar) return null;
    const k = S.w / S.h;
    return k > ar ? { x: (1 - ar / k) / 2, y: 0, w: ar / k, h: 1 } : { x: 0, y: (1 - k / ar) / 2, w: 1, h: k / ar };
  }
  const rangeInputs = (item) => {
    const n = S.frames.length;
    const from = h('input', { type: 'number', min: '1', max: String(n), value: String((item.from || 0) + 1), class: 'gs-num', ta: 'gif.fromFrame', on: { change: (e) => edit(() => { item.from = Math.max(0, Math.min(n - 1, Number(e.target.value) - 1)); }) } });
    const to = h('input', { type: 'number', min: '1', max: String(n), value: String(item.to == null || item.to < 0 ? n : item.to + 1), class: 'gs-num', ta: 'gif.toFrame', on: { change: (e) => edit(() => { const v = Number(e.target.value) - 1; item.to = v >= n - 1 ? -1 : Math.max(item.from || 0, v); }) } });
    return h('span', { class: 'gs-range' }, h('span', { tx: 'gif.frames' }), from, h('span', { text: '-' }), to);
  };
  function captionRow(c) {
    const text = h('textarea', { rows: 2, value: c.text, ta: 'gif.captionText', on: { change: (e) => edit(() => { c.text = e.target.value; }), input: (e) => { c.text = e.target.value; paintCanvas(); } } });
    const sel = (key, vals, cur, fn) => h('select', { ta: key, on: { change: (e) => edit(() => fn(e.target.value)) } }, ...vals.map((v) => h('option', { value: v, selected: v === cur, text: t(`${key}.${v}`) })));
    const color = h('input', { type: 'color', value: c.color, ta: 'gif.color', on: { change: (e) => edit(() => { c.color = e.target.value; }) } });
    return h('div', { class: 'gs-item' }, text,
      h('div', { class: 'gs-row' }, sel('gif.pos', ['top', 'middle', 'bottom'], c.pos, (v) => { c.pos = v; }), sel('gif.size', ['s', 'm', 'l'], c.size, (v) => { c.size = v; }), color,
        h('button', { type: 'button', class: 'ibtn', ta: 'gif.remove', tip: 'gif.remove', on: { click: () => edit(() => { S.captions = S.captions.filter((x) => x !== c); }) } }, icon('trash'))),
      rangeInputs(c));
  }
  function stickerRow(s) {
    const size = h('input', { type: 'range', min: '0.05', max: '0.8', step: '0.01', value: String(s.size), ta: 'gif.size', on: { input: (e) => { s.size = Number(e.target.value); paintCanvas(); }, change: () => edit(() => {}) } });
    const color = h('input', { type: 'color', value: s.color, ta: 'gif.color', on: { change: (e) => edit(() => { s.color = e.target.value; }) } });
    return h('div', { class: 'gs-item' }, h('div', { class: 'gs-row' }, h('span', { tx: `gif.sticker.${s.shape}` }), size, color,
      h('button', { type: 'button', class: 'ibtn', ta: 'gif.remove', tip: 'gif.remove', on: { click: () => edit(() => { S.stickers = S.stickers.filter((x) => x !== s); }) } }, icon('trash'))), rangeInputs(s));
  }
  /** Drags the sticker under the pointer on the picture. */
  function stickerDrag(e) {
    const r = E.canvas.getBoundingClientRect();
    if (!r.width) return;
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const hit = [...S.stickers].reverse().find((s) => active(s, S.cur) && Math.abs(s.x - x) < s.size * 0.6 * (r.height / r.width) + 0.02 && Math.abs(s.y - y) < s.size * 0.6 + 0.02);
    if (!hit) return;
    e.preventDefault();
    S.past.push(snap()); S.future = [];
    const move = (ev) => { hit.x = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)); hit.y = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)); paintCanvas(); };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  function addImages() {
    const pick = h('input', { type: 'file', accept: 'image/*', multiple: true });
    pick.addEventListener('change', async () => {
      const add = [];
      for (const f of pick.files || []) { try { const u = URL.createObjectURL(f); const im = await loadImage(u); URL.revokeObjectURL(u); add.push({ id: uid(), canvas: fitInto(im, S.w, S.h), delay: 500 }); } catch { /* skip */ } }
      if (add.length) edit(() => { S.frames = [...S.frames.slice(0, S.cur + 1), ...add, ...S.frames.slice(S.cur + 1)]; });
    });
    pick.click();
  }

  /* ---------- export ---------- */
  /** RGBA frames at a try's settings (scale, keep every nth frame). */
  function renderFrames(tr) {
    const o = outSize(tr.scale);
    const c = mkCanvas(o.w, o.h);
    const g = c.getContext('2d', { willReadFrequently: true });
    const out = [];
    const keep = S.L.frames.everyNth(S.frames.map((f, i) => ({ i, delay: f.delay })), tr.nth);
    for (const k of keep) { draw(g, k.i, o.w, o.h, o.src); out.push({ rgba: g.getImageData(0, 0, o.w, o.h).data, delay: k.delay }); }
    return { width: o.w, height: o.h, frames: out };
  }
  async function encode(job) {
    // a worker keeps the window responsive; the plain call is the fallback (and what tests use)
    if (typeof Worker !== 'undefined' && !globalThis.hivedeskGifLib) {
      try {
        const src = `import { encodeGif } from '${location.origin}/api/gif/lib/codec.js'; onmessage = (e) => { const b = encodeGif(e.data); postMessage(b, [b.buffer]); };`;
        const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        const w = new Worker(url, { type: 'module' });
        const out = await new Promise((res, rej) => { w.onmessage = (e) => res(e.data); w.onerror = rej; w.postMessage(job); });
        w.terminate(); URL.revokeObjectURL(url);
        return out;
      } catch { /* the plain call */ }
    }
    await new Promise((r) => setTimeout(r, 0));
    return S.L.codec.encodeGif(job);
  }
  function exportDialog() {
    stop();
    const F = S.L.frames;
    const fmt = h('select', { ta: 'gif.format' }, ...F.FORMATS.map((v) => h('option', { value: v, selected: v === S.out.format, text: t(`gif.fmt.${v}`) })));
    const target = h('select', { ta: 'gif.target' }, ...TARGET_IDS.map((v) => h('option', { value: v, selected: v === S.out.target, text: t(`gif.target.${v}`) })));
    const colors = h('select', { ta: 'gif.colors' }, ...[256, 128, 64, 32, 16].map((v) => h('option', { value: String(v), selected: v === S.out.colors, text: String(v) })));
    const loop = h('select', { ta: 'gif.loop' }, h('option', { value: '0', selected: S.out.loop === 0, text: t('gif.loop.forever') }), h('option', { value: '-1', selected: S.out.loop === -1, text: t('gif.loop.once') }), h('option', { value: '3', selected: S.out.loop === 3, text: t('gif.loop.n', { n: 3 }) }));
    const width = h('input', { type: 'number', min: '32', max: '2000', step: '2', class: 'gs-num', value: String(S.out.width || outSize().w), ta: 'gif.width' });
    const dither = h('input', { type: 'checkbox', checked: S.out.dither > 0 });
    const status = h('div', { class: 'gs-status' });
    const goB = h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: run } }, icon('download'), h('span', { tx: 'gif.make' }));
    const field = (key, el) => h('label', { class: 'gs-field' }, h('span', { tx: key }), el);
    const body = h('div', { class: 'gs-dlg' }, h('div', { class: 'gs-grid' }, field('gif.format', fmt), field('gif.target', target), field('gif.width', width), field('gif.colors', colors), field('gif.loop', loop),
      h('label', { class: 'gs-field gs-check' }, dither, h('span', { tx: 'gif.dither' }))), status, h('div', { class: 'gs-row gs-end' }, goB));
    const dlg = openDialog({ titleKey: 'gif.export', body });
    async function run() {
      Object.assign(S.out, { format: fmt.value, target: target.value, colors: Number(colors.value), loop: Number(loop.value), dither: dither.checked ? 0.75 : 0, width: Number(width.value) || 0 });
      goB.disabled = true;
      const say = (key, args) => { status.replaceChildren(h('p', { class: 'gs-muted', text: t(key, args) })); };
      try {
        const o = outSize();
        const info = { width: o.w, height: o.h, frames: S.frames };
        let tr = S.out.target === 'none' ? { scale: 1, colors: S.out.colors, nth: 1, dither: S.out.dither } : { ...F.firstTry(S.out.target, info), colors: Math.min(S.out.colors, 256), dither: S.out.dither };
        let gif = null, tries = 0;
        for (;;) {
          tries++;
          say('gif.encoding', { n: tries });
          const job = renderFrames(tr);
          gif = await encode({ ...job, colors: tr.colors, dither: tr.dither, loop: S.out.loop });
          // the other formats are made from this GIF: their size is checked on the result
          const next = S.out.format === 'gif' ? F.nextTry(S.out.target, tr, gif.length, info) : null;
          if (!next || tries >= 8) break;
          tr = next;
        }
        say('gif.saving');
        const r = await fetch(`/api/gif/upload?name=${encodeURIComponent(S.name)}&format=gif`, { method: 'POST', body: gif, headers: { 'content-type': 'application/octet-stream', ...(net.token ? { Authorization: `Bearer ${net.token}` } : {}) } });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.file) throw new Error(j.error?.message || `HTTP ${r.status}`);
        let file = j.file;
        if (S.out.format !== 'gif') {
          say('gif.converting');
          const c = await call('gif.convert', { id: file.id, format: S.out.format, loop: Math.max(0, S.out.loop) }, { timeout: 600000, quiet: true });
          if (!c?.file) throw new Error(c?.needsInstall ? t('gif.needFfmpeg') : t('gif.failed'));
          file = c.file;
        }
        showResult(file, tr);
      } catch (err) { status.replaceChildren(h('p', { class: 'gs-err', text: String(err.message || err) })); } finally { goB.disabled = false; }
    }
    function showResult(file, tr) {
      const max = F.TARGETS[S.out.target]?.maxBytes || 0;
      const url = net.withToken(file.url);
      const view = file.format === 'mp4' ? createPlayer({ src: file.url, compact: true, loop: true, autoplay: true, muted: true }).el : h('img', { class: 'gs-result', src: url, alt: '' });
      const fits = !max || file.bytes <= max;
      const chat = chatApi();
      status.replaceChildren(h('div', { class: 'gs-done' }, view,
        h('p', { class: fits ? 'gs-muted' : 'gs-err', text: `${file.width || ''}${file.width ? 'x' : ''}${file.height || ''} · ${fmtBytes(file.bytes)}${max ? ` · ${t(fits ? 'gif.fits' : 'gif.tooBig', { max: fmtBytes(max) })}` : ''}${tr.nth > 1 ? ` · ${t('gif.dropped')}` : ''}` }),
        h('div', { class: 'gs-row' },
          h('a', { class: 'btn btn-primary btn-sm', href: net.withToken(file.downloadUrl), download: '' }, icon('download'), h('span', { tx: 'gif.download' })),
          chat?.addAssistant ? h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => { sendToChat(file); dlg.close(); } } }, icon('chat'), h('span', { tx: 'gif.toChat' })) : null)));
    }
  }
  const chatApi = () => (opts.chat?.addAssistant ? opts.chat : window.hivedeskChat?.chat?.addAssistant ? window.hivedeskChat.chat : null);
  function sendToChat(file) {
    const chat = chatApi();
    if (!chat) return;
    const ext = file.format === 'apng' ? 'png' : file.format;
    const m = { content: t('gif.chatDone', { name: `${file.name}.${ext}` }) };
    if (file.format === 'mp4') m.files = [{ name: `${file.name}.mp4`, url: file.url, mime: 'video/mp4', bytes: file.bytes }];
    else m.images = [{ url: file.url, name: `${file.name}.${ext}` }];
    chat.addAssistant(m);
  }

  /* ---------- keys ---------- */
  root.addEventListener('keydown', (e) => {
    if (!E?.root.isConnected || e.target.closest('input, textarea, select')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); S.frames.forEach((_, i) => S.sel.add(i)); paintStrip(true); paintSide(); return; }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); const ids = selected(); edit(() => { S.frames = S.L.frames.duplicateFrames(S.frames, ids, (f) => ({ ...f, id: uid() })); }); return; }
    if (e.key === ' ') { e.preventDefault(); if (S.playing) stop(); else play(); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(S.cur - 1); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); go(S.cur + 1); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); const ids = selected(); edit(() => { S.frames = S.L.frames.removeFrames(S.frames, ids); }); S.sel.clear(); paint(); }
  });
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { if (E?.root.isConnected && S.frames.length) paintCanvas(); }) : null;
  ro?.observe(root);

  /* ---------- opening ---------- */
  async function handle(o = {}) {
    if (o.src) return clipDialog({ src: o.src, name: o.name || 'clip' });
    if (o.file) return uploadVideo(o.file);
    if (o.gifUrl) return fromGifBytes(await (await fetch(net.withToken(o.gifUrl))).arrayBuffer(), o.name || 'animation');
    if (o.prompt != null) return promptSource(o.prompt, !!o.auto);
    if (o.screen) return screenSource();
    if (o.images?.length) {
      const imgs = [];
      for (const u of o.images) { try { imgs.push(await loadImage(u)); } catch { /* skip */ } }
      if (imgs.length) setFrames(imgs.map((img) => ({ img, delay: 400 })), { name: 'slideshow' });
    }
    return null;
  }
  root.append(h('p', { class: 'gs-muted gs-pad', tx: 'gif.loading' }));
  lib().then((L) => { S.L = L; if (!S.frames.length) showStart(); handle(opts); })
    .catch(() => { clear(root); root.append(h('p', { class: 'gs-err gs-pad', tx: 'gif.noEngine' })); });

  return { handle, dispose: () => { stop(); ro?.disconnect(); }, state: S };
}
