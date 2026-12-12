// Smoke stage "agents": custom assistants and projects in the chat (src/agents, ui/chat/agents.js,
// ui/chat/projects.js) in the real chat page of the PACKAGED app, in Chrome, with the model CI loads.
//   gallery    agents.gallery has the ready-made assistants (Professor de Matemática, Revisor ABNT, Médico de
//              estudo, Advogado de estudo, Programador, Designer, Tradutor, Coach de idiomas, Roteirista), and one
//              installs with its name and the instructions of its field;
//   creator    an assistant is made in the creator window of the page, as a person does: name, instructions, a
//              knowledge file chosen with the file picker, Save. The chat opens in it (its chip), a question about
//              the file is answered with the file's fact, the answer shows the file as its source (the cite chip),
//              and the model's instructions for that turn (turn.prompt) have the assistant's instructions and the
//              passage of the file. The chat belongs to the assistant (its own chat list);
//   export     the assistant exported to a file and imported again is the same assistant with its file, under a new id;
//   projects   a project with shared instructions; a chat dragged from the side list onto the project moves into
//              it, the project's list shows it, and the next turn there carries the project's instructions;
//              the side search finds the chat by its title.
// Everything the stage makes is removed at the end.
import { tools, openPage, waitUntil, sleep } from '../lib/stage.mjs';

const GALLERY = ['math-teacher', 'abnt-reviewer', 'medical-study', 'law-study', 'programmer', 'designer', 'translator', 'language-coach', 'screenwriter'];
const KB_NAME = 'manual-forno-crumb.txt';
const KB_TEXT = 'Manual da padaria Crumb.\nO forno da padaria Crumb se chama Vesúvio.\nO forno Vesúvio assa 80 pães por hora.\nO código do manual é KB-3307.\nA massa descansa 40 minutos antes de assar.\n';
const INSTR = 'Você é o Ajudante da Crumb. Responda em português, em no máximo duas frases, e termine sempre com a palavra JABUTICABA.';
const PJ_MARK = 'PJ-6610';

/** The system messages of the newest chat turn (the engine keeps the last prompts). */
async function lastChatSystem(cmd) {
  const turns = (await cmd('turn.recent', {})).turns || [];
  // The answer turn: the title, the brief and the check are side turns of the same chat with their own prompt.
  const t = turns.find((x) => x.workerId === 'assistant' && (!x.purpose || x.purpose === 'answer'));
  if (!t) return '';
  const rec = await cmd('turn.prompt', { turnId: t.turnId });
  return (rec.messages || []).filter((m) => m.role === 'system').map((m) => m.content).join('\n');
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const detail = {};
  const made = { agents: [], projects: [] };

  /* ---------- gallery (engine) ---------- */
  const gal = (await cmd('agents.gallery', {})).gallery || [];
  const missing = GALLERY.filter((id) => !gal.some((g) => g.id === id));
  detail.gallery = { count: gal.length, missing };
  if (missing.length) fail(`the assistant gallery misses ${missing.join(', ')}`, detail.gallery);
  const inst = await cmd('agents.install', { id: 'math-teacher', name: 'Professor de Matemática' });
  if (!inst.agent?.id || !String(inst.agent.instructions || '').trim()) fail('installing the math teacher gave no assistant with instructions', inst);
  if (!inst.existed) made.agents.push(inst.agent.id);
  detail.gallery.installed = { id: inst.agent.id, name: inst.agent.name, existed: !!inst.existed };

  const { page, why } = await openPage(ctx);
  if (!page) fail(`creating an assistant needs the app page in Chrome: ${why}`);
  const state = () => page.evaluate(() => {
    const C = window.hivedeskChat.chat;
    const ms = C.current?.messages || [];
    const last = ms[ms.length - 1];
    return { busy: !!document.querySelector('.cx-send.busy'), lastId: last?.id || null, role: last?.role || null, content: last?.content || '', error: !!last?.error, convId: C.current?.id || null };
  });
  const ask = async (text) => {
    const before = (await state()).lastId;
    const box = page.locator('textarea.cx-input');
    await box.click();
    await box.fill(text);
    await page.keyboard.press('Enter');
    await sleep(300);
    const s = await waitUntil(async () => { const x = await state(); return !x.busy && x.role === 'assistant' && x.lastId !== before ? x : null; }, 15 * 60 * 1000, 400);
    if (!s) fail(`no answer to "${text}"`, await state());
    if (s.error || !s.content.trim()) fail(`the answer to "${text}" is an error or empty`, s);
    return s;
  };
  const tr = (k) => page.evaluate(async (key) => (await import('/js/i18n.js')).t(key), k);

  try {
    await page.evaluate(async () => {
      window.hivedeskChat?.setMode?.('chat');
      const i18n = await import('/js/i18n.js');
      if (i18n.locale() !== 'pt-BR') await i18n.setLocale('pt-BR');
      window.hivedeskKits?.use?.(null);
      const C = window.hivedeskChat.chat;
      C.power.setScope({});
      C.newChat();
      C.setEffort('fast');
    });
    await page.waitForSelector('textarea.cx-input', { state: 'visible', timeout: 30000 });

    /* ---------- creator: an assistant with a knowledge file ---------- */
    const name = `Ajudante Crumb ${Date.now().toString(36).slice(-4)}`;
    await page.locator('button.cx-ag-new').click();
    const dlg = page.locator('.cx-modal.cx-ag-creator');
    await dlg.waitFor({ state: 'visible', timeout: 10000 });
    await dlg.locator('input.cx-ag-name').fill(name);
    await dlg.locator('textarea.cx-ag-instr').fill(INSTR);
    await dlg.locator('input.cx-ag-file-in').setInputFiles({ name: KB_NAME, mimeType: 'text/plain', buffer: Buffer.from(KB_TEXT, 'utf8') });
    await dlg.locator('.cx-ag-files li', { hasText: KB_NAME }).waitFor({ timeout: 10000 });
    await dlg.locator('.cx-modal-row button', { hasText: await tr('cx.save') }).click();
    await dlg.waitFor({ state: 'detached', timeout: 120000 });
    const agent = ((await cmd('agents.list', {})).agents || []).find((a) => a.name === name);
    if (!agent) fail('the assistant made in the creator is not in agents.list');
    made.agents.push(agent.id);
    detail.agent = { id: agent.id, files: (agent.files || []).map((f) => f.name), instructions: agent.instructions === INSTR };
    if (!(agent.files || []).some((f) => f.name === KB_NAME)) fail('the knowledge file did not reach the assistant', detail.agent);
    const chip = await page.locator('.cx-chip-agent').innerText({ timeout: 10000 }).catch(() => '');
    if (!chip.includes(name)) fail(`the chat did not open in the new assistant (chip "${chip}")`);

    const ans = await ask('Como se chama o forno da padaria Crumb e quantos pães ele assa por hora?');
    const sys = await lastChatSystem(cmd);
    const shown = await page.evaluate(() => {
      const C = window.hivedeskChat.chat;
      const m = C.current.messages.at(-1);
      const a = [...document.querySelectorAll('article.cx-msg.cx-a')].pop();
      return { cites: (m.cites || []).map((c) => c.file), chips: [...(a?.querySelectorAll('.cx-cite') || [])].map((e) => e.textContent.trim()), agentId: C.current.agentId || null, convId: C.current.id };
    });
    const listed = await page.evaluate((id) => [...document.querySelectorAll('.cx-item')].some((r) => r.dataset.conv === id), shown.convId);
    detail.ask = {
      answer: ans.content.slice(0, 300), knowsFact: /ves[uú]vio/i.test(ans.content) || /\b80\b/.test(ans.content), endsWithWord: /jabuticaba/i.test(ans.content),
      cites: shown.cites, citeChips: shown.chips, instructionsInPrompt: sys.includes('JABUTICABA'), fileInPrompt: sys.includes('KB-3307') || sys.includes('Vesúvio'),
      chatOfAssistant: shown.agentId === agent.id, inAssistantList: listed
    };
    const d = detail.ask;
    if (!d.cites.includes(KB_NAME) || !d.citeChips.some((c) => c.includes(KB_NAME))) fail('the answer of the assistant does not cite its knowledge file', d);
    if (!d.knowsFact) fail('the answer of the assistant does not have the fact from its knowledge file', d);
    if (!d.instructionsInPrompt || !d.fileInPrompt) fail('the chat turn did not carry the assistant instructions and its file passage', d);
    if (!d.chatOfAssistant || !d.inAssistantList) fail('the chat is not kept under the assistant', d);
    ctx.log(`agents: "${name}" answered "${ans.content.replace(/\s+/g, ' ').slice(0, 100)}" citing ${d.cites.join(', ')}`);

    /* ---------- export and import ---------- */
    const ex = await cmd('agents.export', { id: agent.id });
    const file = JSON.parse(ex.data);
    const im = (await cmd('agents.import', { data: ex.data })).agent;
    made.agents.push(im.id);
    detail.exportImport = { file: ex.name, format: file.format, files: (file.files || []).map((f) => f.name), importedId: im.id, sameName: im.name === name, filesAfter: (im.files || []).map((f) => f.name) };
    if (file.format !== 'hivedesk-agent' || im.id === agent.id || im.name !== name || im.instructions !== INSTR || !(im.files || []).some((f) => f.name === KB_NAME)) fail('the exported and imported assistant is not the same assistant with its file', detail.exportImport);
    const back = await cmd('agents.search', { id: im.id, text: 'forno Vesúvio' }).catch((err) => ({ error: err.message }));
    detail.exportImport.searchHits = (back.hits || []).length;
    if (!(back.hits || []).length) fail('the imported assistant does not find its file text', back);

    /* ---------- projects: drag a chat in, shared instructions ---------- */
    await page.evaluate(() => window.hivedeskChat.chat.power.setScope({}));
    await page.locator('.cx-chip-agent').waitFor({ state: 'detached', timeout: 10000 });
    const title = `Smoke projeto ${Date.now().toString(36).slice(-4)}`;
    const pid = await page.evaluate(async ({ mark }) => {
      const store = await import('/chat/store.js');
      const p = await store.putProject({ id: store.newId('p'), name: 'Projeto Smoke', instructions: `Instruções do projeto: cite o código ${mark} quando falarem de orçamento.`, files: [{ name: 'orcamento.txt', text: 'O orçamento do projeto é de 3 mil reais.' }], created: Date.now() });
      await window.hivedeskChat.chat.power.projects.load();
      return p.id;
    }, { mark: PJ_MARK });
    made.projects.push(pid);
    await ask(`${title}: diga olá em uma palavra.`);
    const convId = (await state()).convId;
    await page.locator('.cx-search').fill(title);
    const found = await waitUntil(() => page.evaluate((id) => [...document.querySelectorAll('.cx-item')].filter((r) => r.dataset.conv).map((r) => r.dataset.conv).includes(id) ? true : null, convId), 10000);
    await page.locator(`.cx-item[data-conv="${convId}"]`).dragTo(page.locator(`[data-project="${pid}"]`));
    const moved = await waitUntil(() => page.evaluate((id) => window.hivedeskChat.chat.current?.projectId === id ? true : null, pid), 10000);
    await page.locator('.cx-search').fill('');
    await page.locator(`[data-project="${pid}"]`).click();
    const inProject = await waitUntil(() => page.evaluate((id) => [...document.querySelectorAll('.cx-item')].some((r) => r.dataset.conv === id) ? true : null, convId), 10000);
    await page.evaluate((id) => window.hivedeskChat.chat.openConv(id), convId);
    await ask('Qual é o orçamento do projeto?');
    const psys = await lastChatSystem(cmd);
    detail.project = { found: !!found, movedByDrag: !!moved, listedInProject: !!inProject, instructionsInPrompt: psys.includes(PJ_MARK), fileInPrompt: psys.includes('3 mil reais') };
    if (!found) fail('the side search did not find the chat by its title', detail.project);
    if (!moved) fail('dragging the chat onto the project did not move it', detail.project);
    if (!inProject || !detail.project.instructionsInPrompt || !detail.project.fileInPrompt) fail('the project does not list its chat or its turn misses the shared instructions and files', detail.project);
    ctx.log(`agents: project chat moved by drag, shared instructions and file in the prompt`);
    return { ok: true, detail };
  } finally {
    for (const id of made.agents) await cmd('agents.remove', { id }).catch(() => {});
    await page.evaluate(async (ids) => {
      const store = await import('/chat/store.js');
      for (const id of ids) await store.removeProject(id).catch(() => {});
      const C = window.hivedeskChat.chat;
      C.power.setScope({});
      await C.power.projects.load();
      await C.power.agents?.load();
      C.newChat();
    }, made.projects).catch(() => {});
  }
}
