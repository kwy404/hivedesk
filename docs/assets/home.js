// hivedesk site: marks the download card of the visitor's system, keeps the language choice, follows the
// chapters in the sticky bar, pauses the drawings that are off screen, plays the scripted chat sessions and
// the product demos (Chirp feed, Pix, routine at 10:00, video timeline, terminal). Demos start when they come
// on screen, pause when they leave it or the tab is hidden, and show their final state for reduced motion.
// Every word comes from the page itself (so the i18n build translates it); nothing to translate here.
const ua = navigator.userAgent || '';
const os = /Android/i.test(ua) ? 'android' : /Windows/i.test(ua) ? 'win' : /Mac OS X|Macintosh/i.test(ua) && !/iPhone|iPad/i.test(ua) ? 'mac' : /Linux|X11/i.test(ua) ? 'linux' : '';
const card = os && document.querySelector(`.os[data-os="${os}"]`);
if (card) {
  card.classList.add('is-you');
  card.parentElement.prepend(card);
  // the hero button names the system and downloads its file directly
  const hero = document.querySelector('[data-dl]');
  const label = hero && hero.querySelector(`[data-os-label="${os}"]`);
  const file = card.querySelector('.btn.primary');
  if (label && file) {
    for (const s of hero.querySelectorAll('[data-os-label]')) s.hidden = s !== label;
    hero.href = file.href;
  }
}

const lang = document.querySelector('.lang');
if (lang) {
  const here = document.documentElement.lang;
  for (const a of lang.querySelectorAll('a[hreflang]')) {
    if (a.hreflang === here) a.setAttribute('aria-current', 'page');
    a.addEventListener('click', () => { try { localStorage.setItem('hivedesk.site.lang', a.hreflang); } catch {} });
  }
  document.addEventListener('click', (e) => { if (lang.open && !lang.contains(e.target)) lang.open = false; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && lang.open) { lang.open = false; lang.querySelector('summary').focus(); } });
}

// Theme: the head script already set data-theme (saved choice, else the system). The button flips it and saves
// the choice; with no saved choice the page keeps following the system when it changes.
const root = document.documentElement;
const themeBtn = document.querySelector('[data-theme-toggle]');
const paintTheme = (t) => {
  root.setAttribute('data-theme', t);
  if (themeBtn) themeBtn.setAttribute('aria-pressed', String(t === 'dark'));
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.content = t === 'light' ? '#ffffff' : '#000000';
};
paintTheme(root.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
if (themeBtn) themeBtn.addEventListener('click', () => {
  const next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
  root.classList.add('theme-swap');
  paintTheme(next);
  try { localStorage.setItem('hivedesk.site.theme', next); } catch {}
  setTimeout(() => root.classList.remove('theme-swap'), 400);
});
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', (e) => {
  let saved = null;
  try { saved = localStorage.getItem('hivedesk.site.theme'); } catch {}
  if (!saved) paintTheme(e.matches ? 'light' : 'dark');
});

for (const b of document.querySelectorAll('[data-copy]')) {
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); b.classList.add('ok'); setTimeout(() => b.classList.remove('ok'), 1600); } catch {}
  });
}

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Weak devices (reduced motion, little memory or few cores) keep the edge glow and the orb still; a hidden
// tab pauses them.
if (reduce || (navigator.deviceMemory && navigator.deviceMemory <= 4) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4)) document.documentElement.classList.add('lite');
document.addEventListener('visibilitychange', () => document.documentElement.classList.toggle('tab-hidden', document.hidden));
const IO = 'IntersectionObserver' in window;

// drawings loop only while their section is on screen
if (IO) {
  const io = new IntersectionObserver((list) => { for (const e of list) e.target.classList.toggle('off', !e.isIntersecting); }, { rootMargin: '80px 0px' });
  for (const s of document.querySelectorAll('.hero, .sec')) io.observe(s);
}

// the chapter bar marks the chapter on screen and keeps its link in view
const links = new Map([...document.querySelectorAll('.chapters a')].map((a) => [a.hash.slice(1), a]));
if (IO && links.size) {
  let on = null;
  const spy = new IntersectionObserver((list) => {
    for (const e of list) {
      if (!e.isIntersecting) continue;
      const a = links.get(e.target.dataset.chapter);
      if (!a || a === on) continue;
      if (on) on.removeAttribute('aria-current');
      a.setAttribute('aria-current', 'true');
      on = a;
      const bar = a.closest('ol');
      if (bar && bar.scrollWidth > bar.clientWidth) bar.scrollTo({ left: a.offsetLeft - 12, behavior: reduce ? 'auto' : 'smooth' });
    }
  }, { rootMargin: '-45% 0px -50% 0px' });
  for (const s of document.querySelectorAll('[data-chapter]')) spy.observe(s);
}

// the scripted chat: the visitor's request is typed, the thinking chip shows, the answer streams word
// by word and the result card appears. Hover pauses, Replay starts over, reduced motion shows the end.
const CJK = '぀-ヿ㐀-鿿가-힯＀-￯';
const TOKEN = new RegExp(`[${CJK}]{1,2}|[^\\s${CJK}]+\\s*|\\s+`, 'g');
function words(el) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walk.nextNode()) nodes.push(walk.currentNode);
  for (const n of nodes) {
    const frag = document.createDocumentFragment();
    for (const t of n.textContent.match(TOKEN) || []) {
      const s = document.createElement('span');
      s.className = 'w';
      s.textContent = t;
      frag.append(s);
    }
    n.replaceWith(frag);
  }
}

// typing anywhere on the page wakes the glow for a moment
let typingTimer = 0;
function typing() {
  document.documentElement.classList.add('typing');
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => document.documentElement.classList.remove('typing'), 700);
}

function chat(root) {
  const tabs = [...root.querySelectorAll('[data-i]')];
  const scenes = [...root.querySelectorAll('[data-scn]')];
  const win = root.querySelector('.cd-win');
  const typed = root.querySelector('.cd-typed');
  let cur = 0, run = 0, seen = false, hover = false, visible = false;
  const select = (i) => {
    cur = i;
    tabs.forEach((t, k) => t.setAttribute('aria-pressed', String(k === i)));
    scenes.forEach((s, k) => s.classList.toggle('on', k === i));
  };
  for (const t of tabs) t.addEventListener('click', () => (reduce ? select(+t.dataset.i) : play(+t.dataset.i)));
  if (reduce || !IO) {
    root.querySelector('[data-ask]')?.addEventListener('submit', (e) => { e.preventDefault(); select((cur + 1) % scenes.length); });
    return;
  }
  root.classList.add('anim');
  for (const el of root.querySelectorAll('.msg.a, .cap')) words(el);
  const paused = () => hover || !visible || document.hidden;
  const sleep = (ms, id) => new Promise((done) => {
    let left = ms, last = performance.now();
    const tick = () => {
      if (id !== run) return done(false);
      const now = performance.now();
      if (!paused()) left -= now - last;
      last = now;
      if (left <= 0) return done(true);
      setTimeout(tick, Math.min(left, 120));
    };
    setTimeout(tick, Math.min(ms, 120));
  });
  async function play(i) {
    const id = ++run;
    select(i);
    const parts = [...scenes[i].children];
    for (const p of parts) { p.classList.add('hid'); p.classList.remove('pop', 'done'); }
    for (const w of scenes[i].querySelectorAll('.w')) w.classList.remove('on');
    typed.value = '';
    for (const p of parts) {
      if (p.matches('.msg.u')) {
        for (const ch of p.textContent.trim().match(/[\s\S]/gu) || []) {
          if (!(await sleep(ch === ' ' ? 90 : 35 + Math.random() * 70, id))) return;
          typed.value += ch;
        }
        if (!(await sleep(380, id))) return;
        typed.value = '';
        p.classList.remove('hid');
        p.classList.add('pop');
      } else if (p.matches('.think')) {
        p.classList.remove('hid');
        if (!(await sleep(1200, id))) return;
        p.classList.add('done');
      } else if (p.matches('.msg.a, .cap')) {
        p.classList.remove('hid');
        document.documentElement.classList.add('speaking');
        for (const w of p.querySelectorAll('.w')) {
          if (!(await sleep(w.textContent.trim() ? 42 : 0, id))) { document.documentElement.classList.remove('speaking'); return; }
          w.classList.add('on');
        }
        document.documentElement.classList.remove('speaking');
      } else {
        if (!(await sleep(300, id))) return;
        p.classList.remove('hid');
        p.classList.add('pop');
        if (!(await sleep(700, id))) return;
      }
    }
    if (await sleep(4500, id)) play((cur + 1) % scenes.length);
  }
  root.querySelector('.cd-replay')?.addEventListener('click', () => play(cur));
  // the visitor can type: autoplay stops while they write, and Send plays the closest scripted answer with
  // their own words as the question
  const form = root.querySelector('[data-ask]');
  const asked = scenes.map((s) => s.querySelector('.msg.u')?.textContent || '');
  const terms = (t) => new Set((t.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []));
  if (form) {
    typed.addEventListener('focus', () => { run++; typed.value = ''; });
    typed.addEventListener('input', () => typing());
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = typed.value.trim();
      if (!q) return;
      const want = terms(q);
      let best = (cur + 1) % scenes.length, top = 0;
      asked.forEach((a, k) => {
        let n = 0;
        for (const w of terms(a + ' ' + (tabs[k]?.textContent || ''))) if (want.has(w)) n++;
        if (n > top) { top = n; best = k; }
      });
      const u = scenes[best].querySelector('.msg.u');
      if (u) u.textContent = q;
      typed.value = '';
      typed.blur();
      play(best);
    });
  }
  win.addEventListener('pointerenter', () => { hover = true; });
  win.addEventListener('pointerleave', () => { hover = false; });
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible && !seen) { seen = true; play(0); }
  }, { threshold: 0.35 }).observe(win);
}
for (const root of document.querySelectorAll('[data-chat]')) chat(root);

// A sleep that only counts time while the demo can be seen; it resolves false when the demo restarted.
function clock(paused) {
  let run = 0;
  const sleep = (ms, id) => new Promise((done) => {
    let left = ms, last = performance.now();
    const tick = () => {
      if (id !== run) return done(false);
      const now = performance.now();
      if (!paused()) left -= now - last;
      last = now;
      if (left <= 0) return done(true);
      setTimeout(tick, Math.min(left, 100));
    };
    setTimeout(tick, Math.min(ms, 100));
  });
  return { sleep, next: () => ++run };
}

const pad = (n) => String(n).padStart(2, '0');

function demo(root) {
  const kind = root.dataset.demo;
  const at = [...root.querySelectorAll('[data-at]')];
  const typed = [...root.querySelectorAll('[data-type]')].map((el) => ({ el, full: el.textContent }));
  const cap = root.parentElement && root.parentElement.querySelector('.demo-cap');
  let visible = false;
  const paused = () => !visible || document.hidden;
  const c = clock(paused);
  const show = (k) => { for (const e of at) e.classList.toggle('on', +e.dataset.at <= k); };

  // video: the playhead moves over ten seconds of timeline, the preview and the caption follow it
  if (kind === 'video') {
    const scenes = [...root.querySelectorAll('.vt-view svg')];
    const caps = [...root.querySelectorAll('.capt')];
    const clips = [...root.querySelectorAll('.vt-row:first-child > i')];
    const head = root.querySelector('.vt-head');
    const tc = root.querySelector('[data-tc]');
    const tl = root.querySelector('.vt-tl');
    const LEN = 10, CUTS = [3.2, 5.6], CAPS = [3, 5.6];
    const which = (t, cuts) => (t < cuts[0] ? 0 : t < cuts[1] ? 1 : 2);
    const draw = (t) => {
      const w = tl.clientWidth - 28;
      head.style.transform = `translateX(${(t / LEN) * w}px)`;
      const i = which(t, CUTS), k = which(t, CAPS);
      scenes.forEach((e, n) => e.classList.toggle('on', n === i));
      clips.forEach((e, n) => e.classList.toggle('on', n === i));
      caps.forEach((e, n) => e.classList.toggle('on', n === k));
      tc.textContent = `00:${pad(Math.floor(t))}:${pad(Math.floor((t % 1) * 30))}`;
    };
    if (reduce || !IO) { draw(8); cap && cap.classList.add('idle'); return; }
    let t = 0, last = 0, raf = 0;
    const frame = (now) => {
      raf = 0;
      if (paused()) { last = 0; return; }
      if (last) t = (t + (now - last) / 1000) % LEN;
      last = now;
      draw(t);
      raf = requestAnimationFrame(frame);
    };
    const wake = () => { if (!raf && !paused()) raf = requestAnimationFrame(frame); };
    document.addEventListener('visibilitychange', wake);
    addEventListener('resize', () => draw(t));
    draw(0);
    watch(root, (v) => { visible = v; wake(); });
    return;
  }

  // Chirp: a new post arrives at the top every few seconds and someone likes a post
  if (kind === 'feed') {
    const list = root.querySelector('.feed');
    if (reduce || !IO) { cap && cap.classList.add('idle'); return; }
    let started = false;
    const loop = async (id) => {
      for (let n = 0; ; n++) {
        if (!(await c.sleep(3200, id))) return;
        const post = list.lastElementChild;
        post.classList.remove('seen', 'liked', 'new');
        list.prepend(post);
        void post.offsetWidth;
        post.classList.add('new');
        if (!(await c.sleep(1400, id))) return;
        post.classList.add('seen');
        const other = list.children[1 + (n % 3)];
        if (other) { other.classList.remove('liked'); void other.offsetWidth; other.classList.add('liked'); }
        if (other) countUp(other.querySelector('.lk'), 3 + Math.floor(Math.random() * 40));
      }
    };
    watch(root, (v) => { visible = v; if (v && !started) { started = true; loop(c.next()); } });
    return;
  }

  // the simulated world: a truther thread and a prayer thread, one post at a time, then the other thread.
  // The tabs switch threads by hand; reduced motion shows each thread complete.
  if (kind === 'world') {
    const tabs = [...root.querySelectorAll('[data-t]')];
    const thr = [...root.querySelectorAll('[data-thr]')];
    const who = [...root.querySelectorAll('[data-who]')];
    const typing = root.querySelector('.typing');
    const select = (i) => {
      tabs.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
      thr.forEach((l, k) => l.classList.toggle('on', k === i));
      who.forEach((w, k) => { w.hidden = k !== i; });
    };
    const anim = !(reduce || !IO);
    let started = false, id = 0;
    const play = async (i, run) => {
      for (;;) {
        select(i);
        const items = [...thr[i].children];
        for (const li of items) li.classList.remove('on');
        for (const li of items) {
          typing.style.visibility = 'visible';
          if (!(await c.sleep(li.classList.contains('note') ? 900 : 1500, run))) return;
          li.classList.add('on');
        }
        typing.style.visibility = 'hidden';
        if (!(await c.sleep(5200, run))) return;
        i = (i + 1) % thr.length;
      }
    };
    for (const b of tabs) b.addEventListener('click', () => { const i = +b.dataset.t; if (anim) { id = c.next(); play(i, id); } else select(i); });
    if (!anim) { cap && cap.classList.add('idle'); return; }
    root.classList.add('anim');
    for (const l of thr) for (const li of l.children) li.classList.remove('on');
    watch(root, (v) => { visible = v; if (v && !started) { started = true; id = c.next(); play(0, id); } });
    return;
  }

  // the routine: the tray clock reaches 10:00, the routine runs and its notice slides in
  if (kind === 'routine') {
    const clockEl = root.querySelector('[data-clock]');
    const row = root.querySelector('[data-fire]');
    const ring = root.querySelector('[data-ring]');
    const fire = (on) => { row.classList.toggle('fire', on); ring.classList.toggle('ring', on); };
    if (reduce || !IO) { fire(true); cap && cap.classList.add('idle'); return; }
    root.classList.add('anim');
    let started = false;
    const loop = async (id) => {
      for (;;) {
        fire(false); show(0);
        for (let sec = 55; sec < 60; sec++) {
          clockEl.textContent = `09:59:${sec}`;
          if (!(await c.sleep(1000, id))) return;
        }
        clockEl.textContent = '10:00:00';
        fire(true);
        if (!(await c.sleep(600, id))) return;
        show(2);
        if (!(await c.sleep(6500, id))) return;
      }
    };
    show(0);
    clockEl.textContent = '09:59:55';
    watch(root, (v) => { visible = v; if (v && !started) { started = true; loop(c.next()); } });
    return;
  }

  // step demos (Pix, terminal): data-beats lists the wait before each step, the last one is the pause
  // before it plays again. Step 1 types the [data-type] text, [data-press] is pressed at its step.
  const beats = (root.dataset.beats || '').split(/\s+/).filter(Boolean).map(Number);
  const press = root.querySelector('[data-press]');
  if (reduce || !IO || !beats.length) { cap && cap.classList.add('idle'); return; }
  root.classList.add('anim');
  let started = false;
  const reset = () => { show(0); for (const t of typed) t.el.textContent = ''; };
  const loop = async (id) => {
    for (;;) {
      reset();
      for (let k = 1; k < beats.length; k++) {
        if (!(await c.sleep(beats[k - 1], id))) return;
        if (k === 1) {
          for (const t of typed) {
            for (const ch of t.full) {
              if (!(await c.sleep(ch === ' ' ? 80 : 40 + Math.random() * 60, id))) return;
              t.el.textContent += ch;
            }
          }
        }
        if (press && +press.dataset.press === k) {
          press.classList.add('press');
          if (!(await c.sleep(160, id))) return;
          press.classList.remove('press');
        }
        show(k);
      }
      if (!(await c.sleep(beats[beats.length - 1], id))) return;
    }
  };
  reset();
  watch(root, (v) => { visible = v; if (v && !started) { started = true; loop(c.next()); } });
}

// a like count climbs by n, keeping the page's own thousands separator
function countUp(el, n) {
  const node = el && [...el.childNodes].find((x) => x.nodeType === 3 && /\d/.test(x.textContent));
  if (!node) return;
  const raw = node.textContent;
  const sep = (raw.match(/\d([^\d\s])\d{3}/) || [])[1] || '';
  const from = parseInt(raw.replace(/\D/g, ''), 10) || 0;
  const fmt = (v) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / 700);
    node.textContent = ' ' + fmt(Math.round(from + n * (1 - (1 - k) ** 3)));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function watch(el, fn) {
  new IntersectionObserver(([e]) => fn(e.isIntersecting), { threshold: 0.3 }).observe(el);
}
for (const root of document.querySelectorAll('[data-demo]')) demo(root);

// The edge glow leans toward the pointer: a soft spot of light on the ring nearest to it. One write per frame.
const edge = document.querySelector('.edge');
if (edge && !reduce && matchMedia('(pointer: fine)').matches) {
  let fx = 0, fy = 0, queued = false;
  addEventListener('pointermove', (e) => {
    fx = e.clientX; fy = e.clientY;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; edge.style.setProperty('--px', fx + 'px'); edge.style.setProperty('--py', fy + 'px'); edge.classList.add('pt'); });
  }, { passive: true });
  document.addEventListener('pointerleave', () => edge.classList.remove('pt'));
}

// sections, cards and screenshots rise in as they reach the screen, once
if (IO && !reduce) {
  const items = document.querySelectorAll('.sec .head, .sec .card, .sec .shot, .sec .cdemo, .sec .demo');
  const rv = new IntersectionObserver((list) => {
    for (const e of list) if (e.isIntersecting) { e.target.classList.add('in'); rv.unobserve(e.target); }
  }, { rootMargin: '0px 0px -8% 0px' });
  for (const el of items) { el.classList.add('rv'); rv.observe(el); }
  // screenshots drift a little against the scroll
  const shots = [...document.querySelectorAll('.shot img')];
  if (shots.length) {
    let q = false;
    const drift = () => {
      q = false;
      const h = innerHeight;
      for (const img of shots) {
        const r = img.getBoundingClientRect();
        if (r.bottom < 0 || r.top > h) continue;
        img.style.transform = `translate3d(0, ${((r.top + r.height / 2 - h / 2) / h * -18).toFixed(1)}px, 0) scale(1.04)`;
      }
    };
    addEventListener('scroll', () => { if (!q) { q = true; requestAnimationFrame(drift); } }, { passive: true });
    drift();
  }
}
