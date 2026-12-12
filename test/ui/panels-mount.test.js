// @vitest-environment happy-dom
// The panels of Study, What I learned about you, MCP servers and store, Just talk, the agent browser, the
// Hugging Face model search and Areas of study, opened the way Chat mode opens them (a large panel over the chat)
// with a stub in place of the engine: each one builds without an error and shows translated text, never a raw
// key like "wiring.study.tab.review".
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EN = JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8'));

const DATA = {
  'study.cards.due': { queue: [{ card: { id: 'c1', front: 'Mitochondria', back: 'The cell power plant', subject: 'Biology' }, intervals: { 1: 0.007, 2: 1, 3: 3, 4: 8 } }], stats: { total: 4 } },
  'study.projects': { projects: [{ id: 'p1', title: 'TCC', kind: 'tcc', done: 1, chapters: 5, words: 1200, references: 3, pct: 20 }] },
  'study.progress': { streak: 2, today: { reviews: 3 }, total: { cards: 4, due: 1 }, subjects: [{ subject: 'Biology', accuracy: 80, questions: 5, cards: 4, due: 1 }] },
  'learn.state': { memories: [{ id: 'm1', text: 'Likes short answers', kind: 'preference', source: 'chat' }], kb: [], feedback: [], styleOptions: { tone: ['neutral', 'formal'] }, style: { tone: 'neutral' }, styleSource: {}, settings: {}, feedbackStats: { up: 1, down: 0, edits: 0 } },
  'mcp.list': { servers: [] },
  'mcp.store.updates': { updates: [] },
  'mcp.store.categories': { categories: [] },
  'mcp.store.status': { count: 0 },
  'mcp.store.list': { items: [], total: 0 },
  'browser.status': { available: { found: false }, state: { mode: 'idle' } },
  'models.hf.status': { hasToken: false },
  'models.hf.jobs': { jobs: [] },
  'models.hf.search': { models: [] },
  'kits.list': { categories: ['saude', 'direito'], kits: [], hasModel: true },
  'knowledge.state': { packs: [{ id: 'wikipedia_pt_mini', title: 'Wikipedia', lang: 'por', bytes: 1200000, articles: 50, creator: 'Wikipedia', license: 'CC BY-SA 4.0' }], downloads: [{ id: 'w2', title: 'Wiktionary', received: 10, total: 100, state: 'running' }], free: 5e9 },
  'knowledge.catalog': { total: 1, free: 5e9, items: [{ name: 'wikipedia_pt_all', title: 'Wikipedia', summary: 'A enciclopedia livre', lang: 'por', category: 'wikipedia', license: 'CC BY-SA 4.0', flavours: [{ flavour: 'mini', size: 1e9, fits: true, meta4: 'https://x/a.zim.meta4' }, { flavour: 'maxi', size: 5e10, fits: false, meta4: 'https://x/b.zim.meta4' }] }] },
  'brain.state': { settings: { enabled: true, study: true, reading: true, chats: true }, stats: { entries: 2, byKind: { study: 1, note: 1 } }, topics: [{ topic: 'bioquimica', count: 2 }] },
  'brain.timeline': { total: 1, entries: [{ id: 't1', kind: 'study', title: 'Flashcards: Bioquimica (3)', text: 'Ciclo de Krebs', at: 1765000000000, topics: ['bioquimica', 'krebs'] }] },
  'brain.graph': { nodes: [{ id: 'bioquimica', label: 'bioquimica', count: 2, last: 1765000000000, kinds: { study: 2 } }, { id: 'krebs', label: 'krebs', count: 1, last: 1765000000000, kinds: { study: 1 } }], edges: [{ a: 'bioquimica', b: 'krebs', w: 1 }] },
  'study.cite.styles': { picks: [{ id: 'associacao-brasileira-de-normas-tecnicas', label: 'ABNT', short: 'abnt' }, { id: 'apa', label: 'APA 7', short: 'apa' }], cached: [], attribution: { text: 'CSL' } },
  'captions.status': { stt: { ready: true, model: 'base' }, translate: true, languages: ['en', 'pt-BR'] },
  'captions.list': { sessions: [{ id: 'cap_abc123', title: 'Aula de biologia', started: 1, lines: 12, lang: 'pt-BR', to: 'en', preview: 'Bom dia' }] },
  'groups.list': { me: 'hd1me', groups: [{ id: 'gr_0123456789abcdef', name: 'Grupo de estudo', createdAt: 1, left: false, count: 3, members: [{ peerId: 'hd1me', name: 'Bia', me: true, online: true }, { peerId: 'hd1ana', name: 'Ana', online: false }], last: { name: 'Ana', kind: 'text', text: 'oi', ts: 2 } }] },
  'groups.messages': { group: { id: 'gr_0123456789abcdef', name: 'Grupo de estudo', createdAt: 1, left: false, members: [{ peerId: 'hd1me', name: 'Bia', me: true, online: true }, { peerId: 'hd1ana', name: 'Ana', online: false }] }, messages: [{ id: 'gm_1', kind: 'join', name: 'Ana', member: { name: 'Bia' }, ts: 1 }, { id: 'gm_2', kind: 'text', name: 'Ana', text: '@hive o que e DNA?', ts: 2 }, { id: 'gm_3', kind: 'ai', name: 'Ana', re: 'gm_2', text: 'A molecula da heranca.', ts: 3 }] },
  'notes.get': { note: { id: 'nt_abc123', title: 'Aula de biologia', kind: 'class', created: 1, state: 'done', duration: 600, source: { kind: 'record' },
    notes: { summary: 'A aula explicou a fotossintese.', decisions: ['Prova na sexta'], tasks: [{ task: 'Ler o capitulo 3', when: 'segunda' }], terms: [{ term: 'Cloroplasto', meaning: 'Organela' }], flashcards: [{ front: 'Onde?', back: 'Nos cloroplastos' }], by: 'model' },
    transcript: [{ t0: 0, t1: 3, text: 'Bom dia', spk: 1, speaker: 'Pessoa 1' }, { t0: 4, t1: 6, text: 'Professora?', spk: 2, speaker: 'Pessoa 2' }] } },
  'code.open': { root: '/home/ana/site', name: 'site', stats: { files: 3 }, checks: { test: 'npm test' }, git: { isRepo: false }, longrun: { status: 'paused', name: 'Pizza shop', counts: { total: 3, done: 1, failed: 0, todo: 2 }, current: null } },
  'code.tree': { name: 'site', dir: true, children: [{ name: 'src', dir: true, children: [{ name: 'app.js' }] }, { name: 'index.html' }, { name: 'main.js' }] },
  'code.read': { path: 'main.js', text: "console.log('hello');\n" },
  'code.changes': { id: 'cs_1', title: 'greeting', applied: null, files: [{ path: 'main.js', kind: 'modified', added: 1, removed: 1, patch: '', hunks: [{ id: 0, oldStart: 1, newStart: 1, before: [], removed: ["console.log('hello');"], added: ["console.log('hi');"], after: [], state: 'pending' }] }] },
  'browser.adblock': { enabled: true, blocked: 3, page: 3, session: 3, rules: 110, builtin: 110, lists: [{ id: 'easylist', name: 'EasyList', license: 'GPL-3.0-or-later / CC BY-SA 3.0', approxBytes: 1900000, installed: false }, { id: 'easyprivacy', name: 'EasyPrivacy', license: 'GPL-3.0-or-later / CC BY-SA 3.0', approxBytes: 1400000, installed: false }] },
  // the big helpers (ui/absurd)
  'overnight.list': { tasks: [{ id: 'ot_1', text: 'Resumir os PDFs', kind: 'ask', state: 'waiting' }], settings: { at: '02:00', minBattery: 30, maxTempC: 85, needPlugged: true, allowControl: false }, running: null, runs: [{ id: 'ov_1', created: 1765000000000, state: 'done', done: 2, failed: 0, skipped: 0 }] },
  'overnight.power': { battery: 80, plugged: true, tempC: 50 },
  'teach.status': { recording: null, running: null, support: { ok: false, code: 'wayland' } },
  'teach.list': { workflows: [{ id: 'tw_1', name: 'Enviar relatorio', created: 1765000000000, state: 'ready', steps: 4, variables: 1 }] },
  'phoneagent.status': { enabled: false, paired: false, task: null, log: [] },
  'exam.list': { exams: [{ id: 'ex_1', name: 'TCC de biologia', mode: 'thesis', created: 1765000000000, grade: { overall: 7.5 } }] },
  'notebook.list': { notebooks: [{ id: 'nb_1', title: 'Aula de fisica', state: 'done', created: 1765000000000, cards: 4, diagrams: 1 }] },
  'debate.list': { debates: [{ id: 'db_1', question: 'Alugar ou comprar?', effort: 'auto', state: 'done', created: 1765000000000, winner: 'Economista' }] },
  'game.list': { games: [{ id: 'gm_1', title: 'Gato no espaco', state: 'done', created: 1765000000000 }] },
  'wrap.workspace': { folders: [{ name: 'site', folder: '/home/ana/site' }], root: '/home/ana' },
  'wrap.list': { apps: [] },
  'nightly.status': { settings: { enabled: false, from: '01:00', to: '06:00', idleMin: 20, online: false }, running: false, last: null, history: [], offers: [] },
  'notes.list': { notes: [{ id: 'nt_abc123', title: 'Aula de biologia', kind: 'class', created: 1, state: 'done', duration: 600, lines: 40, by: 'model', cards: 6 }] },
  'wow.share': { urls: { local: 'http://127.0.0.1:5000/s/k1/', lan: [] }, lan: [], qr: { text: 'http://127.0.0.1:5000/s/k1/', svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>' }, stats: { viewers: 0 } },
  // the wow panels (ui/wow)
  'wow.podcast.list': { podcasts: [{ id: 'pc_1', title: 'Fotossintese', state: 'done', seconds: 182, sources: ['aula.pdf'], mp3: true }], ffmpeg: true },
  'wow.course.list': { courses: [{ id: 'co_1', title: 'Biologia celular', state: 'done', modules: 3, quiz: 8, flashcards: 12 }] },
  'vision.status': { ready: true, model: 'smolvlm-256m' },
  'wow.tm.status': { enabled: true, recording: true, pausedUntil: 0, key: 'file', ocr: 'vision', moments: 2, bytes: 1048576, settings: { enabled: true, intervalSec: 60, retentionDays: 7, maxMB: 2000, excludeApps: ['Banco'], excludePrivate: true, visionOcr: true }, last: {} },
  'wow.tm.timeline': { moments: [{ id: 'tm_1', t: 1765000000000, app: 'Firefox', title: 'Receita de bolo' }], total: 1 },
  'wow.voice.status': { profile: { created: 1765000000000, seconds: 7, pitch: 142 }, clone: { supported: true, ready: false, download: 142000000 }, languages: ['en', 'pt-BR'], own: ['en'], mic: { kind: 'pulse', made: false } },
  'wow.airplane.status': { on: false, blocked: 0, last: { at: 1765000000000, ok: false, blocked: 0, hosts: [], results: [{ id: 'chat', state: 'ok', detail: 'Ola' }, { id: 'wiki', state: 'missing', missing: { what: 'wiki' } }] } },
};
const calls = [];

vi.mock('../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    command: async (type, data) => { calls.push(type); return structuredClone(DATA[type] ?? {}); },
    isOpen: () => true,
  };
});
vi.mock('../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const RAW = /(?:wiring|kits|cx|kn|captions|notes|groups|devpro|devchat|wow|ab)\.[a-zA-Z]+(?:\.[a-zA-Z0-9]+)*/;
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Text and the translated attributes of everything on the page. */
function shown() {
  const parts = [document.body.textContent || ''];
  for (const el of document.body.querySelectorAll('*')) for (const a of ['aria-label', 'placeholder', 'title']) if (el.getAttribute(a)) parts.push(el.getAttribute(a));
  return parts.join('\n');
}

const errors = [];
beforeAll(async () => {
  globalThis.fetch = async (url) => {
    const m = /\/i18n\/([\w-]+)\.json/.exec(String(url));
    if (m) return new Response(fs.readFileSync(path.join(ROOT, 'i18n', `${m[1]}.json`), 'utf8'), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  document.documentElement.dataset.appMode = 'chat';
  window.addEventListener('error', (e) => errors.push(e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => errors.push(e.reason));
});

beforeEach(() => {
  document.body.replaceChildren();
  errors.length = 0;
  calls.length = 0;
});

const PANELS = [
  ['study, every tab', '../../ui/study/index.js', async (m) => {
    m.open('review');
    await tick(); await tick();
    // the tabs the chat tools lead to: the flashcard review, quizzes, the essay, the plan and the ABNT paper projects
    const labels = [...document.querySelectorAll('.wp-tab')].map((b) => b.textContent);
    for (const k of ['review', 'quiz', 'essay', 'plan', 'projects']) expect(labels).toContain(EN[`wiring.study.tab.${k}`]);
    return 8;
  }],
  ['what I learned', '../../ui/learn/index.js', async (m) => { m.open(); await tick(); await tick(); return 5; }],
  ['mcp servers and store', '../../ui/mcp/index.js', async (m) => { m.open('servers'); await tick(); await tick(); return 0; }],
  ['just talk', '../../ui/talk/index.js', async (m) => { m.open(); await tick(); return 0; }],
  ['agent browser', '../../ui/browser/index.js', async (m) => {
    m.open();
    await tick(); await tick();
    // the ad and tracker blocker: its switch, the count of this page and the offer of the full lists
    expect(shown()).toContain(EN['wiring.browser.ads.on']);
    expect(document.querySelector('.ab-count').textContent).toContain('3');
    expect(shown()).toContain(EN['wiring.browser.ads.get']);
    return 0;
  }],
  ['code project (Dev mode)', '../../ui/devpro/index.js', async (m) => {
    m.open({ root: '/home/ana/site' });
    await tick(); await tick(); await tick();
    // the tree, a file opened in the editor, then the Changes tab with a part to accept or reject
    const file = [...document.querySelectorAll('.dp-node')].find((b) => b.textContent === 'main.js');
    file.click();
    await tick(); await tick();
    expect(document.querySelector('.dp-editor').value).toContain('hello');
    expect(calls).toEqual(expect.arrayContaining(['code.open', 'code.tree', 'code.changes', 'code.read']));
    document.querySelectorAll('.wp-tab')[2].click();
    await tick();
    expect(document.querySelectorAll('.dp-hunk .dp-add').length).toBe(1);
    expect(shown()).toContain(EN['devpro.apply']);
    // a long project of the folder, paused at 1 of 3, with Resume
    expect(document.querySelector('.dp-long').textContent).toContain('1');
    expect(shown()).toContain(EN['devpro.resume']);
    return 3;
  }],
  ['share and publish (Dev mode)', '../../ui/devchat/wow.js', async (m) => {
    m.open({ tab: 'phone' });
    await tick(); await tick();
    // the QR code of the preview and its link, then the other tabs (invite, publish, kit, test users, picture)
    expect(document.querySelector('.dc-qr svg')).not.toBeNull();
    expect(shown()).toContain('http://127.0.0.1:5000/s/k1/');
    expect(calls).toContain('wow.share');
    return 6;
  }],
  ['model search', '../../ui/models/hf.js', async (m) => { m.open(); await tick(); await tick(); return 0; }],
  ['areas of study', '../../ui/kits/index.js', async (m) => { m.open(); await tick(); await tick(); return 0; }],
  ['offline knowledge', '../../ui/knowledge/index.js', async (m) => { m.open('mine'); await tick(); await tick(); return 2; }],
  ['second brain', '../../ui/brain/index.js', async (m) => { m.open('timeline'); await tick(); await tick(); return 3; }],
  ['live captions', '../../ui/captions/index.js', async (m) => { m.open(); await tick(); await tick(); return 0; }],
  ['groups', '../../ui/groups/index.js', async (m) => {
    m.open();
    await tick(); await tick();
    // the list with one group, then that group's conversation (a join notice, a message, an answer of a member's computer)
    expect(document.body.textContent).toContain('Grupo de estudo');
    document.querySelector('.gr-item').click();
    await tick(); await tick(); await tick();
    expect(document.querySelectorAll('.gr-msg').length).toBe(2);
    expect(document.body.textContent).toContain(EN['groups.aiFrom'].replace('{name}', 'Ana'));
    return 0;
  }],
  ['classes and meetings', '../../ui/notes/index.js', async (m) => {
    m.open();
    await tick(); await tick();
    // a finished note: summary, decisions, tasks, terms, flashcards and the transcript with who spoke
    document.querySelector('.nt-open').click();
    await tick(); await tick();
    expect(document.querySelectorAll('.nt-sec').length).toBe(6);
    expect(shown()).toContain('Pessoa 2');
    return 0;
  }],
  ['wow: podcast from your files', '../../ui/wow/podcast.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain('Fotossintese'); return 0; }],
  ['wow: video lesson to course', '../../ui/wow/course.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain('Biologia celular'); return 0; }],
  ['wow: sketch to app', '../../ui/wow/sketch.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain(EN['wow.sketch.photo']); return 0; }],
  ['wow: camera that explains', '../../ui/wow/camera.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain(EN['wow.camera.explain']); return 0; }],
  ['wow: PC time machine', '../../ui/wow/timemachine.js', async (m) => {
    m.open();
    await tick(); await tick(); await tick();
    // on: the status, the search over the timeline and the settings with delete everything
    expect(shown()).toContain(EN['wow.tm.recording']);
    expect(shown()).toContain('Receita de bolo');
    expect(shown()).toContain(EN['wow.tm.erase']);
    return 0;
  }],
  ['wow: your voice in another language', '../../ui/wow/myvoice.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain(EN['wow.voice.honest']); return 0; }],
  ['wow: talking face', '../../ui/wow/avatar.js', async (m) => { m.open(); await tick(); expect(document.querySelector('.wow-face')).not.toBeNull(); return 0; }],
  ['wow: airplane mode', '../../ui/wow/airplane.js', async (m) => { m.open(); await tick(); await tick(); expect(document.querySelectorAll('.wow-check').length).toBe(5); return 0; }],
  ['big helpers: overnight queue', '../../ui/absurd/overnight.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain('Resumir os PDFs'); return 0; }],
  ['big helpers: watch me and learn', '../../ui/absurd/teach.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain(EN['ab.tw.support.wayland']); return 0; }],
  ['big helpers: phone as remote control', '../../ui/absurd/phone.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain(EN['ab.ph.off']); return 0; }],
  ['big helpers: thesis and interview', '../../ui/absurd/exam.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain('TCC de biologia'); return 0; }],
  ['big helpers: notebook photo', '../../ui/absurd/notebook.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain('Aula de fisica'); return 0; }],
  ['big helpers: expert debate', '../../ui/absurd/debate.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain(EN['ab.db.effort.think']); return 0; }],
  ['big helpers: game maker', '../../ui/absurd/game.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain('Gato no espaco'); return 0; }],
  ['big helpers: site to app', '../../ui/absurd/siteapp.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain(EN['ab.sa.target.android']); return 0; }],
  ['big helpers: better at night', '../../ui/absurd/nightly.js', async (m) => { m.open(); await tick(); await tick(); expect(shown()).toContain(EN['ab.nt.enable']); return 0; }],
  ['big helpers: the nine in one window', '../../ui/absurd/index.js', async (m) => { m.openHub(); await tick(); expect(document.querySelectorAll('.ab-hub-item').length).toBe(9); return 0; }],
  ['wow: the eight in one window', '../../ui/wow/index.js', async (m) => { m.openHub(); await tick(); expect(document.querySelectorAll('.wow-hub-item').length).toBe(8); return 0; }],
];

describe('panels opened in Chat mode with a stub engine', () => {
  for (const [name, url, run] of PANELS) {
    it(`${name}: builds, no error, no raw key`, async () => {
      const m = await import(url);
      expect(typeof m.open).toBe('function');
      const tabs = await run(m);
      await tick();
      // every tab of the panel, each checked on its own (a tab repaints the whole body)
      const n = document.querySelectorAll('.wp-tab').length;
      for (let i = 0; i < n; i++) {
        document.querySelectorAll('.wp-tab')[i].click();
        await tick(); await tick();
        expect(shown().match(RAW)?.[0] ?? null).toBeNull();
      }
      expect(errors).toEqual([]);
      const text = shown();
      expect(text.trim().length).toBeGreaterThan(10);
      expect(text.match(RAW)?.[0] ?? null).toBeNull();
      if (tabs) expect(document.querySelectorAll('.wp-tab').length).toBe(tabs);
      if (url.includes('study')) expect(calls).toEqual(expect.arrayContaining(['study.cards.due', 'study.projects', 'study.progress']));
    });
  }

});
