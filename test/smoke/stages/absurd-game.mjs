// Smoke stage "absurd-game": the game maker in the packaged app, with the tiny real chat model and the music
// composer. "cria um jogo de plataforma 2D" (in Portuguese, like a person would ask) must give a playable game:
//   made      game.make ends done with a title and a world
//   file      the play route serves the single page game in a sandbox (CSP "sandbox allow-scripts", no network)
//   export    game.zip holds index.html, level.json, valid PNG sprites, valid WAV sound effects and music
//   playable  the level inside the exported file is beaten by the robot player of the package's own game engine
//             (ui/absurd/game-core.js run here with Node), and the engine's game.verify says the same
//   panel     when the page is open, the game panel opens the game in a sandboxed frame
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { tools, openPage } from '../lib/stage.mjs';
import { zipEntries, zipRead, checkPng, checkWav } from '../lib/validate.mjs';

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const { fail, cmd } = tools(ctx);
  const dir = path.join(out, 'absurd-game');
  fs.mkdirSync(dir, { recursive: true });
  const detail = { os: `${process.platform}-${process.arch}` };
  const t0 = Date.now();
  let r;
  try { r = await cmd('game.make', { prompt: 'cria um jogo de plataforma 2D', lang: 'pt-BR', difficulty: 2 }, 1200000); } catch (err) { fail(`the game was not made: ${err.code} ${err.engineMessage || err.message}`, detail); }
  detail.ms = Date.now() - t0;
  if (r.refused) fail('the request was refused', detail);
  const g = r.game;
  detail.game = { title: g.spec?.title, world: g.spec?.world, musicBy: g.musicBy, level: g.level };
  if (g.state !== 'done' || !g.spec?.title) fail('the game is not done', detail);

  const play = await client.request('GET', `/api/absurd/game/play?id=${encodeURIComponent(r.id)}`, undefined, { timeoutMs: 60000 });
  if (play.status !== 200) fail(`the play route answered HTTP ${play.status}`, detail);
  const csp = play.headers?.['content-security-policy'] || '';
  if (!/sandbox allow-scripts/.test(csp) || !/default-src 'none'/.test(csp)) fail('the game is not served in a sandbox', { ...detail, csp });
  if (!/createElement\('canvas'\)/.test(play.body.toString('utf8'))) fail('the game page has no game in it', detail);

  const zipRes = await client.getBytes(`/api/absurd/file?kind=game&id=${encodeURIComponent(r.id)}&name=game.zip&download=1`);
  const zip = zipRes.bytes;
  fs.writeFileSync(path.join(dir, 'game.zip'), zip);
  const names = zipEntries(zip).map((e) => e.name || e);
  detail.files = names.length;
  for (const want of ['index.html', 'level.json', 'assets/hero.png', 'assets/enemy.png', 'assets/coin.png', 'assets/music.wav']) if (!names.includes(want)) fail(`game.zip has no ${want}`, { ...detail, names });
  for (const n of names.filter((x) => x.endsWith('.png'))) { const v = checkPng(zipRead(zip, n)); if (!v.ok) fail(`${n} is not a valid PNG: ${v.error}`, detail); }
  const wavs = names.filter((x) => x.endsWith('.wav'));
  if (wavs.length < 3) fail('the game has fewer than two sound effects and music', { ...detail, wavs });
  for (const n of wavs) { const v = checkWav(zipRead(zip, n), { minSeconds: 0.03, maxSeconds: 120 }); if (!v.ok) fail(`${n} is not a valid WAV: ${v.error}`, detail); }
  const music = checkWav(zipRead(zip, 'assets/music.wav'), { minSeconds: 4 });
  if (!music.ok) fail(`the music is too short or broken: ${music.error}`, detail);
  detail.musicSeconds = music.seconds;

  // the exported level, played by the package's own engine
  const coreFile = fs.existsSync(path.join(ctx.app, 'ui', 'absurd', 'game-core.js')) ? path.join(ctx.app, 'ui', 'absurd', 'game-core.js') : path.join(ctx.repo, 'ui', 'absurd', 'game-core.js');
  const core = await import(pathToFileURL(coreFile).href);
  const level = JSON.parse(zipRead(zip, 'level.json').toString('utf8'));
  const proof = core.autoplay(level);
  detail.proof = { won: proof.won, time: proof.time, coins: proof.coins };
  if (!proof.won) fail('the robot player could not beat the exported level', detail);
  const v = await cmd('game.verify', { id: r.id });
  if (!v.proof?.won) fail('the engine could not beat its own saved game', { ...detail, verify: v.proof });

  const { page, why } = await openPage(ctx);
  if (page) {
    const ok = await page.evaluate(async ({ id, title }) => {
      const m = await import('/absurd/game.js');
      m.open();
      await new Promise((res) => setTimeout(res, 800));
      const item = [...document.querySelectorAll('.wp-item')].find((x) => x.textContent.includes(title));
      [...(item?.querySelectorAll('button') || [])].find((x) => !x.querySelector('svg'))?.click();
      await new Promise((res) => setTimeout(res, 1200));
      const f = document.querySelector('iframe.ab-frame');
      return !!f && f.getAttribute('sandbox') === 'allow-scripts' && String(f.src).includes(id);
    }, { id: r.id, title: g.spec.title }).catch((err) => `error: ${err.message}`);
    detail.panel = ok;
    if (ok !== true) fail('the game panel did not open the game in a sandboxed frame', detail);
  } else detail.panel = why;
  log(`absurd-game: "${detail.game.title}" made in ${Math.round(detail.ms / 1000)} s, beaten in ${proof.time} s, music by ${g.musicBy}`);
  return { ok: true, detail };
}
