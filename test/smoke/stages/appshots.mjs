// Smoke stage "appshots": screenshots of the PACKAGED app for the site (docs/media/app/), not a check.
// Desktop at 1440 x 900, dark, device scale 2: the chat with a real answer from the tiny model and the
// assistant glow on, Chirp, Favo, the video studio, the music studio, the image editor, routines and markets.
// Phone size at 412 x 915, dark, device scale 2.625 (1080 x 2400 pixels): the chat, voice with the ribbon
// orb, and Chirp. Before each shot the stage waits for skeletons to go and records any visible "null",
// "undefined", "NaN" or "[object Object]" in report detail, so a dirty shot is easy to spot.
// Files: <out>/<name>.png. Run with the workflow .github/workflows/app-shots.yml.
import path from 'node:path';
import { tools, openPage } from '../lib/stage.mjs';
import { appAddress, viewContext, openView } from '../lib/ui.mjs';

const DIRTY = /\b(null|undefined|NaN)\b|\[object Object\]/;
const QUESTION = 'Give me three quick tips to study for an exam this week.';

export default async function appshots(ctx) {
  const { fail, cmd, sleep } = tools(ctx);
  const { page: chat, why } = await openPage(ctx);
  if (!chat) fail(why);
  const at = await appAddress(chat);
  const detail = { shots: [], dirty: {}, skipped: {} };

  // a small living world first, so Chirp and Favo show real posts and money
  try {
    await cmd('chirp.settings', { light: false, speed: 5 }).catch(() => {});
    for (let i = 0; i < 3; i++) await cmd('chirp.skip', { minutes: 60 }, 300000).catch((e) => ctx.log(`skip: ${e.message}`));
    await cmd('chirp.post', { text: 'First day trying Chirp. Who here is up early?' }).catch(() => {});
    await cmd('chirp.skip', { minutes: 30 }, 300000).catch(() => {});
  } catch (err) { detail.skipped.world = String(err.message || err).slice(0, 200); }

  const settle = async (page) => {
    await page.waitForFunction(() => !document.querySelector('.skel, .skeleton, [aria-busy=true]'), null, { timeout: 20000 }).catch(() => {});
    await sleep(1200);
  };
  const shot = async (page, name) => {
    await settle(page);
    const text = await page.evaluate(() => document.body.innerText).catch(() => '');
    const m = text.match(DIRTY);
    if (m) detail.dirty[name] = text.slice(Math.max(0, m.index - 60), m.index + 60);
    await page.screenshot({ path: path.join(ctx.out, `${name}.png`) });
    detail.shots.push(name);
    ctx.log(`shot ${name}${m ? ' (has a dirty word)' : ''}`);
  };
  const open = async (page, name, fn, arg) => {
    try {
      await openView(page, at, 'chat', null);
      await accept(page);
      // the area modules load after boot: wait for the opener, then open; no Escape afterwards, since the
      // area itself is a dialog and closeDialogs would shut it
      await page.waitForFunction(fn, arg, { timeout: 20000, polling: 500 }).catch(() => {});
      await sleep(2500);
      await shot(page, name);
    } catch (err) { detail.skipped[name] = String(err.message || err).split('\n')[0].slice(0, 200); }
  };
  // the terms banner is accepted once, so it is not in the shots
  const accept = async (page) => {
    await page.getByRole('button', { name: /^I accept$/ }).first().click({ timeout: 3000 }).catch(() => {});
  };
  const ask = async (page, name) => {
    try {
      await openView(page, at, 'chat', null);
      await accept(page);
      const input = page.locator('textarea.cx-input:visible').first();
      await input.click();
      await input.fill(QUESTION);
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => {
        const a = [...document.querySelectorAll('article.cx-msg.cx-a')].pop();
        return a && !a.querySelector('.cx-typing') && !document.querySelector('.cx-send.busy') && a.textContent.trim().length > 40;
      }, null, { timeout: 240000, polling: 300 });
      await page.evaluate(async () => { (await import('/js/siri.js')).assist('appshots', 'speaking'); });
      await sleep(1500);
      await shot(page, name);
      await page.evaluate(async () => { (await import('/js/siri.js')).assist('appshots', ''); }).catch(() => {});
    } catch (err) { detail.skipped[name] = String(err.message || err).split('\n')[0].slice(0, 200); }
  };

  // desktop
  const desk = await viewContext(chat, { width: 1440, height: 900, scale: 2, colorScheme: 'dark', theme: 'mel', lang: 'en' });
  try {
    const page = await desk.newPage();
    await ask(page, 'desktop-chat');
    await open(page, 'desktop-chirp', () => (globalThis.hivedeskChirp?.open ? (globalThis.hivedeskChirp.open(), true) : false));
    await open(page, 'desktop-favo', () => (globalThis.hivedeskFavo?.open ? (globalThis.hivedeskFavo.open(), true) : false));
    await open(page, 'desktop-video', () => (window.hivedeskVideoStudio?.open ? (window.hivedeskVideoStudio.open(), true) : false));
    await open(page, 'desktop-music', () => (globalThis.hivedeskMusic?.open ? (globalThis.hivedeskMusic.open(), true) : false));
    await open(page, 'desktop-image', () => (window.hivedeskImagine?.openEditor ? (window.hivedeskImagine.openEditor({}), true) : false));
    await open(page, 'desktop-routines', () => (globalThis.hivedeskRoutines?.open ? (globalThis.hivedeskRoutines.open(), true) : false));
    await open(page, 'desktop-markets', () => (globalThis.hivedeskMarkets?.open ? (globalThis.hivedeskMarkets.open(), true) : false));
  } finally { await desk.close().catch(() => {}); }

  // phone size
  const phone = await viewContext(chat, { width: 412, height: 915, scale: 2.625, colorScheme: 'dark', theme: 'mel', lang: 'en' });
  try {
    const page = await phone.newPage();
    await ask(page, 'phone-chat');
    await open(page, 'phone-voice', () => (window.hivedeskTalk?.open ? (window.hivedeskTalk.open(), true) : false));
    await open(page, 'phone-chirp', () => (globalThis.hivedeskChirp?.open ? (globalThis.hivedeskChirp.open(), true) : false));
  } finally { await phone.close().catch(() => {}); }

  const ok = detail.shots.length >= 8;
  return { ok, detail };
}
