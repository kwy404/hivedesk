// Smoke stage "kits": knowledge kits for every field (src/kits, ui/kits) in the PACKAGED app.
//   Engine: kits.list has the bundled fields (Medicina among them), kits.get gives Medicina's calculators, the BMI
//   calculator computes a known value (70 kg, 175 cm -> 22.9 kg/m2, "normal"), a bad input is refused with the
//   field named, and kits.prompt gives the text the kit adds to the chat.
//   Page (the app in Chrome): the Areas panel opens on Medicina, the BMI form is filled and computed in the real
//   page (22,9 shown in Portuguese), "Use this mode" switches the chat to the kit (the chip shows Medicina), and
//   a question typed in the chat box is answered with the kit in the model's instructions, read back from the
//   engine's own record of that turn (turn.prompt).
//   Without a browser the chat turn is sent through assist.send with the kit, and the page part is reported as
//   not checked with the reason.
import { tools, openPage, closeVoicePanel } from '../lib/stage.mjs';

const KIT = 'medicina';
const MARK = 'Modo de área';

/** The system message of the newest chat turn (the engine keeps the last 40 prompts). */
async function lastChatSystem(cmd) {
  const turns = (await cmd('turn.recent', {})).turns || [];
  // The answer turn: the title, the brief and the check are side turns of the same chat with their own prompt.
  const t = turns.find((x) => x.workerId === 'assistant' && (!x.purpose || x.purpose === 'answer'));
  if (!t) return null;
  const rec = await cmd('turn.prompt', { turnId: t.turnId });
  return (rec.messages || []).filter((m) => m.role === 'system').map((m) => m.content).join('\n');
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const detail = {};

  /* ---------- engine ---------- */
  const list = await cmd('kits.list', {});
  const kits = list.kits || [];
  detail.list = { kits: kits.length, categories: (list.categories || []).length, hasModel: list.hasModel };
  if (kits.length < 20) fail(`kits.list has ${kits.length} kits`, detail.list);
  if (!kits.some((k) => k.id === KIT)) fail('kits.list has no Medicina kit', kits.map((k) => k.id));
  const got = await cmd('kits.get', { id: KIT });
  const toolIds = (got.tools || []).map((t) => t.id);
  detail.tools = toolIds;
  if (!toolIds.includes('bmi')) fail('the Medicina kit has no BMI calculator', toolIds);
  const bmi = await cmd('kits.tool', { tool: 'bmi', input: { weight: '70', height: '175' } });
  detail.bmi = bmi;
  if (bmi.values?.[0]?.value !== 22.9 || bmi.category !== 'normal') fail(`BMI of 70 kg and 175 cm came out ${bmi.values?.[0]?.value} (${bmi.category}), expected 22.9 (normal)`, bmi);
  let refused = null;
  try { await cmd('kits.tool', { tool: 'bmi', input: { weight: '70', height: '0' } }); } catch (err) { refused = { code: err.code, message: err.message }; }
  detail.badInput = refused;
  if (refused?.code !== 'bad_input') fail('a height of 0 was not refused as a bad input', refused);
  const prompt = await cmd('kits.prompt', { id: KIT });
  if (!String(prompt.system || '').includes(MARK)) fail('kits.prompt gives no instructions for the chat', prompt);

  /* ---------- page ---------- */
  const { page, why } = await openPage(ctx);
  if (!page) {
    const r = await cmd('assist.send', { reqId: `smoke-kit-${Date.now()}`, messages: [{ role: 'user', content: 'Como se calcula o IMC?' }], lang: 'pt-BR', kit: KIT }, 15 * 60 * 1000);
    const sys = await lastChatSystem(cmd);
    detail.chat = { via: 'assist.send', answer: String(r.text || '').slice(0, 200), kitInPrompt: !!sys?.includes(MARK) };
    if (!String(r.text || '').trim()) fail('the chat in the Medicina kit gave no answer', detail.chat);
    if (!detail.chat.kitInPrompt) fail('the chat turn did not carry the kit instructions', detail.chat);
    detail.page = `not checked: ${why}`;
    ctx.log(`BMI 22.9 normal, kit in the chat prompt; page not checked (${why})`);
    return { ok: true, detail };
  }
  await page.evaluate(async () => {
    window.hivedeskChat?.setMode?.('chat');
    const i18n = await import('/js/i18n.js');
    if (i18n.locale() !== 'pt-BR') await i18n.setLocale('pt-BR');
    window.hivedeskKits?.use?.(null);
    window.hivedeskChat?.chat?.newChat?.();
  });
  const opened = await page.evaluate((id) => { if (!window.hivedeskKits?.open) return false; window.hivedeskKits.open({ id }); return true; }, KIT);
  if (!opened) fail('window.hivedeskKits is not on the page (the kits panel is not installed)');
  await page.waitForSelector('#kt-bmi-weight', { state: 'visible', timeout: 30000 });
  await page.fill('#kt-bmi-weight', '70');
  await page.fill('#kt-bmi-height', '175');
  const form = page.locator('form.kt-tool', { has: page.locator('#kt-bmi-weight') });
  await form.locator('button[type=submit]').click();
  await form.locator('.kt-out dd').first().waitFor({ state: 'visible', timeout: 20000 });
  const shown = await form.locator('.kt-out').innerText();
  detail.pageBmi = shown.replace(/\s+/g, ' ').slice(0, 200);
  if (!/22,9/.test(shown)) fail(`the BMI form in the page shows "${detail.pageBmi}", expected 22,9`, detail);
  if (!/Peso normal/i.test(shown)) fail('the BMI form does not show the category in Portuguese', detail);
  // "Use this mode": the chat switches to the kit
  const useLabel = await page.evaluate(async () => (await import('/js/i18n.js')).t('kits.use'));
  await page.getByRole('button', { name: useLabel }).first().click();
  await page.waitForFunction((id) => window.hivedeskKits?.current?.()?.id === id, KIT, { timeout: 10000 });
  const chip = await page.locator('.cx-chip .cx-chip-n').first().innerText({ timeout: 10000 }).catch(() => '');
  detail.chip = chip;
  if (!/medicina/i.test(chip)) fail(`the chat shows no Medicina chip after "Use this mode" (chip: "${chip}")`, detail);
  // a question in the chat box, answered in the kit
  const before = await page.locator('article.cx-msg.cx-a').count();
  const box = page.locator('textarea.cx-input');
  await closeVoicePanel(page);
  await box.click();
  await box.fill('Como se calcula o IMC? Responda em duas frases.');
  await page.keyboard.press('Enter');
  const answered = await page.waitForFunction((n) => {
    const arts = document.querySelectorAll('article.cx-msg.cx-a');
    const a = arts[arts.length - 1];
    return arts.length > n && !a.querySelector('.cx-typing') && !document.querySelector('.cx-send.busy');
  }, before, { timeout: 15 * 60 * 1000, polling: 250 }).then(() => true).catch(() => false);
  const ans = await page.evaluate(() => { const a = [...document.querySelectorAll('article.cx-msg.cx-a')].pop(); return { text: a?.querySelector('.cx-body')?.innerText || '', error: a?.classList.contains('cx-err') ? a.innerText.slice(0, 200) : null }; });
  const sys = await lastChatSystem(cmd);
  detail.chat = { via: 'chat box', answered, answer: ans.text.slice(0, 200), error: ans.error, kitInPrompt: !!sys?.includes(MARK) };
  await page.evaluate(() => window.hivedeskKits?.use?.(null));
  if (!answered || ans.error || !ans.text.trim()) fail(`the chat in the Medicina kit gave no answer: ${ans.error || ''}`, detail.chat);
  if (!detail.chat.kitInPrompt) fail('the chat turn sent from the page did not carry the kit instructions', detail.chat);
  ctx.log(`BMI 22.9 normal (engine) and 22,9 Peso normal (page), chat switched to Medicina (chip "${chip}"), answer with the kit in the prompt`);
  return { ok: true, detail };
}
