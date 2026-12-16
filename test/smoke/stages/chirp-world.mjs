// Smoke stage "chirp-world": the living Chirp world (src/chirp/core) in the PACKAGED app with the tiny chat model,
// in fast mode with five characters. Everything is read from the engine's state and its live frames over the
// WebSocket, plus the Chirp window in the app page. Steps:
//   cast         the world wakes with its starter cast and is cut to five characters (the others are removed)
//   picture      one of them posts a picture now (chirp.character.post kind image): the post shows a pending
//                picture, the picture engine makes it and the post turns ready with a valid PNG. Skipped with
//                the engine's reason only where the image stage is skipped too (virtual Mac GPU)
//   fast world   at 60x, with skips forward: new root posts by the characters, at least one character replying
//                to another, and likes by characters, each also seen as chirp.post / chirp.react frames
//   your reply   the user replies to a character's post naming them: that character answers the user's reply
//                (author, reply to, @user mention, a reply notification), its chirp.post frame arrives live, and
//                with a model loaded the world's text streamed (chirp.stream frames)
//   window       the Chirp window opens in the app page with feed cards, and a chirp posted through the engine
//                appears in the open feed without a reload
//   time travel  the user posts, then branches a "what if" world from today without that chirp: today's
//                snapshot is listed and holds the chirp, the branch opens without it (and without its replies),
//                keeps the world's settings, and the main world opens again with it
// The stage leaves the world paused, without pictures, so later stages have the model and the CPU.
import { tools, collect, openPage } from '../lib/stage.mjs';
import { checkPng } from '../lib/validate.mjs';
import { prepare, rest, until, stepper, sleep } from '../lib/chirp.mjs';

const ME = 'me';
const KEEP = 5;
/** Archetypes whose posts can be pictures (src/chirp/core/sim.js), kept first so the cast can post one. */
const PICTURE_KINDS = ['custom', 'chef', 'anime', 'designer', 'musician', 'gamer', 'conspiracy', 'oldman'];

export default async function stage(ctx) {
  const { cmd } = tools(ctx);
  const detail = {};
  const step = stepper(detail, ctx.log);
  const problems = [];
  const check = (cond, msg) => { if (!cond) problems.push(msg); return !!cond; };
  const frames = collect(ctx.client, (type, d) => (type.startsWith('chirp.') ? { type, d, at: Date.now() } : null));
  const seen = (type, f = () => true) => frames.list.filter((x) => x.type === type && f(x.d));

  try {
    /* ---------- five characters, fast ---------- */
    const st0 = await prepare(cmd, { light: true, brain: 'auto', speed: 60, running: true, tone: 'normal', budget: { textPerHour: 600, imagesPerDay: 8 } });
    const ranked = [...st0.cast].sort((a, b) => PICTURE_KINDS.includes(b.archetype) - PICTURE_KINDS.includes(a.archetype));
    const keep = ranked.slice(0, KEEP);
    for (const c of ranked.slice(KEEP)) await cmd('chirp.character.remove', { id: c.id });
    const cast = (await cmd('chirp.characters')).cast;
    const ids = new Set(cast.map((c) => c.id));
    check(cast.length === KEEP && keep.every((c) => ids.has(c.id)), `the cast is not the five kept characters: ${[...ids]}`);
    const st = await cmd('chirp.state');
    const hasModel = !!st.model?.has;
    step('cast', { cast: [...ids], model: st.model, speed: st.settings.speed, sim: st.sim?.running });

    /* ---------- a picture post ---------- */
    const picture = picturePost(ctx, cmd, keep.find((c) => PICTURE_KINDS.includes(c.archetype)) || keep[0], seen);

    /* ---------- the world moves ---------- */
    const simStart = st.clock.now;
    const tWorld = Date.now();
    let world = null;
    try {
      world = await until('posts, replies and likes by the characters', async () => {
        await cmd('chirp.skip', { minutes: 60 }, 240000);
        const items = (await cmd('chirp.feed', { limit: 100, replies: true, mode: 'latest' })).items.filter((p) => p.at >= simStart && ids.has(p.authorId));
        const roots = items.filter((p) => !p.replyTo);
        const replies = items.filter((p) => p.replyTo);
        // likes: the live frames, or (without the socket) the likes kept on the posts
        const framed = seen('chirp.react', (d) => d.on && d.kind === 'like' && ids.has(d.who));
        const likes = framed.length ? framed : (await cmd('chirp.feed', { limit: 100, mode: 'latest' })).items.filter((p) => p.at >= simStart && (p.likes || []).some((x) => ids.has(x)));
        return roots.length >= 3 && replies.length >= 1 && likes.length >= 1 ? { roots, replies, likes } : null;
      }, 300000, 200);
    } catch (err) { problems.push(err.message); }
    if (world) {
      const postFrames = seen('chirp.post', (d) => ids.has(d.authorId) && d.at >= simStart);
      check(world.roots.every((p) => postFrames.some((f) => f.d.id === p.id)) || postFrames.length >= world.roots.length, 'character posts did not all arrive as chirp.post frames');
      step('fast world', { seconds: Math.round((Date.now() - tWorld) / 1000), posts: world.roots.length, replies: world.replies.length, likes: world.likes.length, postFrames: postFrames.length, sample: world.roots[0]?.text?.slice(0, 80) });
    }

    /* ---------- the user replies, the character answers ---------- */
    const target = (await cmd('chirp.feed', { limit: 50, mode: 'latest' })).items.find((p) => ids.has(p.authorId) && !p.replyTo);
    if (check(target, 'no character post to reply to')) {
      const author = cast.find((c) => c.id === target.authorId);
      const myHandle = st.me?.handle || 'you';
      const tReply = Date.now();
      const mine = await cmd('chirp.post', { text: `@${author.handle} Concordo com voce! O que mais voce acha disso?`, replyTo: target.id });
      let answer = null;
      try {
        answer = await until(`${author.id} answers the user's reply`, async () => (await cmd('chirp.thread', { id: mine.id })).replies.find((r) => r.authorId === author.id), 240000, 1000);
      } catch (err) { problems.push(err.message); }
      if (answer) {
        check(answer.replyTo === mine.id && answer.ai === true, `the answer is not an AI reply to the user's chirp: ${JSON.stringify({ replyTo: answer.replyTo, ai: answer.ai })}`);
        check(new RegExp(`@${myHandle}\\b`, 'i').test(answer.text), `the answer does not address @${myHandle}: ${answer.text.slice(0, 120)}`);
        check(answer.text.replace(/@\w+/g, '').trim().length > 0, 'the answer is empty');
        const live = seen('chirp.post', (d) => d.id === answer.id)[0];
        check(live, 'the answer did not arrive as a chirp.post frame');
        const notes = (await cmd('chirp.notifications')).list;
        check(notes.some((n) => n.kind === 'reply' && n.postId === answer.id), 'no reply notification for the answer');
        const typed = seen('chirp.typing', (d) => d.on && d.characterId === author.id && d.replyTo === mine.id)[0];
        const streamed = typed ? seen('chirp.stream', (d) => d.key === typed.d.key).length : 0;
        step('your reply', { to: author.id, seconds: Math.round(((live?.at || Date.now()) - tReply) / 1000), viaModel: !!typed, streamedTokens: streamed, text: answer.text.slice(0, 120) });
      }
      if (hasModel) check(seen('chirp.stream').length > 0, 'a model is loaded but no chirp.stream frame (live model text) arrived');
    }

    /* ---------- the user posts on the feed, someone answers (owner report: nobody answered) ---------- */
    {
      const tPost = Date.now();
      const top = await cmd('chirp.post', { text: 'Qual o melhor anime da temporada? Quero indicacoes, e voces acham que Rust vale a pena?' });
      let first = null;
      try {
        first = await until('a character answers the user post', async () => (await cmd('chirp.thread', { id: top.id })).replies.find((r) => r.authorId !== top.authorId), 180000, 1000);
      } catch (err) { problems.push(err.message); }
      if (first) step('your post', { seconds: Math.round((Date.now() - tPost) / 1000), by: first.authorId, text: first.text.slice(0, 120) });
    }

    /* ---------- the Chirp window shows the feed live ---------- */
    detail.window = await windowCheck(ctx, cmd, check);

    /* ---------- the picture post finishes ---------- */
    detail.picture = await picture.catch((err) => ({ ok: false, error: err.message }));
    if (detail.picture.skipped) step('picture skipped', detail.picture);
    else {
      check(detail.picture.ok, `picture post: ${detail.picture.error}`);
      step('picture', detail.picture);
    }

    /* ---------- time travel: snapshot and branch ---------- */
    await cmd('chirp.settings', { light: true, speed: 5 });
    const pivot = await cmd('chirp.post', { text: `Chirp do teste de viagem no tempo ${Date.now().toString(36)}` });
    await sleep(1500);
    const br = await cmd('chirp.history.branch', { without: pivot.id }, 120000);
    check(/^br_[a-z0-9]+$/.test(br.id) && br.world?.world === br.id, `the branch did not open as its own world: ${JSON.stringify({ id: br.id, world: br.world?.world })}`);
    check(br.world?.settings?.light === true && br.world?.settings?.speed === 5, `the branch did not keep the world's settings: ${JSON.stringify(br.world?.settings)}`);
    const inBranch = (await cmd('chirp.feed', { limit: 100, replies: true, mode: 'latest' })).items;
    check(!inBranch.some((p) => p.id === pivot.id || p.replyTo === pivot.id), 'the branch still has the chirp it was made without');
    check(inBranch.some((p) => ids.has(p.authorId)), 'the branch lost the world before the chirp');
    const notThere = await cmd('chirp.thread', { id: pivot.id }).then(() => false, (err) => err.code === 'not_found');
    check(notThere, 'the chirp is still reachable in the branch');
    const worlds = (await cmd('chirp.worlds')).list;
    check(worlds.some((w) => w.id === br.id && w.open) && worlds.some((w) => w.id === 'main'), `chirp.worlds does not list the open branch and main: ${JSON.stringify(worlds).slice(0, 200)}`);
    const back = await cmd('chirp.world.open', { id: 'main' }, 120000);
    check(back.world === 'main', `back to ${back.world}, expected main`);
    const again = await cmd('chirp.thread', { id: pivot.id }).catch(() => null);
    check(again?.post?.id === pivot.id, 'the main world lost the chirp');
    const days = await cmd('chirp.history.days');
    check(days.days.includes(br.day), `the snapshot of ${br.day} is not listed (${days.days})`);
    const snap = await cmd('chirp.history.day', { day: br.day });
    check(snap.posts.some((p) => p.id === pivot.id), 'the day snapshot does not hold the chirp');
    step('time travel', { branch: br.id, day: br.day, branchPosts: inBranch.length, snapshotPosts: snap.count, worlds: worlds.length });
  } finally {
    frames.off();
    await rest(cmd);
  }
  detail.frames = Object.fromEntries([...new Set(frames.list.map((f) => f.type))].map((t) => [t, frames.list.filter((f) => f.type === t).length]));
  detail.problems = problems;
  return { ok: problems.length === 0, detail };
}

/** A picture post: asked now, awaited later. Resolves { ok, ... } or { skipped, reason }. */
async function picturePost(ctx, cmd, who, seen) {
  const img = await cmd('image.status').catch(() => null);
  if (!img?.ready) {
    // the picture runtime and a model come from the image stage; with them missing the world can only post text
    await cmd('chirp.settings', { light: false });
    const r = await cmd('chirp.character.post', { id: who.id, kind: 'image' });
    const code = await settledCode(cmd, r);
    if (code === 'virtual_gpu') return { skipped: true, reason: 'virtual Mac GPU: the picture engine says so, as in the image stage', code };
    return { ok: false, error: `no picture model is ready (image.status ready: ${img?.ready}, runtime ${img?.runtime?.installed}, model ${img?.model}): the image stage installs it` };
  }
  await cmd('chirp.settings', { light: false });
  const t0 = Date.now();
  const r = await cmd('chirp.character.post', { id: who.id, kind: 'image' });
  const p = r.post;
  if (p.kind !== 'image' || p.media?.status !== 'pending') {
    const code = await settledCode(cmd, r);
    if (code === 'virtual_gpu') return { skipped: true, reason: 'virtual Mac GPU: the picture engine says so, as in the image stage', code };
    return { ok: false, error: `the picture post was not queued: kind ${p.kind}, media ${JSON.stringify(p.media)}, pictures ${JSON.stringify(r.pictures)}` };
  }
  const done = await until('the picture of the post is ready', async () => {
    const t = await cmd('chirp.thread', { id: p.id });
    const m = t.post.media;
    if (m?.status === 'failed') throw Object.assign(new Error(`the picture failed: ${JSON.stringify((await cmd('chirp.state')).media)}`), { hard: true });
    if (!m && t.post.kind === 'text') {
      const code = (await cmd('chirp.state')).media?.lastCode;
      if (code === 'virtual_gpu') return { skipped: true, code };
      throw Object.assign(new Error(`the picture was dropped (${code})`), { hard: true });
    }
    return m?.status === 'ready' && m.imageId ? m : null;
  }, 900000, 2000);
  if (done.skipped) return { skipped: true, reason: 'virtual Mac GPU: the picture engine says so, as in the image stage', code: done.code };
  const { bytes, type } = await ctx.client.getBytes(`/api/image/file?id=${encodeURIComponent(done.imageId)}`);
  const v = checkPng(bytes);
  const updates = seen('chirp.update', (d) => d.id === p.id && d.media?.status === 'ready').length;
  return { ok: v.ok && updates > 0, error: !v.ok ? `not a valid PNG: ${v.error}` : updates ? null : 'the ready picture did not arrive as a chirp.update frame', post: p.id, by: who.id, seconds: Math.round((Date.now() - t0) / 1000), png: { width: v.width, height: v.height, bytes: bytes.length, type } };
}

/** The picture error code of the world after a post asked for one (waits for the queue to try). */
async function settledCode(cmd, r) {
  if (r.pictures?.lastCode) return r.pictures.lastCode;
  try {
    return await until('the picture queue tried', async () => { const m = (await cmd('chirp.state')).media; return m && !m.busy && !m.queued ? (m.lastCode || 'none') : null; }, 120000, 1000);
  } catch { return null; }
}

/** The Chirp window in the app page: feed cards, and a new chirp shows up live. */
async function windowCheck(ctx, cmd, check) {
  const { page, why } = await openPage(ctx);
  if (!page) { check(false, `the Chirp window was not checked: ${why}`); return { checked: false, why }; }
  await page.waitForFunction(() => typeof globalThis.hivedeskChirp?.open === 'function', null, { timeout: 20000 }).catch(() => {});
  const opened = await page.evaluate(() => { const g = globalThis.hivedeskChirp; if (!g?.open) return false; g.open(); return true; }).catch(() => false);
  if (!check(opened, 'the app page has no Chirp window (hivedeskChirp.open)')) return { checked: false };
  const cards = await page.waitForFunction(() => document.querySelectorAll('.chp .chp-card').length, null, { timeout: 30000, polling: 250 }).then((h) => h.jsonValue()).catch(() => 0);
  check(cards > 0, 'the Chirp window shows no feed cards');
  const text = `Ao vivo no Chirp ${Date.now().toString(36)}`;
  const t0 = Date.now();
  await cmd('chirp.post', { text });
  const live = await page.waitForFunction((x) => [...document.querySelectorAll('.chp .chp-card')].some((c) => c.textContent.includes(x)), text, { timeout: 20000, polling: 200 }).then(() => true).catch(() => false);
  check(live, 'a new chirp did not appear in the open feed without a reload');
  try { await page.screenshot({ path: `${ctx.out}/chirp-window.png` }); } catch { /* a picture of the window is a bonus */ }
  // the look for review: the More sheet at desktop size, then the feed at phone width
  try {
    const more = await page.$('.chp-navb[aria-haspopup="dialog"]');
    if (more) { await more.click(); await page.waitForTimeout(400); await page.screenshot({ path: `${ctx.out}/chirp-more.png` }); await page.keyboard.press('Escape'); }
    const vp = page.viewportSize();
    for (const w of [1920, 390]) {
      await page.setViewportSize({ width: w, height: w > 1000 ? 1080 : 844 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${ctx.out}/chirp-${w}.png` });
    }
    if (vp) await page.setViewportSize(vp);
  } catch { /* pictures are a bonus */ }
  await page.keyboard.press('Escape').catch(() => {});
  return { checked: true, cards, live, ms: Date.now() - t0 };
}
