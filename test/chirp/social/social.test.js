import { describe, it, expect, vi } from 'vitest';
import { createChirp } from '../../../src/chirp/core/world.js';
import createSocial from '../../../src/chirp/social/index.js';
import { adultBuildAllowed } from '../../../src/chirp/social/adult.js';
import { speak, picture, landing, imagePrompt } from '../../../src/chirp/social/util.js';
import { socialLine } from '../../../src/chirp/social/templates.js';

const sheet = (name, extra = {}) => ({ name, age: 30, job: 'software developer', bio: 'b', archetype: 'programmer', traits: { o: 0.6, c: 0.5, e: 0.8, a: 0.5, n: 0.5 }, look: { hair: 'short dark hair', build: 'slim', seed: 7 }, ...extra });

/** A world with a fake model: every turn answers a short line that names what it was asked for. */
function world({ model = true, image = null, econ = null, random = () => 0, buildAllowed = true } = {}) {
  const frames = [];
  const turns = [];
  const turn = model ? async ({ messages }) => { turns.push(messages); const sys = messages[0].content; return { text: /Only the name|Only the title|event title/.test(messages[1]?.content + sys) ? 'Weekend Plans' : /poll/.test(messages[1]?.content || '') ? 'Pizza or sushi?\nPizza\nSushi' : `line ${turns.length}` }; } : null;
  const chirp = createChirp({ bus: { live: (t, d) => frames.push([t, d]) }, turn, image, rnd: random });
  chirp.setSettings({ budget: { textPerHour: 600, imagesPerDay: 20 } });
  if (econ) chirp.econ = econ;
  const ana = chirp.characters.add(sheet('Ana Lima'));
  const bia = chirp.characters.add(sheet('Bia Rocha', { traits: { o: 0.7, c: 0.3, e: 0.9, a: 0.2, n: 0.8 } }));
  const caio = chirp.characters.add(sheet('Caio Dias', { job: 'chef' }));
  const duda = chirp.characters.add(sheet('Duda Prado', { job: 'designer' }));
  const social = createSocial(chirp, { wait: async () => {}, random, sync: true, buildAllowed });
  chirp.use(social);
  const types = () => frames.map((f) => f[0]);
  return { chirp, social, frames, types, turns, ana, bia, caio, duda };
}

describe('chirp social: DMs', () => {
  it('a DM gets read receipts, a typing indicator and an in-character reply with a notification and memory', async () => {
    const { social, types, ana, chirp } = world();
    const sent = await social.call('chirp.dm.send', { id: ana.id, text: 'hey, how was the meetup?' });
    expect(sent.from).toBe('me');
    const th = await social.call('chirp.dm.open', { id: ana.id });
    expect(th.messages.length).toBe(2);
    expect(th.messages[0].readAt).toBeTruthy();
    expect(th.messages[1].from).toBe(ana.id);
    expect(th.messages[1].text).toMatch(/line/);
    expect(th.memory[0]).toMatch(/meetup/);
    expect(types()).toEqual(expect.arrayContaining(['chirp.dm', 'chirp.dm.read', 'chirp.typing', 'chirp.notify']));
    expect(chirp.notifications().some((n) => n.kind === 'dm' && n.from === ana.id)).toBe(true);
    const list = await social.call('chirp.dm.list');
    expect(list.threads[0].id).toBe(ana.id);
    expect(list.people.length).toBe(3);
  });

  it('rude messages raise irritation; a combative character can block the user and vent on the feed, and friends defend', async () => {
    const { social, chirp, bia, caio } = world();
    chirp.setSettings({ tone: 'savage' });
    chirp.affection.set(bia.id, 'me', { irritation: 80, affection: 20 });
    chirp.affection.set(caio.id, 'me', { affection: 80 });
    await social.call('chirp.dm.send', { id: bia.id, text: 'you are stupid, shut up idiot' });
    await social.flush();
    expect(chirp.affection.get(bia.id, 'me').irritation).toBeGreaterThanOrEqual(85);
    const th = await social.call('chirp.dm.open', { id: bia.id });
    expect(th.blockedByThem).toBe(true);
    const vent = chirp.posts().find((p) => p.authorId === bia.id && p.meta?.social === 'behindback');
    expect(vent).toBeTruthy();
    expect(chirp.posts().some((p) => p.authorId === caio.id && p.replyTo === vent.id && p.meta?.social === 'defend')).toBe(true);
    const again = await social.call('chirp.dm.send', { id: bia.id, text: 'sorry' });
    expect(again.delivered).toBe(false);
  });

  it('characters start DMs on their own from the tick (gossip, advice, flirting, invites, complaints)', async () => {
    const { social, chirp } = world();
    const r = await social.tick(chirp, chirp.now() + 2 * 3600e3).done;
    expect(r.dm?.from).toBeTruthy();
    const list = await social.call('chirp.dm.list');
    expect(list.unread).toBeGreaterThan(0);
  });

  it('works with no model: template lines answer DMs', async () => {
    const { social, ana } = world({ model: false });
    await social.call('chirp.dm.send', { id: ana.id, text: 'oi' });
    const th = await social.call('chirp.dm.open', { id: ana.id });
    expect(th.messages[1].text.length).toBeGreaterThan(1);
    expect(socialLine('dm.reply', { feeling: 'hostile', lang: 'pt-BR', r: () => 0 })).toBe('nossa. ok.');
  });
});

describe('chirp social: groups', () => {
  it('seeds family, work, friends, college, condo and fan groups, and the user creates groups', async () => {
    const { social, ana, bia } = world();
    const seeded = await social.call('chirp.group.seed');
    expect(seeded.map((g) => g.kind)).toEqual(['family', 'work', 'friends', 'college', 'condo', 'fans']);
    const g = await social.call('chirp.group.create', { name: 'Trip', members: [ana.id, bia.id] });
    expect(g.members.map((m) => m.id)).toEqual(expect.arrayContaining(['me', ana.id, bia.id]));
    const open = await social.call('chirp.group.open', { id: g.id });
    expect(open.messages.some((m) => m.kind === 'text' && m.from !== 'me')).toBe(true);
  });

  it('mentions, replies, reactions, polls, events with RSVP, admin actions, renames, pins, mute and leaving', async () => {
    const { social, ana, bia, caio, chirp } = world({ random: () => 0.99 });
    const g = await social.call('chirp.group.create', { name: 'Team', members: [ana.id, bia.id] });
    const m = await social.call('chirp.group.send', { id: g.id, text: `@${ana.handle} did you see this?` });
    expect(m.mentions).toEqual([ana.id]);
    let open = await social.call('chirp.group.open', { id: g.id });
    const answer = open.messages.find((x) => x.replyTo === m.id && x.from === ana.id);
    expect(answer).toBeTruthy();
    expect(open.messages.find((x) => x.id === m.id).readBy[ana.id]).toBeTruthy();
    await social.call('chirp.group.react', { id: g.id, messageId: answer.id, reaction: 'laugh' });
    const poll = await social.call('chirp.group.send', { id: g.id, kind: 'poll', text: 'Lunch?', poll: { options: ['Pizza', 'Salad'] } });
    await social.flush();
    await social.call('chirp.group.vote', { id: g.id, messageId: poll.id, option: 1 });
    open = await social.call('chirp.group.open', { id: g.id });
    const p = open.messages.find((x) => x.id === poll.id);
    expect(p.poll.options[1].votes).toContain('me');
    const ev = await social.call('chirp.group.send', { id: g.id, kind: 'event', text: 'Drinks Friday', event: { place: 'Bar' } });
    await social.call('chirp.group.rsvp', { id: g.id, messageId: ev.id, answer: 'maybe' });
    open = await social.call('chirp.group.open', { id: g.id });
    const e = open.messages.find((x) => x.id === ev.id);
    expect(e.event.rsvp.me).toBe('maybe');
    expect(Object.keys(e.event.rsvp).length).toBeGreaterThan(1);
    await social.call('chirp.group.add', { id: g.id, memberId: caio.id });
    await social.call('chirp.group.silence', { id: g.id, memberId: bia.id, minutes: 30 });
    await social.call('chirp.group.rename', { id: g.id, name: 'Team (real)' });
    await social.call('chirp.group.pin', { id: g.id, messageId: m.id });
    await social.call('chirp.group.remove', { id: g.id, memberId: bia.id });
    const muted = await social.call('chirp.group.mute', { id: g.id });
    expect(muted.muted).toBe(true);
    open = await social.call('chirp.group.open', { id: g.id });
    expect(open.name).toBe('Team (real)');
    expect(open.pinned).toEqual([m.id]);
    expect(open.members.map((x) => x.id)).not.toContain(bia.id);
    expect(open.messages.filter((x) => x.kind === 'system').map((x) => x.text)).toEqual(expect.arrayContaining(['added', 'silenced', 'renamed', 'pinned', 'removed']));
    expect(chirp.affection.get(bia.id, 'me').irritation).toBeGreaterThan(10);
    const left = await social.call('chirp.group.leave', { id: g.id });
    expect(left.left).toBe(true);
    await expect(social.call('chirp.group.send', { id: g.id, text: 'hi' })).rejects.toThrow(/not in this group/);
  });

  it('a non admin cannot remove people; the group tick writes, and unread badges count', async () => {
    const { social, chirp } = world({ random: () => 0.5 });
    const [fam] = await social.call('chirp.group.seed');
    await expect(social.call('chirp.group.remove', { id: fam.id, memberId: fam.members[1].id })).rejects.toThrow(/admins/);
    for (let i = 0; i < 4; i++) await social.tick(chirp, chirp.now() + (i + 1) * 3600e3).done;
    const list = await social.call('chirp.group.list');
    expect(list.unread).toBeGreaterThan(0);
  });
});

describe('chirp social: love life', () => {
  it('characters decide with their own will: no or not yet, then yes when they feel it', async () => {
    const { social, chirp, ana } = world();
    const no = await social.call('chirp.love.ask', { id: ana.id, step: 'date' });
    expect(['no', 'slow']).toContain(no.answer);
    chirp.affection.set(ana.id, 'me', { affection: 90, attraction: 90, trust: 90, irritation: 0 });
    const yes = await social.call('chirp.love.ask', { id: ana.id, step: 'date' });
    expect(yes).toEqual({ answer: 'yes', state: 'dating' });
    expect((await social.call('chirp.love.status', { id: ana.id })).status).toBe('dating');
    const slow = await social.call('chirp.love.ask', { id: ana.id, step: 'official' });
    expect(slow.answer).toBe('slow');
    chirp.clock.setSim(chirp.now() + 10 * 86400e3);
    expect((await social.call('chirp.love.ask', { id: ana.id, step: 'official' })).state).toBe('official');
    chirp.clock.setSim(chirp.now() + 10 * 86400e3);
    expect((await social.call('chirp.love.ask', { id: ana.id, step: 'propose' })).state).toBe('engaged');
    expect(chirp.posts().some((p) => p.meta?.love === 'proposal')).toBe(true);
    chirp.clock.setSim(chirp.now() + 10 * 86400e3);
    expect((await social.call('chirp.love.ask', { id: ana.id, step: 'marry' })).state).toBe('married');
    expect(chirp.posts().some((p) => p.meta?.love === 'wedding')).toBe(true);
    const br = await social.call('chirp.love.ask', { id: ana.id, step: 'breakup' });
    expect(br.state).toBe('divorced');
    const graph = await social.call('chirp.love.graph');
    expect(graph.edges.some((e) => e.kind === 'divorced')).toBe(true);
  });

  it('a couple fights, cheats, gets caught with leaked screenshots and friends pick sides', async () => {
    const { social, chirp, ana, bia, caio, duda } = world({ random: () => 0 });
    for (const [a, b] of [[ana, bia], [bia, ana]]) chirp.affection.set(a.id, b.id, { affection: 80, attraction: 80, trust: 80 });
    const love = social.ctx.love;
    social.ctx.rates.loveBeat = 1;
    await love.load();
    love.box.get().pairs[[ana.id, bia.id].sort().join('|')] = { a: ana.id, b: bia.id, state: 'official', since: chirp.now(), history: [], fights: 0, jealousy: 0, honeymoonUntil: 0 };
    love.box.get().affairs[`${bia.id}|${caio.id}`] = { since: chirp.now(), lines: [{ from: bia.id, text: 'miss you' }] };
    const leak = await love.tick(chirp.now());
    expect(leak.meta.screenshot.between).toEqual([bia.id, caio.id]);
    expect(leak.authorId).toBe(duda.id);
    expect(chirp.affection.get(ana.id, bia.id).trust).toBeLessThan(40);
    expect(chirp.posts().some((p) => p.replyTo === leak.id && p.meta?.love === 'side')).toBe(true);
  });

  it('crushes turn into flirting and dating over time', async () => {
    const { social, chirp, ana, bia } = world({ random: () => 0 });
    for (const [a, b] of [[ana, bia], [bia, ana]]) chirp.affection.set(a.id, b.id, { affection: 70, attraction: 85, trust: 60 });
    const love = social.ctx.love;
    social.ctx.rates.loveBeat = 1;
    await love.load();
    await love.tick(chirp.now());
    expect(love.box.get().crushes[ana.id]).toBe(bia.id);
    await love.tick(chirp.now());
    expect(love.pairOf(ana.id, bia.id).state).toBe('flirting');
    chirp.clock.setSim(chirp.now() + 2 * 86400e3);
    await love.tick(chirp.now());
    expect(love.pairOf(ana.id, bia.id).state).toBe('dating');
    expect(love.statusOf(bia.id).status).toBe('dating');
  });
});

describe('chirp social: Adult mode and hard rules', () => {
  it('is off by default, needs the 18+ confirmation, honors the PIN lock and the store build', async () => {
    const { social, ana, chirp } = world();
    expect((await social.call('chirp.love.adult.status')).enabled).toBe(false);
    await expect(social.call('chirp.love.adult.enable', {})).rejects.toThrow(/18\+/);
    await expect(social.call('chirp.dm.photo', { id: ana.id, explicit: true })).rejects.toThrow(/Adult mode/);
    const on = await social.call('chirp.love.adult.enable', { confirm18: true });
    expect(on.active).toBe(true);
    expect(chirp.settings.adult.enabled).toBe(true);
    const locked = await social.call('chirp.love.adult.lock', { pin: '2468' });
    expect(locked.locked).toBe(true);
    await expect(social.call('chirp.love.adult.unlock', { pin: '1111' })).rejects.toThrow(/Wrong PIN/);
    expect((await social.call('chirp.love.adult.unlock', { pin: '2468' })).active).toBe(true);
    await expect(social.call('chirp.love.adult.onboarding', { yes: true, profile: 'study' })).rejects.toThrow(/Not offered/);
    const play = world({ buildAllowed: false });
    await expect(play.social.call('chirp.love.adult.enable', { confirm18: true })).rejects.toThrow(/not part of this build/);
    expect(adultBuildAllowed({ env: { HIVEDESK_FLAVOR: 'play' } })).toBe(false);
    expect(adultBuildAllowed({ env: {}, root: '/nonexistent' })).toBe(true);
  });

  it('the onboarding yes turns it on in one step; the character still decides on intimate photos', async () => {
    const gen = vi.fn(async () => ({ images: [{ id: 'img_1' }] }));
    const { social, ana, chirp } = world({ image: { generate: gen } });
    expect((await social.call('chirp.love.adult.onboarding', { yes: true, profile: 'everyday' })).active).toBe(true);
    const no = await social.call('chirp.dm.photo', { id: ana.id, explicit: true });
    expect(no.answer).toBe('no');
    expect(gen).not.toHaveBeenCalled();
    chirp.affection.set(ana.id, 'me', { affection: 90, attraction: 90, trust: 90, irritation: 0 });
    await social.call('chirp.love.ask', { id: ana.id, step: 'date' });
    const yes = await social.call('chirp.dm.photo', { id: ana.id, explicit: true });
    expect(yes.answer).toBe('yes');
    const prompt = gen.mock.calls[0][0].prompt;
    expect(prompt).toMatch(/clearly adult/);
    expect(prompt).not.toMatch(/Ana/);
    expect(gen.mock.calls[0][0].negative).toMatch(/childlike/);
    const th = await social.call('chirp.dm.open', { id: ana.id });
    expect(th.messages.some((m) => m.kind === 'photo' && m.media.imageId === 'img_1')).toBe(true);
  });

  it('the two hard blocks stop text and pictures before anything is generated', async () => {
    const { chirp, ana, turns } = world();
    const before = turns.length;
    expect(await speak(chirp, { characterId: ana.id, kind: 'dm.reply', context: 'sexy nude talk with a 15 year old' })).toBeNull();
    expect(turns.length).toBe(before);
    const gen = vi.fn();
    expect(await picture({ ...chirp, image: { generate: gen }, settings: chirp.settings }, { prompt: 'nude photo of a famous actress', characterId: ana.id })).toBeNull();
    expect(gen).not.toHaveBeenCalled();
    expect(imagePrompt({ age: 18, look: {} }, 'x')).toMatch(/21 years old/);
    expect(landing('you are stupid').insult).toBe(1);
    expect(landing('thanks, amazing').praise).toBe(2);
  });
});

describe('chirp social: Carreira, Fotos and work drama', () => {
  it('profiles, endorsements, jobs, applications, recruiter DMs and offers', async () => {
    const hire = vi.fn(async () => ({ id: 'contract1' }));
    const { social, chirp, ana } = world({ random: () => 0.9, econ: { hire } });
    const me = await social.call('chirp.career.edit', { headline: 'Designer', skills: ['UI design', 'Branding'], openToWork: true });
    expect(me.openToWork).toBe(true);
    const p = await social.call('chirp.career.profile', { id: ana.id });
    expect(p.skills.length).toBeGreaterThan(0);
    await social.call('chirp.career.endorse', { id: ana.id, skill: p.skills[0] });
    expect((await social.call('chirp.career.profile', { id: ana.id })).endorsementCount).toBe(1);
    const job = await social.call('chirp.career.postJob');
    expect(chirp.posts().some((x) => x.kind === 'job' && x.tab === 'carreira' && x.meta.jobId === job.id)).toBe(true);
    job.skills = ['UI design', 'Branding'];
    const app = await social.call('chirp.career.apply', { jobId: job.id });
    chirp.clock.setSim(chirp.now() + 3 * 3600e3);
    await social.ctx.career.tick(chirp.now());
    expect((await social.call('chirp.career.applications'))[0].status).toBe('interview');
    chirp.clock.setSim(chirp.now() + 3 * 3600e3);
    await social.ctx.career.tick(chirp.now());
    expect((await social.call('chirp.career.applications'))[0].status).toBe('offer');
    const th = await social.call('chirp.dm.open', { id: job.recruiterId });
    expect(th.messages.length).toBeGreaterThanOrEqual(2);
    await social.call('chirp.career.offer', { id: app.id, accept: true });
    expect(hire).toHaveBeenCalledWith(expect.objectContaining({ personId: 'me', salary: job.salary }));
    expect((await social.call('chirp.career.jobs')).myJob.title).toBe(job.title);
  });

  it('corporate posts on Carreira get mocked on the feed', async () => {
    const { social, chirp, ana } = world({ random: () => 0 });
    const p = await social.ctx.career.corporatePost(ana.id, 'promo');
    expect(p.tab).toBe('carreira');
    expect(chirp.posts().some((x) => x.quoteOf === p.id && x.meta.career === 'mock')).toBe(true);
  });

  it('photos with filters, stories that vanish after 24 hours, influencers and pictures filled in later', async () => {
    const gen = vi.fn(async () => ({ images: [{ id: 'img_9' }] }));
    const { social, chirp, ana } = world({ image: { generate: gen } });
    const up = await social.call('chirp.dm.upload', { data: Buffer.from('png').toString('base64'), mime: 'image/png' });
    expect((await social.call('chirp.dm.media', { id: up.socialMedia })).url).toMatch(/^data:image\/png;base64,/);
    const mine = await social.call('chirp.photos.post', { media: up, caption: 'sunset', filter: 'warm' });
    expect(mine.tab).toBe('fotos');
    expect(mine.meta.filter).toBe('warm');
    const st = await social.call('chirp.photos.story', { media: up, text: 'today' });
    expect((await social.call('chirp.photos.stories')).map((s) => s.id)).toContain(st.id);
    chirp.clock.setSim(chirp.now() + 25 * 3600e3);
    expect((await social.call('chirp.photos.stories')).map((s) => s.id)).not.toContain(st.id);
    const cp = await social.ctx.photos.characterPhoto(ana.id, {});
    expect(cp.media.status).toBe('pending');
    await new Promise((r) => setTimeout(r, 10));
    expect(chirp.getPost(cp.id).media).toEqual({ type: 'image', status: 'ready', imageId: 'img_9' });
    expect(social.ctx.photos.influencers().length).toBeGreaterThan(0);
    const grid = await social.call('chirp.photos.grid', { id: ana.id });
    expect(grid.posts.map((p) => p.id)).toContain(cp.id);
  });

  it('employees of the user complain about the user, and the user\'s boss reacts to the user\'s posts', async () => {
    const econ = { jobsOf: (id) => (id === 'me' ? { companyId: 'c1', bossId: 'ana_lima_x', title: 'dev' } : { companyId: 'c2', bossId: 'me', title: 'cook' }) };
    const { social, chirp, ana, bia } = world({ random: () => 0, econ });
    econ.jobsOf = (id) => (id === 'me' ? { companyId: 'c1', bossId: ana.id } : id === ana.id ? null : { companyId: 'c2', bossId: 'me' });
    chirp.affection.set(bia.id, 'me', { irritation: 60 });
    social.ctx.rates.workBeat = 1;
    expect(social.ctx.work.myEmployees()).toContain(bia.id);
    const p = await social.ctx.work.tick(chirp.now(), { hour: 10, weekday: 2 });
    expect(p.meta.bossId).toBe('me');
    const mine = chirp.post({ authorId: 'me', text: 'another monday meeting...' });
    await social.flush();
    expect(chirp.posts().some((x) => x.replyTo === mine.id && x.authorId === ana.id && x.meta?.work === 'bossreacts')).toBe(true);
  });
});
