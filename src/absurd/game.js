// Game maker: "make a 2D platform game about a cat in space" becomes a playable game in one file.
//   - the local chat model picks the title, the hero, the enemy, the world, the colors and the mood (JSON);
//   - the level comes from ui/absurd/game-core.js and is played to the end by the test player before it is kept,
//     so every game can be finished;
//   - sprites are drawn here as pixel art in the game's colors (PNG), sounds are synthesized (WAV), and the music
//     comes from the app's music composer (src/music, music.generate), with a small built in tune when it is
//     missing;
//   - everything goes into one HTML file that plays offline in the app (sandboxed frame) or any browser, and a ZIP
//     with the separate files. "Make it an app" (site to app) can wrap the game folder.
// Item: <home>/absurd/games/<gm_id>/ (item.json, index.html, game.zip, assets/*).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AbsurdError, str, clamp, langOf, langName, wavFromSamples } from './common.js';
import { encodePng } from '../control/png.js';
import { zip } from '../files/zip.js';
import { playableLevel, autoplay, T } from '../../ui/absurd/game-core.js';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui', 'absurd');

export const LABELS = {
  en: { coins: 'Coins', lives: 'Lives', win: 'You win!', over: 'Game over', again: 'Press Enter or tap to play again', start: 'Arrows or A D to move, space to jump', left: 'Left', right: 'Right', jump: 'Jump' },
  'pt-BR': { coins: 'Moedas', lives: 'Vidas', win: 'Voce venceu!', over: 'Fim de jogo', again: 'Aperte Enter ou toque para jogar de novo', start: 'Setas ou A D para andar, espaco para pular', left: 'Esquerda', right: 'Direita', jump: 'Pular' },
  es: { coins: 'Monedas', lives: 'Vidas', win: '¡Ganaste!', over: 'Fin del juego', again: 'Pulsa Enter o toca para jugar otra vez', start: 'Flechas o A D para moverte, espacio para saltar', left: 'Izquierda', right: 'Derecha', jump: 'Saltar' },
  fr: { coins: 'Pièces', lives: 'Vies', win: 'Gagné !', over: 'Partie terminée', again: 'Appuie sur Entrée ou touche pour rejouer', start: 'Flèches ou A D pour bouger, espace pour sauter', left: 'Gauche', right: 'Droite', jump: 'Sauter' },
  de: { coins: 'Münzen', lives: 'Leben', win: 'Gewonnen!', over: 'Spiel vorbei', again: 'Enter oder Tippen für eine neue Runde', start: 'Pfeile oder A D zum Laufen, Leertaste zum Springen', left: 'Links', right: 'Rechts', jump: 'Springen' },
  it: { coins: 'Monete', lives: 'Vite', win: 'Hai vinto!', over: 'Game over', again: 'Premi Invio o tocca per rigiocare', start: 'Frecce o A D per muoverti, spazio per saltare', left: 'Sinistra', right: 'Destra', jump: 'Salta' },
  ja: { coins: 'コイン', lives: 'ライフ', win: 'クリア！', over: 'ゲームオーバー', again: 'Enter かタップでもう一度', start: '矢印か A D で移動、スペースでジャンプ', left: '左', right: '右', jump: 'ジャンプ' },
  ko: { coins: '코인', lives: '목숨', win: '승리!', over: '게임 오버', again: 'Enter나 탭으로 다시 하기', start: '화살표나 A D로 이동, 스페이스로 점프', left: '왼쪽', right: '오른쪽', jump: '점프' },
  'zh-CN': { coins: '金币', lives: '生命', win: '你赢了！', over: '游戏结束', again: '按 Enter 或点击再玩一次', start: '方向键或 A D 移动，空格跳跃', left: '左', right: '右', jump: '跳' },
  ru: { coins: 'Монеты', lives: 'Жизни', win: 'Победа!', over: 'Игра окончена', again: 'Enter или касание, чтобы сыграть снова', start: 'Стрелки или A D, пробел для прыжка', left: 'Влево', right: 'Вправо', jump: 'Прыжок' }
};

const WORLDS = {
  forest: { sky: '#9fd8f0', ground: '#6b4a2b', accent: '#3f9b3a', hero: '#e0533d', enemy: '#7a3fa0' },
  space: { sky: '#0d1330', ground: '#5c6378', accent: '#a0a8c0', hero: '#f2c14e', enemy: '#58d27c' },
  ocean: { sky: '#1f6fa8', ground: '#d8c38a', accent: '#f0e0a8', hero: '#ff8a3d', enemy: '#c94a6a' },
  desert: { sky: '#f6d7a0', ground: '#c08a4a', accent: '#e0b070', hero: '#2f6fd0', enemy: '#5a8f2e' },
  city: { sky: '#b8c6d8', ground: '#4a4f5a', accent: '#8a909c', hero: '#d6344a', enemy: '#2f2f38' },
  snow: { sky: '#dfeefb', ground: '#7a8ea8', accent: '#ffffff', hero: '#c0392b', enemy: '#3a6ea5' },
  candy: { sky: '#ffd6ec', ground: '#a8507a', accent: '#ff8ac0', hero: '#3fb6a8', enemy: '#7a4ad0' },
  castle: { sky: '#3a3550', ground: '#6e6a7a', accent: '#9a96a8', hero: '#e8c048', enemy: '#b03a3a' }
};
const WORLD_WORDS = {
  space: /space|espa[cç]o|estrela|star|galax|planet|lua|moon|alien/i, ocean: /ocean|oceano|mar\b|sea|fish|peixe|praia|beach|subm/i,
  desert: /desert|deserto|areia|sand|egit|egypt|pyramid|pir[aâ]mide/i, city: /city|cidade|street|rua|robot|rob[oô]|ninja/i,
  snow: /snow|neve|gelo|ice|inverno|winter|pinguim|penguin/i, candy: /candy|doce|bala|sweet|chocolate|unic[oó]rnio|unicorn/i,
  castle: /castle|castelo|dragon|drag[aã]o|knight|cavaleiro|princes|medieval/i, forest: /forest|floresta|mato|jungle|selva|tree|[aá]rvore/i
};

export function worldOf(text) {
  for (const [w, re] of Object.entries(WORLD_WORDS)) if (re.test(String(text || ''))) return w;
  return 'forest';
}
export function difficultyOf(text) {
  const s = String(text || '');
  if (/\b(f[aá]cil|easy|kids?|crian[cç]a|simple|simples|leicht|facile|f[aá]cil)\b/i.test(s)) return 1;
  if (/\b(dif[ií]cil|hard|hardcore|imposs[ií]vel|desafiador|challenging|schwer|difficile)\b/i.test(s)) return 3;
  return 2;
}

const HEX = /^#[0-9a-f]{6}$/i;
const SPEC_SCHEMA = {
  type: 'object',
  properties: { title: { type: 'string' }, hero: { type: 'string' }, enemy: { type: 'string' }, world: { type: 'string' }, mood: { type: 'string' }, story: { type: 'string' },
    palette: { type: 'object', properties: { sky: { type: 'string' }, ground: { type: 'string' }, accent: { type: 'string' }, hero: { type: 'string' }, enemy: { type: 'string' } } } },
  required: ['title', 'hero', 'enemy', 'world', 'mood', 'story']
};

/** The game's description: what the model proposed, checked, with the world's colors where it gave none. */
export function cleanSpec(raw, prompt, lang) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const world = Object.keys(WORLDS).includes(String(r.world || '').toLowerCase()) ? String(r.world).toLowerCase() : worldOf(`${prompt} ${r.world || ''}`);
  const base = WORLDS[world];
  const palette = {};
  for (const k of Object.keys(base)) palette[k] = HEX.test(r.palette?.[k] || '') ? r.palette[k] : base[k];
  const clean = (v, n, d) => str(v, n).replace(/[<>{}]/g, '').trim() || d;
  return {
    title: clean(r.title, 60, 'Platform game'), hero: clean(r.hero, 40, 'Hero'), enemy: clean(r.enemy, 40, 'Monster'),
    world, mood: clean(r.mood, 60, 'happy adventure'), story: clean(r.story, 240, ''), palette, labels: LABELS[langOf(lang)], lang: langOf(lang)
  };
}

/* ---------- pixel art ---------- */

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const shade = (c, k) => c.map((v) => Math.max(0, Math.min(255, Math.round(v * k))));
const SPRITES = {
  hero: [
    '................', '.....hhhhhh.....', '....hhhhhhhh....', '....hhwkhhwk....', '....hhwkhhwk....', '....hhhhhhhh....', '.....hhddhh.....', '......hhhh......',
    '....hhhhhhhh....', '...hhhhhhhhhh...', '...hh.hhhh.hh...', '......hhhh......', '......hhhh......', '.....dd..dd.....', '.....dd..dd.....', '....ddd..ddd....'],
  enemy: [
    '................', '................', '................', '......eeee......', '....eeeeeeee....', '...eeeeeeeeee...', '..eewwkeewwkee..', '..eewwkeewwkee..',
    '..eeeeeeeeeeee..', '..eeedddddeeee..', '..eeeeeeeeeeee..', '...eeeeeeeeee...', '...ee..ee..ee...', '..dd..dd..dd....', '................', '................'],
  coin: [
    '................', '................', '.....yyyyyy.....', '....yyyyyyyy....', '...yywwyyyyyy...', '...ywwyyyyyyy...', '...ywyyyyyyoy...', '...yyyyyyyyoy...',
    '...yyyyyyyyoy...', '...yyyyyyyooy...', '...yyyyyyyoyy...', '....yyyoooyy....', '.....yyyyyy.....', '................', '................', '................'],
  spikes: [
    '................', '................', '................', '................', '................', '................', '................', '................',
    '...s.......s....', '...s.......s....', '..sss.....sss...', '..sss.....sss...', '.sssss...sssss..', '.sssss...sssss..', 'sssssssssssssss.', 'ddddddddddddddd.'],
  goal: [
    '.p..............', '.pffffff........', '.pfffffff.......', '.pffffffff......', '.pfffffff.......', '.pffffff........', '.p..............', '.p..............',
    '.p..............', '.p..............', '.p..............', '.p..............', '.p..............', '.p..............', 'ppp.............', 'ppp.............']
};

/** One 16 x 16 sprite as an RGBA PNG. */
export function spritePng(name, palette, seed = 1) {
  const W = 16, H = 16;
  const data = Buffer.alloc(W * H * 4);
  const hero = rgb(palette.hero), enemy = rgb(palette.enemy), ground = rgb(palette.ground), accent = rgb(palette.accent);
  const colors = { h: hero, d: shade(name === 'enemy' ? enemy : hero, 0.6), e: enemy, w: [255, 255, 255], k: [20, 20, 28], y: [246, 200, 60], o: [200, 140, 30], s: [205, 210, 220], p: [90, 90, 100], f: shade(hero, 1.1) };
  let r = (seed >>> 0) || 1;
  const rand = () => { r = (r * 1103515245 + 12345) >>> 0; return (r >>> 16) / 65536; };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let c = null;
      if (name === 'ground') c = y < 3 ? shade(accent, y === 2 ? 0.8 : 1) : shade(ground, 0.85 + rand() * 0.3);
      else if (name === 'platform') c = y < 4 ? shade(accent, 1 - y * 0.08) : y < 7 ? shade(ground, 0.8) : null;
      else { const ch = SPRITES[name][y][x]; if (ch !== '.') c = colors[ch]; if (name === 'spikes' && ch === 'd') c = shade(ground, 0.8); }
      if (!c) continue;
      const i = (y * W + x) * 4;
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
    }
  }
  return encodePng({ width: W, height: H, channels: 4, data });
}

/* ---------- sounds ---------- */

const RATE = 22050;
function tone(parts, { noise = 0 } = {}) {
  const total = parts.reduce((n, p) => n + p.dur, 0);
  const out = new Float32Array(Math.round(total * RATE));
  let o = 0, phase = 0, seed = 7;
  for (const p of parts) {
    const n = Math.round(p.dur * RATE);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const f = p.from + (p.to - p.from) * t;
      phase += f / RATE;
      const wave = p.wave === 'square' ? (phase % 1 < 0.5 ? 1 : -1) : p.wave === 'saw' ? 2 * (phase % 1) - 1 : Math.sin(2 * Math.PI * phase);
      seed = (seed * 16807) % 2147483647;
      const nz = noise ? ((seed / 2147483647) * 2 - 1) * noise : 0;
      const env = Math.min(1, i / (RATE * 0.004)) * (1 - t) ** 1.5;
      out[o + i] = (wave * (1 - noise) + nz) * env * (p.vol ?? 0.4);
    }
    o += n;
  }
  return wavFromSamples(out, RATE);
}

export function soundSet() {
  return {
    jump: tone([{ from: 320, to: 760, dur: 0.16, wave: 'square', vol: 0.3 }]),
    coin: tone([{ from: 988, to: 988, dur: 0.07, wave: 'square', vol: 0.3 }, { from: 1319, to: 1319, dur: 0.16, wave: 'square', vol: 0.3 }]),
    hit: tone([{ from: 220, to: 80, dur: 0.14, wave: 'square', vol: 0.4 }], { noise: 0.5 }),
    hurt: tone([{ from: 440, to: 90, dur: 0.4, wave: 'saw', vol: 0.35 }]),
    win: tone([523, 659, 784, 1047].map((f, i) => ({ from: f, to: f, dur: i === 3 ? 0.4 : 0.13, wave: 'square', vol: 0.3 })))
  };
}

/** A short looping tune for when the music composer is not there: a major scale melody over a bass. */
export function simpleTune(seconds = 16, seed = 3) {
  const scale = [0, 2, 4, 5, 7, 9, 11, 12];
  const n = Math.round(seconds * RATE);
  const out = new Float32Array(n);
  let r = seed;
  const notes = [];
  for (let i = 0; i < seconds * 4; i++) { r = (r * 48271) % 2147483647; notes.push(scale[r % 8]); }
  for (let i = 0; i < n; i++) {
    const beat = i / (RATE / 4);
    const k = Math.floor(beat);
    const f = 440 * 2 ** ((notes[k % notes.length] - 9) / 12);
    const fb = 110 * 2 ** (([0, 5, 7, 5][Math.floor(k / 4) % 4]) / 12);
    const t = i / RATE;
    const env = 1 - (beat - k);
    out[i] = 0.18 * Math.sign(Math.sin(2 * Math.PI * f * t)) * env + 0.2 * Math.sin(2 * Math.PI * fb * t);
  }
  return wavFromSamples(out, RATE);
}

/** A 16 bit PCM WAV made mono at half the rate (smaller inside the game file). */
export function shrinkWav(buf) {
  const b = Buffer.from(buf);
  if (b.toString('latin1', 0, 4) !== 'RIFF') return b;
  let pos = 12, ch = 1, rate = 44100, bits = 16, data = null;
  while (pos + 8 <= b.length) {
    const id = b.toString('latin1', pos, pos + 4), len = b.readUInt32LE(pos + 4);
    if (id === 'fmt ') { ch = b.readUInt16LE(pos + 10); rate = b.readUInt32LE(pos + 12); bits = b.readUInt16LE(pos + 22); }
    if (id === 'data') { data = b.subarray(pos + 8, Math.min(b.length, pos + 8 + len)); break; }
    pos += 8 + len + (len & 1);
  }
  if (!data || bits !== 16) return b;
  const frames = Math.floor(data.length / (2 * ch));
  const step = rate > 30000 ? 2 : 1;
  const out = new Float32Array(Math.floor(frames / step));
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    for (let k = 0; k < step; k++) for (let c = 0; c < ch; c++) s += data.readInt16LE(((i * step + k) * ch + c) * 2);
    out[i] = s / (step * ch) / 32768;
  }
  return wavFromSamples(out, Math.round(rate / step));
}

/* ---------- the game file ---------- */

const moduleText = (file) => fs.readFileSync(path.join(UI, file), 'utf8').replace(/^export\s+/gm, '').replace(/^\/\* global[^*]*\*\/\n/m, '');
const dataUrl = (mime, buf) => `data:${mime};base64,${Buffer.from(buf).toString('base64')}`;
const safeJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

export function gameHtml(spec, level, assets) {
  return `<!doctype html>
<html lang="${spec.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${spec.title.replace(/[<&]/g, '')}</title>
<style>
html,body{margin:0;height:100%;background:#111318;color:#fff;font-family:system-ui,sans-serif}
#game{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100%;gap:10px}
canvas{max-width:100%;height:auto;image-rendering:pixelated;border-radius:6px;outline:none}
.pad{display:none;gap:16px}.pad button{width:64px;height:64px;font-size:24px;border-radius:12px;border:1px solid #555;background:#23262e;color:#fff}
@media (pointer:coarse){.pad{display:flex}}
</style></head><body><div id="game"></div>
<script>
${moduleText('game-core.js')}
${moduleText('game-player.js')}
startGame(document.getElementById('game'), ${safeJson(spec)}, ${safeJson(level)}, ${safeJson(assets)});
</script></body></html>
`;
}

/**
 * @param {{ store: any, ask?: Function|null, run?: Function, musicFile?: (audioId: string) => string, live?: Function, check?: Function }} o
 */
export function createGames(o) {
  const live = o.live || (() => {});

  async function make({ prompt, lang, difficulty, seed } = {}) {
    const text = str(prompt, 1000).trim();
    if (text.length < 3) throw new AbsurdError('bad_request', 'say what game to make');
    const c = o.check?.(text);
    if (c?.blocked) return { refused: true, rule: c.rule, key: c.key };
    const l = langOf(lang);
    const item = o.store.create({ prompt: text, lang: l, state: 'making' });
    const progress = (phase) => live('game.progress', { id: item.id, phase });
    try {
      // 1. the idea
      progress('idea');
      let raw = null, by = 'rules';
      if (o.ask) {
        try {
          const r = await o.ask({
            system: `Design a small 2D platform game from the person's request. Answer only JSON: {"title","hero","enemy","world","mood","story","palette":{"sky","ground","accent","hero","enemy"}}. world is one of: ${Object.keys(WORLDS).join(', ')}. Colors as #rrggbb. title, hero, enemy and story (one sentence) in ${langName(l)}. mood: a few English words for the music.`,
            user: text, schema: SPEC_SCHEMA, maxTokens: 300, temperature: 0.7
          });
          raw = r.json; if (raw) by = 'model';
        } catch { raw = null; }
      }
      const spec = cleanSpec(raw, text, l);
      // 2. a level the test player can finish
      progress('level');
      const d = difficulty ? clamp(difficulty, 1, 3, 2) : difficultyOf(text);
      const { level, proof } = playableLevel(Number.isFinite(Number(seed)) ? Number(seed) : (Date.now() >>> 0), d);
      // 3. sprites and sounds
      progress('art');
      const dir = o.store.file(item.id, 'assets');
      fs.mkdirSync(dir, { recursive: true });
      const sprites = {};
      for (const k of ['hero', 'enemy', 'coin', 'ground', 'platform', 'spikes', 'goal']) {
        const png = spritePng(k, spec.palette, level.seed + k.length);
        fs.writeFileSync(path.join(dir, `${k}.png`), png);
        sprites[k] = dataUrl('image/png', png);
      }
      const sfx = soundSet();
      const sounds = {};
      for (const [k, wav] of Object.entries(sfx)) { fs.writeFileSync(path.join(dir, `${k}.wav`), wav); sounds[k] = dataUrl('audio/wav', wav); }
      // 4. music from the composer, or the small built in tune
      progress('music');
      let music = null, musicBy = 'tune';
      if (o.run) {
        try {
          const m = await o.run('music.generate', { prompt: `${spec.mood} ${spec.world} video game loop`, seconds: 20, project: false });
          const file = m?.audioId && o.musicFile ? o.musicFile(m.audioId) : null;
          if (file && fs.existsSync(file)) { music = shrinkWav(fs.readFileSync(file)); musicBy = 'composer'; }
        } catch { music = null; }
      }
      if (!music) music = simpleTune(16, level.seed % 1000 + 1);
      fs.writeFileSync(path.join(dir, 'music.wav'), music);
      // 5. the game file and the ZIP
      progress('build');
      const html = gameHtml(spec, level, { sprites, sounds, music: dataUrl('audio/wav', music) });
      fs.writeFileSync(o.store.file(item.id, 'index.html'), html);
      const files = [{ name: 'index.html', data: html }, { name: 'level.json', data: JSON.stringify(level) }];
      for (const f of fs.readdirSync(dir)) files.push({ name: `assets/${f}`, data: new Uint8Array(fs.readFileSync(path.join(dir, f))) });
      fs.writeFileSync(o.store.file(item.id, 'game.zip'), zip(files));
      Object.assign(item, {
        state: 'done', spec, by, musicBy, difficulty: d,
        level: { w: level.w, h: level.h, coins: level.coins, enemies: level.enemies.length, seed: level.seed },
        proof, bytes: Buffer.byteLength(html), ended: Date.now()
      });
      o.store.save(item);
      live('game.done', { id: item.id });
      return { id: item.id, game: item };
    } catch (err) {
      item.state = 'failed'; item.error = String(err.message || err).slice(0, 300); o.store.save(item);
      throw err;
    }
  }

  /** Plays the saved level again with the test player (the proof shown in the window and checked by the smoke test). */
  function verify({ id }) {
    const g = o.store.must(id, 'game');
    const html = fs.readFileSync(o.store.file(id, 'index.html'), 'utf8');
    const m = /startGame\(document\.getElementById\('game'\), .*?, (\{"w":.*?\}), \{"sprites"/s.exec(html);
    if (!m) throw new AbsurdError('bad_request', 'the game file has no level');
    const level = JSON.parse(m[1]);
    return { id: g.id, proof: autoplay(level), tiles: level.tiles.filter((v) => v === T.COIN).length };
  }

  return { make, verify };
}
