// The game maker's 2D platformer core, pure (no DOM, no node:), shared by three places: the game file the app
// writes (this source is inlined into the HTML), the engine that checks every level can be finished before it is
// saved, and the tests. Units are tiles; y grows downward; row 0 is the top.
// Tiles: 0 empty, 1 ground, 2 platform, 3 coin, 4 spikes, 5 goal flag.

export const T = { EMPTY: 0, GROUND: 1, PLATFORM: 2, COIN: 3, SPIKES: 4, GOAL: 5 };
export const PHYS = { g: 50, jump: 17.9, run: 7, accel: 60, w: 0.8, h: 0.9, enemySpeed: 2, dt: 1 / 60 };

/** A small seeded random generator (mulberry32). */
export function rng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A level: a row major tile grid, the enemies with their patrol range and the start.
 * difficulty 1..3 sets the length, the gaps, the spikes and the enemies.
 * @returns {{ w: number, h: number, tiles: number[], enemies: Array<{ x: number, y: number, x0: number, x1: number }>, start: { x: number, y: number }, coins: number, seed: number, difficulty: number }}
 */
export function makeLevel(seed, difficulty = 2) {
  const d = Math.max(1, Math.min(3, Math.round(difficulty)));
  const r = rng(seed);
  const h = 12;
  const w = 50 + d * 20;
  const tiles = new Array(w * h).fill(T.EMPTY);
  const set = (x, y, v) => { if (x >= 0 && x < w && y >= 0 && y < h) tiles[y * w + x] = v; };
  const enemies = [];
  let ground = 3; // height of the ground column, in tiles from the bottom
  const colTop = [];
  let x = 0;
  const fill = (cx, height) => { for (let y = h - height; y < h; y++) set(cx, y, T.GROUND); colTop[cx] = h - height; };
  // a safe start
  for (; x < 6; x++) fill(x, ground);
  let lastHazard = 0;
  while (x < w - 8) {
    const roll = r();
    if (roll < 0.16 + d * 0.03 && x - lastHazard > 3) {
      // a gap of 1 to 3 tiles (2 at most on the easy level)
      const gap = 1 + Math.floor(r() * (d === 1 ? 2 : 3));
      for (let i = 0; i < gap; i++) { colTop[x] = h; x++; }
      lastHazard = x;
      const run = 3 + Math.floor(r() * 3);
      for (let i = 0; i < run && x < w - 8; i++, x++) fill(x, ground);
    } else if (roll < 0.36) {
      // a step up or down of one or two tiles
      const next = Math.max(2, Math.min(6, ground + (r() < 0.5 ? -1 : 1) * (1 + Math.floor(r() * 2))));
      ground = next;
      const run = 3 + Math.floor(r() * 4);
      for (let i = 0; i < run && x < w - 8; i++, x++) fill(x, ground);
    } else if (roll < 0.36 + d * 0.06 && x - lastHazard > 3) {
      // spikes, one tile, with room to land after them
      fill(x, ground); set(x, h - ground - 1, T.SPIKES); x++;
      lastHazard = x;
      for (let i = 0; i < 4 && x < w - 8; i++, x++) fill(x, ground);
    } else if (roll < 0.62 && x - lastHazard > 3) {
      // a flat stretch with an enemy walking on it
      const run = 7 + Math.floor(r() * 3);
      const x0 = x;
      for (let i = 0; i < run && x < w - 8; i++, x++) fill(x, ground);
      if (d >= 1 && r() < 0.45 + d * 0.15) { enemies.push({ x: x0 + 3, y: h - ground - 0.9, x0: x0 + 2, x1: x - 2 }); lastHazard = x; }
    } else {
      // a flat stretch with a floating platform and coins above it
      const run = 6 + Math.floor(r() * 3);
      const x0 = x;
      for (let i = 0; i < run && x < w - 8; i++, x++) fill(x, ground);
      const py = h - ground - 3;
      for (let i = x0 + 1; i < Math.min(x, x0 + 5); i++) { set(i, py, T.PLATFORM); set(i, py - 1, T.COIN); }
      // no jump right after it: the head would hit the platform
      lastHazard = x + 2;
    }
    // a coin now and then over the ground
    if (r() < 0.5 && x > 0 && colTop[x - 1] < h) set(x - 1, colTop[x - 1] - 2, T.COIN);
  }
  for (; x < w; x++) fill(x, ground);
  set(w - 3, h - ground - 1, T.GOAL);
  const coins = tiles.filter((v) => v === T.COIN).length;
  return { w, h, tiles, enemies, start: { x: 1.5, y: h - 3 - PHYS.h }, coins, seed: Number(seed) >>> 0, difficulty: d };
}

export const tileAt = (lv, x, y) => {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (cx < 0 || cx >= lv.w) return T.GROUND;
  if (cy < 0) return T.EMPTY;
  if (cy >= lv.h) return T.EMPTY;
  return lv.tiles[cy * lv.w + cx];
};
const solid = (v) => v === T.GROUND || v === T.PLATFORM;

/** A fresh game state for a level. */
export function newGame(lv, lives = 3) {
  return {
    p: { x: lv.start.x, y: lv.start.y, vx: 0, vy: 0, ground: false, face: 1 },
    enemies: lv.enemies.map((e) => ({ ...e, dir: 1, alive: true })),
    taken: {}, coins: 0, lives, time: 0, won: false, over: false, events: []
  };
}

function hits(lv, x, y, w, h) {
  for (let cy = Math.floor(y); cy <= Math.floor(y + h - 1e-6); cy++) {
    for (let cx = Math.floor(x); cx <= Math.floor(x + w - 1e-6); cx++) if (solid(tileAt(lv, cx, cy))) return true;
  }
  return false;
}

/**
 * One frame. input: { left, right, jump }. Pushes events ('jump', 'coin', 'stomp', 'hurt', 'win', 'over') into s.events.
 * @returns the same state
 */
export function step(s, lv, input = {}, dt = PHYS.dt) {
  if (s.won || s.over) return s;
  s.time += dt;
  const p = s.p;
  const want = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  if (want) { p.vx += want * PHYS.accel * dt; p.face = want; } else p.vx -= Math.sign(p.vx) * Math.min(Math.abs(p.vx), PHYS.accel * dt);
  p.vx = Math.max(-PHYS.run, Math.min(PHYS.run, p.vx));
  if (input.jump && p.ground) { p.vy = -PHYS.jump; p.ground = false; s.events.push('jump'); }
  p.vy = Math.min(p.vy + PHYS.g * dt, 30);
  // horizontal, then vertical, each against the solid tiles
  const nx = p.x + p.vx * dt;
  if (!hits(lv, nx, p.y, PHYS.w, PHYS.h)) p.x = nx;
  else { p.x = p.vx > 0 ? Math.floor(nx + PHYS.w) - PHYS.w - 1e-4 : Math.ceil(nx) + 1e-4; p.vx = 0; }
  const ny = p.y + p.vy * dt;
  p.ground = false;
  if (!hits(lv, p.x, ny, PHYS.w, PHYS.h)) p.y = ny;
  else {
    if (p.vy > 0) { p.y = Math.floor(ny + PHYS.h) - PHYS.h - 1e-4; p.ground = true; } else p.y = Math.ceil(ny) + 1e-4;
    p.vy = 0;
  }
  // coins, spikes and the flag under the body
  for (let cy = Math.floor(p.y); cy <= Math.floor(p.y + PHYS.h); cy++) {
    for (let cx = Math.floor(p.x); cx <= Math.floor(p.x + PHYS.w); cx++) {
      const v = tileAt(lv, cx, cy);
      const key = cy * lv.w + cx;
      if (v === T.COIN && !s.taken[key]) { s.taken[key] = true; s.coins++; s.events.push('coin'); }
      if (v === T.SPIKES && p.y + PHYS.h > cy + 0.45) return hurt(s, lv);
      if (v === T.GOAL) { s.won = true; s.events.push('win'); return s; }
    }
  }
  // enemies walk their stretch; a jump on top defeats one, any other touch hurts
  for (const e of s.enemies) {
    if (!e.alive) continue;
    e.x += e.dir * PHYS.enemySpeed * dt;
    if (e.x < e.x0) { e.x = e.x0; e.dir = 1; } else if (e.x > e.x1) { e.x = e.x1; e.dir = -1; }
    const over = p.x < e.x + 0.9 && p.x + PHYS.w > e.x && p.y < e.y + 0.9 && p.y + PHYS.h > e.y;
    if (!over) continue;
    if (p.vy > 0 && p.y + PHYS.h - e.y < 0.5) { e.alive = false; p.vy = -PHYS.jump * 0.6; s.events.push('stomp'); } else return hurt(s, lv);
  }
  if (p.y > lv.h + 1) return hurt(s, lv);
  return s;
}

function hurt(s, lv) {
  s.lives--;
  s.events.push('hurt');
  if (s.lives <= 0) { s.over = true; s.events.push('over'); return s; }
  s.p = { x: lv.start.x, y: lv.start.y, vx: 0, vy: 0, ground: false, face: 1 };
  return s;
}

/** The test player: runs right and jumps at gaps, walls, spikes and enemies. Used to prove a level can be finished. */
export function botInput(s, lv) {
  const p = s.p;
  const front = p.x + PHYS.w;
  const feet = p.y + PHYS.h + 0.1;
  const gapAhead = [0.4, 1.2].some((dx) => !solid(tileAt(lv, front + dx, feet)) && !solid(tileAt(lv, front + dx, feet + 1)));
  const wallAhead = [0.3, 0.9].some((dx) => solid(tileAt(lv, front + dx, p.y + PHYS.h - 0.5)) || solid(tileAt(lv, front + dx, p.y + 0.1)));
  const spikesAhead = [0.3, 1.1, 1.6].some((dx) => tileAt(lv, front + dx, p.y + PHYS.h - 0.3) === T.SPIKES);
  const enemyAhead = s.enemies.some((e) => e.alive && e.x - front > -0.2 && e.x - front < 2.4 && Math.abs(e.y - p.y) < 1.2);
  return { right: true, jump: p.ground && (gapAhead || wallAhead || spikesAhead || enemyAhead) };
}

/** Plays the level with the test player. { won, time, coins, lives, frames }. */
export function autoplay(lv, { maxSeconds = 120 } = {}) {
  const s = newGame(lv, 1);
  let frames = 0;
  while (!s.won && !s.over && s.time < maxSeconds) { step(s, lv, botInput(s, lv)); frames++; s.events.length = 0; }
  return { won: s.won, time: Math.round(s.time * 10) / 10, coins: s.coins, lives: s.lives, frames };
}

/** The first seed from `seed` whose level the test player finishes without losing a life. */
export function playableLevel(seed, difficulty = 2, tries = 60) {
  let fallback = null;
  for (let i = 0; i < tries; i++) {
    const lv = makeLevel((Number(seed) >>> 0) + i * 7919, difficulty);
    const r = autoplay(lv);
    if (!r.won) continue;
    // past the easy level, a level with someone to jump on is preferred
    if (difficulty < 2 || lv.enemies.length) return { level: lv, proof: r };
    fallback ||= { level: lv, proof: r };
  }
  if (fallback) return fallback;
  const lv = makeLevel(seed, 1);
  return { level: lv, proof: autoplay(lv) };
}
