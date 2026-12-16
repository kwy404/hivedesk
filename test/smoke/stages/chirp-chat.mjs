// Smoke stage "chirp-chat": Chirp's Mensagens and Grupos work through the UI of the PACKAGED app, on a desktop
// size (1280 x 800) and a phone size (390 x 844), as a person uses them:
//   open        the Chirp window opens on Mensagens with its list (no error card, no "undefined" or "null")
//   dm          a chat with a character opens from New message, a typed message is sent with Enter: its bubble
//               shows on the right at once, the input is empty again, and the character answers in the chat
//               (a bubble from them), all inside the time budget
//   group       Grupos opens, a group made through the engine opens in the list, a typed message shows its bubble
// Shots: <out>/chirp-chat-<size>-<step>.png. The world runs with the tiny chat model when one is loaded and with
// written lines otherwise, so the answer always comes.
import { tools, openPage } from '../lib/stage.mjs';
import { appAddress, viewContext, openView } from '../lib/ui.mjs';
import { prepare, rest } from '../lib/chirp.mjs';

const DIRTY = /\b(undefined|null|NaN)\b|\[object Object\]/;
const SIZES = [{ name: 'desktop', width: 1280, height: 800, scale: 1 }, { name: 'phone', width: 390, height: 844, scale: 2 }];

export default async function chirpChat(ctx) {
  const { fail, cmd, sleep } = tools(ctx);
  const { page: chat, why } = await openPage(ctx);
  if (!chat) fail(why);
  const at = await appAddress(chat);
  const detail = { sizes: {} };
  const problems = [];
  const st = await prepare(cmd, { running: true, speed: 1, light: true, brain: 'auto' });
  const cast = st.cast.filter((c) => c.id !== 'me');
  try {
    for (const size of SIZES) {
      const d = (detail.sizes[size.name] = {});
      const context = await viewContext(chat, { width: size.width, height: size.height, scale: size.scale, colorScheme: 'dark', lang: 'en' });
      try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 200)));
        const snap = (step) => page.screenshot({ path: `${ctx.out}/chirp-chat-${size.name}-${step}.png` }).catch(() => {});
        await openView(page, at, 'chat', null);
        await page.getByRole('button', { name: /^I accept$/ }).first().click({ timeout: 3000 }).catch(() => {});

        /* ---------- open Mensagens ---------- */
        await page.waitForFunction(() => !!globalThis.hivedeskChirp?.open, null, { timeout: 30000 });
        await page.evaluate(() => globalThis.hivedeskChirp.open('section:dms'));
        const list = page.locator('.cs-dms .cs-side');
        const listed = await list.waitFor({ state: 'visible', timeout: 20000 }).then(() => true, () => false);
        await sleep(1500);
        await snap('open');
        const text = await page.evaluate(() => document.querySelector('.chp')?.innerText || '');
        d.open = { listed, dirty: (text.match(DIRTY) || [])[0] || null, error: /went wrong|deu errado/i.test(text) };
        if (!listed) { problems.push(`${size.name}: Mensagens did not open`); continue; }
        if (d.open.dirty) problems.push(`${size.name}: Mensagens shows "${d.open.dirty}"`);

        /* ---------- a DM: type, send, see the bubble and an answer ---------- */
        const who = cast[SIZES.indexOf(size) % cast.length];
        await page.locator('.cs-dms .cs-side-h button').first().click();
        const row = page.locator('.cs-sheet .cs-row', { hasText: who.name }).first();
        const picked = await row.click({ timeout: 10000 }).then(() => true, () => false);
        if (!picked) {
          // the picker is the path under test, but the rest is still worth checking
          problems.push(`${size.name}: New message has no row for ${who.name}`);
          await page.keyboard.press('Escape').catch(() => {});
          await page.evaluate((id) => globalThis.hivedeskChirpSocial.openChat('dm', id), who.id).catch(() => {});
        }
        const input = page.locator('.cs-dms .cs-pane textarea.cs-input');
        const ready = await input.waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false);
        if (!ready) { problems.push(`${size.name}: the chat with ${who.name} did not open`); await snap('dm-fail'); continue; }
        const before = await page.locator('.cs-dms .cs-msgs .cs-msg:not(.mine)').count();
        const msg = `Oi ${who.name}, tudo bem? Teste ${size.name} ${Date.now().toString(36)}`;
        await input.click();
        await input.fill(msg);
        const t0 = Date.now();
        await page.keyboard.press('Enter');
        const mineShown = await page.locator('.cs-dms .cs-msg.mine', { hasText: msg }).first().waitFor({ timeout: 5000 }).then(() => Date.now() - t0, () => null);
        d.dm = { with: who.name, bubbleMs: mineShown, inputEmpty: (await input.inputValue()) === '' };
        if (mineShown == null) problems.push(`${size.name}: the sent message has no bubble`);
        if (!d.dm.inputEmpty) problems.push(`${size.name}: the input still holds the sent text`);
        const box = await page.locator('.cs-dms .cs-msg.mine .cs-bubble').last().boundingBox().catch(() => null);
        if (box && box.width > size.width) problems.push(`${size.name}: the bubble is wider than the screen`);
        await snap('dm-sent');
        // the character answers (written by the model or a written line); the clock is nudged so a routine wait passes
        const end = Date.now() + 180000;
        let answered = null;
        while (Date.now() < end && answered == null) {
          if ((await page.locator('.cs-dms .cs-msgs .cs-msg:not(.mine)').count()) > before) answered = Date.now() - t0;
          else { await cmd('chirp.skip', { minutes: 5 }, 120000).catch(() => {}); await sleep(2000); }
        }
        d.dm.answerMs = answered;
        if (answered == null) problems.push(`${size.name}: ${who.name} did not answer in the chat within 3 minutes`);
        await snap('dm-answer');

        /* ---------- a group: open, type, send, see the bubble ---------- */
        const g = await cmd('chirp.group.create', { name: `Smoke ${size.name}`, members: cast.slice(0, 3).map((c) => c.id) });
        await page.evaluate((id) => globalThis.hivedeskChirpSocial.openChat('group', id), g.id);
        const gin = page.locator('.cs-pane textarea').first();
        const gReady = await gin.waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false);
        if (!gReady) { problems.push(`${size.name}: the group did not open`); await snap('group-fail'); continue; }
        const gmsg = `Bora marcar? ${Date.now().toString(36)}`;
        await gin.fill(gmsg);
        await page.keyboard.press('Enter');
        const gShown = await page.locator('.cs-pane .cs-msg', { hasText: gmsg }).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
        d.group = { id: g.id, bubble: gShown };
        if (!gShown) problems.push(`${size.name}: the group message has no bubble`);
        await snap('group');
        d.errors = errors.slice(0, 5);
        if (errors.length) problems.push(`${size.name}: page errors: ${errors[0]}`);
      } finally { await context.close().catch(() => {}); }
    }
  } finally { await rest(cmd); }
  detail.problems = problems;
  if (problems.length) fail(problems.join('; '), detail);
  return { ok: true, detail };
}
