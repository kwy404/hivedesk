// Smoke stage "chatpower": the chat's power features (ui/chat/power.js, src/chat/power.js) in the real chat page
// of the PACKAGED app, in Chrome, with the model CI loads. Everything goes through the page the way a person uses
// it (the chat box, the buttons) or through the page's own chat module (window.hivedeskChat.chat.power):
//   branches      a question and a follow-up; the first question is edited (its edit button) and answered again;
//                 the arrows show 2/2, the old version still has both turns, the new one has the new question;
//   export        the chat downloads as Markdown and HTML (personal data hidden: the e-mail and the CPF in the
//                 question are gone, the rest is there; the HTML page has no script) and as a real PDF;
//   compare       Compare mode answers one question twice (fast and balanced) side by side; picking one keeps it;
//   live results  an answer with a ```chart block becomes a sandboxed frame (allow-scripts only) that draws bars,
//                 and Interactive mode asks the model for one (reported, not required: small models may not);
//   canvas        an answer opens in the side editor; a selected sentence is rewritten by the model, the rest of
//                 the text stays as it was;
//   research      deep research over an attached file: plan, search and write steps arrive live, the report has
//                 the file's code word and the sources section with the file name;
//   reminder      "me lembre em 20 segundos ..." typed in the chat is scheduled (reminders.list has it), fires on
//                 time (reminder.fired) and its message lands in the conversation;
//   quick ask     Ctrl+Alt+Space opens the floating box, a question there is answered; selected answer text shows
//                 the small bar and "Explain" answers about it;
//   read aloud    with the local voice (Piper, after the same yes the app asks for), the speaker button highlights
//                 the words one after another;
//   voice note    a question spoken by the local voice is sent as a voice note: written by speech to text, sent with
//                 the voice mark and answered.
// Read aloud and the voice note need the local speech downloads; where there is no build for the system they are
// reported as not checked with the reason (the rest still has to pass).
import fs from 'node:fs';
import path from 'node:path';
import { tools, openPage, collect, waitUntil, sleep, closeVoicePanel } from '../lib/stage.mjs';
import { checkPdf } from '../lib/validate.mjs';
import { ensureSpeech, speak, fold } from '../lib/speech.mjs';

const CODE = 'SMOKE-BR-5521';
const Q1 = `Meu e-mail é ana.smoke@example.com e meu CPF é 123.456.789-09. Em uma frase: o que é fotossíntese? (${CODE})`;
const FOLLOW = 'Agora diga isso em três palavras.';
const Q1B = 'Em uma frase: o que é a chuva?';
const CHART = '```chart\n{"type":"bar","title":"Vendas","labels":["jan","fev","mar"],"series":[{"name":"vendas","values":[3,5,2]}]}\n```';
const RS_FILE = { name: 'padaria-relatorio.txt', text: 'Relatório da padaria Crumb, março.\nO pão mais vendido foi o pão de queijo, com 420 unidades.\nO código interno do relatório é RS-7731.\nAs vendas subiram 12 por cento em relação a fevereiro.\n' };

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const { page, why } = await openPage(ctx);
  if (!page) fail(`the chat power features need the app page in Chrome: ${why}`);
  const dir = path.join(ctx.out, 'chatpower');
  fs.mkdirSync(dir, { recursive: true });
  const detail = {};
  const bad = [];
  const check = (name, ok, facts, problem) => { detail[name] = { ok: !!ok, ...facts }; if (!ok) bad.push(`${name}: ${problem}`); ctx.log(`chatpower ${name}: ${ok ? 'ok' : problem}`); };

  /** The state of the open chat: busy, the last message and how many there are. */
  const state = () => page.evaluate(() => {
    const C = window.hivedeskChat.chat;
    const ms = C.current?.messages || [];
    const last = ms[ms.length - 1];
    return { busy: !!document.querySelector('.cx-send.busy'), n: ms.length, lastId: last?.id || null, role: last?.role || null, content: last?.content || '', error: !!last?.error };
  });
  /** Waits until a new answer is finished (not busy, the last message an answer that was not there before). */
  const settle = async (beforeId, ms = 15 * 60 * 1000) => {
    await sleep(300);
    const s = await waitUntil(async () => { const x = await state(); return !x.busy && x.role === 'assistant' && x.lastId !== beforeId ? x : null; }, ms, 400);
    if (!s) fail('the chat did not finish an answer in time', await state());
    return s;
  };
  /** Types into the chat box and presses Enter, as a person does. */
  const type = async (text) => {
    const before = (await state()).lastId;
    const box = page.locator('textarea.cx-input');
    await box.click();
    await box.fill(text);
    await page.keyboard.press('Enter');
    return before;
  };
  const ask = async (text) => settle(await type(text));

  await page.evaluate(async () => {
    window.hivedeskChat?.setMode?.('chat');
    const i18n = await import('/js/i18n.js');
    if (i18n.locale() !== 'pt-BR') await i18n.setLocale('pt-BR');
    window.hivedeskKits?.use?.(null);
    const C = window.hivedeskChat.chat;
    C.power?.setScope?.({});
    C.newChat();
    C.setEffort('fast');
  });
  await page.waitForSelector('textarea.cx-input', { state: 'visible', timeout: 30000 });
  const hasPower = await page.evaluate(() => !!window.hivedeskChat?.chat?.power?.compare);
  if (!hasPower) fail('the chat page has no power features (window.hivedeskChat.chat.power)');

  /* ---------- branches: edit the first question, keep both versions ---------- */
  const a1 = await ask(Q1);
  if (a1.error || !a1.content.trim()) fail('the first question got no answer', a1);
  const a2 = await ask(FOLLOW);
  if (a2.error || !a2.content.trim()) fail('the follow-up got no answer', a2);
  const editLabel = await page.evaluate(async () => (await import('/js/i18n.js')).t('cx.edit'));
  await page.locator('article.cx-msg.cx-u').first().getByRole('button', { name: editLabel }).click();
  const boxText = await page.locator('textarea.cx-input').inputValue();
  if (!boxText.includes(CODE)) fail('the edit button did not put the first question back in the box', { boxText });
  const beforeEdit = (await state()).lastId;
  await page.locator('textarea.cx-input').fill(Q1B);
  await page.keyboard.press('Enter');
  const a3 = await settle(beforeEdit);
  const branchNow = await page.evaluate(() => ({ n: document.querySelector('article.cx-msg.cx-u .cx-br-n')?.textContent || '', texts: window.hivedeskChat.chat.current.messages.map((m) => `${m.role}:${m.content.slice(0, 60)}`) }));
  await page.locator('article.cx-msg.cx-u .cx-br-prev').first().click();
  const old = await waitUntil(() => page.evaluate((code) => {
    const ms = window.hivedeskChat.chat.current.messages;
    const n = document.querySelector('article.cx-msg.cx-u .cx-br-n')?.textContent || '';
    return n === '1/2' && ms[0]?.content.includes(code) ? { n, count: ms.length, users: ms.filter((m) => m.role === 'user').length } : null;
  }, CODE), 10000);
  await page.locator('article.cx-msg.cx-u .cx-br-next').first().click();
  const back = await waitUntil(() => page.evaluate((q) => {
    const ms = window.hivedeskChat.chat.current.messages;
    return (document.querySelector('article.cx-msg.cx-u .cx-br-n')?.textContent || '') === '2/2' && ms[0]?.content === q ? ms.length : null;
  }, Q1B), 10000);
  check('branches', branchNow.n === '2/2' && old?.users === 2 && old?.count >= 4 && back && !a3.error,
    { arrows: branchNow.n, oldVersion: old, newVersionMessages: back, newAnswer: a3.content.slice(0, 120) },
    `arrows "${branchNow.n}", old version ${JSON.stringify(old)}, back to the new one: ${back}`);
  // back to the first version for the export (it has the personal data to hide)
  await page.locator('article.cx-msg.cx-u .cx-br-prev').first().click();
  await waitUntil(() => page.evaluate((code) => window.hivedeskChat.chat.current.messages[0]?.content.includes(code), CODE), 10000);

  /* ---------- export: Markdown, HTML (personal data hidden) and PDF ---------- */
  const exportAs = async (fmt, hide) => {
    const dl = page.waitForEvent('download', { timeout: 180000 });
    const r = await page.evaluate(({ fmt, hide }) => { const C = window.hivedeskChat.chat; return C.power.exportChat(C.current, fmt, hide); }, { fmt, hide });
    if (!r) fail(`exporting the chat as ${fmt} gave no file`);
    const d = await dl;
    const file = path.join(dir, `chat.${fmt}`);
    await d.saveAs(file);
    return { name: d.suggestedFilename(), bytes: fs.readFileSync(file) };
  };
  const md = await exportAs('md', true);
  const mdText = md.bytes.toString('utf8');
  const html = await exportAs('html', true);
  const htmlText = html.bytes.toString('utf8');
  const pdf = await exportAs('pdf', false);
  const pdfCheck = checkPdf(pdf.bytes, [CODE]);
  const leaks = [mdText, htmlText].some((s) => s.includes('ana.smoke@example.com') || s.includes('123.456.789-09'));
  check('export', mdText.includes(CODE) && mdText.includes(FOLLOW) && !leaks && /^<!doctype html>/i.test(htmlText.trim()) && !/<script/i.test(htmlText) && htmlText.includes(CODE) && pdfCheck.ok,
    { md: { name: md.name, bytes: md.bytes.length }, html: { name: html.name, bytes: html.bytes.length }, pdf: { name: pdf.name, ...pdfCheck }, personalDataLeft: leaks },
    `md ${md.bytes.length} B, html ${html.bytes.length} B, pdf ${pdfCheck.ok ? 'ok' : JSON.stringify(pdfCheck)}, personal data left: ${leaks}`);

  /* ---------- compare: two answers side by side, pick one ---------- */
  await page.evaluate(() => { const C = window.hivedeskChat.chat; C.newChat(); C.power.cmpEfforts = ['fast', 'balanced']; C.power.mode = 'compare'; C.refreshChips(); });
  await type('Em uma frase: por que o céu é azul?');
  const cmp = await waitUntil(() => page.evaluate(() => {
    const m = window.hivedeskChat.chat.current?.messages.at(-1);
    if (!m?.compare || m.comparing) return null;
    return { sides: m.compare.map((s) => ({ effort: s.effort, chars: s.text.length, error: s.error || null })), cols: document.querySelectorAll('.cx-cmp-col').length, picks: document.querySelectorAll('.cx-cmp-pick').length };
  }), 20 * 60 * 1000, 500);
  if (!cmp) fail('compare did not finish', await state());
  await page.locator('.cx-cmp-pick').first().click();
  const picked = await waitUntil(() => page.evaluate(() => { const m = window.hivedeskChat.chat.current.messages.at(-1); return m.picked === 0 && m.content === m.compare[0].text && document.querySelector('.cx-cmp-note') ? m.content.length : null; }), 10000);
  await page.evaluate(() => { const C = window.hivedeskChat.chat; C.power.mode = null; C.refreshChips(); });
  // A new chat has no message yet, so there is no "last id before" to compare with (it was null and failed
  // this check although both sides answered and the pick was kept).
  check('compare', cmp.cols === 2 && cmp.sides.every((s) => s.chars > 0) && picked != null,
    { ...cmp, pickedChars: picked }, `columns ${cmp.cols}, sides ${JSON.stringify(cmp.sides)}, picked ${picked}`);

  /* ---------- live results: a chart block becomes a sandboxed frame that draws ---------- */
  await page.evaluate(async (chart) => { const C = window.hivedeskChat.chat; C.newChat(); await C.addAssistant({ content: `As vendas do trimestre:\n\n${chart}` }); }, CHART);
  const frame = await waitUntil(() => page.evaluate(() => { const f = [...document.querySelectorAll('article.cx-msg.cx-a iframe.cx-live-frame')].pop(); return f ? { sandbox: f.getAttribute('sandbox') } : null; }), 15000);
  let bars = 0;
  if (frame) {
    const el = await page.locator('article.cx-msg.cx-a iframe.cx-live-frame').last().elementHandle();
    const fr = await el.contentFrame();
    bars = await waitUntil(async () => (await fr.locator('svg rect').count()) >= 3 ? fr.locator('svg rect').count() : null, 15000) || 0;
  }
  // Interactive mode with the model: reported
  await page.evaluate(() => { const C = window.hivedeskChat.chat; C.newChat(); C.power.mode = 'interactive'; C.refreshChips(); });
  const inter = await ask('Faça um gráfico de barras com as vendas: janeiro 3, fevereiro 5, março 2.');
  const modelFrame = await page.evaluate(() => !!document.querySelector('article.cx-msg.cx-a:last-of-type iframe.cx-live-frame, article.cx-msg.cx-a:last-of-type .cx-live'));
  await page.evaluate(() => { const C = window.hivedeskChat.chat; C.power.mode = null; C.refreshChips(); });
  check('live', frame?.sandbox === 'allow-scripts' && bars >= 3, { frame, bars, model: { liveBlock: modelFrame, answer: inter.content.slice(0, 160) } }, `frame ${JSON.stringify(frame)}, ${bars} bars drawn`);

  /* ---------- canvas: rewrite one selected sentence ---------- */
  const KEEP = 'A padaria abre às sete horas da manhã.';
  const PART = 'O pão de queijo é muito bom e as pessoas gostam muito dele porque ele é bom.';
  await page.evaluate(({ keep, part }) => window.hivedeskChat.chat.power.canvas.open({ text: `${keep}\n\n${part}`, title: 'Padaria' }), { keep: KEEP, part: PART });
  await page.waitForSelector('aside.cx-canvas:not([hidden]) textarea.cx-cv-text', { timeout: 10000 });
  await page.evaluate(({ keep, part }) => { const a = document.querySelector('textarea.cx-cv-text'); const s = a.value.indexOf(part); a.focus(); a.setSelectionRange(s, s + part.length); void keep; }, { keep: KEEP, part: PART });
  const shorter = await page.evaluate(async () => (await import('/js/i18n.js')).t('cx.cv.q.shorter'));
  await page.locator('aside.cx-canvas .cx-cv-quick button', { hasText: shorter }).click();
  const cv = await waitUntil(() => page.evaluate(() => { const el = document.querySelector('aside.cx-canvas'); return el.classList.contains('cx-cv-busy') ? null : { text: el.querySelector('textarea.cx-cv-text').value, note: el.querySelector('.cx-cv-note').textContent }; }), 10 * 60 * 1000, 500);
  await page.evaluate(() => window.hivedeskChat.chat.power.canvas.close?.());
  check('canvas', cv && cv.text.startsWith(KEEP) && !cv.text.includes(PART) && cv.text.length > KEEP.length + 5,
    { text: cv?.text.slice(0, 300), note: cv?.note }, `the canvas text after the rewrite: ${JSON.stringify(cv?.text?.slice(0, 200))}`);

  /* ---------- deep research over an attached file ---------- */
  const steps = collect(ctx.client, (type, d) => (type === 'research.step' ? d.phase : null));
  await page.evaluate(() => { const C = window.hivedeskChat.chat; C.newChat(); C.power.researchWeb = false; });
  const rs = await page.evaluate(async (file) => {
    const C = window.hivedeskChat.chat;
    const out = await C.power.research('Qual foi o pão mais vendido e qual é o código do relatório?', [file]);
    const m = C.current.messages.at(-1);
    return { ok: !!out, text: m?.content || '', steps: m?.research?.steps || [], shown: !!document.querySelector('article.cx-msg.cx-a details.cx-rs-steps') };
  }, RS_FILE);
  steps.off();
  const phases = [...new Set(steps.list)];
  check('research', /RS-7731/.test(rs.text) && rs.text.includes(RS_FILE.name) && ['plan', 'search', 'write', 'done'].every((p) => phases.includes(p)) && rs.shown,
    { phases, steps: rs.steps.length, report: rs.text.slice(0, 400) }, `phases ${phases.join(',')}, report has the code ${/RS-7731/.test(rs.text)}, cites the file ${rs.text.includes(RS_FILE.name)}`);

  /* ---------- a reminder typed in the chat ---------- */
  const fired = collect(ctx.client, (type, d) => (type === 'reminder.fired' ? d : null));
  await page.evaluate(() => window.hivedeskChat.chat.newChat());
  const remSet = await ask('Me lembre em 20 segundos de beber água');
  const listed = (await cmd('reminders.list', {})).reminders || [];
  const mine = listed.find((r) => /beber/i.test(r.title || r.text || ''));
  const got = await waitUntil(() => fired.list.find((d) => d.id === mine?.id), 120000, 500);
  fired.off();
  const landed = got ? await waitUntil(() => page.evaluate((id) => window.hivedeskChat.chat.current?.messages.some((m) => m.reminder?.id === id && m.reminder.at && m.role === 'assistant' && /beber/i.test(m.content)), got.id), 15000) : false;
  if (mine) await cmd('reminders.remove', { id: mine.id }).catch(() => {});
  check('reminder', !!mine && !!got && !!landed, { said: remSet.content.slice(0, 160), reminder: mine ? { id: mine.id, title: mine.title, when: mine.when } : null, fired: got ? { at: got.at, title: got.title } : null, inChat: !!landed },
    `scheduled ${!!mine}, fired ${!!got}, message in the chat ${!!landed}`);

  /* ---------- quick ask: the shortcut and the selection bar ---------- */
  await page.locator('textarea.cx-input').click();
  await page.keyboard.press('Control+Alt+Space');
  const qaOpen = await waitUntil(() => page.evaluate(() => !document.querySelector('.cx-qa').hidden), 5000);
  await page.locator('.cx-qa textarea.cx-qa-in').fill('Quanto é 7 vezes 6? Responda só o número.');
  await page.keyboard.press('Enter');
  const qa = await waitUntil(() => page.evaluate(() => { const b = document.querySelector('.cx-qa'); const go = b.querySelector('.cx-qa-foot button'); return go && !go.hidden ? b.querySelector('.cx-qa-out').innerText : null; }), 10 * 60 * 1000, 500);
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.hivedeskChat.chat.power.quick.close());
  await page.evaluate(async () => { const C = window.hivedeskChat.chat; C.newChat(); await C.addAssistant({ content: 'A fotossíntese transforma luz em energia química nas plantas.' }); });
  const body = page.locator('article.cx-msg.cx-a .cx-body').last();
  const bb = await body.boundingBox();
  await page.mouse.move(bb.x + 4, bb.y + bb.height / 2);
  await page.mouse.down();
  await page.mouse.move(bb.x + Math.min(bb.width - 4, 300), bb.y + bb.height / 2, { steps: 5 });
  await page.mouse.up();
  const barShown = await waitUntil(() => page.evaluate(() => !document.querySelector('.cx-qa-bar').hidden), 5000);
  let explained = null;
  if (barShown) {
    await page.locator('.cx-qa-bar button[data-qa="explain"]').click();
    explained = await waitUntil(() => page.evaluate(() => { const b = document.querySelector('.cx-qa'); const go = b.querySelector('.cx-qa-foot button'); return !b.hidden && go && !go.hidden ? b.querySelector('.cx-qa-out').innerText : null; }), 10 * 60 * 1000, 500);
    await page.evaluate(() => window.hivedeskChat.chat.power.quick.close());
  }
  check('quickAsk', qaOpen && /42/.test(qa || '') && barShown && !!explained?.trim(), { opened: !!qaOpen, answer: (qa || '').slice(0, 80), selectionBar: !!barShown, explained: (explained || '').slice(0, 160) },
    `opened ${!!qaOpen}, answer "${(qa || '').slice(0, 40)}", selection bar ${!!barShown}, explained ${!!explained}`);

  /* ---------- read aloud and voice notes, with the local speech ---------- */
  let sp = null;
  try { sp = await ensureSpeech(ctx); } catch (err) { sp = { error: err.message }; }
  if (sp?.skip || sp?.error) {
    const reason = sp.skip || sp.error;
    detail.readAloud = `not checked: ${reason}`;
    detail.voiceNote = `not checked: ${reason}`;
    if (sp.error) bad.push(`local speech: ${sp.error}`);
  } else {
    await page.evaluate(() => localStorage.setItem('hivedesk.voice', JSON.stringify({ tts: 'piper', rate: 1 })));
    const read = page.locator('article.cx-msg.cx-a').last().locator('button.cx-read');
    await read.click();
    const seen = new Set();
    await waitUntil(async () => {
      const w = await page.evaluate(() => { const on = document.querySelector('article.cx-msg.cx-a:last-of-type .cx-w.on') || [...document.querySelectorAll('.cx-w.on')].pop(); return on ? [...on.parentElement.closest('.cx-body').querySelectorAll('.cx-w')].indexOf(on) : -1; });
      if (w >= 0) seen.add(w);
      return seen.size >= 3;
    }, 120000, 100);
    await page.evaluate(async () => (await import('/chat/readaloud.js')).stopReading());
    check('readAloud', seen.size >= 3, { wordsHighlighted: seen.size }, `${seen.size} different words highlighted`);

    const wav = await speak(ctx, 'Quanto é dois mais dois?', sp.voiceId);
    fs.writeFileSync(path.join(dir, 'voice-note.wav'), wav);
    await page.evaluate(() => window.hivedeskChat.chat.newChat());
    const vnBefore = (await state()).lastId;
    const heard = await page.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      return window.hivedeskChat.chat.power.voiceNote(new Blob([bytes], { type: 'audio/wav' }));
    }, Buffer.from(wav).toString('base64'));
    const vn = heard ? await settle(vnBefore) : null;
    const marked = await page.evaluate(() => { const ms = window.hivedeskChat.chat.current?.messages || []; return { voice: !!ms.find((m) => m.role === 'user')?.voice, tag: !!document.querySelector('article.cx-msg.cx-u .cx-vn-tag') }; });
    check('voiceNote', /dois|\b2\b/.test(fold(heard)) && marked.voice && marked.tag && vn && !vn.error && /4|quatro/i.test(vn.content),
      { heard, ...marked, answer: vn?.content.slice(0, 160) }, `heard "${heard}", voice mark ${marked.voice}/${marked.tag}, answer "${vn?.content?.slice(0, 80)}"`);
  }

  await page.evaluate(() => window.hivedeskChat.chat.newChat());
  // The voice checks may leave the voice panel open over the chat box: the next stages type there.
  detail.voicePanelLeftOpen = await closeVoicePanel(page);
  if (bad.length) fail(bad.join(' | '), detail);
  return { ok: true, detail };
}
