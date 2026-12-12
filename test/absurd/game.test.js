// Game maker: levels the test player can finish, sprites, sounds and music as real files, one HTML game that
// carries the core and plays offline, the composer's music when it is there and the built in tune when not.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGames, cleanSpec, worldOf, difficultyOf, spritePng, soundSet, shrinkWav, simpleTune, LABELS } from '../../src/absurd/game.js';
import { makeLevel, autoplay, playableLevel, newGame, step, T } from '../../ui/absurd/game-core.js';
import { itemStore, wavFromSamples } from '../../src/absurd/common.js';
import { checkPng, zipEntries } from '../smoke/lib/validate.mjs';

const homes = [];
afterEach(() => { while (homes.length) fs.rmSync(homes.pop(), { recursive: true, force: true }); });
const mkHome = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-gm-')); homes.push(d); return d; };

describe('game core', () => {
  it('makes levels the test player can finish, at every difficulty', () => {
    for (const d of [1, 2, 3]) {
      const { level, proof } = playableLevel(42, d);
      expect(proof.won).toBe(true);
      expect(level.tiles.filter((v) => v === T.GOAL)).toHaveLength(1);
      expect(level.w).toBe(50 + d * 20);
    }
    expect(playableLevel(42, 2).level.enemies.length).toBeGreaterThan(0);
    // the same seed gives the same level
    expect(makeLevel(7, 2).tiles).toEqual(makeLevel(7, 2).tiles);
  });

  it('has real physics: standing still is safe, walking into a gap costs a life', () => {
    const lv = makeLevel(5, 1);
    const s = newGame(lv, 3);
    for (let i = 0; i < 120; i++) step(s, lv, {});
    expect(s.p.ground).toBe(true);
    expect(s.lives).toBe(3);
    // a hand made level: ground with a three tile gap, the flag after it
    const w = 20, h = 12;
    const tiles = new Array(w * h).fill(T.EMPTY);
    for (let x = 0; x < w; x++) if (x < 8 || x > 10) for (let y = 9; y < h; y++) tiles[y * w + x] = T.GROUND;
    tiles[8 * w + 17] = T.GOAL;
    const gap = { w, h, tiles, enemies: [], start: { x: 1.5, y: 8.1 }, coins: 0 };
    const g = newGame(gap, 3);
    let fell = false;
    for (let i = 0; i < 60 * 10 && !fell; i++) { step(g, gap, { right: true }); if (g.events.includes('hurt')) fell = true; g.events.length = 0; }
    expect(fell).toBe(true);
    expect(g.lives).toBe(2);
    // jumping at the edge clears it
    expect(autoplay(gap)).toMatchObject({ won: true, lives: 1 });
  });
});

describe('game assets', () => {
  it('picks the world, the difficulty and safe colors', () => {
    expect(worldOf('cria um jogo de plataforma 2D no espaco')).toBe('space');
    expect(difficultyOf('um jogo facil para criancas')).toBe(1);
    expect(difficultyOf('hard mode please')).toBe(3);
    const s = cleanSpec({ title: '<b>Cat</b>', world: 'nowhere', palette: { sky: 'red', hero: '#112233' } }, 'gatos no castelo', 'pt-BR');
    expect(s.world).toBe('castle');
    expect(s.title).toBe('bCat/b');
    expect(s.palette.hero).toBe('#112233');
    expect(s.palette.sky).toMatch(/^#[0-9a-f]{6}$/i);
    expect(s.labels).toEqual(LABELS['pt-BR']);
    for (const l of Object.values(LABELS)) expect(Object.keys(l)).toEqual(Object.keys(LABELS.en));
  });

  it('draws sprites as PNG and makes sounds as WAV', () => {
    const pal = cleanSpec(null, 'forest', 'en').palette;
    for (const k of ['hero', 'enemy', 'coin', 'ground', 'platform', 'spikes', 'goal']) expect(checkPng(spritePng(k, pal))).toMatchObject({ ok: true, width: 16, height: 16 });
    for (const w of Object.values(soundSet())) { expect(w.toString('latin1', 0, 4)).toBe('RIFF'); expect(w.length).toBeGreaterThan(1000); }
    const stereo44 = Buffer.alloc(44 + 44100 * 4);
    stereo44.write('RIFF', 0, 'latin1'); stereo44.write('WAVEfmt ', 8, 'latin1'); stereo44.writeUInt32LE(16, 16); stereo44.writeUInt16LE(1, 20); stereo44.writeUInt16LE(2, 22);
    stereo44.writeUInt32LE(44100, 24); stereo44.writeUInt16LE(16, 34); stereo44.write('data', 36, 'latin1'); stereo44.writeUInt32LE(44100 * 4, 40);
    const small = shrinkWav(stereo44);
    expect(small.readUInt32LE(24)).toBe(22050);
    expect(small.readUInt16LE(22)).toBe(1);
    expect(simpleTune(2).length).toBe(44 + 2 * 22050 * 2);
  });
});

describe('making a game', () => {
  it('builds a playable HTML game with the composer music and a ZIP', async () => {
    const home = mkHome();
    const store = itemStore(home, 'games', 'gm');
    const musicDir = path.join(home, 'music');
    fs.mkdirSync(musicDir, { recursive: true });
    fs.writeFileSync(path.join(musicDir, 'au_1.wav'), wavFromSamples(new Float32Array(44100).fill(0.1), 44100));
    const runs = [];
    const g = createGames({
      store,
      ask: async () => ({ text: '', json: { title: 'Gato Espacial', hero: 'Gato', enemy: 'Alien', world: 'space', mood: 'upbeat', story: 'Um gato no espaco.' } }),
      run: async (type, data) => { runs.push([type, data]); return { audioId: 'au_1' }; },
      musicFile: (id) => path.join(musicDir, `${id}.wav`)
    });
    const r = await g.make({ prompt: 'cria um jogo de plataforma 2D de um gato no espaco', lang: 'pt-BR', seed: 9 });
    expect(r.game).toMatchObject({ state: 'done', by: 'model', musicBy: 'composer', spec: { title: 'Gato Espacial', world: 'space' } });
    expect(r.game.proof.won).toBe(true);
    expect(runs[0][0]).toBe('music.generate');
    const html = fs.readFileSync(store.file(r.id, 'index.html'), 'utf8');
    expect(html).toContain("createElement('canvas')");
    expect(html).not.toMatch(/^export /m);
    expect(html).toContain('function startGame');
    expect(html).toContain('data:audio/wav;base64,');
    // the inlined code parses
    const script = html.split('<script>')[1].split('</script>')[0];
    expect(() => new Function(script.replace(/startGame\(document[\s\S]*$/, ''))).not.toThrow();
    expect(g.verify({ id: r.id }).proof.won).toBe(true);
    const names = zipEntries(fs.readFileSync(store.file(r.id, 'game.zip'))).map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(['index.html', 'level.json', 'assets/hero.png', 'assets/jump.wav', 'assets/music.wav']));
  });

  it('works without a model or the composer', async () => {
    const store = itemStore(mkHome(), 'games', 'gm');
    const g = createGames({ store, ask: null, run: async () => { throw new Error('no music'); } });
    const r = await g.make({ prompt: 'easy snow game', lang: 'en' });
    expect(r.game).toMatchObject({ by: 'rules', musicBy: 'tune', difficulty: 1, spec: { world: 'snow' } });
    expect(fs.statSync(store.file(r.id, 'assets/music.wav')).size).toBeGreaterThan(1000);
  });
});
