// The one video player of the app: the chat's video files and made videos, the video editor's exports and media,
// GIF studio previews. On top of the browser's <video>: preview pictures over the seek bar (a sprite sheet the
// engine makes with ffmpeg, player.sprite), chapters (scene changes, or the transcript's topics), subtitles with a
// style of their own (the file's own tracks, a .vtt/.srt, or a transcript from the local speech model), the audio
// track, speed 0.25 to 3x, picture in picture, fullscreen, theater, resume where it stopped, 10 s skips (arrows,
// J and L, double tap), volume boost up to 300 percent, a frame as a picture, an A to B loop and a transcript to
// search and jump in. Without the engine (the phone app on its own, a picked file) everything that needs no
// engine still works.
//
//   createPlayer({ src, title?, poster?, sources?: [{ label, src }], subtitles?: [{ label, src?, cues? }],
//     chapters?: [{ s, e, title }], download?: url, autoplay?, muted?, loop?, compact?, engine?: boolean })
//     -> { el, video, load(src), seek(t), destroy() }
//   videoPlayer(src, opts) -> el
import { h, icon, clear } from '../dom.js';
import { t, locale } from '../i18n.js';
import * as net from '../net.js';

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const BOOSTS = [1, 1.5, 2, 3];
const POS_KEY = 'hd.player.pos';
const CC_KEY = 'hd.player.cc';
const CSS = '/js/widgets/player.css';

let libP = null;
/** The engine's pure player helpers (src/player/sprite.js), from the engine or the phone app's copy. */
function lib() {
  if (globalThis.hivedeskPlayerLib) return Promise.resolve(globalThis.hivedeskPlayerLib);
  if (!libP) {
    const from = (u) => import(/* @vite-ignore */ u);
    const name = 'sprite';
    libP = from(`/api/player/lib/${name}.js`)
      .catch(() => from(`/src/player/${name}.js`))
      .catch(() => null);
  }
  return libP;
}

function ensureCss() {
  if (typeof document === 'undefined' || document.querySelector(`link[href="${CSS}"]`)) return;
  document.head.append(h('link', { rel: 'stylesheet', href: CSS }));
}

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } }
};

/** The address without its token: the key for the saved position and for engine requests. */
export function plainSrc(src) {
  const s = String(src || '');
  if (/^(blob|data):/.test(s)) return s;
  try {
    const u = new URL(s, 'http://local');
    for (const k of ['t', 'token', 'download']) u.searchParams.delete(k);
    return u.origin === 'http://local' ? `${u.pathname}${u.search}` : u.href;
  } catch { return s; }
}

/** m:ss or h:mm:ss. */
export function clock(sec) {
  const v = Math.max(0, Math.floor(Number(sec) || 0));
  const hh = Math.floor(v / 3600), mm = Math.floor((v % 3600) / 60), ss = v % 60;
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
}

/** The cue shown at time t (cues sorted by start). */
export function cueAt(cues, t) {
  let lo = 0, hi = (cues?.length || 0) - 1, hit = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].s <= t) { hit = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return hit != null && t < cues[hit].e ? hit : -1;
}

function savePos(key, time, duration) {
  if (!key || /^(blob|data):/.test(key)) return;
  const all = store.get(POS_KEY, {});
  all[key] = { t: Math.round(time * 10) / 10, d: Math.round(duration || 0), at: Date.now() };
  const keys = Object.keys(all);
  if (keys.length > 150) keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - 150).forEach((k) => delete all[k]);
  store.set(POS_KEY, all);
}

async function engine(type, data, timeout = 30000) {
  try { return await net.command(type, data, { timeout }); } catch { return null; }
}

export function createPlayer(opts = {}) {
  ensureCss();
  const o = { sources: [], subtitles: [], ...opts };
  const S = {
    src: '', key: '', canEngine: false, info: null, sprite: null, spriteP: null, chapters: o.chapters || [], chapterSource: o.chapters?.length ? 'given' : '',
    tracks: [], track: -1, cues: [], transcript: null, loop: { a: null, b: null }, boost: 1, audioCtx: null, gain: null,
    cc: { on: false, size: 'm', color: 'white', bg: 'dim', ...store.get(CC_KEY, {}) }, audioN: 0, quality: 0, raf: 0, idle: 0, lastTap: 0, dead: false
  };

  const video = h('video', { class: 'hp-video', playsInline: true, preload: 'metadata', autoplay: !!o.autoplay, muted: !!o.muted, loop: !!o.loop, poster: o.poster || null });
  const cap = h('div', { class: 'hp-cap', 'aria-live': 'off' });
  const flash = h('div', { class: 'hp-flash', 'aria-hidden': 'true' });
  const big = h('button', { type: 'button', class: 'hp-big', ta: 'pl.play' }, icon('play'));
  const stage = h('div', { class: 'hp-stage' }, video, cap, flash, big);

  const buf = h('div', { class: 'hp-buf' });
  const fill = h('div', { class: 'hp-fill' });
  const ab = h('div', { class: 'hp-ab', hidden: true });
  const marks = h('div', { class: 'hp-marks' });
  const knob = h('div', { class: 'hp-knob' });
  const thumb = h('div', { class: 'hp-thumb', hidden: true });
  const tipTime = h('span', { class: 'hp-tip-t' });
  const tipChap = h('span', { class: 'hp-tip-c' });
  const tip = h('div', { class: 'hp-tip', hidden: true }, thumb, h('div', { class: 'hp-tip-l' }, tipChap, tipTime));
  const seek = h('div', { class: 'hp-seek', role: 'slider', tabindex: '0', ta: 'pl.seek', 'aria-valuemin': '0' }, h('div', { class: 'hp-rail' }, buf, ab, fill, marks), knob, tip);

  const btn = (ic, ta, fn, cls = '') => h('button', { type: 'button', class: `hp-b ${cls}`.trim(), ta, tip: null, title: t(ta), on: { click: (e) => { e.stopPropagation(); fn(e); } } }, icon(ic));
  const playB = btn('play', 'pl.play', () => toggle());
  const backB = btn('back10', 'pl.back10', () => skip(-10));
  const fwdB = btn('fwd10', 'pl.fwd10', () => skip(10));
  const muteB = btn('volume', 'pl.mute', () => { video.muted = !video.muted; });
  const vol = h('input', { type: 'range', class: 'hp-vol', min: '0', max: '1', step: '0.05', value: '1', ta: 'pl.volume', on: { input: () => { video.volume = Number(vol.value); video.muted = false; } } });
  const time = h('span', { class: 'hp-time', text: '0:00 / 0:00' });
  const chapName = h('span', { class: 'hp-chap' });
  const ccB = btn('cc', 'pl.captions', () => toggleCaptions(), 'hp-cc');
  const trB = btn('notes', 'pl.transcript', () => toggleSide(), 'hp-trb');
  const loopB = btn('loop', 'pl.loop', () => loopStep(), 'hp-loopb');
  const shotB = btn('camera', 'pl.shot', () => screenshot(), 'hp-shot');
  const pipB = btn('pip', 'pl.pip', () => pip());
  const theaterB = btn('theater', 'pl.theater', () => theater());
  const fsB = btn('fullscreen', 'pl.fullscreen', () => fullscreen());
  const setB = btn('settings', 'pl.settings', () => toggleMenu());
  const dl = o.download ? h('a', { class: 'hp-b', href: o.download, download: '', title: t('pl.download'), 'aria-label': t('pl.download'), on: { click: (e) => e.stopPropagation() } }, icon('download')) : null;
  if (typeof document !== 'undefined' && !document.pictureInPictureEnabled) pipB.hidden = true;
  const ctl = h('div', { class: 'hp-ctl' }, playB, backB, fwdB, h('span', { class: 'hp-volw' }, muteB, vol), time, chapName, h('span', { class: 'hp-sp' }),
    ccB, trB, loopB, shotB, dl, setB, pipB, theaterB, fsB);
  const bar = h('div', { class: 'hp-bar' }, seek, ctl);
  const menu = h('div', { class: 'hp-menu', role: 'dialog', hidden: true, on: { click: (e) => e.stopPropagation() } });
  const side = h('aside', { class: 'hp-side', hidden: true });
  const el = h('div', { class: ['hp', o.compact && 'hp-compact'], tabindex: '0', role: 'group', 'aria-label': o.title || t('pl.player') }, h('div', { class: 'hp-main' }, stage, bar, menu), side);
  el.hivedeskPlayer = true;

  /* ---------- playing ---------- */
  function toggle() { if (video.paused || video.ended) video.play().catch(() => {}); else video.pause(); }
  function seekTo(x) { if (Number.isFinite(video.duration)) video.currentTime = Math.max(0, Math.min(video.duration - 0.05, x)); }
  function skip(d) { seekTo(video.currentTime + d); showFlash(d > 0 ? `+${d}` : `${d}`); }
  function showFlash(text, side2) {
    flash.textContent = text;
    flash.dataset.side = side2 || (text.startsWith('-') ? 'l' : text.startsWith('+') ? 'r' : 'c');
    flash.classList.remove('on'); void flash.offsetWidth; flash.classList.add('on');
  }
  function setSpeed(r) { video.playbackRate = r; video.defaultPlaybackRate = r; showFlash(`${r}x`, 'c'); if (!menu.hidden) paintMenu(); }

  function paint() {
    const d = Number.isFinite(video.duration) ? video.duration : 0;
    const c = video.currentTime || 0;
    fill.style.width = d ? `${(c / d) * 100}%` : '0';
    knob.style.left = d ? `${(c / d) * 100}%` : '0';
    seek.setAttribute('aria-valuemax', String(Math.round(d)));
    seek.setAttribute('aria-valuenow', String(Math.round(c)));
    seek.setAttribute('aria-valuetext', `${clock(c)} / ${clock(d)}`);
    time.textContent = `${clock(c)} / ${clock(d)}`;
    try { const b = video.buffered; buf.style.width = d && b.length ? `${(b.end(b.length - 1) / d) * 100}%` : '0'; } catch { /* none yet */ }
    const ch = chapterOf(c);
    chapName.textContent = ch ? (ch.title || t('pl.chapter', { n: S.chapters.indexOf(ch) + 1 })) : '';
    paintCue(c);
    if (!side.hidden) markCue(c);
  }
  const chapterOf = (c) => (S.chapters.length > 1 ? S.chapters.find((x) => c >= x.s && c < x.e) || null : null);

  function tick() {
    cancelAnimationFrame(S.raf);
    const step = () => {
      if (S.dead) return;
      const c = video.currentTime;
      const l = S.loop;
      if (l.a != null && l.b != null && l.b - l.a >= 0.2 && (c >= l.b || c < l.a - 0.5)) video.currentTime = l.a;
      paint();
      if (!video.paused) S.raf = requestAnimationFrame(step);
    };
    S.raf = requestAnimationFrame(step);
  }

  video.addEventListener('play', () => { el.classList.add('hp-playing'); playB.replaceChildren(icon('pause')); playB.title = t('pl.pause'); playB.setAttribute('aria-label', t('pl.pause')); tick(); wake(); });
  video.addEventListener('pause', () => { el.classList.remove('hp-playing'); playB.replaceChildren(icon('play')); playB.title = t('pl.play'); playB.setAttribute('aria-label', t('pl.play')); paint(); el.classList.remove('hp-idle'); savePos(S.key, video.currentTime, video.duration); });
  video.addEventListener('timeupdate', () => { if (video.paused) paint(); if (Math.round(video.currentTime) % 5 === 0) savePos(S.key, video.currentTime, video.duration); });
  video.addEventListener('seeked', paint);
  video.addEventListener('progress', paint);
  video.addEventListener('volumechange', () => { muteB.replaceChildren(icon(video.muted || !video.volume ? 'mute' : 'volume')); vol.value = String(video.muted ? 0 : video.volume); });
  video.addEventListener('ended', () => savePos(S.key, 0, video.duration));
  video.addEventListener('loadedmetadata', onMeta);
  video.addEventListener('error', () => { el.classList.add('hp-err'); });

  async function onMeta() {
    paint();
    el.classList.remove('hp-err');
    const saved = store.get(POS_KEY, {})[S.key];
    const L = await lib();
    const at = saved ? (L?.resumeAt ? L.resumeAt(saved.t, video.duration) : (saved.t > 5 && saved.t < video.duration - 8 ? saved.t : 0)) : 0;
    if (at && !S.resumed && !o.noResume) { S.resumed = true; video.currentTime = at; showFlash(t('pl.resumed', { t: clock(at) }), 'c'); }
    if (S.canEngine && !S.info) {
      S.info = await engine('player.info', { src: S.src }) || {};
      if (S.dead) return;
      if (!S.chapters.length && S.info.ffmpeg && video.duration >= 90) loadChapters();
      if (!menu.hidden) paintMenu();
    }
  }

  /* ---------- the seek bar ---------- */
  const fracOf = (e) => { const r = seek.getBoundingClientRect(); return r.width ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) : 0; };
  let dragging = false;
  seek.addEventListener('pointerdown', (e) => { e.stopPropagation(); dragging = true; seek.setPointerCapture?.(e.pointerId); seekTo(fracOf(e) * video.duration); hover(e); });
  seek.addEventListener('pointermove', (e) => { if (dragging) seekTo(fracOf(e) * video.duration); hover(e); });
  seek.addEventListener('pointerup', () => { dragging = false; });
  seek.addEventListener('pointerleave', () => { if (!dragging) tip.hidden = true; });
  seek.addEventListener('click', (e) => e.stopPropagation());
  seek.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -5, ArrowRight: 5, PageDown: -60, PageUp: 60 }[e.key];
    if (d) { e.preventDefault(); e.stopPropagation(); seekTo(video.currentTime + d); }
    if (e.key === 'Home') { e.preventDefault(); seekTo(0); }
    if (e.key === 'End') { e.preventDefault(); seekTo(video.duration); }
  });

  async function hover(e) {
    const d = video.duration;
    if (!Number.isFinite(d) || !d) return;
    const f = fracOf(e);
    const at = f * d;
    tip.hidden = false;
    tipTime.textContent = clock(at);
    const ch = chapterOf(at);
    tipChap.textContent = ch ? (ch.title || t('pl.chapter', { n: S.chapters.indexOf(ch) + 1 })) : '';
    const w = seek.clientWidth;
    const tw = S.sprite ? S.sprite.plan.tileW : 80;
    tip.style.left = `${Math.max(tw / 2, Math.min(w - tw / 2, f * w))}px`;
    if (!S.sprite && S.canEngine && !S.spriteP) S.spriteP = loadSprite();
    if (S.sprite) {
      const p = S.sprite.plan;
      const i = Math.max(0, Math.min(p.count - 1, Math.floor(at / p.interval)));
      thumb.hidden = false;
      Object.assign(thumb.style, { width: `${p.tileW}px`, height: `${p.tileH}px`, backgroundImage: `url("${S.sprite.url}")`, backgroundSize: `${p.width}px ${p.height}px`, backgroundPosition: `${-(i % p.cols) * p.tileW}px ${-Math.floor(i / p.cols) * p.tileH}px` });
    }
  }
  async function loadSprite() {
    const r = await engine('player.sprite', { src: S.src }, 180000);
    if (S.dead || !r?.plan) return;
    S.sprite = { plan: r.plan, url: net.withToken(r.url) };
    if (typeof Image !== 'undefined') new Image().src = S.sprite.url;
  }

  function paintMarks() {
    clear(marks);
    const d = video.duration;
    if (!Number.isFinite(d) || S.chapters.length < 2) return;
    for (const c of S.chapters.slice(1)) marks.append(h('span', { class: 'hp-mark', style: { left: `${(c.s / d) * 100}%` } }));
  }
  async function loadChapters() {
    const r = await engine('player.chapters', { src: S.src }, 300000);
    if (S.dead || !r?.chapters) return;
    if (r.chapters.length > 1 && S.chapterSource !== 'transcript') { S.chapters = r.chapters; S.chapterSource = 'scenes'; paintMarks(); paint(); }
    if (!side.hidden) paintSide();
  }

  /* ---------- the A to B loop ---------- */
  function loopStep() {
    const l = S.loop, c = video.currentTime;
    if (l.a == null) { l.a = c; showFlash('A', 'c'); } else if (l.b == null && c > l.a + 0.2) { l.b = c; showFlash('A-B', 'c'); if (video.paused) video.play().catch(() => {}); } else { l.a = null; l.b = null; showFlash(t('pl.loopOff'), 'c'); }
    const d = video.duration || 1;
    ab.hidden = l.a == null;
    ab.style.left = `${((l.a || 0) / d) * 100}%`;
    ab.style.width = l.b != null ? `${((l.b - l.a) / d) * 100}%` : '2px';
    loopB.classList.toggle('on', l.a != null);
    loopB.title = t(l.a == null ? 'pl.loop' : l.b == null ? 'pl.loopB' : 'pl.loopOff');
  }

  /* ---------- captions ---------- */
  function paintCue(c) {
    if (!S.cc.on || !S.cues.length) { if (cap.textContent) cap.replaceChildren(); return; }
    const i = cueAt(S.cues, c);
    const text = i >= 0 ? S.cues[i].text : '';
    if (cap.dataset.i === String(i)) return;
    cap.dataset.i = String(i);
    cap.replaceChildren(...(text ? text.split('\n').map((line) => h('span', { text: line })) : []));
  }
  function styleCaptions() {
    cap.dataset.size = S.cc.size; cap.dataset.color = S.cc.color; cap.dataset.bg = S.cc.bg;
    ccB.classList.toggle('on', S.cc.on && S.cues.length > 0);
    store.set(CC_KEY, { size: S.cc.size, color: S.cc.color, bg: S.cc.bg, on: S.cc.on });
    cap.dataset.i = '';
    paintCue(video.currentTime || 0);
  }
  async function toggleCaptions() {
    if (!S.cues.length) {
      const first = trackList()[0];
      if (first) await useTrack(first); else { S.cc.on = true; await loadTranscript(); }
    } else S.cc.on = !S.cc.on;
    styleCaptions();
  }
  /** Every subtitle choice: given tracks, the file's own tracks (engine), the made transcript. */
  function trackList() {
    const out = o.subtitles.map((s, i) => ({ id: `g${i}`, label: s.label || t('pl.sub', { n: i + 1 }), given: s }));
    for (const s of S.info?.subs || []) if (!/pgs|dvd_sub|dvb_sub|xsub/.test(s.codec)) out.push({ id: `e${s.n}`, label: s.title || s.lang || t('pl.sub', { n: out.length + 1 }), n: s.n });
    if (S.transcript?.cues?.length) out.push({ id: 'tr', label: t('pl.fromSpeech'), cues: S.transcript.cues });
    return out;
  }
  async function useTrack(tr) {
    let cues = tr.cues || tr.given?.cues || null;
    if (!cues && tr.given?.src) {
      try { const L = await lib(); const text = await (await fetch(tr.given.src)).text(); cues = L?.parseCues ? L.parseCues(text) : []; } catch { cues = []; }
    }
    if (!cues && tr.n != null) { const r = await engine('player.subs', { src: S.src, n: tr.n }, 120000); cues = r?.cues || []; }
    S.cues = (cues || []).slice().sort((a, b) => a.s - b.s);
    S.track = tr.id;
    S.cc.on = S.cues.length > 0;
    if (!S.cues.length) showFlash(t('pl.noSubs'), 'c');
    styleCaptions();
    if (!menu.hidden) paintMenu();
  }

  /* ---------- transcript ---------- */
  let progressOff = null;
  async function loadTranscript() {
    if (S.transcript?.cues || S.transcriptP) return S.transcriptP;
    if (!S.canEngine) { S.transcript = { error: 'pl.noEngine' }; paintSide(); return null; }
    S.transcript = { busy: true, p: 0 };
    paintSide();
    progressOff = net.on?.('live', (f) => { if (f?.type === 'player.progress' && f.data?.src === S.src) { S.transcript.p = f.data.fraction; paintSide(); } }) || null;
    S.transcriptP = engine('player.transcript', { src: S.src, lang: locale() }, 1800000).then(async (r) => {
      if (typeof progressOff === 'function') progressOff();
      S.transcriptP = null;
      if (S.dead) return;
      if (!r || r.needsInstall) { S.transcript = { error: r?.what === 'voice' ? 'pl.needVoice' : r?.needsInstall ? 'pl.needFfmpeg' : 'pl.failed' }; paintSide(); return; }
      S.transcript = { cues: r.cues || [], text: r.text || '' };
      if (S.transcript.cues.length && (S.track === -1 || S.track === 'tr')) { S.cues = S.transcript.cues; S.track = 'tr'; styleCaptions(); }
      const L = await lib();
      if (L?.chaptersFromTranscript && S.chapters.length < 2 && video.duration >= 60) {
        const ch = L.chaptersFromTranscript(S.transcript.cues, video.duration);
        if (ch.length > 1) { S.chapters = ch; S.chapterSource = 'transcript'; paintMarks(); }
      }
      paintSide();
      if (!menu.hidden) paintMenu();
    });
    return S.transcriptP;
  }

  const search = h('input', { type: 'search', class: 'hp-search', tp: 'pl.search', ta: 'pl.search', on: { input: () => paintSide() } });
  const sideList = h('div', { class: 'hp-list', role: 'list' });
  const sideHead = h('div', { class: 'hp-side-h' }, h('strong', { tx: 'pl.transcript' }), h('span', { class: 'hp-sp' }),
    h('button', { type: 'button', class: 'hp-b', title: t('pl.close'), 'aria-label': t('pl.close'), on: { click: () => toggleSide(false) } }, icon('x')));
  const sideFoot = h('div', { class: 'hp-side-f' });
  side.append(sideHead, search, sideList, sideFoot);

  function toggleSide(force) {
    const show = force ?? side.hidden;
    side.hidden = !show;
    el.classList.toggle('hp-with-side', show);
    trB.classList.toggle('on', show);
    if (show) { loadTranscript(); paintSide(); search.focus({ preventScroll: true }); }
  }
  async function paintSide() {
    if (side.hidden) return;
    clear(sideList); clear(sideFoot);
    const tr = S.transcript;
    if (S.chapters.length > 1) {
      sideList.append(h('div', { class: 'hp-sec', tx: 'pl.chapters' }));
      S.chapters.forEach((c, i) => sideList.append(h('button', { type: 'button', class: 'hp-row hp-chrow', role: 'listitem', on: { click: () => seekTo(c.s) } }, h('span', { class: 'hp-row-t', text: clock(c.s) }), h('span', { text: c.title || t('pl.chapter', { n: i + 1 }) }))));
    }
    if (!tr || tr.busy) { sideList.append(h('p', { class: 'hp-muted', tx: 'pl.making', txArgs: { p: Math.round((tr?.p || 0) * 100) } })); return; }
    if (tr.error) { sideList.append(h('p', { class: 'hp-muted', tx: tr.error })); return; }
    if (!tr.cues.length) { sideList.append(h('p', { class: 'hp-muted', tx: 'pl.trEmpty' })); return; }
    const q = search.value.trim();
    const L = await lib();
    let rows = tr.cues.map((c, i) => ({ ...c, i }));
    if (q) {
      rows = L?.searchTranscript ? L.searchTranscript(tr.cues, q, { context: 0 }) : rows.filter((c) => c.text.toLowerCase().includes(q.toLowerCase()));
      sideList.append(h('div', { class: 'hp-sec', text: t('pl.hits', { n: rows.length }) }));
      if (!rows.length) sideList.append(h('p', { class: 'hp-muted', tx: 'pl.noMatch' }));
    } else sideList.append(h('div', { class: 'hp-sec', tx: 'pl.transcript' }));
    for (const c of rows.slice(0, 600)) {
      sideList.append(h('button', { type: 'button', class: 'hp-row hp-cue', role: 'listitem', dataset: { i: String(c.i) }, on: { click: () => { seekTo(c.s); if (video.paused) video.play().catch(() => {}); } } },
        h('span', { class: 'hp-row-t', text: clock(c.s) }), h('span', { text: c.text })));
    }
    const sumOut = h('div', { class: 'hp-sum' });
    sideFoot.append(h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => summarize(sumOut) } }, icon('sparkle'), h('span', { tx: 'pl.summary' })), sumOut);
    markCue(video.currentTime || 0);
  }
  function markCue(c) {
    if (!S.transcript?.cues) return;
    const i = cueAt(S.transcript.cues, c);
    if (String(i) === side.dataset.cur) return;
    side.dataset.cur = String(i);
    for (const r of sideList.querySelectorAll('.hp-cue.on')) r.classList.remove('on');
    const row = sideList.querySelector(`.hp-cue[data-i="${i}"]`);
    if (row) { row.classList.add('on'); if (!search.value && !video.paused) row.scrollIntoView?.({ block: 'nearest' }); }
  }
  async function summarize(out) {
    out.replaceChildren(h('p', { class: 'hp-muted', tx: 'pl.summarizing' }));
    const r = await engine('player.summary', { text: S.transcript?.text || '', lang: locale() }, 300000);
    if (!r?.summary) { out.replaceChildren(h('p', { class: 'hp-muted', tx: r?.refused ? `policy.refusal.${r.rule}` : 'pl.failed' })); return; }
    out.replaceChildren(...r.summary.split('\n').filter(Boolean).map((line) => h('p', { text: line.replace(/^\s*[-*]\s*/, '') })));
  }

  /* ---------- the settings menu ---------- */
  function toggleMenu(force) {
    menu.hidden = !(force ?? menu.hidden);
    setB.classList.toggle('on', !menu.hidden);
    if (!menu.hidden) paintMenu();
  }
  function seg(labelKey, items, cur, pick) {
    return h('div', { class: 'hp-msec' }, h('div', { class: 'hp-mlab', tx: labelKey }),
      h('div', { class: 'hp-seg' }, ...items.map((it) => h('button', { type: 'button', class: ['hp-chip', it.v === cur && 'on'], 'aria-pressed': String(it.v === cur), text: it.label, on: { click: () => pick(it.v) } }))));
  }
  function paintMenu() {
    clear(menu);
    menu.append(seg('pl.speed', SPEEDS.map((v) => ({ v, label: v === 1 ? t('pl.normal') : `${v}x` })), video.playbackRate, setSpeed));
    const tracks = trackList();
    const ccItems = [{ v: 'off', label: t('pl.captionsOff') }, ...tracks.map((x) => ({ v: x.id, label: x.label }))];
    if (S.canEngine && !S.transcript?.cues) ccItems.push({ v: 'make', label: t('pl.fromSpeech') });
    menu.append(seg('pl.captions', ccItems, S.cc.on && S.cues.length ? S.track : 'off', async (v) => {
      if (v === 'off') { S.cc.on = false; styleCaptions(); paintMenu(); return; }
      if (v === 'make') { S.cc.on = true; toggleSide(true); await loadTranscript(); paintMenu(); return; }
      const tr = tracks.find((x) => x.id === v);
      if (tr) await useTrack(tr);
    }));
    menu.append(seg('pl.size', ['s', 'm', 'l', 'xl'].map((v) => ({ v, label: t(`pl.size.${v}`) })), S.cc.size, (v) => { S.cc.size = v; styleCaptions(); paintMenu(); }));
    menu.append(seg('pl.color', ['white', 'yellow', 'cyan'].map((v) => ({ v, label: t(`pl.color.${v}`) })), S.cc.color, (v) => { S.cc.color = v; styleCaptions(); paintMenu(); }));
    menu.append(seg('pl.bg', ['none', 'dim', 'solid'].map((v) => ({ v, label: t(`pl.bg.${v}`) })), S.cc.bg, (v) => { S.cc.bg = v; styleCaptions(); paintMenu(); }));
    const audio = S.info?.audio || [];
    if (audio.length > 1) menu.append(seg('pl.audio', audio.map((a) => ({ v: a.n, label: a.title || a.lang || t('pl.track', { n: a.n + 1 }) })), S.audioN, (v) => switchAudio(v)));
    if (o.sources.length > 1) menu.append(seg('pl.quality', o.sources.map((s, i) => ({ v: i, label: s.label })), S.quality, (v) => { S.quality = v; swap(o.sources[v].src); paintMenu(); }));
    menu.append(seg('pl.boost', BOOSTS.map((v) => ({ v, label: `${Math.round(v * 100)}%` })), S.boost, (v) => { setBoost(v); paintMenu(); }));
    if (S.canEngine && S.chapters.length < 2 && S.info?.ffmpeg) menu.append(h('div', { class: 'hp-msec' }, h('button', { type: 'button', class: 'hp-chip', tx: 'pl.findChapters', on: { click: () => { loadChapters(); toggleMenu(false); } } })));
    menu.append(h('p', { class: 'hp-keys', tx: 'pl.keys' }));
  }

  /** Plays another file (another audio track, another quality) from the same time. */
  function swap(src) {
    const at = video.currentTime, playing = !video.paused, rate = video.playbackRate;
    video.src = net.withToken(src);
    video.addEventListener('loadedmetadata', () => { video.currentTime = at; video.playbackRate = rate; if (playing) video.play().catch(() => {}); }, { once: true });
  }
  async function switchAudio(n) {
    if (n === S.audioN) return;
    showFlash(t('pl.loading'), 'c');
    const r = n === 0 ? { url: S.src } : await engine('player.audio', { src: S.src, track: n }, 600000);
    if (!r?.url) { showFlash(t('pl.failed'), 'c'); return; }
    S.audioN = n;
    swap(r.url);
    if (!menu.hidden) paintMenu();
  }

  /* ---------- boost, frame, PiP, theater, fullscreen ---------- */
  function setBoost(v) {
    S.boost = v;
    if (v > 1 && !S.gain) {
      try {
        const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
        S.audioCtx = new AC();
        const srcNode = S.audioCtx.createMediaElementSource(video);
        S.gain = S.audioCtx.createGain();
        const comp = S.audioCtx.createDynamicsCompressor(); // keeps loud parts from clipping
        comp.threshold.value = -6; comp.ratio.value = 8;
        srcNode.connect(S.gain).connect(comp).connect(S.audioCtx.destination);
      } catch { S.gain = null; }
    }
    if (S.gain) { S.gain.gain.value = v; S.audioCtx.resume?.(); }
    showFlash(`${Math.round(v * 100)}%`, 'c');
  }
  function screenshot() {
    try {
      const c = document.createElement('canvas');
      c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);
      c.toBlob((b) => {
        if (!b) return showFlash(t('pl.failed'), 'c');
        const a = h('a', { href: URL.createObjectURL(b), download: `${(o.title || 'frame').replace(/[^\w.-]+/g, '-').slice(0, 40)}-${clock(video.currentTime).replace(/:/g, '-')}.png` });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        showFlash(t('pl.shotSaved'), 'c');
      }, 'image/png');
    } catch { showFlash(t('pl.failed'), 'c'); }
  }
  async function pip() {
    try { if (document.pictureInPictureElement === video) await document.exitPictureInPicture(); else await video.requestPictureInPicture(); } catch { showFlash(t('pl.failed'), 'c'); }
  }
  function theater(force) {
    const on = el.classList.toggle('hp-theater', force);
    theaterB.classList.toggle('on', on);
    el.dispatchEvent(new CustomEvent('hp-theater', { bubbles: true, detail: { on } }));
  }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el)?.catch?.(() => video.webkitEnterFullscreen?.());
  }
  const onFs = () => el.classList.toggle('hp-fs', document.fullscreenElement === el);
  document.addEventListener?.('fullscreenchange', onFs);

  /* ---------- pointer and keys ---------- */
  function wake() {
    el.classList.remove('hp-idle');
    clearTimeout(S.idle);
    S.idle = setTimeout(() => { if (!video.paused && menu.hidden && !bar.contains(document.activeElement)) el.classList.add('hp-idle'); }, 2600);
  }
  el.addEventListener('pointermove', wake);
  big.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  stage.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'mouse') return;
    const now = Date.now();
    const r = stage.getBoundingClientRect();
    const x = (e.clientX - r.left) / (r.width || 1);
    if (now - S.lastTap < 320) { clearTimeout(S.tapT); if (x < 0.35) skip(-10); else if (x > 0.65) skip(10); else toggle(); S.lastTap = 0; return; }
    S.lastTap = now;
    S.tapT = setTimeout(() => { if (el.classList.contains('hp-idle') || !video.paused) { el.classList.toggle('hp-idle'); if (!el.classList.contains('hp-idle')) wake(); } }, 330);
  });
  stage.addEventListener('click', (e) => { if (e.pointerType && e.pointerType !== 'mouse') return; if (!menu.hidden) return toggleMenu(false); toggle(); });
  stage.addEventListener('dblclick', (e) => { if (e.pointerType && e.pointerType !== 'mouse') return; fullscreen(); });
  el.addEventListener('click', () => { if (!menu.hidden) toggleMenu(false); });

  el.addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const act = {
      ' ': toggle, k: toggle, ArrowLeft: () => skip(-10), j: () => skip(-10), ArrowRight: () => skip(10), l: () => skip(10),
      ArrowUp: () => { video.volume = Math.min(1, video.volume + 0.1); video.muted = false; }, ArrowDown: () => { video.volume = Math.max(0, video.volume - 0.1); },
      f: fullscreen, m: () => { video.muted = !video.muted; }, t: () => theater(), c: toggleCaptions, i: pip, a: loopStep, s: screenshot,
      '<': () => setSpeed(SPEEDS[Math.max(0, SPEEDS.indexOf(nearest()) - 1)]), '>': () => setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(nearest()) + 1)]),
      ',': () => { if (video.paused) seekTo(video.currentTime - 1 / 30); }, '.': () => { if (video.paused) seekTo(video.currentTime + 1 / 30); },
      Home: () => seekTo(0), End: () => seekTo(video.duration), Escape: () => { if (!menu.hidden) toggleMenu(false); else if (el.classList.contains('hp-theater')) theater(false); }
    }[k] || (/^[0-9]$/.test(k) ? () => seekTo((Number(k) / 10) * video.duration) : null);
    if (!act || (e.target.closest?.('.hp-seek') && /Arrow|Home|End/.test(k))) return;
    e.preventDefault();
    act();
    wake();
  });
  const nearest = () => SPEEDS.reduce((a, b) => (Math.abs(b - video.playbackRate) < Math.abs(a - video.playbackRate) ? b : a), 1);

  /* ---------- loading ---------- */
  function load(src) {
    S.src = plainSrc(src);
    S.key = S.src;
    S.canEngine = opts.engine ?? (/^\/api\//.test(S.src) && typeof net.isOpen === 'function' && net.isOpen());
    Object.assign(S, { info: null, sprite: null, spriteP: null, transcript: null, transcriptP: null, resumed: false, audioN: 0, cues: [], track: -1 });
    if (!o.chapters?.length) { S.chapters = []; S.chapterSource = ''; }
    trB.hidden = !S.canEngine;
    video.src = /^(blob|data|https?):/.test(String(src)) ? src : net.withToken(src);
    if (o.subtitles.length && S.cc.on) useTrack(trackList()[0]);
    styleCaptions();
    video.addEventListener('loadedmetadata', paintMarks, { once: true });
  }
  function destroy() {
    S.dead = true;
    savePos(S.key, video.currentTime, video.duration);
    cancelAnimationFrame(S.raf);
    clearTimeout(S.idle);
    document.removeEventListener?.('fullscreenchange', onFs);
    try { video.pause(); video.removeAttribute('src'); video.load(); } catch { /* gone */ }
    S.audioCtx?.close?.();
  }

  if (o.title) el.dataset.title = o.title;
  styleCaptions();
  if (o.src || o.sources[0]) load(o.src || o.sources[0].src);
  return { el, video, load, seek: seekTo, destroy, theater, setSpeed };
}

/** Just the element, for places that only show a video. */
export function videoPlayer(src, opts = {}) {
  return createPlayer({ ...opts, src }).el;
}

const VIDEO_NAME = /\.(mp4|m4v|mov|webm|mkv|ogv)$/i;
/** True for a chat file (or an address) that is a video the browser can play. */
export const isVideoFile = (f) => !!f && (/^video\//.test(String(f.mime || '')) || VIDEO_NAME.test(String(f.name || f.url || '').split('?')[0]));
