// The nine "absurd level" features as one engine plug-in (loaded by src/index.js after voice, vision, control,
// the phone, music and the other plug-ins). Each reuses what the app has: the local chat model (scheduler),
// voices and speech to text (src/voice), the vision model (src/vision), screen capture, input and the action gate
// (src/control), the phone pairing (src/phone), the music composer (music.generate), files.make, the study deck
// (study.cards.add), the model tuner and catalog (models.tune.*, models.analyze, models.install) and the desktop
// runtime (desktop/runtime.js).
//
// Commands (person at this computer only):
//   overnight.list|add { text, kind }|remove { id }|move { id, to }|clear|settings {...}|start|stop|report { runId? }|power
//   teach.status|start { yes, name }|stop|event { t, x, y, key }|build { id, lang }|update { id, workflow }|run { id, values }
//     |answer { confirmId, yes }|stoprun|list|get { id }|remove { id }
//   phoneagent.status|set { enabled }|stop|answer { confirmId, yes }
//   exam.start { sourceId | text, mode, role?, lang, questions? }|answer { id, text | wav }|finish { id }|list|get|remove
//   notebook.make { image, name?, lang }|list|get|remove|cards { id }|export { id, format }
//   debate.start { question, effort, lang }|get|list|stop|remove
//   game.make { prompt, lang, difficulty? }|list|get|remove|verify
//   wrap.make { folder, name, targets }|list|get|remove|try { id }|github { id, repo? }|android.local { id }|workspace
//   nightly.status|settings|run|download { id, yes }
// Routes: POST /api/absurd/source?name=   GET /api/absurd/file?kind=&id=&name=[&download=1]   GET /api/absurd/game/play?id=
// Live: overnight.*, teach.*, phoneagent.state, exam.*, notebook.*, debate.*, game.*, wrap.*, nightly.*
import fs from 'node:fs';
import path from 'node:path';
import { checkContent, refusalKey } from '../policy/content.js';
import { AbsurdError, PASS, STATUS, itemStore, makeAsk, readBody, sendJson, sendFile, str } from './common.js';
import { readPower } from './power.js';
import { createOvernight } from './overnight.js';
import { createDebates } from './debate.js';
import { createExams, modelText } from './exam.js';
import { createGames } from './game.js';
import { createNotebooks } from './notebook.js';
import { createTeach } from './teach.js';
import { createRecorder, recorderSupport } from './recorder.js';
import { createNightly } from './nightly.js';
import { createSiteApps } from './siteapp.js';
import { createPhoneAgent } from './phoneagent.js';
import { fileText } from '../wow/sources.js';

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.wav': 'audio/wav', '.zip': 'application/zip', '.md': 'text/markdown; charset=utf-8', '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.apk': 'application/vnd.android.package-archive' };
const SAFE_NAME = /^[\w][\w.-]{0,80}$/;

/**
 * @param {{ bus?: any, scheduler?: any, server: { command: Function, route?: Function }, config: { home: string, workspace?: string },
 *   run?: (type: string, data?: object) => Promise<any>, voice?: any, vision?: any, control?: any, phone?: any,
 *   capture?: Function, input?: Function, log?: Function }} o
 */
export default function absurdPlugin(o) {
  const home = o.config?.home;
  if (!home) return null;
  const live = (type, data) => { try { o.bus?.live(type, data); } catch { /* no viewers */ } };
  const run = o.run || (async () => { throw new AbsurdError('unavailable', 'not wired'); });
  const sch = o.scheduler;
  const ask = sch && typeof sch.turn === 'function'
    ? makeAsk(({ messages, options, signal }) => {
      if (sch.hasBrain === false) throw new AbsurdError('needs_install', 'no model is ready yet', { what: 'model' });
      return sch.turn({ workerId: 'chat', noRetry: true, messages, signal, options });
    })
    : null;
  const check = (text) => { const c = checkContent(String(text || ''), { kind: 'text' }); return c.blocked ? { blocked: true, rule: c.rule, key: refusalKey(c.rule) } : { blocked: false }; };
  let screen = null, inputMod = null;
  const capture = o.capture || (async () => { screen ||= await import('../control/screen.js'); return screen.captureScreen({}); });
  // HIVEDESK_INPUT_RECORD (the smoke test, like the phone control): replayed clicks and keys are recorded, not sent.
  const recordMode = /^(1|true)$/i.test(String(process.env.HIVEDESK_INPUT_RECORD || ''));
  let recorded = null;
  const input = o.input || (() => {
    if (!inputMod) throw new AbsurdError('unavailable', 'computer control is not available');
    if (!recordMode) return inputMod.createInput();
    recorded ||= inputMod.recordingBackend();
    return inputMod.createInput({ backend: recorded });
  });
  Promise.all([import('../control/input.js'), recordMode ? import('../phone/input.js') : null])
    .then(([m, p]) => { inputMod = p ? { createInput: m.createInput, recordingBackend: p.recordingBackend } : m; }).catch(() => {});

  const stores = {
    sources: itemStore(home, 'sources', 'as'), debates: itemStore(home, 'debates', 'db'), exams: itemStore(home, 'exams', 'ex'),
    notebooks: itemStore(home, 'notebooks', 'nb'), games: itemStore(home, 'games', 'gm'), apps: itemStore(home, 'apps', 'ap'), teach: itemStore(home, 'teach', 'tw')
  };
  const overnight = createOvernight({ home, ask, control: o.control || null, power: () => readPower(), check, live });
  const debates = createDebates({ store: stores.debates, ask, live, check });
  const exams = createExams({ store: stores.exams, ask, voice: o.voice || null, live, check });
  const games = createGames({ store: stores.games, ask, run, musicFile: (id) => path.join(home, 'music', 'audio', `${id}.wav`), live, check });
  const notebooks = createNotebooks({ store: stores.notebooks, vision: o.vision || null, ask, check, live });
  const teach = createTeach({
    store: stores.teach, capture, input, vision: o.vision || null, ask, live,
    recorderSupport: () => recorderSupport(),
    recorder: () => {
      let inp = null;
      try { inp = input(); } catch { inp = null; }
      return createRecorder({ cursor: () => (inp?.cursor ? inp.cursor() : Promise.resolve(null)) });
    }
  });
  const nightly = createNightly({ home, run, power: () => readPower(), live });
  const apps = createSiteApps({ store: stores.apps, home, live });
  const agent = createPhoneAgent({ home, control: o.control || null, capture, ask, overnight, check, live });
  // The phone hub sends every agent.* op of a phone with the phone.agent permission here.
  if (o.phone?.hub) o.phone.hub.agent = { run: (op, a, who) => agent.run(op, a, who) };

  const cmd = (name, fn) => o.server.command(name, async (d) => {
    if (d && typeof d === 'object' && d.as) throw new AbsurdError('forbidden', 'this is for the person at this computer');
    try { return await fn(d || {}); } catch (err) {
      if (err instanceof AbsurdError && PASS.includes(err.code)) throw err;
      const code = PASS.includes(err.code) ? err.code : err.code === 'needs_download' || err.code === 'needs_vision' ? 'needs_install' : err.code === 'no_capture' ? 'unavailable' : 'internal';
      throw new AbsurdError(code, String(err.message || err), err.what ? { what: err.what } : {});
    }
  });
  const route = (method, p, fn) => o.server.route?.(method, p, async (req, res, url) => {
    try { await fn(req, res, url); } catch (err) {
      sendJson(res, STATUS[err.code] || 500, { error: { code: err.code || 'internal', message: String(err.message || err) } });
    }
  });
  const strip = ({ promise, ...rest }) => rest; // promises stay in the engine

  /* ---------- 1. overnight queue ---------- */
  cmd('overnight.list', () => overnight.view());
  cmd('overnight.add', (d) => overnight.add(d));
  cmd('overnight.remove', (d) => overnight.remove(d));
  cmd('overnight.move', (d) => overnight.move(d));
  cmd('overnight.clear', () => overnight.clearDone());
  cmd('overnight.settings', (d) => overnight.settings(d));
  cmd('overnight.start', () => strip(overnight.start()));
  cmd('overnight.stop', () => overnight.stop());
  cmd('overnight.report', (d) => overnight.report(d));
  cmd('overnight.power', () => readPower());

  /* ---------- 2. watch me and learn ---------- */
  const twSummary = (w) => ({ id: w.id, name: w.workflow?.title || w.name, created: w.created, state: w.state, steps: w.workflow?.steps?.length ?? w.steps?.length ?? 0, variables: w.workflow?.variables?.length || 0, runs: w.runs?.length || 0 });
  cmd('teach.status', () => teach.status());
  cmd('teach.start', (d) => teach.start({ name: d.name, yes: d.yes, os: d.os !== false }));
  cmd('teach.stop', () => teach.stop());
  cmd('teach.event', (d) => { teach.event(d); return { ok: true }; });
  cmd('teach.build', (d) => teach.build(d));
  cmd('teach.update', (d) => teach.update(d));
  cmd('teach.run', (d) => teach.run(d));
  cmd('teach.answer', (d) => teach.answer(d));
  cmd('teach.stoprun', () => teach.stopRun());
  cmd('teach.list', () => ({ workflows: stores.teach.list().map(twSummary) }));
  cmd('teach.get', (d) => { const w = stores.teach.must(d.id, 'workflow'); return { workflow: { ...twSummary(w), events: w.events?.length || 0, recorder: w.recorder || null, recorderError: w.recorderError || null, ...w.workflow } }; });
  cmd('teach.remove', (d) => ({ removed: stores.teach.remove(d.id) }));
  if (recordMode) cmd('teach.input.recent', () => ({ events: (recorded?.log || []).filter((e) => e.k !== 'indicator') }));

  /* ---------- 3. phone as remote control ---------- */
  cmd('phoneagent.status', () => ({ ...agent.status(), paired: !!o.phone }));
  cmd('phoneagent.set', (d) => agent.set(d));
  cmd('phoneagent.stop', () => agent.stop({ by: 'computer' }));
  cmd('phoneagent.answer', (d) => agent.answer(d));

  /* ---------- 4. examiners ---------- */
  route('POST', '/api/absurd/source', async (req, res, url) => {
    const name = str(url.searchParams.get('name') || 'file', 200);
    const bytes = await readBody(req, 60 * 1024 * 1024);
    let text;
    if (/\.(pptx|odp|odt|xlsx|ods)$/i.test(name)) {
      const { importFile } = await import('../docs/convert.js');
      text = modelText(await importFile(name, new Uint8Array(bytes)));
      if (text.trim().length < 20) throw new AbsurdError('bad_request', 'no readable text was found in this file');
    } else text = await fileText(name, bytes);
    const s = stores.sources.create({ name, chars: text.length });
    fs.writeFileSync(stores.sources.file(s.id, 'text.txt'), text);
    sendJson(res, 200, { sourceId: s.id, name, chars: text.length });
  });
  const exSummary = (e) => ({ id: e.id, name: e.name, mode: e.mode, role: e.role, state: e.state, created: e.created, asked: e.asked, total: e.total, grade: e.grade ? { overall: e.grade.overall } : null });
  cmd('exam.start', async (d) => {
    let text = d.text;
    let name = d.name;
    if (d.sourceId) { const s = stores.sources.must(d.sourceId, 'file'); text = fs.readFileSync(stores.sources.file(s.id, 'text.txt'), 'utf8'); name ||= s.name; }
    const r = await exams.start({ text, name, mode: d.mode, role: d.role, lang: d.lang, questions: d.questions });
    return r.refused ? r : { id: r.id, turn: r.turn, exam: exSummary(r.exam) };
  });
  cmd('exam.answer', (d) => exams.answer({ id: d.id, text: d.text, wav: d.wav }));
  cmd('exam.finish', (d) => exams.finish(d));
  cmd('exam.list', () => ({ exams: stores.exams.list().map(exSummary) }));
  cmd('exam.get', (d) => { const e = stores.exams.must(d.id, 'session'); const { brief, ...rest } = e; return { exam: rest }; });
  cmd('exam.remove', (d) => ({ removed: stores.exams.remove(d.id) }));

  /* ---------- 5. notebook photo to notes ---------- */
  cmd('notebook.make', (d) => notebooks.make({ image: d.image, name: d.name, lang: d.lang }));
  cmd('notebook.list', () => ({ notebooks: stores.notebooks.list().map((n) => ({ id: n.id, title: n.title || n.name, state: n.state, created: n.created, cards: n.cards?.length || 0, diagrams: n.diagrams?.length || 0, error: n.error || null })) }));
  cmd('notebook.get', (d) => { const n = stores.notebooks.must(d.id, 'notes'); let markdown = ''; try { markdown = fs.readFileSync(stores.notebooks.file(n.id, 'notes.md'), 'utf8'); } catch { /* not done */ } return { notebook: n, markdown }; });
  cmd('notebook.remove', (d) => ({ removed: stores.notebooks.remove(d.id) }));
  cmd('notebook.cards', async (d) => { const n = stores.notebooks.must(d.id, 'notes'); if (!n.cards?.length) throw new AbsurdError('bad_request', 'these notes have no flashcards'); return run('study.cards.add', { cards: n.cards, subject: n.title }); });
  cmd('notebook.export', async (d) => {
    const n = stores.notebooks.must(d.id, 'notes');
    const md = fs.readFileSync(stores.notebooks.file(n.id, 'notes.md'), 'utf8');
    const format = ['docx', 'pdf', 'md', 'html'].includes(d.format) ? d.format : 'docx';
    return run('files.make', { format, name: n.title || 'notes', title: n.title, content: md, lang: n.lang });
  });

  /* ---------- 6. expert debate ---------- */
  cmd('debate.start', (d) => { const r = debates.make({ question: d.question, effort: d.effort, lang: d.lang }); return r.refused ? r : strip(r); });
  cmd('debate.get', (d) => ({ debate: { ...stores.debates.must(d.id, 'debate'), running: debates.running(d.id) } }));
  cmd('debate.list', () => ({ debates: stores.debates.list().map((x) => ({ id: x.id, question: x.question, effort: x.effort, state: x.state, created: x.created, winner: x.verdict?.winner || null })) }));
  cmd('debate.stop', (d) => ({ stopped: debates.stop(d.id) }));
  cmd('debate.remove', (d) => { debates.stop(d.id); return { removed: stores.debates.remove(d.id) }; });

  /* ---------- 7. game maker ---------- */
  cmd('game.make', (d) => games.make({ prompt: d.prompt, lang: d.lang, difficulty: d.difficulty, seed: d.seed }));
  cmd('game.list', () => ({ games: stores.games.list().map((g) => ({ id: g.id, title: g.spec?.title || g.prompt, state: g.state, created: g.created, world: g.spec?.world || null, musicBy: g.musicBy || null, error: g.error || null })) }));
  cmd('game.get', (d) => ({ game: stores.games.must(d.id, 'game') }));
  cmd('game.remove', (d) => ({ removed: stores.games.remove(d.id) }));
  cmd('game.verify', (d) => games.verify(d));
  route('GET', '/api/absurd/game/play', (req, res, url) => {
    const g = stores.games.must(url.searchParams.get('id'), 'game');
    const file = stores.games.file(g.id, 'index.html');
    let html;
    try { html = fs.readFileSync(file); } catch { throw new AbsurdError('not_found', 'the game is not ready'); }
    // The game runs in a sandbox: its own scripts only, no access to the app or the network.
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:" });
    res.end(html);
  });

  /* ---------- 8. site to app ---------- */
  const apSummary = (a) => ({ id: a.id, title: a.title, state: a.state, created: a.created, folder: a.folder, desktop: (a.desktop || []).map((d) => ({ os: d.os, key: d.key, zip: d.zip || null, error: d.error || null, signed: d.signed ?? null })), android: a.android ? { zip: a.android.zip, appId: a.android.appId } : null, github: a.github || null, apk: a.apk || null, tools: a.tools || null, error: a.error || null });
  cmd('wrap.make', async (d) => { const r = await apps.make({ folder: d.folder, name: d.name, targets: d.targets }); return { id: r.id, app: apSummary(r.app) }; });
  cmd('wrap.list', () => ({ apps: stores.apps.list().map(apSummary) }));
  cmd('wrap.get', (d) => ({ app: apSummary(stores.apps.must(d.id, 'app')) }));
  cmd('wrap.remove', (d) => ({ removed: stores.apps.remove(d.id) }));
  cmd('wrap.try', (d) => apps.tryDesktop({ id: d.id, ms: Number(d.ms) || 15000 }));
  cmd('wrap.github', (d) => apps.github(d));
  cmd('wrap.android.local', (d) => apps.androidLocal(d));
  cmd('wrap.workspace', () => {
    // Dev mode projects to pick from: folders of the workspace with an index.html (or a built one).
    const root = o.config.workspace;
    const out = [];
    try {
      for (const e of fs.readdirSync(root, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue;
        const p = path.join(root, e.name);
        for (const sub of ['', 'dist', 'build', 'out', 'public']) if (fs.existsSync(path.join(p, sub, 'index.html'))) { out.push({ name: e.name, folder: p }); break; }
      }
    } catch { /* no workspace yet */ }
    return { folders: out.slice(0, 50), root: root || null };
  });

  /* ---------- 9. self improving at night ---------- */
  cmd('nightly.status', () => nightly.status());
  cmd('nightly.settings', (d) => nightly.settings(d));
  cmd('nightly.run', async (d) => { const r = await nightly.runNow({ force: d.now === true }); return strip(r); });
  cmd('nightly.download', (d) => nightly.download(d));

  /* ---------- files ---------- */
  const kinds = { exam: stores.exams, notebook: stores.notebooks, game: stores.games, app: stores.apps, teach: stores.teach, overnight: itemStore(home, 'overnight', 'ov') };
  route('GET', '/api/absurd/file', (req, res, url) => {
    const store = kinds[url.searchParams.get('kind')];
    const name = url.searchParams.get('name') || '';
    if (!store || !SAFE_NAME.test(name)) throw new AbsurdError('bad_request', 'bad file');
    const it = store.must(url.searchParams.get('id'), 'item');
    const mime = MIME[path.extname(name).toLowerCase()] || 'application/octet-stream';
    if (mime.startsWith('text/html') && url.searchParams.get('download') !== '1') throw new AbsurdError('forbidden', 'download it or play it');
    sendFile(res, store.file(it.id, name), mime, url.searchParams.get('download') === '1' ? name : '');
  });

  return { overnight, debates, exams, games, notebooks, teach, nightly, apps, agent, close() { overnight.close(); debates.close(); teach.close(); nightly.close(); agent.close(); } };
}
