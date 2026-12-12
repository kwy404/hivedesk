// The editor's dialogs: the ffmpeg download card, the export (presets per network with their safe zone, format,
// how to fit another shape, warnings, progress with an honest time left, then download, open the folder, share,
// a cover picture and the post texts), and the tools (edit by prompt, analysis, captions, silences, edit by
// transcript, reframe, voiceover, a picture from the picture engine, b-roll, gallery pictures and made videos).
import { h, icon, clear } from '../js/dom.js';
import { t, locale, fmtBytes } from '../js/i18n.js';
import * as net from '../js/net.js';
import { call } from '../js/panel.js';
import { openDialog } from '../js/dialog.js';
import { notify } from '../js/notify.js';
import { createPlayer } from '../js/widgets/player.js';

const LONG = { timeout: 900000 };
const NETWORK_ORDER = ['instagram', 'tiktok', 'youtube', 'facebook', 'x', 'linkedin', 'whatsapp', 'pinterest', 'kwai', 'file'];

/** "about 2 min" style time left. */
export function fmtLeft(sec) {
  const s = Math.max(1, Math.round(Number(sec) || 0));
  if (s < 60) return t('vs.left.s', { n: s });
  return t('vs.left.m', { n: Math.round(s / 60) });
}

/* ---------- ffmpeg ---------- */
export function installCard(status, onDone) {
  const ff = status?.ffmpeg || {};
  const bar = h('progress', { max: 1, value: 0, hidden: true, class: 'vs-progress' });
  const note = h('p', { class: 'wp-muted', text: ff.available ? t('vs.ffmpeg.size', { size: ff.size || '?', license: ff.license || '' }) : t('vs.ffmpeg.none') });
  const btn = h('button', { type: 'button', class: 'btn btn-sm btn-primary', disabled: !ff.available, tx: 'vs.ffmpeg.get', on: { click: start } });
  let off = null;
  async function start() {
    btn.disabled = true;
    bar.hidden = false;
    off = net.on('live', (f) => {
      if (f?.type !== 'video.download' || f.data?.id !== 'ffmpeg') return;
      const d = f.data;
      if (d.total) bar.value = Math.min(1, d.received / d.total);
      if (d.error) { off?.(); btn.disabled = false; note.textContent = `${t('vs.ffmpeg.failed')} ${d.error}`; }
      if (d.done) { off?.(); onDone?.(); }
    });
    const r = await call('studio.install', { yes: true });
    if (r?.installed) { off?.(); onDone?.(); }
  }
  return h('div', { class: 'wp-card vs-install', role: 'region' }, h('h3', { tx: 'vs.ffmpeg.title' }), h('p', { tx: 'vs.ffmpeg.why' }), note, h('div', { class: 'wp-row' }, btn), bar);
}

/* ---------- export ---------- */
export function openExport(ctl) {
  const S = ctl.S;
  const P = ctl.lib.presets;
  const presets = P.PRESETS;
  let chosen = P.presetById(ctl.project.preset) || presets[0];
  let format = 'mp4';
  let reframe = 'blur';
  let encoder = 'cpu';
  let loudness = ctl.project.loudness || '';
  let custom = { width: ctl.project.width, height: ctl.project.height, fps: ctl.project.fps, vbr: 8000 };
  let gpu = S.status?.gpu ? { working: S.status.gpu } : null;
  if (!gpu) call('studio.gpu', {}, { quiet: true, timeout: 60000 }).then((r) => { gpu = r || { working: [] }; if (!job) paint(); });
  let job = null;
  let off = null;
  const formats = S.status?.formats || ['mp4', 'mov'];
  const CUSTOM = () => ({ id: 'custom', network: 'file', name: t('vs.exp.custom'), width: custom.width, height: custom.height, fps: custom.fps, vbr: custom.vbr, abr: 192, maxSeconds: 0, safe: null });
  const body = h('div', { class: 'vs-exp' });
  const dlg = openDialog({ titleKey: 'vs.export', body, wide: true, onClose: () => { off?.(); } });

  function paint() {
    clear(body);
    const groups = NETWORK_ORDER.map((n) => [n, [...presets.filter((x) => x.network === n), ...(n === 'file' ? [CUSTOM()] : [])]]).filter(([, l]) => l.length);
    const list = h('div', { class: 'vs-exp-list', role: 'radiogroup', 'aria-label': t('vs.exp.where') });
    for (const [n, items] of groups) {
      list.append(h('div', { class: 'vs-exp-g', text: t(`vs.net.${n}`) }));
      for (const p of items) {
        const k = 26 / Math.max(p.width, p.height);
        list.append(h('button', { type: 'button', role: 'radio', 'aria-checked': String(p.id === chosen.id), class: ['vs-exp-p', p.id === chosen.id && 'on'], on: { click: () => { chosen = p; paint(); } } },
          h('span', { class: 'vs-new-f' }, h('i', { style: `width:${Math.round(p.width * k)}px;height:${Math.round(p.height * k)}px` })),
          h('span', { class: 'vs-exp-pn', text: p.name }),
          h('span', { class: 'wp-muted', text: `${P.aspectOf(p.width, p.height)} · ${p.width}x${p.height} · ${p.fps} fps` })));
      }
    }
    const seconds = ctl.duration();
    const pr = ctl.project;
    const warnings = P.checkExport(chosen, { seconds, width: pr.width, height: pr.height, estimatedBytes: P.estimateBytes(chosen, seconds) });
    const sameShape = !warnings.some((w) => w.code === 'reframe');
    const side = h('div', { class: 'vs-exp-side' },
      h('h3', { text: chosen.name }),
      h('p', { class: 'wp-muted', text: `${chosen.width}x${chosen.height} · ${chosen.fps} fps · ${t('vs.exp.bitrate', { v: (chosen.vbr / 1000).toFixed(1) })}${chosen.maxSeconds ? ` · ${t('vs.exp.limit', { s: chosen.maxSeconds })}` : ''}` }),
      safeDiagram(chosen),
      chosen.safe ? h('label', { class: 'vs-check' }, h('input', { type: 'checkbox', checked: S.safePreset === chosen.id, on: { change: (e) => { S.safePreset = e.target.checked ? chosen.id : null; ctl.refresh(); } } }), h('span', { tx: 'vs.exp.showSafe' })) : null,
      h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: 'vs.exp.format' }),
        h('select', { on: { change: (e) => { format = e.target.value; } } }, ['mp4', 'webm', 'mov'].filter((f) => formats.includes(f)).map((f) => h('option', { value: f, selected: f === format, text: f.toUpperCase() })))),
      !sameShape ? h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: 'vs.exp.fit' }),
        h('select', { on: { change: (e) => { reframe = e.target.value; } } }, ['blur', 'crop', 'fit'].map((r) => h('option', { value: r, selected: r === reframe, text: t(`vs.fitMode.${r}`) })))) : null,
      !sameShape ? h('p', { class: 'wp-muted', tx: 'vs.exp.reframeTip' }) : null,
      warnings.length ? h('ul', { class: 'vs-warn' }, warnings.filter((w) => w.code !== 'reframe').map((w) => h('li', { text: t(`vs.warn.${w.code}`, { limit: w.code === 'too_big' ? fmtBytes(w.limit) : w.limit, value: w.code === 'too_big' ? fmtBytes(w.value) : w.value }) }))) : null,
      h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: 'vs.exp.encoder' }),
        h('select', { on: { change: (e) => { encoder = e.target.value; } } },
          [['cpu', t('vs.exp.enc.cpu')], ['auto', t('vs.exp.enc.auto')], ...(gpu?.working || []).map((g) => [g, t('vs.exp.enc.gpu', { name: g.toUpperCase() })])].map(([v, label]) => h('option', { value: v, selected: v === encoder, text: label })))),
      gpu ? h('p', { class: 'wp-muted', text: gpu.working?.length ? t('vs.exp.gpuFound', { list: gpu.working.map((x) => x.toUpperCase()).join(', ') }) : t('vs.exp.gpuNone') }) : h('p', { class: 'wp-muted', tx: 'vs.exp.gpuChecking' }),
      h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: 'vs.mix.loudness' }),
        h('select', { on: { change: (e) => { loudness = e.target.value; } } }, ['', 'youtube', 'spotify', 'apple', 'podcast', 'broadcast'].map((x) => h('option', { value: x, selected: x === loudness, text: x ? t('vs.mix.lufs', { name: t(`vs.mix.target.${x}`), v: ctl.lib.effects.LOUDNESS_TARGETS[x] }) : t('vs.mix.noNorm') })))),
      chosen.id === 'custom' ? h('div', { class: 'vs-custom' },
        ...[['width', 128, 4096, 2], ['height', 128, 4096, 2], ['fps', 10, 60, 1], ['vbr', 300, 80000, 100]].map(([k, min, max, step]) => h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: `vs.exp.custom.${k}` }),
          h('input', { type: 'number', min, max, step, value: custom[k], on: { change: (e) => { custom = { ...custom, [k]: Number(e.target.value) }; } } }))),
        h('p', { class: 'wp-muted', tx: 'vs.exp.hdrOff' })) : null,
      h('p', { class: 'wp-muted', text: t('vs.exp.size', { size: fmtBytes(P.estimateBytes(chosen, seconds)), len: seconds.toFixed(1) }) }),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-primary', disabled: !seconds, on: { click: start } }, icon('download'), h('span', { tx: 'vs.exp.start' }))),
      postsBox(ctl, chosen.network));
    body.append(list, side);
  }

  async function start() {
    const r = await call('studio.export', { project: ctl.project, preset: chosen.id, format, reframe, encoder, loudness: loudness || null, ...(chosen.id === 'custom' ? { custom } : {}) }, LONG);
    if (!r) return;
    if (r.needsInstall) { notify({ title: t('vs.needs.ffmpeg'), tone: 'warn' }); return; }
    job = { id: r.jobId, estimate: r.estimate, started: Date.now() };
    progress(0, r.estimate?.seconds);
    off = net.on('live', (f) => {
      const d = f?.data || {};
      if (d.jobId !== job?.id) return;
      if (f.type === 'studio.progress') progress(d.fraction || 0, d.eta);
      if (f.type === 'studio.done') { off?.(); done(d.result); }
      if (f.type === 'studio.error') { off?.(); failed(d); }
    });
  }

  function progress(fraction, eta) {
    clear(body);
    body.append(h('div', { class: 'vs-exp-run' },
      h('h3', { tx: 'vs.exp.making' }),
      h('progress', { class: 'vs-progress', max: 1, value: fraction }),
      h('p', { class: 'wp-muted', role: 'status', text: `${Math.round(fraction * 100)}%${eta != null ? ` · ${fmtLeft(eta)}` : ''}` }),
      job?.estimate ? h('p', { class: 'wp-muted', text: t('vs.exp.estimate', { low: fmtLeft(job.estimate.low), high: fmtLeft(job.estimate.high) }) }) : null,
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'vs.cancel', on: { click: () => call('studio.cancel', { jobId: job.id }) } }))));
  }

  function failed(d) {
    clear(body);
    body.append(h('div', { class: 'vs-exp-run' }, h('h3', { tx: d.code === 'cancelled' ? 'vs.exp.cancelled' : 'vs.exp.failed' }), d.code === 'cancelled' ? null : h('p', { class: 'wp-muted', text: d.message || '' }),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm', tx: 'vs.exp.again', on: { click: paint } }))));
  }

  function done(e) {
    clear(body);
    const url = net.withToken(e.url);
    const dl = net.withToken(e.downloadUrl);
    const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
    body.append(h('div', { class: 'vs-exp-done' },
      createPlayer({ src: e.url, title: e.name || e.id, download: dl, noResume: true }).el,
      h('div', { class: 'vs-exp-side' },
        h('h3', { tx: 'vs.exp.ready' }),
        h('p', { class: 'wp-muted', text: `${e.width}x${e.height} · ${e.seconds.toFixed(1)} s · ${fmtBytes(e.bytes)} · ${t('vs.exp.took', { t: fmtLeft(e.ms / 1000) })}` }),
        h('div', { class: 'wp-row' },
          h('a', { class: 'btn btn-sm btn-primary', href: dl, download: '' }, icon('download'), h('span', { tx: 'vs.exp.download' })),
          h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => call('studio.reveal', {}) } }, icon('folder'), h('span', { tx: 'vs.exp.folder' })),
          canShare ? h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => share(url, e) } }, icon('share'), h('span', { tx: 'vs.exp.share' })) : null),
        coverBox(ctl, chosen),
        postsBox(ctl, chosen.network),
        h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'vs.exp.another', on: { click: paint } })))));
  }

  paint();
  return dlg;
}

async function share(url, e) {
  try {
    const blob = await (await fetch(url)).blob();
    const file = new File([blob], `${(e.name || 'video').replace(/[^\w.-]+/g, '_')}.${e.format}`, { type: e.mime });
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: e.name || '' });
    else await navigator.share({ url: location.origin + url, title: e.name || '' });
  } catch (err) { if (err?.name !== 'AbortError') notify({ title: t('vs.exp.shareFailed'), tone: 'warn' }); }
}

function safeDiagram(p) {
  if (!p.safe) return null;
  const k = 120 / Math.max(p.width, p.height);
  const s = p.safe;
  return h('div', { class: 'vs-safe-d', style: `width:${Math.round(p.width * k)}px;height:${Math.round(p.height * k)}px`, title: t('vs.safeTip') },
    h('b', { style: `left:${s.left * 100}%;top:${s.top * 100}%;right:${s.right * 100}%;bottom:${s.bottom * 100}%` }));
}

function coverBox(ctl, preset) {
  const title = h('input', { type: 'text', tp: 'vs.cover.title', 'aria-label': t('vs.cover.title'), value: ctl.project.name || '' });
  const out = h('div', { class: 'vs-cover-out' });
  const btn = h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => {
    btn.disabled = true;
    const r = await call('studio.cover', { project: ctl.project, t: ctl.S.t, title: title.value, preset: preset.id }, LONG);
    btn.disabled = false;
    if (!r?.url) return;
    clear(out);
    out.append(h('img', { src: net.withToken(r.url), alt: t('vs.cover.alt') }), h('a', { class: 'btn btn-xs', href: net.withToken(r.downloadUrl), download: '' }, icon('download'), h('span', { tx: 'vs.exp.download' })));
  } } }, icon('image'), h('span', { tx: 'vs.cover.make' }));
  return h('section', { class: 'vs-is' }, h('h4', { tx: 'vs.cover' }), h('p', { class: 'wp-muted', tx: 'vs.cover.hint' }), h('div', { class: 'wp-row' }, title, btn), out);
}

function postsBox(ctl, network) {
  const n = network === 'file' ? 'youtube' : network;
  const out = h('div', { class: 'vs-posts' });
  const btn = h('button', { type: 'button', class: 'btn btn-sm', on: { click: async () => {
    btn.disabled = true;
    out.replaceChildren(h('p', { class: 'wp-muted', role: 'status', tx: 'vs.posts.writing' }));
    const r = await call('studio.social', { project: ctl.project, networks: [n], lang: locale() }, LONG);
    btn.disabled = false;
    clear(out);
    if (r?.refused) { out.append(h('p', { class: 'wp-muted', text: r.message })); return; }
    const p = r?.posts?.[n];
    if (!p) return;
    const copy = (text) => h('button', { type: 'button', class: 'ibtn', ta: 'vs.copy', tip: 'vs.copy', on: { click: () => navigator.clipboard?.writeText(text).then(() => notify({ title: t('vs.copied'), tone: 'ok' })) } }, icon('copy'));
    if (p.title) out.append(h('div', { class: 'vs-post' }, h('b', { tx: 'vs.posts.title' }), h('p', { text: p.title }), copy(p.title)));
    out.append(h('div', { class: 'vs-post' }, h('b', { tx: 'vs.posts.caption' }), h('p', { text: p.caption }), copy(p.caption)));
    if (p.hashtags.length) out.append(h('div', { class: 'vs-post' }, h('b', { tx: 'vs.posts.tags' }), h('p', { text: p.hashtags.join(' ') }), copy(p.hashtags.join(' '))));
    if (r.source === 'rules') out.append(h('p', { class: 'wp-muted', tx: 'vs.posts.rules' }));
  } } }, icon('sparkle'), h('span', { tx: 'vs.posts.make' }));
  return h('section', { class: 'vs-is' }, h('h4', { text: t('vs.posts', { net: t(`vs.net.${n}`) }) }), h('div', { class: 'wp-row' }, btn), out);
}

/* ---------- tools ---------- */
const NEEDS_SOUND = new Set(['captions', 'silences', 'transcript']);
const EXAMPLES = ['vs.ex.silences', 'vs.ex.best', 'vs.ex.captions', 'vs.ex.vertical', 'vs.ex.music', 'vs.ex.look', 'vs.ex.beat'];

/** The clip a prompt or an analysis works on: the selected video or sound, else the longest video, else the longest sound. */
export function mainClip(ctl, sel = ctl.selected()) {
  if (sel && (sel.kind === 'video' || sel.kind === 'audio')) return sel;
  const len = (c) => ctl.lib.model.clipLength(c);
  const by = (k) => ctl.project.clips.filter((c) => c.kind === k).sort((a, b) => len(b) - len(a))[0];
  return by('video') || by('audio') || null;
}

/** One line per plan step: done (with a note) or skipped with the reason. */
export function planList(r) {
  const opText = (o) => {
    if (o.op === 'keepBest') return t('vs.op.keepBest', { n: o.seconds });
    if (o.op === 'grade') return t('vs.op.grade', { look: t(`vs.look.${o.look}`) });
    if (o.op === 'music') return t('vs.op.music', { mood: t(`vs.mood.${o.mood}`) });
    if (o.op === 'removeFillers' && o.count != null) return t('vs.op.removeFillersN', { n: o.count });
    return t(`vs.op.${o.op}`);
  };
  const line = (o, ok, why) => h('li', { class: ['vs-plan-i', ok ? 'ok' : 'skip'] }, ...[
    icon(ok ? 'check' : 'x'), h('span', { text: opText(o) }), why ? h('span', { class: 'wp-muted', text: t(`vs.why.${why}`) }) : null
  ].filter(Boolean));
  const list = h('ul', { class: 'vs-plan-l' }, ...[
    ...(r.applied || []).map((o) => line(o, true, o.already ? 'already' : o.reason || null)),
    ...(r.skipped || []).map((o) => line(o, false, o.reason))
  ]);
  return h('div', { class: 'vs-plan-r' }, ...[
    h('p', { text: t('vs.prompt.done', { s: Number(r.seconds || 0).toFixed(1) }) }),
    list,
    r.source === 'model' ? h('p', { class: 'wp-muted', tx: 'vs.prompt.byModel' }) : null
  ].filter(Boolean));
}

/** What the analysis found, in words. */
export function analysisList(r) {
  const a = r.analysis || {}, tl = r.timeline || {};
  const notes = new Set(a.notes || []);
  const silent = (tl.silences || []).reduce((n, x) => n + x.e - x.s, 0);
  const items = [
    t('vs.an.shots', { n: (tl.shots || []).length }),
    t('vs.an.silences', { n: (tl.silences || []).length, s: silent.toFixed(1) }),
    a.integrated != null ? t('vs.an.loud', { v: a.integrated }) : null,
    a.bpm ? t('vs.an.bpm', { n: Math.round(a.bpm) }) : t('vs.an.noBeat'),
    tl.speakers?.voices === 2 ? t('vs.an.voices2') : tl.speakers?.voices === 1 ? t('vs.an.voices1') : null,
    a.words != null ? t('vs.an.fillers', { n: (tl.fillers || []).length }) : notes.has('no_speech_model') ? t('vs.why.no_speech_model') : null,
    a.faces ? t('vs.an.faces', { n: a.faces.filter((f) => f.faces?.length).length, all: a.faces.length }) : notes.has('no_vision_model') ? t('vs.an.noVision') : null,
    t('vs.an.best', { n: (tl.highlights || []).length })
  ].filter(Boolean);
  return h('div', { class: 'vs-plan-r' }, h('ul', { class: 'vs-plan-l' }, ...items.map((x) => h('li', { class: 'vs-plan-i', text: x }))), h('p', { class: 'wp-muted', tx: 'vs.an.markers' }));
}

export function openTool(ctl, id) {
  const S = ctl.S;
  const sel = ctl.selected();
  if (NEEDS_SOUND.has(id) && (!sel || !['video', 'audio', 'tone'].includes(sel.kind) || (id !== 'silences' && sel.kind === 'tone'))) {
    notify({ title: t('vs.tool.pickSound'), tone: 'warn' });
    return null;
  }
  const body = h('div', { class: 'wp vs-tool' });
  const dlg = openDialog({ titleKey: `vs.tool.${id}`, body, wide: id === 'transcript' || id === 'gallery' || id === 'posts' || id === 'prompt' });
  const busy = (b) => body.querySelectorAll('button, input, select, textarea').forEach((x) => { x.disabled = b; });
  const run = (fn) => async () => { busy(true); try { await fn(); } finally { busy(false); } };
  const lang = () => locale();
  const pick = (key, options, value) => h('div', { class: 'vs-f' }, h('label', { class: 'vs-f-l', tx: key }), h('select', { 'data-k': key }, options.map(([v, l]) => h('option', { value: v, selected: v === value, text: l }))));
  const val = (key) => body.querySelector(`[data-k="${key}"]`)?.value;
  const go = (key, fn) => h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-primary btn-sm', tx: key, on: { click: run(fn) } }));
  body.append(h('p', { class: 'wp-muted', tx: `vs.tool.${id}.d` }));

  if (id === 'captions') {
    body.append(pick('vs.f.capStyle', ['words', 'pop', 'line'].map((s) => [s, t(`vs.cap.${s}`)]), 'words'), go('vs.tool.run', async () => {
      const r = await ctl.run('studio.captions', { clipId: sel.id, style: val('vs.f.capStyle'), lang: lang() }, { busyKey: 'vs.busy.captions' });
      if (r?.empty) notify({ title: t('vs.tool.noSpeech'), tone: 'warn' });
      else if (r?.cues) { notify({ title: t('vs.tool.captionsDone', { n: r.cues.length }), tone: 'ok' }); dlg.close(); }
    }));
  } else if (id === 'silences') {
    body.append(pick('vs.f.minSilence', [['0.3', '0.3 s'], ['0.5', '0.5 s'], ['0.8', '0.8 s'], ['1.5', '1.5 s']], '0.5'),
      pick('vs.f.sensitivity', [['-45', t('vs.sens.low')], ['-35', t('vs.sens.mid')], ['-28', t('vs.sens.high')]], '-35'),
      go('vs.tool.run', async () => {
        const r = await ctl.run('studio.silences', { clipId: sel.id, min: Number(val('vs.f.minSilence')), noise: Number(val('vs.f.sensitivity')), pad: 0.1 }, { busyKey: 'vs.busy.silences' });
        if (r?.project) { notify({ title: t('vs.tool.silencesDone', { s: r.removed.toFixed(1), n: r.cuts }), tone: 'ok' }); dlg.close(); }
      }));
  } else if (id === 'transcript') {
    const box = h('div', { class: 'vs-words' });
    let words = null;
    const gone = new Set();
    body.append(go('vs.tool.listen', async () => {
      const r = await call('studio.transcript', { project: ctl.project, clipId: sel.id, lang: lang() }, LONG);
      if (r?.needsInstall) { notify({ title: t(`vs.needs.${r.what}`), tone: 'warn' }); return; }
      words = r?.words || [];
      clear(box);
      if (!words.length) { box.append(h('p', { class: 'wp-muted', tx: 'vs.tool.noSpeech' })); return; }
      words.forEach((w, i) => box.append(h('button', { type: 'button', class: 'vs-word', 'aria-pressed': 'false', text: w.w, on: { click: (e) => { if (gone.has(i)) gone.delete(i); else gone.add(i); e.currentTarget.setAttribute('aria-pressed', String(gone.has(i))); } } }), ' '));
      cut.hidden = false;
    }), h('p', { class: 'wp-muted', tx: 'vs.tool.transcriptHint' }), box);
    const cut = go('vs.tool.cutWords', async () => {
      if (!gone.size) return;
      const keep = ctl.lib.captions.keepFromTranscript(words, gone, { from: sel.in, to: sel.out, pad: 0.04 });
      const r = await ctl.run('studio.cut', { clipId: sel.id, keep });
      if (r?.project) dlg.close();
    });
    cut.hidden = true;
    body.append(cut);
  } else if (id === 'reframe') {
    const vertical = ctl.lib.presets.PRESETS.filter((p) => p.height > p.width || p.width === p.height).filter((p) => p.network !== 'file');
    body.append(pick('vs.f.preset', vertical.map((p) => [p.id, `${p.name} (${ctl.lib.presets.aspectOf(p.width, p.height)})`]), 'instagram_reels'), go('vs.tool.run', async () => {
      const r = await ctl.run('studio.reframe', { preset: val('vs.f.preset') }, { busyKey: 'vs.busy.reframe' });
      if (r?.project) { notify({ title: t('vs.tool.reframeDone'), tone: 'ok' }); dlg.close(); }
    }));
  } else if (id === 'voiceover') {
    const text = h('textarea', { rows: 5, class: 'vs-text', tp: 'vs.tool.voiceText', 'aria-label': t('vs.tool.voiceText') });
    body.append(text, go('vs.tool.run', async () => {
      if (!text.value.trim()) return;
      const r = await ctl.run('studio.voiceover', { text: text.value, lang: lang() }, { busyKey: 'vs.busy.voice' });
      if (r?.media) { ctl.addMedia(r.media, { start: S.t }); dlg.close(); }
    }));
  } else if (id === 'image') {
    const text = h('textarea', { rows: 3, class: 'vs-text', tp: 'vs.tool.imagePrompt', 'aria-label': t('vs.tool.imagePrompt') });
    const shape = ctl.project.width > ctl.project.height ? '16:9' : ctl.project.width < ctl.project.height ? '9:16' : '1:1';
    body.append(text, go('vs.tool.run', async () => {
      if (!text.value.trim()) return;
      const r = await ctl.run('studio.image', { prompt: text.value, aspect: shape }, { busyKey: 'vs.busy.image' });
      if (r?.media) { ctl.addMedia(r.media, { start: S.t }); dlg.close(); }
    }));
  } else if (id === 'prompt') {
    const text = h('textarea', { rows: 3, class: 'vs-text', tp: 'vs.prompt.ph', 'aria-label': t('vs.prompt.ph') });
    const chips = h('div', { class: 'vs-chips', role: 'group', 'aria-label': t('vs.prompt.examples') },
      ...EXAMPLES.map((k) => h('button', { type: 'button', class: 'vs-chip', tx: k, on: { click: () => { text.value = t(k); text.focus(); } } })));
    const out = h('div', { class: 'vs-plan', role: 'status', 'aria-live': 'polite' });
    body.append(text, chips, go('vs.prompt.run', async () => {
      const prompt = text.value.trim();
      if (!prompt) return;
      const target = mainClip(ctl);
      if (!target) { notify({ title: t('vs.tool.pickVideo'), tone: 'warn' }); return; }
      const r = await ctl.run('studio.edit.prompt', { clipId: target.id, prompt, lang: lang() }, { busyKey: 'vs.busy.prompt' });
      clear(out);
      if (!r) return;
      if (r.understood === false) { out.append(h('p', { class: 'wp-muted', tx: 'vs.prompt.unclear' })); return; }
      S.analysis = null;
      ctl.refresh();
      out.append(planList(r));
    }), out);
  } else if (id === 'analyze') {
    const words = h('input', { type: 'checkbox' });
    const out = h('div', { class: 'vs-plan', role: 'status', 'aria-live': 'polite' });
    body.append(h('label', { class: 'vs-check' }, words, h('span', { tx: 'vs.an.words' })), go('vs.tool.run', async () => {
      const target = mainClip(ctl);
      if (!target) { notify({ title: t('vs.tool.pickVideo'), tone: 'warn' }); return; }
      const r = await ctl.run('studio.analyze', { clipId: target.id, transcript: words.checked, lang: lang() }, { busyKey: 'vs.busy.analyze' });
      clear(out);
      if (!r?.timeline) return;
      const c = r.project.clips.find((x) => x.id === r.clipId);
      S.analysis = c ? { clip: { id: c.id, start: c.start, in: c.in, out: c.out }, beats: r.timeline.beats || [], highlights: r.timeline.highlights || [] } : null;
      ctl.refresh();
      out.append(analysisList(r));
    }), out);
  } else if (id === 'broll') {
    const text = h('textarea', { rows: 3, class: 'vs-text', tp: 'vs.broll.ph', 'aria-label': t('vs.broll.ph') });
    body.append(text, pick('vs.f.length', [['2', '2 s'], ['3', '3 s'], ['5', '5 s']], '3'), go('vs.tool.run', async () => {
      if (!text.value.trim()) return;
      const r = await ctl.run('studio.broll', { prompt: text.value, at: S.t > 0 ? S.t : undefined, seconds: Number(val('vs.f.length')) }, { busyKey: 'vs.busy.image' });
      if (r?.clipId) { notify({ title: t('vs.broll.done'), tone: 'ok' }); dlg.close(); }
    }));
  } else if (id === 'posts') {
    const nets = ['instagram', 'tiktok', 'youtube', 'x', 'linkedin', 'facebook', 'pinterest', 'kwai', 'whatsapp'];
    body.append(pick('vs.f.network', nets.map((n) => [n, t(`vs.net.${n}`)]), 'instagram'));
    const holder = h('div');
    const paintPosts = () => { clear(holder); holder.append(postsBox(ctl, val('vs.f.network'))); };
    body.querySelector('[data-k="vs.f.network"]').addEventListener('change', paintPosts);
    body.append(holder);
    paintPosts();
  } else if (id === 'gallery') {
    const grid = h('div', { class: 'vs-gal' }, h('p', { class: 'wp-muted', role: 'status', tx: 'vs.loading' }));
    body.append(grid);
    Promise.all([call('image.list', { limit: 120 }, { quiet: true }), call('video.list', {}, { quiet: true })]).then(([imgs, vids]) => {
      clear(grid);
      const items = [...(imgs?.items || []).map((x) => ({ ...x, k: 'image' })), ...(vids?.items || []).map((x) => ({ ...x, k: 'video' }))];
      if (!items.length) { grid.append(h('p', { class: 'wp-muted', tx: 'vs.gal.empty' })); return; }
      for (const it of items) {
        const src = it.k === 'image' ? net.withToken(`/api/image/file?id=${encodeURIComponent(it.id)}`) : null;
        grid.append(h('button', { type: 'button', class: 'vs-gal-i', title: it.prompt || it.id, on: { click: run(async () => {
          const m = await call('studio.media.add', it.k === 'image' ? { imageId: it.id } : { videoId: it.id }, LONG);
          if (m?.id) { ctl.addMedia(m); notify({ title: t('vs.gal.added'), tone: 'ok' }); }
        }) } }, src ? h('img', { src, alt: '', loading: 'lazy' }) : h('span', { class: 'vs-gal-v' }, icon('film'), h('span', { text: `${Math.round(it.seconds || 0)} s` }))));
      }
    });
  }
  return dlg;
}
