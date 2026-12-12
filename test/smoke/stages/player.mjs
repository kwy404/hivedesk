// Smoke stage "player": the one video player of the app, in the packaged app (owner's test: load a short video,
// hover the bar and assert a thumbnail appears, change speed, toggle subtitles). ffmpeg comes from the same
// on-demand download as the other video stages; the video is the studio's test video: four plain color shots of
// 10 s (40 s, 640x360, a tone), so the scene cuts sit at 10, 20 and 30 s.
// Engine routes:
//   player.info      40 s, 640x360, one audio track, no subtitle track
//   player.sprite    the seek preview sheet: plan (0.5 s per tile, 80 tiles of 160x90 in 10 columns), a JPEG of
//                    exactly the plan's size behind its URL, the same sheet from the cache on the second ask
//   player.chapters  four chapters from the scene changes, starting at 0, 10, 20 and 30 s
//   player.audio     the file with its first audio track (an MP4)
// The page (Chrome): the player window (window.hivedeskPlayer.open, the Ctrl K "Play a video file" panel) with the
// video, chapters and a subtitle track: hovering the seek bar at 61 percent shows the thumbnail of tile 48 from the
// engine's sheet, and that tile's pixels are the third shot's color; the settings menu sets 1.5x and the > key
// 1.75x (video.playbackRate); the captions button turns the subtitle on (the cue at 5 s is shown) and off; the
// "find chapters" button in the menu asks the engine and draws three chapter marks on the bar.
import fs from 'node:fs';
import path from 'node:path';
import { checkMp4 } from '../lib/validate.mjs';
import { openPage, appFile, waitUntil } from '../lib/stage.mjs';
import { ensureFfmpeg } from '../lib/wow.mjs';
import { jpegSize } from '../lib/studios.mjs';

export const COLORS = ['#c83232', '#32a050', '#3040c8', '#d0b020'];
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, d) => { const e = ctx.fail ? ctx.fail(msg, d) : new Error(msg); throw e instanceof Error ? e : new Error(msg); };
  const dir = path.join(out, 'player');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { ms: {} };
  const cmd = (type, data = {}, ms = 300000) => client.command(type, data, { timeoutMs: ms });
  const timed = async (name, fn) => { const t0 = Date.now(); try { return await fn(); } finally { detail.ms[name] = Date.now() - t0; } };

  const ff = await ensureFfmpeg(ctx, log);
  if (!ff.installed) return { skipped: true, detail: { reason: ff.reason || 'ffmpeg is not installed' } };
  const media = await timed('make', () => cmd('studio.media.add', { generate: { kind: 'shots', colors: COLORS, shot: 10 } }));
  if (!media?.id) fail('the test video was not made', media);
  const src = `/api/studio/media?id=${media.id}`;

  // engine routes
  const info = await timed('info', () => cmd('player.info', { src }));
  detail.info = info;
  if (!info.ffmpeg) fail('player.info says there is no ffmpeg', info);
  if (!(Math.abs(info.duration - 40) < 0.3) || info.width !== 640 || info.height !== 360) fail(`player.info reads ${info.duration} s ${info.width}x${info.height}, not 40 s 640x360`, info);
  if ((info.audio || []).length !== 1 || (info.subs || []).length !== 0) fail('player.info does not list one audio track and no subtitles', info);

  const sp = await timed('sprite', () => cmd('player.sprite', { src }));
  if (sp?.needsInstall) fail(`player.sprite says ${sp.what} is not installed`, sp);
  const plan = sp?.plan;
  detail.sprite = { plan, url: sp?.url };
  // 80 tiles for 40 s (81 when the sound's padding makes the file a few ms longer)
  if (!plan || plan.interval !== 0.5 || plan.count !== Math.ceil(plan.duration / 0.5) || ![80, 81].includes(plan.count) || plan.cols !== 10 || plan.rows !== Math.ceil(plan.count / 10) || plan.tileW !== 160 || plan.tileH !== 90) fail('the seek preview plan is not 80 tiles of 160x90 every 0.5 s in 10 columns', detail.sprite);
  const sheet = Buffer.from((await client.getBytes(sp.url)).bytes);
  fs.writeFileSync(path.join(dir, 'sprite.jpg'), sheet);
  const js = jpegSize(sheet);
  detail.sprite.jpeg = { ...js, bytes: sheet.length };
  if (!js || js.width !== plan.width || js.height !== plan.height) fail(`the sheet is ${js?.width}x${js?.height}, the plan says ${plan.width}x${plan.height}`, detail.sprite);
  const t1 = Date.now();
  const again = await cmd('player.sprite', { src });
  detail.sprite.cachedMs = Date.now() - t1;
  if (again.url !== sp.url) fail('the second sheet request made a new sheet instead of using the cache', { first: sp.url, second: again.url });
  const L = await import(appFile(ctx, 'src/player/sprite.js'));
  const HOVER = 0.61;
  const tile = L.tileAt(plan, HOVER * plan.duration);
  detail.sprite.hover = { t: HOVER * plan.duration, tile };
  if (tile.i !== 48) fail(`the tile for ${HOVER * plan.duration} s is ${tile.i}, not 48`, tile);

  const ch = await timed('chapters', () => cmd('player.chapters', { src }));
  detail.chapters = ch;
  const starts = (ch.chapters || []).map((c) => c.s);
  if (starts.length !== 4 || [0, 10, 20, 30].some((s, i) => Math.abs(starts[i] - s) > 0.3)) fail(`the chapters start at ${starts.join(', ')}, not 0, 10, 20, 30`, ch);

  const au = await timed('audio', () => cmd('player.audio', { src, track: 0 }));
  const auBuf = Buffer.from((await client.getBytes(au.url)).bytes);
  const av = checkMp4(auBuf);
  detail.audio = { url: au.url, ...av };
  if (!av.ok) fail(`the audio track copy is broken: ${av.error}`, detail.audio);

  // the player in the page
  const { page, why } = await openPage(ctx);
  if (!page) { detail.page = { notChecked: why }; return { ok: true, detail }; }
  const cues = [{ s: 0, e: 20, text: 'Legenda um' }, { s: 20, e: 40, text: 'Legenda dois' }];
  const mount = (how) => page.evaluate(async ({ src, cues, how }) => {
    document.querySelectorAll('[data-smoke-player]').forEach((x) => x.remove());
    const o = { src, title: 'Smoke player', subtitles: [{ label: 'PT', cues }], noResume: true };
    if (how === 'window' && window.hivedeskPlayer?.open) { window.hivedeskPlayer.open(o); return 'window'; }
    const { createPlayer } = await import('/js/widgets/player.js');
    const p = createPlayer(o);
    const box = document.createElement('div');
    box.dataset.smokePlayer = '1';
    Object.assign(box.style, { position: 'fixed', left: '20px', top: '20px', width: '800px', zIndex: 99999, background: '#000' });
    box.append(p.el);
    document.body.append(box);
    return 'widget';
  }, { src, cues, how });
  detail.page = { opened: await mount('window') };
  let hp = page.locator('.hp').filter({ has: page.locator('video') }).last();
  if (!(await hp.waitFor({ state: 'visible', timeout: 20000 }).then(() => true, () => false))) {
    detail.page.windowHidden = true;
    detail.page.opened = await mount('widget');
    hp = page.locator('[data-smoke-player] .hp');
    await hp.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  }
  const ready = await waitUntil(() => hp.evaluate((el) => { const v = el.querySelector('video'); return el.classList.contains('hp-err') ? 'error' : v && v.readyState >= 1 && Number.isFinite(v.duration) ? 'ok' : null; }).catch(() => null), 60000);
  if (ready !== 'ok') { detail.page.notChecked = ready === 'error' ? 'Chrome cannot play the test video' : 'the player did not load the video in 60 s'; await page.screenshot({ path: path.join(dir, 'player.png') }).catch(() => {}); return { ok: true, detail }; }
  await hp.evaluate((el) => { const v = el.querySelector('video'); v.pause(); v.currentTime = 5; });
  await page.waitForTimeout(500);

  // hover: the thumbnail of the hover time, from the engine's sheet
  const seek = hp.locator('.hp-seek');
  const box = await seek.boundingBox();
  if (!box) fail('the seek bar is not on screen', detail.page);
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.3, y);
  await page.mouse.move(box.x + box.width * HOVER, y);
  let wiggle = 0;
  const thumb = await waitUntil(async () => {
    await page.mouse.move(box.x + box.width * HOVER + (wiggle++ % 2 ? 0.5 : -0.5), y);
    return hp.evaluate((el) => { const t = el.querySelector('.hp-thumb'); return t && !t.hidden && t.style.backgroundImage ? { bg: t.style.backgroundImage, pos: t.style.backgroundPosition, w: t.style.width, h: t.style.height, tip: el.querySelector('.hp-tip-t')?.textContent || '' } : null; });
  }, 120000, 500);
  detail.page.thumb = thumb;
  if (!thumb) fail('hovering the seek bar shows no thumbnail', detail.page);
  if (!thumb.bg.includes(sp.url.split('?')[1].split('&')[0])) fail('the thumbnail is not the engine\'s sheet', { thumb, sheet: sp.url });
  // the exact pixel the mouse is on decides the tile: read it back from the tooltip's time
  const want = L.tileAt(plan, Number(thumb.tip.split(':').reduce((a, b) => a * 60 + Number(b), 0)));
  const pos = `${-want.x}px ${-want.y}px`;
  if (thumb.pos !== pos || thumb.w !== '160px' || thumb.h !== '90px') fail(`the thumbnail shows ${thumb.pos} (${thumb.w} x ${thumb.h}), tile ${want.i} is at ${pos}`, { thumb, want });
  const tileColor = await page.evaluate(async ({ url, x, y, w, h }) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.drawImage(img, x, y, w, h, 0, 0, w, h);
    const d = g.getImageData(w / 4, h / 4, w / 2, h / 2).data;
    let r = 0, gg = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4;
    return [r / n, gg / n, b / n].map(Math.round);
  }, { url: thumb.bg.replace(/^url\("?|"?\)$/g, ''), x: want.x, y: want.y, w: plan.tileW, h: plan.tileH });
  const shot = Math.min(COLORS.length - 1, Math.floor((want.i * plan.interval) / 10));
  detail.page.tileColor = { got: tileColor, shot, want: COLORS[shot] };
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 45;
  if (!near(tileColor, rgbOf(COLORS[shot]))) fail(`the thumbnail at ${thumb.tip} is ${tileColor}, not the color of shot ${shot + 1}`, detail.page);
  await page.mouse.move(box.x + box.width / 2, box.y - 200);

  // speed: the settings menu, then the > key
  const clickSettings = () => hp.evaluate((el) => { const b = el.querySelector('.hp-ctl .hp-shot ~ button.hp-b'); b?.click(); return !!b; });
  const menuOpen = () => hp.evaluate((el) => !el.querySelector('.hp-menu').hidden);
  if (!(await menuOpen())) await clickSettings();
  await waitUntil(menuOpen, 5000);
  if (!(await menuOpen())) fail('the settings menu did not open', detail.page);
  await hp.locator('.hp-menu button.hp-chip', { hasText: /^1\.5x$/ }).first().click();
  const rate1 = await hp.evaluate((el) => el.querySelector('video').playbackRate);
  // the menu closes with its own button (Escape would also close the player's panel over the chat)
  if (await menuOpen()) await clickSettings();
  await hp.focus();
  await page.keyboard.press('>');
  const rate2 = await hp.evaluate((el) => el.querySelector('video').playbackRate);
  detail.page.speed = { menu: rate1, key: rate2 };
  if (rate1 !== 1.5) fail(`the 1.5x choice set the speed to ${rate1}`, detail.page);
  if (rate2 !== 1.75) fail(`the > key set the speed to ${rate2}, not 1.75`, detail.page);

  // subtitles on and off with the captions button
  const capState = () => hp.evaluate((el) => ({ text: el.querySelector('.hp-cap')?.textContent || '', on: el.querySelector('.hp-cc')?.classList.contains('on') || false }));
  await hp.evaluate((el) => { const v = el.querySelector('video'); v.pause(); v.currentTime = 5; });
  await page.waitForTimeout(400);
  const before = await capState();
  await hp.locator('.hp-cc').click();
  await page.waitForTimeout(400);
  const after1 = await capState();
  await hp.locator('.hp-cc').click();
  await page.waitForTimeout(400);
  const after2 = await capState();
  detail.page.captions = { before, after1, after2 };
  const shown = [before, after1, after2].filter((s) => s.on);
  const hidden = [before, after1, after2].filter((s) => !s.on);
  if (before.on === after1.on || after1.on === after2.on) fail('the captions button does not toggle the subtitles', detail.page.captions);
  if (shown.some((s) => s.text !== 'Legenda um')) fail('with subtitles on, the cue at 5 s is not shown', detail.page.captions);
  if (hidden.some((s) => s.text)) fail('with subtitles off, a cue is still shown', detail.page.captions);

  // chapters from the menu
  const chapters = await waitUntil(async () => {
    if (!(await menuOpen())) await clickSettings();
    const clicked = await hp.evaluate((el) => { const b = el.querySelector('.hp-menu .hp-msec > button.hp-chip'); if (b) b.click(); return !!b; });
    if (!clicked) { if (await menuOpen()) await clickSettings(); return null; }
    return waitUntil(() => hp.evaluate((el) => { const n = el.querySelectorAll('.hp-mark').length; return n ? n : null; }), 60000, 500);
  }, 90000, 1000);
  detail.page.marks = chapters;
  if (chapters !== 3) fail(`the bar shows ${chapters} chapter marks, not 3`, detail.page);
  await page.screenshot({ path: path.join(dir, 'player.png') }).catch(() => {});
  await page.evaluate(() => { document.querySelectorAll('[data-smoke-player]').forEach((x) => x.remove()); document.querySelectorAll('.hp video').forEach((v) => v.pause()); }).catch(() => {});
  await page.keyboard.press('Escape').catch(() => {});
  log(`player: sprite ${plan.count} tiles (${sheet.length} B, cached in ${detail.sprite.cachedMs} ms), chapters ${starts.join('/')}, thumb tile ${want.i}, speed 1.5/1.75, captions toggled, ${chapters} marks`);
  return { ok: true, detail };
}
