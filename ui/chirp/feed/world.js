// World views of the Chirp window: the relationship graph, live audio rooms (listen with the characters' local
// voices, join and speak by text or voice), stories (The Chirp Morning, daily recaps, storylines and world
// events, inject or schedule an event), time travel (past days, "what if" branches), the cast (add from a list
// or a prompt) and the world settings (speed, tone, light mode, budget, adult mode).
import { h, icon } from '../../js/dom.js';
import { t, locale } from '../../js/i18n.js';
import { ask } from '../../js/panel.js';
import { notify } from '../../js/notify.js';
import { S, ME, nav, run, avatar, person, ago, onLive, speak, stopSpeaking, loadState } from './kit.js';
import { card, remember } from './card.js';
import { personRow } from './views.js';

/* ---------- relationship graph ---------- */
export async function graphView(host) {
  const g = await run('chirp.graph');
  if (!g) return;
  for (const n of g.nodes) if (!S.people.has(n.id)) S.people.set(n.id, n);
  const W = 640; const H = 520; const cx = W / 2; const cy = H / 2; const R = 210;
  const pos = new Map();
  g.nodes.forEach((n, i) => {
    if (n.id === ME) { pos.set(n.id, [cx, cy]); return; }
    const k = i - 1; const total = g.nodes.length - 1;
    const a = (k / total) * Math.PI * 2 - Math.PI / 2;
    pos.set(n.id, [cx + R * Math.cos(a), cy + R * Math.sin(a)]);
  });
  const filter = h('div', { class: 'chp-modes', role: 'tablist' });
  const svgWrap = h('div', { class: 'chp-graph' });
  const kinds = ['all', 'love', 'friends', 'rivals', 'you'];
  let cur = 'all';
  const keep = (e) => cur === 'all' ? true : cur === 'love' ? ['crush'].includes(e.feeling) || e.attraction >= 55 : cur === 'friends' ? ['close', 'friendly'].includes(e.feeling) : cur === 'rivals' ? ['hostile', 'annoyed'].includes(e.feeling) : e.to === ME || e.from === ME;
  function paint() {
    for (const b of filter.children) b.setAttribute('aria-selected', String(b.dataset.k === cur));
    const lines = g.edges.filter(keep).map((e) => {
      const [x1, y1] = pos.get(e.from) || [0, 0]; const [x2, y2] = pos.get(e.to) || [0, 0];
      return `<line class="chp-edge chp-f-${e.feeling}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><title>${esc(person(e.from).name)} : ${esc(t(`chirp.feeling.${e.feeling}`))} : ${esc(person(e.to).name)}</title></line>`;
    }).join('');
    const nodes = g.nodes.map((n) => { const [x, y] = pos.get(n.id); return `<g class="chp-node${n.id === ME ? ' me' : ''}" data-id="${esc(n.id)}" tabindex="0" role="button" transform="translate(${x},${y})"><polygon points="${hex(16)}"/><text y="4" text-anchor="middle">${esc(initials(n.name))}</text><text class="chp-node-l" y="30" text-anchor="middle">@${esc(n.handle)}</text></g>`; }).join('');
    svgWrap.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('chirp.graph.title'))}">${lines}${nodes}</svg>`;
    for (const el of svgWrap.querySelectorAll('.chp-node')) {
      const go = () => nav.go('profile', { id: el.dataset.id });
      el.addEventListener('click', go);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    }
  }
  for (const k of kinds) { const b = h('button', { type: 'button', role: 'tab', class: 'chp-mode', tx: `chirp.graph.${k}`, on: { click: () => { cur = k; paint(); } } }); b.dataset.k = k; filter.append(b); }
  const legend = h('div', { class: 'chp-legend' }, ['close', 'friendly', 'crush', 'annoyed', 'hostile'].map((f) => h('span', { class: `chp-lg chp-f-${f}` }, h('i'), h('span', { tx: `chirp.feeling.${f}` }))));
  host.append(h('h2', { class: 'chp-h2', tx: 'chirp.graph.title' }), filter, svgWrap, legend);
  paint();
  if (g.stories.length) host.append(h('h3', { class: 'chp-h3', tx: 'chirp.stories.open' }), storyList(g.stories));
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hex = (r) => Array.from({ length: 6 }, (_, k) => { const a = ((-90 + 60 * k) * Math.PI) / 180; return `${(r * Math.cos(a)).toFixed(1)},${(r * Math.sin(a)).toFixed(1)}`; }).join(' ');
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).map((x) => x[0]).slice(0, 2).join('').toUpperCase();

function storyList(list) {
  return h('div', { class: 'chp-stories' }, list.map((s) => h('details', { class: `chp-story ${s.status}` },
    h('summary', {}, h('span', { class: 'chp-chip', tx: `chirp.story.${['rivalry', 'friendship', 'crush', 'cancel', 'election'].includes(s.kind) ? s.kind : 'other'}` }), h('span', { class: 'chp-story-t', text: s.title }), h('span', { class: 'chp-time', text: ago(s.updatedAt) })),
    h('ol', { class: 'chp-beats' }, s.beats.slice(-8).map((b) => h('li', {}, h('span', { class: 'chp-time', text: ago(b.at) }), h('span', { text: b.text }), b.postId ? h('button', { type: 'button', class: 'chp-link', tx: 'chirp.story.see', on: { click: () => nav.go('thread', { id: b.postId }) } }) : null))))));
}

/* ---------- rooms ---------- */
export async function roomsView(host) {
  const r = await run('chirp.rooms');
  if (!r) return;
  const topic = h('input', { class: 'chp-field', maxLength: 120, tp: 'chirp.room.topicPh', ta: 'chirp.room.topicPh' });
  host.append(h('h2', { class: 'chp-h2', tx: 'chirp.rooms' }), h('p', { class: 'chp-muted', tx: 'chirp.rooms.intro' }),
    h('div', { class: 'chp-row' }, topic, h('button', { type: 'button', class: 'chp-btn chp-btn-p', tx: 'chirp.room.start', on: { click: async () => { const x = await run('chirp.room.start', { topic: topic.value }); if (x) nav.go('room', { id: x.id }); } } })));
  if (!r.list.length) { host.append(h('div', { class: 'chp-empty' }, h('p', { tx: 'chirp.rooms.none' }))); return; }
  host.append(h('div', { class: 'chp-rooms' }, r.list.map((x) => h('button', { type: 'button', class: `chp-roomrow ${x.live ? 'live' : ''}`, on: { click: () => nav.go('room', { id: x.id }) } },
    h('div', { class: 'chp-room-faces' }, x.speakers.slice(0, 4).map((id) => avatar(id, 'sm', { click: false, dot: false }))),
    h('div', { class: 'chp-room-b' }, h('span', { class: 'chp-room-t', text: x.topic }), h('span', { class: 'chp-muted', text: `${person(x.hostId).name} · ${t('chirp.room.listeners', { n: x.listeners })}` })),
    x.live ? h('span', { class: 'chp-live', tx: 'chirp.live' }) : h('span', { class: 'chp-muted', tx: 'chirp.room.ended' })))));
}

export async function roomView(host, { id }) {
  let r = await run('chirp.room', { id });
  if (!r) return;
  let listening = false;
  const queue = [];
  let speakingNow = false;
  const faces = h('div', { class: 'chp-stage' }, r.speakers.map((sid) => { const f = h('div', { class: 'chp-speaker' }, avatar(sid, 'lg', { click: false, dot: false }), h('span', { text: person(sid).name })); f.dataset.id = sid; return f; }));
  const lines = h('div', { class: 'chp-room-lines', role: 'log', 'aria-live': 'polite' });
  const line = (l) => h('div', { class: `chp-line ${l.who === ME ? 'mine' : ''}` }, avatar(l.who, 'xs', { click: false, dot: false }), h('div', {}, h('b', { text: person(l.who).name }), h('p', { text: l.text })));
  for (const l of r.lines) lines.append(line(l));
  const listen = h('button', { type: 'button', class: 'chp-btn chp-btn-q' }, icon('volume'), h('span', { tx: 'chirp.room.listen' }));
  listen.addEventListener('click', () => { listening = !listening; listen.classList.toggle('on', listening); listen.querySelector('span').textContent = t(listening ? 'chirp.room.mute' : 'chirp.room.listen'); if (!listening) { stopSpeaking(); queue.length = 0; } });
  const input = h('input', { class: 'chp-field', maxLength: 600, tp: 'chirp.room.sayPh', ta: 'chirp.room.sayPh' });
  const sayIt = async (text) => { if (!text.trim()) return; if (!r.meIn) await run('chirp.room.join', { id }); r.meIn = true; await run('chirp.room.say', { id, text }); };
  const send = h('button', { type: 'button', class: 'chp-btn chp-btn-p', tx: 'chirp.room.say', on: { click: async () => { const v = input.value; input.value = ''; await sayIt(v); } } });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send.click(); } });
  const mic = h('button', { type: 'button', class: 'chp-ib', ta: 'chirp.room.speak', title: t('chirp.room.speak') }, icon('mic'));
  let rec = null;
  mic.addEventListener('click', async () => {
    const vn = await import('../../chat/voicenote.js');
    if (!rec) { rec = vn.recordVoiceNote(); mic.classList.add('on'); return; }
    const wav = await rec.stop(); rec = null; mic.classList.remove('on');
    if (!wav) return;
    try { const text = await vn.transcribeWav(wav, locale()); if (text) await sayIt(text); } catch (err) { notify({ title: t('chirp.voice.sttFail'), body: String(err?.message || err), tone: 'warn', timeout: 5000 }); }
  });
  const end = h('button', { type: 'button', class: 'chp-btn chp-btn-q', tx: 'chirp.room.leave', on: { click: async () => { await run('chirp.room.leave', { id }); stopSpeaking(); nav.back(); } } });
  host.append(h('div', { class: 'chp-room' },
    h('div', { class: 'chp-room-h' }, r.live ? h('span', { class: 'chp-live', tx: 'chirp.live' }) : h('span', { class: 'chp-muted', tx: 'chirp.room.ended' }), h('h2', { class: 'chp-h2', text: r.topic }), h('span', { class: 'grow' }), listen, end),
    faces, lines,
    r.live ? h('div', { class: 'chp-row chp-room-say' }, mic, input, send) : null));
  async function pump() {
    if (speakingNow || !queue.length) return;
    speakingNow = true;
    const l = queue.shift();
    try { await speak(l.text, l.voice || {}); } catch { listening = false; listen.classList.remove('on'); }
    speakingNow = false;
    pump();
  }
  const off = onLive((type, d) => {
    if (type !== 'chirp.room' || (d.id !== id && d.room?.id !== id)) return;
    if (d.action === 'line') { lines.append(line(d.line)); lines.scrollTop = lines.scrollHeight; if (listening && d.line.who !== ME) { queue.push(d.line); pump(); } }
    if (d.action === 'speaking') for (const f of faces.children) f.classList.toggle('talking', f.dataset.id === d.who);
    if (d.action === 'end') { r = { ...r, live: false }; host.querySelector('.chp-room-say')?.remove(); }
  });
  nav.onLeave(() => { off(); stopSpeaking(); rec?.cancel(); });
}

/* ---------- stories: the morning paper, recaps, storylines, events ---------- */
export async function storiesView(host) {
  const [rc, st, ev] = await Promise.all([run('chirp.recaps'), run('chirp.stories'), run('chirp.events')]);
  const inject = h('textarea', { class: 'chp-field', rows: 2, maxLength: 600, tp: 'chirp.event.injectPh', ta: 'chirp.event.injectPh' });
  const kind = h('select', { class: 'chp-field', ta: 'chirp.event.kind' }, ['election', 'cup', 'blackout', 'party', 'custom'].map((k) => h('option', { value: k, tx: `chirp.event.k.${k}` })));
  const when = h('select', { class: 'chp-field', ta: 'chirp.event.when' }, [0, 30, 120, 480, 1440].map((m) => h('option', { value: String(m), tx: m ? 'chirp.event.inMin' : 'chirp.event.now', txArgs: { n: m } })));
  const title = h('input', { class: 'chp-field', maxLength: 120, tp: 'chirp.event.titlePh', ta: 'chirp.event.titlePh' });
  host.append(h('h2', { class: 'chp-h2', tx: 'chirp.stories' }),
    h('section', { class: 'chp-box' }, h('h3', { class: 'chp-h3', tx: 'chirp.event.inject' }), h('p', { class: 'chp-muted', tx: 'chirp.event.injectHint' }), inject,
      h('div', { class: 'chp-row' }, h('span', { class: 'grow' }), h('button', { type: 'button', class: 'chp-btn chp-btn-p', tx: 'chirp.event.injectBtn', on: { click: async () => { if (!inject.value.trim()) return; const r = await run('chirp.event.inject', { text: inject.value }); if (r) { inject.value = ''; notify({ title: t('chirp.event.injected'), tone: 'good', timeout: 3000 }); nav.go('home'); } } } }))),
    h('section', { class: 'chp-box' }, h('h3', { class: 'chp-h3', tx: 'chirp.event.schedule' }), h('div', { class: 'chp-row chp-wrap' }, kind, when, title,
      h('button', { type: 'button', class: 'chp-btn chp-btn-q', tx: 'chirp.event.scheduleBtn', on: { click: async () => { const r = await run('chirp.event.schedule', { kind: kind.value, inMinutes: Number(when.value), title: title.value, text: title.value }); if (r) nav.refresh(); } } }))));
  const evs = (ev?.list || []).slice(0, 12);
  if (evs.length) host.append(h('h3', { class: 'chp-h3', tx: 'chirp.event.list' }), h('div', { class: 'chp-events' }, evs.map((e) => h('div', { class: `chp-event ${e.status}` },
    h('span', { class: 'chp-chip', tx: `chirp.event.k.${['election', 'cup', 'blackout', 'party'].includes(e.kind) ? e.kind : 'custom'}` }), h('span', { class: 'grow', text: e.title || e.text }),
    h('span', { class: 'chp-muted', tx: `chirp.event.s.${e.status}` }),
    e.status === 'scheduled' ? h('button', { type: 'button', class: 'chp-link', tx: 'chirp.cancel', on: { click: async () => { await run('chirp.event.cancel', { id: e.id }); nav.refresh(); } } }) : null))));
  const papers = rc?.papers || [];
  if (papers.length) host.append(h('h3', { class: 'chp-h3', tx: 'chirp.paper.title' }), h('div', { class: 'chp-papers' }, papers.slice(0, 5).map((p) => h('button', { type: 'button', class: 'chp-paperrow', on: { click: () => nav.go('thread', { id: p.postId }) } }, icon('doc'), h('span', { text: p.day }), h('span', { class: 'chp-muted chp-clip', text: p.headlines[0] || '' })))));
  const recaps = rc?.list || [];
  host.append(h('h3', { class: 'chp-h3', tx: 'chirp.recap.title' }),
    recaps.length ? h('div', { class: 'chp-recaps' }, recaps.slice(0, 7).map((r) => h('article', { class: 'chp-recap' }, h('span', { class: 'chp-muted', text: r.day }), h('p', { text: r.text })))) : h('p', { class: 'chp-muted', tx: 'chirp.recap.none' }),
    h('button', { type: 'button', class: 'chp-btn chp-btn-q', tx: 'chirp.recap.today', on: { click: async () => { const r = await run('chirp.recap', {}); if (r) notify({ title: t('chirp.recap.title'), body: r.text, timeout: 12000 }); } } }));
  host.append(h('h3', { class: 'chp-h3', tx: 'chirp.stories.all' }), st?.list.length ? storyList(st.list) : h('p', { class: 'chp-muted', tx: 'chirp.stories.none' }));
}

/* ---------- time travel ---------- */
export async function historyView(host, o = {}) {
  const [d, w] = await Promise.all([run('chirp.history.days'), run('chirp.worlds')]);
  if (!d || !w) return;
  host.append(h('h2', { class: 'chp-h2', tx: 'chirp.time.title' }), h('p', { class: 'chp-muted', tx: 'chirp.time.intro' }));
  host.append(h('h3', { class: 'chp-h3', tx: 'chirp.time.worlds' }), h('div', { class: 'chp-worlds' }, w.list.map((x) => h('div', { class: `chp-worldrow ${x.open ? 'on' : ''}` },
    icon(x.id === 'main' ? 'globe' : 'branch'), h('span', { class: 'grow', text: x.id === 'main' ? t('chirp.time.main') : t('chirp.time.branch', { day: x.day || '' }) }),
    x.open ? h('span', { class: 'chp-chip', tx: 'chirp.time.here' }) : h('button', { type: 'button', class: 'chp-btn chp-btn-q', tx: 'chirp.time.open', on: { click: async () => { const r = await run('chirp.world.open', { id: x.id }); if (r) { await loadState(); nav.go('home'); } } } })))));
  const days = [...d.days].reverse();
  const pick = h('div', { class: 'chp-days' }, days.length ? days.map((day) => h('button', { type: 'button', class: `chp-day ${o.day === day ? 'on' : ''}`, text: day, on: { click: () => nav.go('history', { day }) } })) : h('p', { class: 'chp-muted', tx: 'chirp.time.none' }));
  host.append(h('h3', { class: 'chp-h3', tx: 'chirp.time.days' }), pick,
    h('button', { type: 'button', class: 'chp-btn chp-btn-q', tx: 'chirp.time.branchToday', on: { click: () => branch(d.today, null) } }));
  if (!o.day) return;
  const snap = await run('chirp.history.day', { day: o.day });
  if (!snap) return;
  for (const c of snap.characters || []) if (!S.people.has(c.id)) S.people.set(c.id, c);
  host.append(h('h3', { class: 'chp-h3', tx: 'chirp.time.on', txArgs: { day: o.day, n: snap.count } }));
  const list = h('div', { class: 'chp-past' });
  for (const p of snap.posts) {
    remember(p);
    const c = card(p);
    if (p.authorId === ME) c.append(h('button', { type: 'button', class: 'chp-btn chp-btn-q chp-whatif', on: { click: (e) => { e.stopPropagation(); branch(o.day, p.id); } } }, icon('branch'), h('span', { tx: 'chirp.time.whatIf' })));
    list.append(c);
  }
  host.append(list);
}

async function branch(day, without) {
  const yes = await ask({ title: t('chirp.time.whatIfTitle'), text: t(without ? 'chirp.time.whatIfQ' : 'chirp.time.branchQ'), yes: t('chirp.time.go') });
  if (!yes) return;
  const r = await run('chirp.history.branch', { day, without });
  if (r) { await loadState(); notify({ title: t('chirp.time.branched'), tone: 'good', timeout: 4000 }); nav.go('home'); }
}

/* ---------- the cast ---------- */
export async function castView(host) {
  const [arch] = await Promise.all([run('chirp.archetypes', {}, { quiet: true }), loadState()]);
  const prompt = h('textarea', { class: 'chp-field', rows: 2, maxLength: 600, tp: 'chirp.cast.promptPh', ta: 'chirp.cast.promptPh' });
  const status = h('span', { class: 'chp-muted', role: 'status' });
  const create = h('button', { type: 'button', class: 'chp-btn chp-btn-p', tx: 'chirp.cast.create' });
  create.addEventListener('click', async () => {
    if (!prompt.value.trim()) return;
    create.disabled = true; status.textContent = t('chirp.cast.creating');
    const c = await run('chirp.character.create', { prompt: prompt.value });
    create.disabled = false; status.textContent = '';
    if (c) { await loadState(); nav.go('profile', { id: c.id }); }
  });
  const presets = h('div', { class: 'chp-presets' }, (arch?.list || []).map((a) => h('button', { type: 'button', class: 'chp-chip chp-chip-btn', text: t(`chirp.arch.${a.id}`), on: { click: async () => { const c = await run('chirp.character.create', { preset: a.id }); if (c) { await loadState(); nav.go('profile', { id: c.id }); } } } })));
  host.append(h('h2', { class: 'chp-h2', tx: 'chirp.cast.title' }), h('p', { class: 'chp-muted', tx: 'chirp.cast.intro' }),
    h('section', { class: 'chp-box' }, h('h3', { class: 'chp-h3', tx: 'chirp.cast.new' }), prompt, h('div', { class: 'chp-row' }, status, h('span', { class: 'grow' }), create), h('h3', { class: 'chp-h3', tx: 'chirp.cast.fromList' }), presets),
    h('div', { class: 'chp-people' }, [...S.people.values()].filter((p) => p.id !== ME).map((p) => personRow(p.id))));
}

/* ---------- settings ---------- */
export async function settingsView(host) {
  await loadState();
  const s = S.st.settings;
  const set = async (patch) => { const r = await run('chirp.settings', patch); if (r) { S.st.settings = r; nav.refresh(); } };
  const seg = (key, values, cur, labelKey) => h('div', { class: 'chp-set' }, h('span', { class: 'chp-set-l', tx: labelKey }),
    h('div', { class: 'chp-seg', role: 'radiogroup', 'aria-label': t(labelKey) }, values.map((v) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === cur), class: 'chp-seg-b', tx: `chirp.set.${key}.${v}`, on: { click: () => set({ [key]: v }) } }))));
  const toggle = (key, cur, labelKey, hintKey) => h('label', { class: 'chp-set chp-toggle' }, h('span', { class: 'chp-set-l' }, h('span', { tx: labelKey }), hintKey ? h('small', { class: 'chp-muted', tx: hintKey }) : null),
    h('input', { type: 'checkbox', checked: !!cur, on: { change: (e) => set({ [key]: e.target.checked }) } }));
  const budget = (k, max, step) => { const i = h('input', { type: 'range', min: 0, max, step, value: s.budget[k], class: 'chp-range' }); const n = h('b', { text: String(s.budget[k]) }); i.addEventListener('input', () => { n.textContent = i.value; }); i.addEventListener('change', () => set({ budget: { [k]: Number(i.value) } })); return h('label', { class: 'chp-set' }, h('span', { class: 'chp-set-l', tx: `chirp.set.budget.${k}` }), i, n); };
  const adult = h('label', { class: 'chp-set chp-toggle' }, h('span', { class: 'chp-set-l' }, h('span', { tx: 'chirp.set.adult' }), h('small', { class: 'chp-muted', tx: 'chirp.set.adultHint' })),
    h('input', { type: 'checkbox', checked: !!s.adult.enabled, on: { change: async (e) => {
      if (e.target.checked && !s.adult.confirmedAt) {
        const ok = await ask({ title: t('chirp.set.adult'), text: t('chirp.set.adultQ'), yes: t('chirp.set.adultYes') });
        if (!ok) { e.target.checked = false; return; }
        return set({ adult: { enabled: true, confirmed: true } });
      }
      return set({ adult: { enabled: e.target.checked } });
    } } }));
  host.append(h('h2', { class: 'chp-h2', tx: 'chirp.set.title' }),
    h('section', { class: 'chp-box' },
      seg('speed', [0, 1, 5, 20, 60], s.running ? s.speed : 0, 'chirp.set.speedL'),
      seg('tone', ['gentle', 'normal', 'savage'], s.tone, 'chirp.set.toneL'),
      seg('brain', ['auto', 'model', 'templates'], s.brain, 'chirp.set.brainL'),
      toggle('light', s.light, 'chirp.set.light', 'chirp.set.lightHint'),
      toggle('world', s.world, 'chirp.set.world', 'chirp.set.worldHint'),
      budget('textPerHour', 200, 5), budget('imagesPerDay', 50, 1),
      h('label', { class: 'chp-set' }, h('span', { class: 'chp-set-l', tx: 'chirp.set.lang' }), h('select', { class: 'chp-field', on: { change: (e) => set({ lang: e.target.value, langChosen: true }) } }, ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'].map((c) => h('option', { value: c, selected: c === s.lang, text: new Intl.DisplayNames([locale()], { type: 'language' }).of(c) || c })))),
      adult,
      s.adult.enabled ? h('label', { class: 'chp-set chp-toggle' }, h('span', { class: 'chp-set-l' }, h('span', { tx: 'chirp.set.lock' }), h('small', { class: 'chp-muted', tx: 'chirp.set.lockHint' })),
        h('input', { type: 'checkbox', checked: !!s.adult.lock, on: { change: (e) => set({ adult: { lock: e.target.checked } }) } })) : null),
    h('p', { class: 'chp-muted', tx: S.st.model?.has ? 'chirp.set.modelOn' : 'chirp.set.modelOff' }),
    h('p', { class: 'chp-muted', tx: 'chirp.set.aiNote' }));
}

