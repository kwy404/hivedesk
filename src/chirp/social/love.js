// Love life of the Chirp world: crush, flirting, dating, official, engaged (proposal post), married (a wedding
// event everyone attends and comments on, then honeymoon posts), fights, jealousy, cheating caught with leaked
// screenshots (friends pick sides), breakup, divorce, getting back together and moving on. The affection meters
// of the core drive every step. The user can date characters too; each character has their own will and decides
// yes, no, "not yet" or nothing at all (ghosting), and can end it.
import { ME, newId, fail, sheetOf, castOf, feel, bump, trait, speak, post, chance, pick, pairKey, stateBox, imagePrompt, picture, postWithPicture, DAY } from './util.js';

export const STATES = ['crush', 'flirting', 'dating', 'official', 'engaged', 'married', 'broken_up', 'divorced'];
const TOGETHER = ['dating', 'official', 'engaged', 'married'];
const NEXT = { flirting: 'dating', dating: 'official', official: 'engaged', engaged: 'married' };
const MIN_STAY = { crush: 0.5 * DAY, flirting: 1 * DAY, dating: 3 * DAY, official: 7 * DAY, engaged: 5 * DAY };
/** What the user can ask a character. */
export const ASKS = ['date', 'official', 'propose', 'marry', 'breakup', 'reconcile'];

/** @param {object} ctx { chirp, live, now, r, wait, later, dms, adult } */
export function createLove(ctx) {
  const { chirp, live } = ctx;
  const box = stateBox(chirp, 'social.love', () => ({ pairs: {}, crushes: {}, affairs: {} }));
  const S = () => box.get() || { pairs: {}, crushes: {}, affairs: {} };

  const pairOf = (a, b) => S().pairs[pairKey(a, b)] || null;
  const activeOf = (id) => Object.values(S().pairs).find((p) => (p.a === id || p.b === id) && TOGETHER.includes(p.state)) || null;
  const partner = (p, id) => (p.a === id ? p.b : p.a);
  const minFeel = (a, b) => { const x = feel(chirp, a, b), y = feel(chirp, b, a); return { affection: Math.min(x.affection, y.affection), attraction: Math.min(x.attraction, y.attraction), irritation: Math.max(x.irritation, y.irritation), trust: Math.min(x.trust, y.trust) }; };
  const nameOf = (id) => (id === ME ? 'the User' : sheetOf(chirp, id)?.name || id);
  const tellNarrator = (kind, data) => {
    live('chirp.event', { kind: `love.${kind}`, ...data, at: ctx.now() });
    try { chirp.emit?.('love', { kind, ...data }); } catch { /* core without emit */ }
  };

  async function setState(a, b, state, why = '') {
    const st = S();
    const k = pairKey(a, b);
    const p = st.pairs[k] || (st.pairs[k] = { a, b, state: null, since: 0, history: [], fights: 0, jealousy: 0, honeymoonUntil: 0 });
    p.state = state; p.since = ctx.now();
    p.history.push({ state, at: p.since, why });
    if (p.history.length > 40) p.history.splice(0, p.history.length - 40);
    await box.save();
    tellNarrator(state, { a, b, why });
    return p;
  }

  async function sayPost(id, kind, context, extra = {}) {
    const text = await speak(chirp, { characterId: id, kind: `love.${kind}`, context, maxTokens: 90 });
    if (!text) return null;
    const data = { authorId: id, text, kind: extra.photo ? 'photo' : 'text', tab: extra.tab || 'feed', replyTo: extra.replyTo, meta: { love: kind, ...(extra.meta || {}) } };
    if (!extra.photo) return post(chirp, data);
    return postWithPicture(chirp, data, couplePrompt(id, extra.with, extra.photo), id);
  }
  /** A couple picture: both clearly adult, original, never a real person. */
  function couplePrompt(a, b, scene) {
    const sb = b && b !== ME ? sheetOf(chirp, b) : null;
    return imagePrompt(sheetOf(chirp, a), `${scene}${sb ? `, together with another original adult (${sb.look?.hair || ''} ${sb.look?.build || ''})` : ''}`);
  }
  /** Friends comment on a big moment (wedding, proposal, leak): the ones closest to the couple. */
  async function crowd(postRef, a, b, hint, n = 3) {
    if (!postRef?.id) return [];
    const near = castOf(chirp).filter((c) => c.id !== a && c.id !== b)
      .map((c) => ({ c, w: feel(chirp, c.id, a).affection + (b === ME ? 0 : feel(chirp, c.id, b).affection) + ctx.r() * 40 })).sort((x, y) => y.w - x.w).slice(0, n);
    const out = [];
    for (const { c } of near) out.push(await sayPost(c.id, 'comment', `${hint} Write your short reply to the post by ${nameOf(a)}.`, { replyTo: postRef.id }));
    return out.filter(Boolean);
  }

  /** Would this character take this step with the user? Their own will: yes, no, slow or ghost. */
  function consent(id, step) {
    const c = sheetOf(chirp, id);
    const f = feel(chirp, id, ME);
    const p = pairOf(id, ME);
    const other = activeOf(id);
    const loyal = trait(c, 'c') * 0.6 + trait(c, 'a') * 0.4;
    if (step === 'breakup' || step === 'reconcile') {
      if (step === 'reconcile') return f.affection >= 55 && f.irritation < 50 ? 'yes' : f.irritation > 70 ? 'ghost' : 'no';
      return 'yes';
    }
    if (f.irritation >= 70) return trait(c, 'a') < 0.4 ? 'ghost' : 'no';
    if (other && partner(other, id) !== ME) return loyal > 0.5 ? 'taken' : f.attraction >= 75 ? 'yes' : 'taken';
    const need = { date: [45, 50, 30], official: [65, 60, 50], propose: [80, 70, 70], marry: [80, 70, 70] }[step] || [50, 50, 30];
    const want = f.affection >= need[0] && f.attraction >= need[1] && f.trust >= need[2];
    const slowKind = trait(c, 'c') > 0.65 || trait(c, 'o') < 0.35;
    const tooSoon = p && MIN_STAY[p.state] && ctx.now() - p.since < MIN_STAY[p.state] * (slowKind ? 1.5 : 1);
    if (!want) return f.affection >= need[0] - 15 ? 'slow' : 'no';
    if (tooSoon) return 'slow';
    return 'yes';
  }

  return {
    box,
    async load() { await box.load(); },
    pairOf, activeOf,
    /** Relationship status for a profile: { status, partnerId, since } ('single' when no one). */
    statusOf(id) {
      const p = activeOf(id);
      if (p) return { status: p.state, partnerId: partner(p, id), since: p.since, honeymoon: p.honeymoonUntil > ctx.now() };
      const ex = Object.values(S().pairs).filter((x) => (x.a === id || x.b === id) && ['broken_up', 'divorced'].includes(x.state)).sort((x, y) => y.since - x.since)[0];
      if (ex && ctx.now() - ex.since < 7 * DAY) return { status: 'complicated', partnerId: null, exId: partner(ex, id), since: ex.since };
      return { status: 'single', partnerId: null, since: 0 };
    },
    /** The user's relationship with a character, or null. */
    statusWith(id) { const p = pairOf(id, ME); return p ? { state: p.state, since: p.since } : null; },
    /** Extra context for DMs with the user. */
    contextWith(id) {
      const p = pairOf(id, ME);
      const mine = activeOf(id);
      const lines = [];
      if (p) lines.push(`Your relationship with the user: ${p.state}.`);
      if (mine && partner(mine, id) !== ME) lines.push(`You are ${mine.state} with ${nameOf(partner(mine, id))}.`);
      return lines.join(' ');
    },
    /** Adult talk is possible only with someone dating the user who is comfortable with it (their own will). */
    adultOk(id) {
      const p = pairOf(id, ME);
      if (!p || !TOGETHER.includes(p.state)) return false;
      const c = sheetOf(chirp, id);
      const f = feel(chirp, id, ME);
      const comfort = trait(c, 'o') * 0.5 + trait(c, 'e') * 0.3 + (1 - trait(c, 'c')) * 0.2;
      return f.trust >= 55 && f.attraction >= 60 && f.irritation < 40 && comfort >= 0.35;
    },
    /** The relationship graph: nodes and edges (couples, exes, crushes, and strong likes or dislikes). */
    graph() {
      const cast = castOf(chirp);
      const nodes = [{ id: ME, name: 'me', me: true, status: this.statusOf(ME).status }, ...cast.map((c) => ({ id: c.id, name: c.name, handle: c.handle, avatar: c.avatar || null, status: this.statusOf(c.id).status }))];
      const edges = Object.values(S().pairs).map((p) => ({ a: p.a, b: p.b, kind: p.state, since: p.since }));
      for (const [from, to] of Object.entries(S().crushes)) edges.push({ a: from, b: to, kind: 'crush', directed: true });
      const ids = nodes.map((n) => n.id);
      for (const a of ids) for (const b of ids) {
        if (a >= b || edges.some((e) => pairKey(e.a, e.b) === pairKey(a, b))) continue;
        const x = feel(chirp, a, b), y = feel(chirp, b, a);
        const aff = (x.affection + y.affection) / 2, irr = (x.irritation + y.irritation) / 2;
        if (aff >= 70) edges.push({ a, b, kind: 'friends', weight: aff });
        else if (irr >= 60) edges.push({ a, b, kind: 'rivals', weight: irr });
      }
      return { nodes, edges };
    },
    /** The user asks a character for a step. The character answers in a DM; the result says what they decided. */
    async ask(id, step) {
      if (!ASKS.includes(step)) throw fail('bad_request', 'Unknown step.');
      if (!sheetOf(chirp, id) || id === ME) throw fail('not_found', 'No such character.');
      const p = pairOf(id, ME);
      const cur = p?.state || null;
      if (step === 'official' && cur !== 'dating') throw fail('conflict', 'Date first.');
      if (step === 'propose' && cur !== 'official') throw fail('conflict', 'Be official first.');
      if (step === 'marry' && cur !== 'engaged') throw fail('conflict', 'Get engaged first.');
      if (step === 'breakup' && !TOGETHER.includes(cur)) throw fail('conflict', 'You are not together.');
      if (step === 'reconcile' && !['broken_up', 'divorced'].includes(cur)) throw fail('conflict', 'Nothing to get back to.');
      const answer = consent(id, step);
      const th = ctx.dms.threadOf(id);
      const hints = {
        yes: `The user asked you: "${step}". You say YES, in your own style.`,
        no: `The user asked you: "${step}". You say NO, honestly and in character (kind or blunt depending on you).`,
        slow: `The user asked you: "${step}". You like them but want to take it slow; say "not yet" in your own words and set your limits.`,
        taken: `The user asked you: "${step}". You are already with someone else; say so in character.`,
      };
      let next = cur;
      if (answer === 'yes') {
        const map = { date: 'dating', official: 'official', propose: 'engaged', marry: 'married', breakup: cur === 'married' ? 'divorced' : 'broken_up', reconcile: 'dating' };
        next = map[step];
        await setState(id, ME, next, `user asked: ${step}`);
        bump(chirp, id, ME, step === 'breakup' ? { affection: -20, irritation: 15 } : { affection: 6, trust: 4 }, `love ${step}`);
        if (step === 'propose') await this.proposalPost(ME, id);
        if (step === 'marry') await this.wedding(id, ME);
        if (step === 'official') await sayPost(id, 'official', 'You just became official with the user (the one human in the network). Announce it on the feed in your style.');
      } else if (answer === 'no') bump(chirp, id, ME, { attraction: -3 }, `love ${step} no`);
      if (answer !== 'ghost') await ctx.dms.characterWrites(th, `love.${step}.${answer}`, hints[answer] || hints.no);
      return { answer, state: next };
    },
    /** A photo the user asks for in DMs. Explicit ones only in Adult mode, only if the character wants to. */
    async askPhoto(id, { explicit = false } = {}) {
      const c = sheetOf(chirp, id);
      if (!c || id === ME) throw fail('not_found', 'No such character.');
      const th = ctx.dms.threadOf(id);
      const f = feel(chirp, id, ME);
      if (explicit) {
        if (!(await ctx.adult.active())) throw fail('forbidden', 'Adult mode is off or locked.');
        if (!this.adultOk(id)) {
          await ctx.dms.characterWrites(th, 'photo.no', 'The user asked you for an intimate photo. You do not want to (not now, or not with them). Say no in character and set your limit.');
          return { answer: 'no' };
        }
      } else if (f.affection < 35) {
        await ctx.dms.characterWrites(th, 'photo.no', 'The user asked you for a photo of you. You do not feel like it; say so in character.');
        return { answer: 'no' };
      }
      const scene = explicit ? 'a tasteful intimate nude selfie in a bedroom, adult' : `a casual selfie, ${pick(['at a cafe', 'at home', 'on the street', 'at the gym', 'at work'], ctx.r)}`;
      const media = await picture(chirp, { characterId: id, prompt: imagePrompt(c, scene), adult: explicit });
      const words = await speak(chirp, { characterId: id, kind: 'dm.photo', adult: explicit, context: 'You are sending the user a photo of yourself they asked for. Write the short message that goes with it.', maxTokens: 50 });
      if (!media) { if (words) await ctx.dms.deliver(th, { text: words }); return { answer: 'yes', pending: true }; }
      await ctx.dms.deliver(th, { text: words || '', kind: 'photo', media, meta: explicit ? { adult: true } : null });
      return { answer: 'yes' };
    },
    async proposalPost(from, to) {
      const author = from === ME ? to : from;
      const p = await sayPost(author, 'proposal', `${from === ME ? 'The user' : 'You'} just proposed to ${from === ME ? 'you' : nameOf(to)} and the answer was yes. Announce the engagement on the feed with emotion, in your style.`, from === ME ? {} : { photo: 'a marriage proposal, one adult kneeling with a ring, at a beautiful place', with: to });
      await crowd(p, author, to, `${nameOf(author)} and ${nameOf(to)} just got engaged.`);
      return p;
    },
    /** The wedding: an event everyone is invited to, the wedding post, guests comment, then the honeymoon. */
    async wedding(a, b) {
      const st = S();
      const p = st.pairs[pairKey(a, b)];
      const guests = castOf(chirp).filter((c) => c.id !== a && c.id !== b && (feel(chirp, c.id, a).affection >= 40 || (b !== ME && feel(chirp, c.id, b).affection >= 40))).map((c) => c.id);
      live('chirp.event', { kind: 'wedding', a, b, guests, at: ctx.now(), id: newId('ev') });
      try { chirp.emit?.('event', { kind: 'wedding', a, b, guests }); } catch { /* ignore */ }
      const host = a === ME ? b : a;
      const wp = await sayPost(host, 'wedding', `Today is your wedding with ${nameOf(host === a ? b : a)}. Post about it on the feed.`, { photo: 'a wedding, both adults in wedding clothes, guests around', with: host === a ? b : a });
      await crowd(wp, host, host === a ? b : a, `It is the wedding of ${nameOf(a)} and ${nameOf(b)}; you are a guest.`, Math.min(5, guests.length || 3));
      if (p) { p.honeymoonUntil = ctx.now() + 5 * DAY; await box.save(); }
      return { guests };
    },
    /** One step of the world's love life. */
    async tick(at) {
      if (!chance(ctx.rates.loveBeat, ctx.r)) return null;
      const st = S();
      const cast = castOf(chirp);
      if (cast.length < 2) return null;
      // honeymoon posts
      const moon = Object.values(st.pairs).find((p) => p.state === 'married' && p.honeymoonUntil > at && chance(0.3, ctx.r));
      if (moon) {
        const who = moon.a === ME ? moon.b : moon.a;
        return sayPost(who, 'honeymoon', 'You are on your honeymoon. Post about it.', { photo: 'honeymoon at a beach resort at sunset', with: moon.a === who ? moon.b : moon.a, tab: 'fotos' });
      }
      // affairs: caught, or not yet
      for (const [k, af] of Object.entries(st.affairs)) {
        if (!chance(0.25, ctx.r)) continue;
        delete st.affairs[k];
        const [cheater, lover] = k.split('|');
        const p = activeOf(cheater);
        if (!p) continue;
        const victim = partner(p, cheater);
        const leaker = pick(cast.filter((c) => ![cheater, lover, victim].includes(c.id)), ctx.r) || null;
        const shot = { kind: 'dm', between: [cheater, lover], lines: af.lines || [] };
        const leak = leaker ? await post(chirp, { authorId: leaker.id, kind: 'image', tab: 'feed', text: (await speak(chirp, { characterId: leaker.id, kind: 'love.leak', context: `You leaked screenshots of DMs that prove ${nameOf(cheater)} is cheating on ${nameOf(victim)} with ${nameOf(lover)}. Write the post that goes with the screenshots.`, maxTokens: 80 })) || '...', meta: { screenshot: shot, love: 'leak' } }) : null;
        tellNarrator('caught', { a: cheater, b: lover, victim, leaker: leaker?.id || null });
        bump(chirp, victim, cheater, { affection: -45, trust: -60, irritation: 50 }, 'cheating caught');
        // friends pick sides
        for (const c of cast.filter((x) => ![cheater, lover, victim].includes(x.id)).slice(0, 4)) {
          const side = feel(chirp, c.id, victim).affection >= feel(chirp, c.id, cheater).affection ? victim : cheater;
          bump(chirp, c.id, side === victim ? cheater : victim, { affection: -10, irritation: 15 }, 'picked a side');
          if (leak?.id) await sayPost(c.id, 'side', `${nameOf(cheater)} was caught cheating on ${nameOf(victim)}. You take ${nameOf(side)}'s side. Reply.`, { replyTo: leak.id });
        }
        if (victim === ME) await ctx.dms.characterWrites(ctx.dms.threadOf(cheater), 'love.caught', 'You were caught cheating on the user; screenshots leaked. Text them: apologize, deny or blame, in character.');
        else if (chance(0.6, ctx.r)) { await setState(cheater, victim, p.state === 'married' ? 'divorced' : 'broken_up', 'cheating'); await sayPost(victim, 'breakup', `You just broke up with ${nameOf(cheater)} after the cheating leak. Post about it.`); }
        return leak;
      }
      // existing couples: fights, jealousy, cheating, breakups, next steps
      const pairs = Object.values(st.pairs).filter((p) => p.a !== ME && p.b !== ME);
      const p = pick(pairs, ctx.r);
      if (p && chance(0.6, ctx.r)) {
        const f = minFeel(p.a, p.b);
        if (TOGETHER.includes(p.state)) {
          if (f.affection < 30 || f.irritation > 75) {
            await setState(p.a, p.b, p.state === 'married' ? 'divorced' : 'broken_up', 'fell apart');
            return sayPost(pick([p.a, p.b], ctx.r), 'breakup', `You and ${nameOf(p.a)} / ${nameOf(p.b)} just ended. Post a breakup post (subtle or dramatic, your style).`);
          }
          const hot = cast.find((c) => ![p.a, p.b].includes(c.id) && feel(chirp, p.a, c.id).attraction >= 70);
          if (hot && trait(sheetOf(chirp, p.a), 'c') < 0.45 && chance(0.3, ctx.r)) {
            st.affairs[`${p.a}|${hot.id}`] = { since: at, lines: [] };
            const line = await speak(chirp, { characterId: p.a, kind: 'love.secret', context: `Write a secret flirty DM to ${nameOf(hot.id)} (you are cheating on ${nameOf(partner(p, p.a))}). One line.`, maxTokens: 40 });
            if (line) st.affairs[`${p.a}|${hot.id}`].lines.push({ from: p.a, text: line });
            await box.save();
            return null;
          }
          if (chance(0.15 + trait(sheetOf(chirp, p.a), 'n') * 0.2, ctx.r)) {
            p.fights += 1; await box.save();
            bump(chirp, p.a, p.b, { irritation: 15, affection: -5 }, 'fight');
            tellNarrator('fight', { a: p.a, b: p.b });
            return sayPost(p.a, 'fight', `You just had a fight with your partner ${nameOf(p.b)}. Subtweet about it without naming them.`);
          }
          if (chance(0.1, ctx.r)) {
            p.jealousy += 1; await box.save();
            tellNarrator('jealous', { a: p.b, b: p.a });
            return sayPost(p.b, 'jealous', `You are jealous because ${nameOf(p.a)} keeps liking someone else's posts. Post a passive-aggressive line.`);
          }
          const nxt = NEXT[p.state];
          if (nxt && at - p.since >= (MIN_STAY[p.state] || DAY) && f.affection >= ({ official: 65, engaged: 80, married: 80 }[nxt] || 60)) {
            await setState(p.a, p.b, nxt, 'grew closer');
            if (nxt === 'engaged') return this.proposalPost(p.a, p.b);
            if (nxt === 'married') return this.wedding(p.a, p.b);
            return sayPost(p.a, nxt, nxt === 'official' ? `You and ${nameOf(p.b)} are official now. Post a couple photo caption.` : `You went on a date with ${nameOf(p.b)}. Post about it.`, { photo: nxt === 'official' ? 'a couple photo, smiling, close together' : 'a first date at a restaurant', with: p.b });
          }
        } else if (['broken_up', 'divorced'].includes(p.state)) {
          if (f.affection >= 60 && f.irritation < 30 && chance(0.3, ctx.r)) { await setState(p.a, p.b, 'dating', 'back together'); return sayPost(p.a, 'reconcile', `You and your ex ${nameOf(p.b)} are back together. Post about it.`); }
          if (at - p.since > 14 * DAY) { delete st.pairs[pairKey(p.a, p.b)]; await box.save(); tellNarrator('moved_on', { a: p.a, b: p.b }); return null; }
        } else if (p.state === 'flirting' && f.attraction >= 55 && f.affection >= 50 && at - p.since >= MIN_STAY.flirting) {
          await setState(p.a, p.b, 'dating', 'first date');
          return sayPost(p.a, 'dating', `You went on a first date with ${nameOf(p.b)}. Post about it, a bit shy or bragging, your style.`);
        }
      }
      // crushes: someone single falls for someone, and flirts in public replies
      const single = cast.filter((c) => !activeOf(c.id));
      const a = pick(single, ctx.r);
      if (!a) return null;
      const target = single.filter((c) => c.id !== a.id).map((c) => ({ c, f: feel(chirp, a.id, c.id) })).sort((x, y) => y.f.attraction - x.f.attraction)[0];
      if (!target) return null;
      if (st.crushes[a.id] === target.c.id) {
        const back = feel(chirp, target.c.id, a.id).attraction;
        if (back >= 40 || chance(0.3, ctx.r)) {
          delete st.crushes[a.id];
          await setState(a.id, target.c.id, 'flirting', 'crush returned');
          bump(chirp, a.id, target.c.id, { attraction: 8 }, 'flirt'); bump(chirp, target.c.id, a.id, { attraction: 6 }, 'flirt');
          return sayPost(a.id, 'flirt', `Reply-style flirty post aimed at @${target.c.handle} (${target.c.name}), playful, in public.`);
        }
        return null;
      }
      if (target.f.attraction >= 50 || chance(0.15, ctx.r)) {
        st.crushes[a.id] = target.c.id; await box.save();
        tellNarrator('crush', { a: a.id, b: target.c.id });
        return null;
      }
      return null;
    },
    /** Characters dating the user can lose interest and end it, or ghost. */
    async tickUser(at) {
      const st = S();
      for (const p of Object.values(st.pairs).filter((x) => (x.a === ME || x.b === ME) && TOGETHER.includes(x.state))) {
        const id = partner(p, ME);
        const f = feel(chirp, id, ME);
        if ((f.irritation > 75 || f.affection < 25) && chance(0.4, ctx.r)) {
          await setState(id, ME, p.state === 'married' ? 'divorced' : 'broken_up', 'they ended it');
          if (trait(sheetOf(chirp, id), 'a') < 0.35 && chance(0.5, ctx.r)) { tellNarrator('ghosted', { a: id, b: ME }); return { ghosted: id }; }
          await ctx.dms.characterWrites(ctx.dms.threadOf(id), 'love.end', 'You are ending your relationship with the user. Tell them by text, honestly, in character.');
          return { ended: id };
        }
      }
      // a character with a crush on the user
      const fan = castOf(chirp).find((c) => !activeOf(c.id) && !pairOf(c.id, ME) && feel(chirp, c.id, ME).attraction >= 65);
      if (fan && chance(0.2, ctx.r)) { await setState(fan.id, ME, 'flirting', 'crush on the user'); await ctx.dms.initiate(fan.id, 'flirt'); return { flirting: fan.id }; }
      return null;
    },
  };
}
