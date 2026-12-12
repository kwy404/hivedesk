// Your own voice in another language: the person reads a phrase with a fresh code out loud (the live consent
// recording, the only way in: no file can be uploaded, so nobody else's voice can be used), then speaks in one
// language and hears the translation in their own voice. English uses the voice copy (src/wow/clone.js, a
// download); other languages use the closest installed voice tuned to the person's pitch, and the panel says so.
// The result can go to a virtual microphone for calls where the system allows it.
import { h, icon, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, fmtDateTime } from '../js/i18n.js';
import { definePanel, openPanel, call, ask } from '../js/panel.js';
import { LANG_CODES } from '../listen/text.js';
import { post, src, recordMic, errorView, tryCall, lang } from './common.js';

const ID = 'wow-voice';
const MB = 1024 * 1024;
const SINK_KEY = 'hivedesk.wow.voice.sink';

function build(host, ctx) {
  const root = h('div', { class: 'wp wow' });
  host.append(root);
  const here = LANG_CODES.includes(lang()) ? lang() : 'en';
  const S = { from: here === 'en' ? 'pt-BR' : here, to: here === 'en' ? 'es' : 'en', live: false, rec: null };
  const stopAll = () => { S.live = false; S.rec?.cancel(); S.rec = null; };
  ctx.onDispose?.(stopAll);
  const offDl = net.on('live', (f) => { if (f.type === 'wow.voice.download' && dl) dl.textContent = t('wow.voice.got', { n: Math.round((f.data.received || 0) / MB), total: Math.round((f.data.total || 0) / MB) }); });
  ctx.onDispose?.(() => (typeof offDl === 'function' ? offDl() : null));
  let dl = null;

  async function paint() {
    stopAll();
    const st = await call('wow.voice.status', {}, { quiet: true });
    clear(root);
    root.append(h('p', { class: 'wow-lead', tx: 'wow.voice.intro' }));
    if (!st) { root.append(h('p', { class: 'wp-err', tx: 'wow.failed' })); return; }
    if (!st.profile) return consent();
    profile(st);
    speak(st);
    mic(st);
  }

  /* the consent recording */
  function consent() {
    const name = h('input', { class: 'wp-in wp-grow', tp: 'wow.voice.namePh', ta: 'wow.voice.name' });
    const langSel = h('select', { class: 'wp-sel', ta: 'wow.language' }, LANG_CODES.map((c) => h('option', { value: c, selected: c === here, text: t(`captions.lang.${c}`) })));
    const box = h('div', { 'aria-live': 'polite' });
    root.append(h('div', { class: 'wp-card' },
      h('p', { class: 'wow-honest' }, icon('lock'), h('span', { tx: 'wow.voice.onlyYours' })),
      h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'wow.voice.name' }), name, langSel),
      h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => {
        const r = await tryCall('wow.voice.start', { lang: langSel.value, name: name.value.trim() });
        if (!r.ok) { box.replaceChildren(errorView(r.err)); return; }
        record(r.data, box);
      } } }, icon('mic'), h('span', { tx: 'wow.voice.begin' })), box));
  }

  function record(start, box) {
    const level = h('div', { class: 'wow-level' }, h('i'));
    const status = h('p', { class: 'wp-muted', role: 'status' });
    let rec = null;
    const btn = h('button', { type: 'button', class: 'btn btn-primary', on: { click: async () => {
      if (!rec) {
        try { rec = await recordMic({ maxSeconds: 30, onLevel: (v) => { level.firstChild.style.width = `${Math.round(v * 100)}%`; } }); } catch (err) { box.append(errorView(err)); return; }
        S.rec = rec;
        btn.lastChild.textContent = t('wow.voice.done');
        status.textContent = t('wow.listening');
        return;
      }
      const secs = rec.seconds();
      const wav = rec.stop();
      rec = null;
      S.rec = null;
      btn.disabled = true;
      status.textContent = t('wow.voice.checking');
      try {
        const r = await post(`/api/wow/voice/consent?nonce=${encodeURIComponent(start.nonce)}`, wav, 'audio/wav');
        if (r.accepted) { paint(); return; }
        status.textContent = t(r.codeOk ? 'wow.voice.wordsWrong' : 'wow.voice.codeWrong', { heard: r.heard || '...' });
      } catch (err) {
        status.textContent = '';
        box.append(errorView(err.code === 'too_short' || secs < 3 ? { message: t('wow.voice.tooShort') } : err.code === 'expired' ? { message: t('wow.voice.expired') } : err));
      }
      btn.remove();
      box.append(h('button', { type: 'button', class: 'btn btn-sm', on: { click: () => paint() } }, icon('undo'), h('span', { tx: 'wow.voice.retry' })));
    } } }, icon('mic'), h('span', { tx: 'wow.voice.record' }));
    box.replaceChildren(h('p', { tx: 'wow.voice.readThis' }), h('p', { class: 'wow-phrase', text: start.phrase }), level, h('div', { class: 'wp-row' }, btn), status);
  }

  /* the profile and the voice copy download */
  function profile(st) {
    const c = st.clone;
    const own = h('div', { class: 'wp-card' },
      h('div', { class: 'wp-row' }, icon('user'), h('b', { class: 'wp-grow', text: t('wow.voice.profile', { when: fmtDateTime(st.profile.created), hz: Math.round(st.profile.pitch || 0) }) }),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: async () => {
          if (!await ask({ title: t('wow.voice.removeTitle'), text: t('wow.voice.removeMsg'), yes: t('wow.remove') })) return;
          await call('wow.voice.remove');
          paint();
        } } }, icon('trash'), h('span', { tx: 'wow.remove' }))));
    if (!c.supported) own.append(h('p', { class: 'wow-honest', tx: 'wow.voice.cloneUnsupported' }));
    else if (!c.ready) {
      dl = h('span', { class: 'wp-muted', role: 'status' });
      own.append(h('p', { class: 'wow-honest', text: t('wow.voice.cloneOffer', { size: Math.round((c.download || 0) / MB) }) }),
        h('div', { class: 'wp-row' }, c.installing ? null : h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: async (e) => { e.target.closest('button').disabled = true; await tryCall('wow.voice.install', { yes: true }); dl.textContent = t('wow.downloading'); watchInstall(); } } }, icon('download'), h('span', { tx: 'wow.download' })), dl));
      if (c.installing) watchInstall();
    } else own.append(h('p', { class: 'wp-muted', tx: 'wow.voice.cloneReady' }));
    own.append(h('p', { class: 'wow-honest', tx: 'wow.voice.honest' }));
    root.append(own);
  }

  function watchInstall() {
    const tick = setInterval(async () => {
      const st = await call('wow.voice.status', {}, { quiet: true });
      if (!root.isConnected) { clearInterval(tick); return; }
      if (st?.clone?.ready || !st?.clone?.installing) { clearInterval(tick); paint(); }
    }, 3000);
  }

  /* speak and hear the translation */
  function speak(st) {
    const sel = (k) => h('select', { class: 'wp-sel', ta: `wow.voice.${k}`, on: { change: (e) => { S[k] = e.target.value; } } }, LANG_CODES.map((c) => h('option', { value: c, selected: c === S[k], text: t(`captions.lang.${c}`) })));
    const out = h('div', { class: 'wp-list', 'aria-live': 'polite' });
    const status = h('span', { class: 'wp-muted', role: 'status' });
    const level = h('div', { class: 'wow-level' }, h('i'));
    const sink = h('select', { class: 'wp-sel', ta: 'wow.voice.output', on: { change: () => localStorage.setItem(SINK_KEY, sink.value) } }, h('option', { value: '', tx: 'wow.voice.speakers' }));
    navigator.mediaDevices?.enumerateDevices?.().then((ds) => {
      for (const d of ds.filter((x) => x.kind === 'audiooutput' && x.deviceId !== 'default')) sink.append(h('option', { value: d.deviceId, selected: d.deviceId === localStorage.getItem(SINK_KEY), text: d.label || d.deviceId.slice(0, 8) }));
    }).catch(() => {});
    const play = async (r) => {
      const a = h('audio', { controls: true, src: src(`/api/wow/voice/audio?id=${r.id}`) });
      if (sink.value && a.setSinkId) await a.setSinkId(sink.value).catch(() => {});
      out.prepend(h('div', { class: 'wp-card' }, h('p', { class: 'wp-muted', text: r.heard }), h('p', { text: r.text }),
        h('p', { class: 'wp-muted', tx: r.engine === 'own' ? 'wow.voice.byOwn' : 'wow.voice.byClosest' }), a));
      a.play().catch(() => {});
      await new Promise((res) => { a.addEventListener('ended', res, { once: true }); a.addEventListener('error', res, { once: true }); setTimeout(res, (r.seconds + 2) * 1000); });
    };
    const send = async (wav) => {
      status.textContent = t('wow.voice.translating');
      try {
        const r = await post(`/api/wow/voice/say?from=${encodeURIComponent(S.from)}&to=${encodeURIComponent(S.to)}`, wav, 'audio/wav');
        status.textContent = '';
        if (r.refused) { out.prepend(h('p', { class: 'wp-err', tx: r.key || 'wow.refused' })); return; }
        if (r.id) await play(r);
      } catch (err) { status.textContent = ''; out.prepend(errorView(err)); }
    };
    // one sentence at a time: recording ends after a short silence, then it is translated and spoken
    const listen = async () => {
      let spoke = 0;
      let quietSince = 0;
      let finished = null;
      const ended = new Promise((r) => { finished = r; });
      try {
        S.rec = await recordMic({ maxSeconds: 20, onLevel: (v) => {
          level.firstChild.style.width = `${Math.round(v * 100)}%`;
          if (v > 0.12) { spoke++; quietSince = 0; } else if (spoke > 4 && !quietSince) quietSince = Date.now();
          if (spoke > 4 && quietSince && Date.now() - quietSince > 900) finished();
        } });
      } catch (err) { out.prepend(errorView(err)); stopLive(); return; }
      const cap = setTimeout(finished, 20000);
      await ended;
      clearTimeout(cap);
      const rec = S.rec;
      S.rec = null;
      if (!rec || !S.live) { rec?.cancel(); return; }
      await send(rec.stop());
      if (S.live) listen();
    };
    const liveBtn = h('button', { type: 'button', class: 'btn btn-primary', on: { click: () => { if (S.live) stopLive(); else { S.live = true; liveBtn.lastChild.textContent = t('wow.voice.stop'); status.textContent = t('wow.listening'); listen(); } } } }, icon('mic'), h('span', { tx: 'wow.voice.talk' }));
    function stopLive() { S.live = false; S.rec?.cancel(); S.rec = null; liveBtn.lastChild.textContent = t('wow.voice.talk'); status.textContent = ''; }
    const text = h('input', { class: 'wp-in wp-grow', tp: 'wow.voice.typePh', ta: 'wow.voice.typePh' });
    root.append(h('div', { class: 'wp-card' },
      h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'wow.voice.from' }), sel('from'), icon('arrow'), h('label', { class: 'wp-muted', tx: 'wow.voice.to' }), sel('to')),
      S.to !== 'en' || !st.clone.ready ? h('p', { class: 'wp-muted', tx: 'wow.voice.closestNote' }) : null,
      h('div', { class: 'wp-row' }, liveBtn, level, status),
      h('form', { class: 'wp-row', on: { submit: async (e) => {
        e.preventDefault();
        if (!text.value.trim()) return;
        status.textContent = t('wow.voice.translating');
        const r = await tryCall('wow.voice.say', { text: text.value.trim(), from: S.from, to: S.to }, 180000);
        status.textContent = '';
        if (!r.ok) { out.prepend(errorView(r.err)); return; }
        if (r.data.refused) { out.prepend(h('p', { class: 'wp-err', tx: r.data.key || 'wow.refused' })); return; }
        if (r.data.id) play(r.data);
      } } }, text, h('button', { type: 'submit', class: 'btn btn-sm' }, icon('volume'), h('span', { tx: 'wow.voice.say' }))),
      h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'wow.voice.output' }), sink), out));
  }

  /* the virtual microphone for calls */
  function mic(st) {
    const box = h('div', { class: 'wp-card' }, h('h3', { tx: 'wow.voice.micTitle' }));
    const res = h('p', { class: 'wp-muted', role: 'status' });
    if (st.mic.kind === 'pulse') {
      box.append(h('p', { tx: st.mic.made ? 'wow.voice.micMade' : 'wow.voice.micLinux' }),
        h('div', { class: 'wp-row' },
          st.mic.made ? h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: async () => { await call('wow.voice.mic.remove'); paint(); } } }, icon('trash'), h('span', { tx: 'wow.voice.micRemove' }))
            : h('button', { type: 'button', class: 'btn btn-sm btn-primary', on: { click: async () => { const r = await tryCall('wow.voice.mic.setup', {}); if (!r.ok) res.replaceChildren(errorView(r.err)); else paint(); } } }, icon('mic'), h('span', { tx: 'wow.voice.micMake' }))), res);
    } else box.append(h('p', { tx: `wow.voice.mic.${st.mic.kind}` }));
    root.append(box);
  }
  paint();
}

definePanel({ id: ID, titleKey: 'wow.voice.title', icon: 'mic', size: [720, 720], css: '/wow/wow.css', build });

export function open(opts = {}) { return openPanel(ID, opts); }
