// The game maker's player: draws a level of game-core.js on a canvas, reads the keyboard (arrows, A D, W, space)
// and on screen touch buttons, plays the sounds and the music, and shows coins, lives, the win and game over
// screens. Inlined into the game file together with game-core.js, so it uses the core's functions directly
// (makeLevel, newGame, step, T, PHYS) and needs nothing else: the file plays offline in any browser.
/* global newGame, step, T, PHYS */

export function startGame(root, spec, level, assets) {
  const TS = 24; // pixels per tile on screen
  const VIEW_W = 26, VIEW_H = level.h;
  const canvas = document.createElement('canvas');
  canvas.width = VIEW_W * TS; canvas.height = VIEW_H * TS;
  canvas.setAttribute('aria-label', spec.title);
  canvas.tabIndex = 0;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const img = {};
  for (const [k, url] of Object.entries(assets.sprites)) { const i = new Image(); i.src = url; img[k] = i; }
  const sound = (k) => { const u = assets.sounds[k]; if (!u || muted) return; try { const a = new Audio(u); a.volume = 0.5; a.play().catch(() => {}); } catch { /* no audio */ } };
  let muted = false;
  const music = assets.music ? new Audio(assets.music) : null;
  if (music) { music.loop = true; music.volume = 0.35; }
  const keys = { left: false, right: false, jump: false };
  const KEYMAP = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'jump', KeyW: 'jump', Space: 'jump' };
  let s = newGame(level);
  let started = false;
  const begin = () => { if (!started) { started = true; music?.play().catch(() => {}); } };
  const restart = () => { s = newGame(level); };
  window.addEventListener('keydown', (e) => {
    if (KEYMAP[e.code]) { keys[KEYMAP[e.code]] = true; e.preventDefault(); begin(); }
    if ((s.won || s.over) && (e.code === 'Enter' || e.code === 'Space')) restart();
    if (e.code === 'KeyM') { muted = !muted; if (music) music.muted = muted; }
  });
  window.addEventListener('keyup', (e) => { if (KEYMAP[e.code]) keys[KEYMAP[e.code]] = false; });
  // touch buttons for phones and tablets
  const pad = document.createElement('div');
  pad.className = 'pad';
  for (const [k, label] of [['left', '◀'], ['right', '▶'], ['jump', '▲']]) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.className = `pad-${k}`; b.setAttribute('aria-label', spec.labels[k] || k);
    const on = (v) => (e) => { e.preventDefault(); keys[k] = v; begin(); if (v && (s.won || s.over)) restart(); };
    b.addEventListener('pointerdown', on(true)); b.addEventListener('pointerup', on(false)); b.addEventListener('pointerleave', on(false));
    pad.append(b);
  }
  root.append(canvas, pad);
  canvas.focus();

  const draw = () => {
    const camX = Math.max(0, Math.min(level.w - VIEW_W, s.p.x - VIEW_W / 3));
    ctx.fillStyle = spec.palette.sky;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const x0 = Math.floor(camX);
    for (let y = 0; y < level.h; y++) {
      for (let x = x0; x < x0 + VIEW_W + 1 && x < level.w; x++) {
        const v = level.tiles[y * level.w + x];
        if (!v || (v === T.COIN && s.taken[y * level.w + x])) continue;
        const sprite = img[{ 1: 'ground', 2: 'platform', 3: 'coin', 4: 'spikes', 5: 'goal' }[v]];
        if (sprite?.complete) ctx.drawImage(sprite, Math.round((x - camX) * TS), y * TS, TS, TS);
      }
    }
    for (const e of s.enemies) if (e.alive && img.enemy.complete) ctx.drawImage(img.enemy, Math.round((e.x - camX) * TS), Math.round(e.y * TS), TS, TS);
    if (img.hero.complete) {
      ctx.save();
      const hx = Math.round((s.p.x - camX) * TS), hy = Math.round(s.p.y * TS);
      if (s.p.face < 0) { ctx.translate(hx + TS, hy); ctx.scale(-1, 1); ctx.drawImage(img.hero, 0, -2, TS, TS); } else ctx.drawImage(img.hero, hx, hy - 2, TS, TS);
      ctx.restore();
    }
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, 0, canvas.width, 26);
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.fillText(`${spec.title}   ${spec.labels.coins}: ${s.coins}/${level.coins}   ${spec.labels.lives}: ${s.lives}`, 8, 18);
    if (!started || s.won || s.over) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.font = '700 28px system-ui, sans-serif';
      ctx.fillText(s.won ? spec.labels.win : s.over ? spec.labels.over : spec.title, canvas.width / 2, canvas.height / 2 - 10);
      ctx.font = '500 16px system-ui, sans-serif';
      ctx.fillText(s.won || s.over ? spec.labels.again : spec.labels.start, canvas.width / 2, canvas.height / 2 + 20);
      ctx.textAlign = 'left';
    }
  };
  let last = performance.now(), acc = 0;
  const frame = (now) => {
    acc += Math.min(0.25, (now - last) / 1000);
    last = now;
    while (acc >= PHYS.dt) {
      if (started) step(s, level, keys);
      for (const ev of s.events) sound(ev === 'stomp' ? 'hit' : ev === 'hurt' || ev === 'over' ? 'hurt' : ev);
      s.events.length = 0;
      acc -= PHYS.dt;
    }
    draw();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return { state: () => s, restart };
}
