// Smoke stage "learn": the assistant learns with use (src/learn, src/assist) in the PACKAGED app.
//   1. Memory: learn.memory.add saves a fact; learn.state and learn.export list it.
//   2. Feedback: a thumbs up on an answer (learn.feedback) is listed with its rating and counted.
//   3. Reuse (needs the chat model): a similar request on the fast plan and one on the balanced plan (the assisted
//      runner) both carry the memory and the liked answer in the system prompt of the real model turn (read back
//      with turn.prompt), and the answer names the feedback example it used (result.examples). The balanced turn
//      says "Lembre que ..." and the memory it asks for is saved from the chat.
//   4. The "What I learned about you" page (when the app page is open): the memory is shown in the panel, and the
//      rated request in its feedback tab.
//   5. Fine-tune (LoRA): no trainer is bundled, so on a machine without a capable GPU learn.lora says needs_gpu
//      with the reasons; the approved examples are exported as chat JSONL (train and held out) that parse back;
//      a GGUF LoRA adapter file is checked (a whole model is refused), registered with its SHA-256, activated,
//      rolled back to the plain model and forward again, then removed.
// Everything the stage adds is removed at the end. Without a model, part 3 is reported as not checked.
import fs from 'node:fs';
import path from 'node:path';
import { tools, openPage, closeVoicePanel } from '../lib/stage.mjs';

const MEMO = 'Meu codinome de teste é Girassol Azul 4821';
const MARK = 'MARCA-FB-7731';
const FB_PROMPT = 'Explique a fotossíntese em uma frase para a prova de biologia';

function u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; }
function u64(v) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; }
function gstr(s) { const t = Buffer.from(s, 'utf8'); return Buffer.concat([u64(t.length), t]); }
/** A GGUF file with string metadata only (enough for the adapter check). */
function gguf(meta) {
  const parts = [Buffer.from('GGUF'), u32(3), u64(0), u64(Object.keys(meta).length)];
  for (const [k, v] of Object.entries(meta)) parts.push(gstr(k), u32(8), gstr(v));
  return Buffer.concat(parts);
}

/** The system message of a chat answer turn of reqId (the engine keeps the last 40 prompts). */
async function systemOf(cmd, since) {
  const turns = (await cmd('turn.recent', {})).turns || [];
  const t = turns.find((x) => x.workerId === 'assistant' && (!x.purpose || x.purpose === 'answer') && (!x.ts || Date.parse(x.ts) >= since - 1000));
  if (!t) return null;
  const rec = await cmd('turn.prompt', { turnId: t.turnId });
  return (rec.messages || []).filter((m) => m.role === 'system').map((m) => m.content).join('\n');
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const detail = {};
  const added = { memories: [], feedback: [], adapters: [] };
  try {
    /* ---------- 1. memory ---------- */
    const mem = await cmd('learn.memory.add', { text: MEMO, kind: 'fact' });
    if (!mem?.id) fail('learn.memory.add returned no memory', mem);
    added.memories.push(mem.id);
    let st = await cmd('learn.state', {});
    if (!st.memories.some((m) => m.id === mem.id && m.text === MEMO)) fail('learn.state does not list the saved memory', st.memories);
    const ex = await cmd('learn.export', {});
    if (!ex.memories?.some((m) => m.text === MEMO)) fail('learn.export does not carry the saved memory');

    /* ---------- 2. feedback ---------- */
    const before = st.feedbackStats?.up || 0;
    const fb = await cmd('learn.feedback', { msgId: `smoke-learn-${Date.now()}`, prompt: FB_PROMPT, answer: `A fotossíntese transforma luz, água e gás carbônico em glicose e oxigênio (${MARK}).`, rating: 1 });
    if (!fb?.id) fail('learn.feedback returned no record', fb);
    added.feedback.push(fb.id);
    st = await cmd('learn.state', {});
    if (!st.feedback.some((f) => f.id === fb.id && f.rating === 1)) fail('learn.state does not list the thumbs up', st.feedback.slice(0, 3));
    if ((st.feedbackStats?.up || 0) !== before + 1) fail(`the thumbs up count went from ${before} to ${st.feedbackStats?.up}`);
    detail.saved = { memory: mem.id, feedback: fb.id };

    /* ---------- 3. reuse in chat turns ---------- */
    const status = await ctx.client.getJson('/api/assist/status').catch(() => ({}));
    if (status.ready) {
      detail.turns = {};
      for (const effort of ['fast', 'balanced']) {
        const t0 = Date.now();
        const content = effort === 'balanced' ? 'Lembre que minha cor favorita é verde-musgo. Explique a fotossíntese em uma frase para a prova de biologia.' : 'Explique a fotossíntese para a prova de biologia';
        const r = await cmd('assist.send', { reqId: `smoke-learn-${effort}-${t0}`, effort, maxTokens: 160, ttc: false, messages: [{ role: 'user', content }], lang: 'pt-BR' }, 15 * 60 * 1000);
        const sys = await systemOf(cmd, t0);
        const row = { ms: Date.now() - t0, answer: String(r.text || '').slice(0, 160), examples: r.examples || [], memoryInPrompt: !!sys?.includes('Girassol Azul 4821'), feedbackInPrompt: !!sys?.includes(MARK) };
        detail.turns[effort] = row;
        if (!sys) fail(`no answer turn recorded for the ${effort} chat turn`, row);
        if (!row.memoryInPrompt) fail(`the ${effort} chat turn did not carry the saved memory in its system prompt`, row);
        if (!row.feedbackInPrompt) fail(`the ${effort} chat turn did not carry the liked answer as guidance`, row);
        if (!row.examples.includes(fb.id)) fail(`the ${effort} answer does not name the feedback example it used`, row);
      }
      st = await cmd('learn.state', {});
      const fromChat = st.memories.find((m) => /verde-musgo/i.test(m.text));
      detail.chatMemory = fromChat ? { text: fromChat.text, source: fromChat.source } : null;
      if (!fromChat) fail('"Lembre que ..." in the chat did not save a memory', st.memories);
      added.memories.push(fromChat.id);
      if (/explique/i.test(fromChat.text)) fail('the memory from the chat kept the request that followed it', detail.chatMemory);
      ctx.log(`memory and liked answer in the prompt of a fast and a balanced turn; "Lembre que" saved "${fromChat.text}"`);
    } else {
      detail.turns = `not checked: the chat model is not ready (${status.state || 'unknown'})`;
    }

    /* ---------- 4. the "What I learned about you" page ---------- */
    const { page, why } = await openPage(ctx);
    if (page) {
      await closeVoicePanel(page);
      const opened = await page.evaluate(() => { if (!window.hivedeskLearn?.open) return false; window.hivedeskLearn.open(); return true; });
      if (!opened) fail('window.hivedeskLearn is not on the page (the learned page is not installed)');
      const shown = await page.waitForFunction((t) => [...document.querySelectorAll('.wp-item')].some((e) => e.textContent.includes(t)), 'Girassol Azul 4821', { timeout: 30000 }).then(() => true).catch(() => false);
      if (!shown) fail('the "What I learned about you" page does not show the saved memory');
      await page.locator('.wp-tabs .wp-tab').nth(2).click();
      const rated = await page.waitForFunction((t) => [...document.querySelectorAll('.wp-item')].some((e) => e.textContent.includes(t)), 'fotossíntese em uma frase', { timeout: 15000 }).then(() => true).catch(() => false);
      await page.screenshot({ path: path.join(ctx.out, 'learned.png') }).catch(() => {});
      if (!rated) fail('the feedback tab of the learned page does not list the rated request');
      await page.keyboard.press('Escape').catch(() => {});
      detail.page = 'memory and rated request shown';
    } else detail.page = `not checked: ${why}`;

    /* ---------- 5. fine-tune ---------- */
    const lora = await cmd('learn.lora', {});
    detail.lora = { state: lora.state, reasons: lora.reasons, gpu: lora.gpu, trainer: lora.trainer, dataset: lora.dataset };
    if (!['needs_gpu', 'needs_examples', 'needs_disk', 'ready'].includes(lora.state)) fail(`learn.lora has no clear state: ${lora.state}`, lora);
    if (lora.trainer?.bundled !== false) fail('learn.lora does not say whether a trainer is bundled', lora);
    if (!lora.gpu && lora.state !== 'needs_gpu') fail(`no GPU, yet learn.lora says ${lora.state}`, lora);
    if (!(lora.dataset?.train >= 1)) fail('the dataset of approved examples is empty after a thumbs up', lora.dataset);
    const ds = await cmd('learn.lora.dataset', {});
    const lines = fs.readFileSync(ds.train, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const testLines = fs.readFileSync(ds.test, 'utf8').trim().split('\n').filter(Boolean);
    if (lines.length + testLines.length !== ds.counts.train + ds.counts.test) fail('the JSONL files do not hold the counted examples', ds);
    const all = [...lines, ...testLines.map((l) => JSON.parse(l))];
    if (!all.some((x) => x.messages?.some((m) => m.role === 'assistant' && m.content.includes(MARK)))) fail('the liked answer is not in the exported dataset', ds);
    detail.dataset = { train: ds.counts.train, test: ds.counts.test, bytes: ds.bytes };

    const dir = path.join(ctx.out, 'adapters');
    fs.mkdirSync(dir, { recursive: true });
    const modelFile = path.join(dir, 'model.gguf');
    fs.writeFileSync(modelFile, gguf({ 'general.type': 'model', 'general.architecture': 'qwen2' }));
    let refused = null;
    try { await cmd('learn.adapter.add', { file: modelFile }); } catch (err) { refused = err.code; }
    if (refused !== 'not_adapter') fail(`a whole model was not refused as an adapter (${refused})`);
    const adFile = path.join(dir, 'smoke-lora.gguf');
    fs.writeFileSync(adFile, gguf({ 'general.type': 'adapter', 'adapter.type': 'lora', 'general.architecture': 'qwen2' }));
    const add = await cmd('learn.adapter.add', { file: adFile, base: 'qwen2.5-0.5b-instruct' });
    const id = add.adapter?.id;
    if (!id || !/^[0-9a-f]{64}$/.test(add.adapter.sha256 || '')) fail('learn.adapter.add gave no id or SHA-256', add);
    added.adapters.push(id);
    const on = await cmd('learn.adapter.activate', { id });
    if (on.active?.id !== id) fail('the adapter did not become active', on);
    const back = await cmd('learn.adapter.rollback', {});
    if (back.active !== null) fail('rollback did not go back to the plain model', back);
    const fwd = await cmd('learn.adapter.rollback', {});
    if (fwd.active?.id !== id) fail('a second rollback did not bring the adapter back', fwd);
    await cmd('learn.adapter.activate', { id: null });
    detail.adapter = { id, bytes: add.bytes, refusedModel: refused };
    ctx.log(`fine-tune: ${lora.state} (${(lora.reasons || []).join(', ')}), dataset ${ds.counts.train}+${ds.counts.test} examples, adapter checked, activated, rolled back`);
    return { ok: true, detail };
  } finally {
    for (const id of added.memories) await cmd('learn.memory.remove', { id }).catch(() => {});
    for (const id of added.feedback) await cmd('learn.feedback.remove', { id }).catch(() => {});
    for (const id of added.adapters) await cmd('learn.adapter.remove', { id }).catch(() => {});
  }
}
