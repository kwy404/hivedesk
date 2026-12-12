// The learn plug-in: what the assistant learns about the person, all local and under their control.
//   - memories and style (profile.js), feedback examples (feedback.js), the personal knowledge base (kb.js),
//     fine-tune adapters (lora.js), and the settings of the chat tools (web search, SearXNG address);
//   - learn.* commands for the "What I learned about you" page (view, edit, export, erase);
//   - the assistant (src/assist/assistant.js) the chat engine calls for every answer.
// Files live in <home>/learn/. Commands are for the person at this computer only.
import fs from 'node:fs';
import path from 'node:path';
import { createProfile, STYLE_KEYS } from './profile.js';
import { createFeedback } from './feedback.js';
import { createKb, extractFile } from './kb.js';
import { createAdapters, loraPlan, loraState, buildDataset, exportDataset, checkAdapterFile, LORA_REQ } from './lora.js';
import { createAssistant } from '../assist/assistant.js';

// humanize: the human writing style pass (no em or en dashes, no filler openers); emoji: allow emoji in answers.
export const LEARN_DEFAULTS = Object.freeze({ memory: true, learnStyle: true, learnFeedback: true, kbSearch: true, brief: true, web: 'auto', searxUrl: '', humanize: true, emoji: false });
const MAX_UPLOAD = 60 * 1024 * 1024;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** Checks and cleans a settings patch. */
export function cleanSettings(patch = {}, base = LEARN_DEFAULTS) {
  const out = { ...LEARN_DEFAULTS, ...base };
  for (const k of ['memory', 'learnStyle', 'learnFeedback', 'kbSearch', 'brief', 'humanize', 'emoji']) if (typeof patch[k] === 'boolean') out[k] = patch[k];
  if (patch.web !== undefined) {
    if (!['on', 'off', 'auto'].includes(patch.web)) throw fail('bad_request', 'web must be on, off or auto.');
    out.web = patch.web;
  }
  if (patch.searxUrl !== undefined) {
    const u = String(patch.searxUrl || '').trim();
    if (u && !/^https?:\/\/[^\s]+$/i.test(u)) throw fail('bad_request', 'The SearXNG address must start with http:// or https://.');
    out.searxUrl = u.slice(0, 300);
  }
  return out;
}

/**
 * Everything of the learn area, without the engine (tests and the plug-in use it).
 * @param {{ dir?: string | null, fetch?: typeof fetch, runJs?: Function, now?: () => number, hardware?: () => Promise<object> }} o
 *   dir: the learn folder; null keeps everything in memory.
 */
export function createLearn(o = {}) {
  const f = (name) => (o.dir ? path.join(o.dir, name) : null);
  const profile = createProfile({ file: f('profile.json'), now: o.now });
  const feedback = createFeedback({ file: f('feedback.json'), now: o.now });
  const kb = createKb({ file: f('kb.json'), now: o.now });
  const adapters = createAdapters({ file: f('adapters.json'), now: o.now });
  let settings = { ...LEARN_DEFAULTS };
  if (o.dir) { try { settings = cleanSettings(JSON.parse(fs.readFileSync(f('settings.json'), 'utf8'))); } catch { /* defaults */ } }
  const saveSettings = () => {
    if (!o.dir) return;
    fs.mkdirSync(o.dir, { recursive: true });
    fs.writeFileSync(f('settings.json'), JSON.stringify(settings, null, 1));
  };
  const assistant = createAssistant({ profile, feedback, kb, settings: () => settings, fetch: o.fetch, runJs: o.runJs, extra: o.extraTools });

  /** The whole page state (no chunk texts, they can be large). */
  function state() {
    return {
      settings: { ...settings },
      memories: profile.list(),
      style: profile.style(),
      styleSource: profile.styleSource(),
      styleOptions: STYLE_KEYS,
      feedback: feedback.list().reverse().slice(0, 200).map((e) => ({ id: e.id, prompt: e.prompt.slice(0, 300), answer: e.answer.slice(0, 300), ...(e.edited ? { edited: e.edited.slice(0, 300) } : {}), rating: e.rating, note: e.note || '', at: e.at })),
      feedbackStats: feedback.stats(),
      kb: kb.list().map((d) => ({ id: d.id, name: d.name, kind: d.kind, chatId: d.chatId || null, pages: d.pages, chars: d.chars, addedAt: d.addedAt })),
      kbStats: kb.stats(),
      adapters: adapters.list()
    };
  }

  /** Everything learned as one JSON document (the person's own copy). */
  function exportAll() {
    const p = profile.export();
    return {
      app: 'hivedesk', kind: 'learned', version: 1, exportedAt: new Date((o.now || Date.now)()).toISOString(),
      settings: { ...settings }, memories: p.memories, style: p.style, styleSetByYou: p.styleSet,
      feedback: feedback.export(),
      knowledge: kb.list().map((d) => ({ ...d, chunks: kb.chunksOf(d.id) })),
      adapters: adapters.list()
    };
  }

  /** Erases one part or everything. */
  function erase(what = 'all') {
    const parts = what === 'all' ? ['memory', 'style', 'feedback', 'kb', 'adapters'] : [what];
    for (const p of parts) {
      if (p === 'memory' || p === 'style') profile.clear(p);
      else if (p === 'feedback') feedback.clear();
      else if (p === 'kb') kb.clear();
      else if (p === 'adapters') adapters.clear();
      else throw fail('bad_request', `Unknown part ${p}.`);
    }
    return state();
  }

  async function lora() {
    let hw = null;
    try { hw = o.hardware ? await o.hardware() : null; } catch { hw = null; }
    const approved = feedback.approved();
    const plan = loraPlan({ hardware: hw || {}, examples: approved.length });
    const ds = buildDataset(approved);
    // No trainer ships with the app: training runs where a capable GPU is (this machine when 'ready', else
    // another one) from the exported dataset, and the adapter comes back through learn.adapter.add.
    return { ...plan, state: loraState(plan), minExamples: LORA_REQ.minExamples, trainer: { bundled: false }, dataset: ds.counts, ...(o.dir ? { datasetDir: path.join(o.dir, 'lora') } : {}), adapters: adapters.list() };
  }

  /** Writes train.jsonl and test.jsonl of the approved examples under <learn>/lora. */
  function loraDataset() {
    if (!o.dir) throw fail('unavailable', 'There is no folder to write the dataset to.');
    const approved = feedback.approved();
    if (!approved.length) throw fail('bad_request', 'Rate a few answers with a thumbs up (or edit them) first.');
    return exportDataset(approved, path.join(o.dir, 'lora'));
  }

  /** Adds an adapter trained elsewhere (a GGUF LoRA file), checked and with its SHA-256. */
  async function addAdapter(d = {}) {
    const c = await checkAdapterFile(d.file);
    const base = String(d.base || c.arch || '').slice(0, 200);
    if (!base) throw fail('bad_request', 'Which model was the adapter trained on?');
    const a = adapters.register({ file: c.file, base, sha256: c.sha256, examples: Number(d.examples) || feedback.approved().length, before: d.before ?? null, after: d.after ?? null });
    return { adapter: a, bytes: c.bytes, alpha: c.alpha };
  }

  /** One call of a chat tool (calculator, run_js, search_documents, web_search, read_page), as the model would. */
  async function runTool(d = {}) {
    const tool = String(d.tool || '');
    const web = settings.web !== 'off';
    const r = await assistant.toolset.run({ tool, args: d.args && typeof d.args === 'object' ? d.args : {} }, { plan: { web } });
    return { tool, ...r };
  }

  return {
    profile, feedback, kb, adapters, assistant, state, exportAll, erase, lora, loraDataset, addAdapter, runTool,
    settings: () => ({ ...settings }),
    setSettings(patch) { settings = cleanSettings(patch, settings); saveSettings(); return { ...settings }; }
  };
}

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(fail('too_big', 'The file is too big.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

/**
 * The plug-in. Returns the learn object; pass `learn.assistant` to the chat plug-in as `assist`.
 * @param {{ bus: any, server: { route: Function, command: Function }, config: { home: string }, fetch?: typeof fetch }} o
 */
export default function learnPlugin({ bus, server, config, fetch: f, runJs, extraTools }) {
  const dir = config?.home ? path.join(config.home, 'learn') : null;
  const learn = createLearn({
    dir, fetch: f, runJs, extraTools,
    hardware: async () => (await import('../brain/hardware.js')).detectHardware({ home: config?.home, dir: config?.home })
  });
  const changed = () => { try { bus?.live?.('learn.changed', {}); } catch { /* fine */ } };
  const local = (fn, mutates = true) => async (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user') throw fail('forbidden', 'This is for the person at this computer.');
    const r = await fn(d || {});
    if (mutates) changed();
    return r;
  };
  const cmd = (type, fn, mutates) => server.command(type, local(fn, mutates), { local: true });

  cmd('learn.state', () => learn.state(), false);
  cmd('learn.settings', (d) => learn.setSettings(d));
  cmd('learn.memory.add', (d) => learn.profile.add({ text: d.text, kind: d.kind, source: 'user' }));
  cmd('learn.memory.update', (d) => learn.profile.update(String(d.id || ''), { text: d.text, kind: d.kind }));
  cmd('learn.memory.remove', (d) => ({ removed: learn.profile.remove(String(d.id || '')) }));
  cmd('learn.style.set', (d) => learn.profile.setStyle(d));
  cmd('learn.feedback', (d) => learn.feedback.record(d));
  cmd('learn.feedback.remove', (d) => ({ removed: learn.feedback.remove(String(d.id || '')) }));
  cmd('learn.kb.add', (d) => learn.kb.addText({ name: d.name, text: d.text, kind: d.kind === 'note' ? 'note' : 'file', key: d.key }));
  cmd('learn.kb.remove', (d) => ({ removed: learn.kb.remove(String(d.id || '')) }));
  cmd('learn.kb.search', (d) => ({ hits: learn.kb.search(String(d.query || ''), { limit: Math.min(20, Number(d.limit) || 8) }) }), false);
  // A chat the person opted in to the knowledge base: added or refreshed with its messages; on: false removes it.
  cmd('learn.kb.chat', (d) => {
    const chatId = String(d.chatId || '').slice(0, 80);
    if (!chatId) throw fail('bad_request', 'Which chat?');
    if (d.on === false) return { on: false, removed: learn.kb.removeChat(chatId) };
    const doc = learn.kb.addChat({ chatId, title: d.title, messages: d.messages });
    return { on: true, doc };
  });
  cmd('learn.kb.chats', () => ({ chats: learn.kb.list().filter((x) => x.kind === 'chat').map((x) => x.chatId) }), false);
  cmd('learn.export', () => learn.exportAll(), false);
  cmd('learn.erase', (d) => learn.erase(d.what || 'all'));
  cmd('learn.lora', () => learn.lora(), false);
  cmd('learn.lora.dataset', () => learn.loraDataset(), false);
  cmd('learn.adapter.add', (d) => learn.addAdapter(d));
  cmd('learn.adapter.remove', (d) => ({ removed: learn.adapters.remove(String(d.id || '')) }));
  // The chat tools one at a time (the tools page and the smoke test): what the model would get back.
  cmd('learn.tools', (d) => ({ tools: learn.assistant.toolset.list({ web: d.web !== false }) }), false);
  cmd('learn.tool.run', (d) => learn.runTool(d), false);
  cmd('learn.adapter.activate', (d) => ({ active: learn.adapters.activate(d.id ?? null) }));
  cmd('learn.adapter.rollback', () => ({ active: learn.adapters.rollback() }));

  // Files into the knowledge base: the raw bytes in the body, the name in ?name=.
  server.route('POST', '/api/learn/kb/file', async (req, res, url) => {
    try {
      const name = String(url.searchParams.get('name') || 'file').slice(0, 200);
      const bytes = await readRaw(req, MAX_UPLOAD);
      const doc = await learn.kb.addFile({ name, bytes });
      changed();
      sendJson(res, 200, { doc });
    } catch (err) {
      sendJson(res, err.code === 'too_big' ? 413 : 400, { error: { code: err.code || 'failed', message: String(err.message || err) } });
    }
  });
  // The text of a file attached to a chat message (PDF with pages, DOCX, HTML, RTF, plain text).
  server.route('POST', '/api/chat/extract', async (req, res, url) => {
    try {
      const name = String(url.searchParams.get('name') || 'file').slice(0, 200);
      const bytes = await readRaw(req, MAX_UPLOAD);
      const r = await extractFile(name, bytes);
      sendJson(res, 200, { name, text: r.text, pages: r.pages || null, kind: /\.pdf$/i.test(name) ? 'pdf' : 'text', ...(r.error ? { warning: r.error } : {}) });
    } catch (err) {
      sendJson(res, err.code === 'too_big' ? 413 : 400, { error: { code: err.code || 'failed', message: String(err.message || err) } });
    }
  });
  return learn;
}
