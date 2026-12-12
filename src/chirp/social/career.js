// Carreira: the professional side of Chirp. Professional profiles (headline, experience, skills, endorsements,
// recommendations, "open to work"), company pages, job posts, applications that move from applied to interview to
// offer or rejection, recruiters who DM the user, and corporate-tone posts (promotions, layoffs, "humbled to
// announce") that other characters mock on the feed. Companies and contracts come from the economy helper when it
// is there (chirp.econ); otherwise a small set of fictional companies keeps the tab alive.
import { ME, newId, cleanText, fail, sheetOf, castOf, feel, bump, trait, speak, post, chance, pick, stateBox, DAY } from './util.js';

const SKILLS = {
  program: ['JavaScript', 'Rust', 'APIs', 'Debugging', 'Code review'], dev: ['JavaScript', 'APIs', 'Testing'], design: ['UI design', 'Typography', 'Branding', 'Prototyping'],
  music: ['Composition', 'Mixing', 'Live shows'], chef: ['Cooking', 'Menu design', 'Kitchen management'], coach: ['Training plans', 'Nutrition', 'Motivation'],
  financ: ['Financial analysis', 'Excel', 'Trading'], student: ['Research', 'Note taking'], journal: ['Writing', 'Fact checking', 'Interviews'], news: ['Writing', 'Research'],
  philosoph: ['Critical thinking', 'Writing', 'Teaching'], meme: ['Social media', 'Copywriting', 'Video editing'], game: ['Game design', 'Community'],
};
const SECTORS = ['tech', 'food', 'finance', 'media', 'health', 'retail', 'education'];
const SYL = ['nova', 'lumen', 'terra', 'vexa', 'orbi', 'quanta', 'brisa', 'pixel', 'cobalto', 'arbo', 'zento', 'vela'];
const TAIL = ['Labs', 'Group', 'Systems', 'Studio', 'Foods', 'Capital', 'Works'];

/** @param {object} ctx { chirp, live, now, r, dms, later } */
export function createCareer(ctx) {
  const { chirp, live } = ctx;
  const box = stateBox(chirp, 'social.career', () => ({ profiles: {}, companies: {}, jobs: {}, applications: {}, myJob: null }));
  const S = () => box.get() || { profiles: {}, companies: {}, jobs: {}, applications: {} };
  const econ = () => chirp?.econ || null;

  function skillsFor(c) {
    const job = String(c?.job || '').toLowerCase();
    const found = Object.entries(SKILLS).filter(([k]) => job.includes(k)).flatMap(([, v]) => v);
    return [...new Set([...(found.length ? found : ['Communication', 'Teamwork']), ...(c?.likes || []).slice(0, 2).map((x) => String(x).slice(0, 30))])].slice(0, 6);
  }
  function profileOf(id) {
    const st = S();
    if (st.profiles[id]) return st.profiles[id];
    const c = sheetOf(chirp, id);
    if (!c) return null;
    const p = { id, headline: id === ME ? '' : `${c.job || ''}`.trim(), experience: [], skills: id === ME ? [] : skillsFor(c), endorsements: {}, recommendations: [], openToWork: false };
    if (id !== ME && c.job) {
      const years = Math.max(1, Math.min(15, Math.floor((c.age - 20) / 2)));
      p.experience.push({ title: c.job, company: companyName(c.id), from: new Date(ctx.now() - years * 365 * DAY).getFullYear(), to: null });
    }
    st.profiles[id] = p;
    return p;
  }
  function companyName(seed) {
    const n = [...String(seed)].reduce((s, ch) => s + ch.charCodeAt(0), 0);
    return `${SYL[n % SYL.length][0].toUpperCase()}${SYL[n % SYL.length].slice(1)} ${TAIL[n % TAIL.length]}`;
  }
  function companies() {
    const fromEcon = (() => { try { return econ()?.companies?.() || null; } catch { return null; } })();
    if (Array.isArray(fromEcon) && fromEcon.length) return fromEcon.map((c) => ({ id: c.id, name: c.name, sector: c.sector || '', about: c.about || '', ownerId: c.ownerId || null, employees: c.employees || [], fromEcon: true }));
    const st = S();
    if (!Object.keys(st.companies).length) {
      const cast = castOf(chirp);
      for (let i = 0; i < 5; i++) {
        const id = newId('co');
        st.companies[id] = { id, name: `${SYL[(i * 5 + 3) % SYL.length][0].toUpperCase()}${SYL[(i * 5 + 3) % SYL.length].slice(1)} ${TAIL[i % TAIL.length]}`, sector: SECTORS[i % SECTORS.length], about: '', ownerId: cast[i]?.id || null, employees: cast.filter((_, j) => j % 5 === i).map((c) => c.id) };
      }
    }
    return Object.values(st.companies);
  }
  const companyById = (id) => companies().find((c) => c.id === id) || null;

  async function corporatePost(id, kind) {
    const c = sheetOf(chirp, id);
    const what = { promo: 'You just got promoted. Write it in the over-the-top corporate tone ("humbled and excited to announce").', layoff: 'Your company just announced layoffs. Write the corporate-tone post (lessons learned, gratitude, open to work).', lesson: 'Write a motivational corporate post with a forced life lesson from something trivial that happened today.', hiring: 'Your team is hiring. Write the corporate-tone hiring post.' }[kind];
    const text = await speak(chirp, { characterId: id, kind: `career.${kind}`, context: `${what} You work as ${c?.job || 'a professional'}.`, maxTokens: 120 });
    if (!text) return null;
    const p = await post(chirp, { authorId: id, text, kind: 'text', tab: 'carreira', meta: { career: kind } });
    // someone mocks the corporate tone on the feed
    const mocker = castOf(chirp).filter((x) => x.id !== id).sort((a, b) => (trait(b, 'a') < trait(a, 'a') ? 1 : -1))[0];
    if (p?.id && mocker && chance(0.6, ctx.r)) {
      const mock = await speak(chirp, { characterId: mocker.id, kind: 'career.mock', context: `${c?.name} posted this on Carreira in that cringe corporate tone: "${text.slice(0, 300)}". Quote it and mock it.`, maxTokens: 80 });
      if (mock) await post(chirp, { authorId: mocker.id, text: mock, kind: 'text', tab: 'feed', quoteOf: p.id, meta: { career: 'mock' } });
    }
    return p;
  }

  async function postJob(companyId) {
    const co = companyById(companyId) || pick(companies(), ctx.r);
    if (!co) return null;
    const recruiter = pick(castOf(chirp).filter((c) => co.employees.includes(c.id)), ctx.r) || pick(castOf(chirp), ctx.r);
    if (!recruiter) return null;
    const title = (await speak(chirp, { characterId: recruiter.id, kind: 'career.jobtitle', context: `Invent a job opening title at ${co.name} (${co.sector}). Only the title.`, maxTokens: 16 }))?.split('\n')[0].slice(0, 80) || 'Analyst';
    const salary = Math.round((2500 + ctx.r() * 12000) / 100) * 100;
    const job = { id: newId('job'), companyId: co.id, company: co.name, title, salary, contract: chance(0.7, ctx.r) ? 'clt' : 'pj', recruiterId: recruiter.id, postedAt: ctx.now(), open: true, skills: skillsFor({ job: title }) };
    S().jobs[job.id] = job;
    const p = await post(chirp, { authorId: recruiter.id, kind: 'job', tab: 'carreira', text: (await speak(chirp, { characterId: recruiter.id, kind: 'career.jobpost', context: `Write the job post for "${title}" at ${co.name}, salary F$ ${salary}, contract ${job.contract.toUpperCase()}. Corporate tone.`, maxTokens: 120 })) || title, meta: { jobId: job.id, companyId: co.id, title, salary, contract: job.contract } });
    job.postId = p?.id || null;
    await box.save();
    live('chirp.career', { kind: 'job', job });
    return job;
  }

  return {
    box,
    async load() { await box.load(); },
    profileOf, companies, companyById, postJob, corporatePost,
    profile(id) {
      const p = profileOf(id);
      if (!p) throw fail('not_found', 'No such profile.');
      const c = sheetOf(chirp, id);
      let job = null;
      try { job = chirp?.econ?.jobsOf?.(id) || null; } catch { job = null; }
      return { ...p, name: c?.name || id, handle: c?.handle || id, avatar: c?.avatar || null, job, endorsementCount: Object.values(p.endorsements).reduce((n, l) => n + l.length, 0) };
    },
    /** The user edits their own professional profile. */
    async editMine(patch = {}) {
      const p = profileOf(ME);
      if (patch.headline !== undefined) p.headline = cleanText(patch.headline, 120);
      if (Array.isArray(patch.skills)) p.skills = [...new Set(patch.skills.map((s) => cleanText(s, 40)).filter(Boolean))].slice(0, 20);
      if (Array.isArray(patch.experience)) p.experience = patch.experience.slice(0, 20).map((e) => ({ title: cleanText(e.title, 80), company: cleanText(e.company, 80), from: Number(e.from) || null, to: e.to ? Number(e.to) : null })).filter((e) => e.title);
      if (typeof patch.openToWork === 'boolean') p.openToWork = patch.openToWork;
      await box.save();
      return this.profile(ME);
    },
    async endorse(id, skill, from = ME) {
      const p = profileOf(id);
      if (!p) throw fail('not_found', 'No such profile.');
      const s = cleanText(skill, 40);
      if (!p.skills.includes(s)) throw fail('bad_request', 'Not one of their skills.');
      const list = new Set(p.endorsements[s] || []);
      list.add(from);
      p.endorsements[s] = [...list];
      if (from === ME) bump(chirp, id, ME, { affection: 3, respect: 2 }, 'endorsed');
      await box.save();
      return this.profile(id);
    },
    /** Asks a character for a recommendation; they write one if they respect the user enough. */
    async askRecommendation(id) {
      const f = feel(chirp, id, ME);
      if (f.respect < 45 || f.irritation > 50) {
        await ctx.dms.characterWrites(ctx.dms.threadOf(id), 'career.rec.no', 'The user asked you for a professional recommendation. You do not want to give one; say so in character.');
        return { answer: 'no' };
      }
      const text = await speak(chirp, { characterId: id, kind: 'career.recommendation', context: 'Write a short professional recommendation for the user, in your style.', maxTokens: 120 });
      if (!text) return { answer: 'pending' };
      profileOf(ME).recommendations.unshift({ from: id, text, at: ctx.now() });
      await box.save();
      return { answer: 'yes', text };
    },
    jobs({ open = true } = {}) { return Object.values(S().jobs).filter((j) => !open || j.open).sort((a, b) => b.postedAt - a.postedAt); },
    applications() { return Object.values(S().applications).sort((a, b) => b.at - a.at).map((a) => ({ ...a, job: S().jobs[a.jobId] || null })); },
    async apply(jobId, { note = '' } = {}) {
      const job = S().jobs[jobId];
      if (!job || !job.open) throw fail('not_found', 'This job is closed.');
      if (Object.values(S().applications).some((a) => a.jobId === jobId)) throw fail('conflict', 'You already applied.');
      const a = { id: newId('ap'), jobId, status: 'applied', note: cleanText(note, 600), at: ctx.now(), updatedAt: ctx.now() };
      S().applications[a.id] = a;
      await box.save();
      live('chirp.career', { kind: 'application', application: a });
      return a;
    },
    /** The user answers an offer. Accepting hands the contract to the economy helper when it is there. */
    async answerOffer(appId, accept) {
      const a = S().applications[appId];
      if (!a || a.status !== 'offer') throw fail('conflict', 'No offer to answer.');
      const job = S().jobs[a.jobId];
      a.status = accept ? 'accepted' : 'declined'; a.updatedAt = ctx.now();
      if (accept) {
        job.open = false;
        let contract = null;
        try { contract = (await chirp?.econ?.hire?.({ companyId: job.companyId, personId: ME, title: job.title, salary: job.salary, contract: job.contract, bossId: job.recruiterId })) || null; } catch { contract = null; }
        S().myJob = { jobId: job.id, companyId: job.companyId, company: job.company, title: job.title, salary: job.salary, contract: job.contract, bossId: job.recruiterId, since: ctx.now(), econ: !!contract };
        const me = profileOf(ME);
        me.experience.unshift({ title: job.title, company: job.company, from: new Date(ctx.now()).getFullYear(), to: null });
        me.openToWork = false;
      }
      await box.save();
      await ctx.dms.characterWrites(ctx.dms.threadOf(job.recruiterId), `career.offer.${accept ? 'yes' : 'no'}`, `The user ${accept ? 'accepted' : 'declined'} your job offer for "${job.title}". React in character.`);
      return a;
    },
    myJob() { return S().myJob || null; },
    /** One step: job posts, corporate posts, application progress, recruiters writing to an open-to-work user. */
    async tick(at) {
      const st = S();
      for (const a of Object.values(st.applications)) {
        if (!['applied', 'interview'].includes(a.status) || at - a.updatedAt < ctx.rates.careerStepMs) continue;
        const job = st.jobs[a.jobId];
        if (!job) continue;
        const mine = profileOf(ME);
        const fit = (job.skills || []).filter((s) => mine.skills.map((x) => x.toLowerCase()).includes(String(s).toLowerCase())).length / Math.max(1, (job.skills || []).length);
        const f = feel(chirp, job.recruiterId, ME);
        const score = fit * 0.5 + f.respect / 200 + ctx.r() * 0.4;
        a.updatedAt = at;
        if (a.status === 'applied') {
          a.status = score > 0.35 ? 'interview' : 'rejected';
          await box.save();
          await ctx.dms.initiate(job.recruiterId, 'recruiter', a.status === 'interview' ? `You want to interview the user for "${job.title}" at ${job.company}. Ask them one interview question.` : `You must tell the user they were not selected for "${job.title}" at ${job.company}. Use the usual corporate rejection phrasing, in your style.`);
        } else {
          a.status = score > 0.45 ? 'offer' : 'rejected';
          await box.save();
          await ctx.dms.initiate(job.recruiterId, 'recruiter', a.status === 'offer' ? `You are making the user an offer for "${job.title}" at ${job.company}: F$ ${job.salary}/month, ${job.contract.toUpperCase()}. Tell them.` : `After the interview, the user was not selected for "${job.title}". Tell them.`);
        }
        live('chirp.career', { kind: 'application', application: a });
        return a;
      }
      const roll = ctx.r();
      if (roll < ctx.rates.careerBeat * 0.4 && this.jobs().length < 12) return postJob();
      if (roll < ctx.rates.careerBeat) {
        const who = pick(castOf(chirp), ctx.r);
        if (who) return corporatePost(who.id, pick(['promo', 'lesson', 'lesson', 'hiring', 'layoff'], ctx.r));
      }
      if (profileOf(ME)?.openToWork && roll < ctx.rates.careerBeat * 1.3) {
        const job = pick(this.jobs(), ctx.r);
        if (job) return ctx.dms.initiate(job.recruiterId, 'recruiter', `The job is "${job.title}" at ${job.company}, F$ ${job.salary}/month. Invite them to apply in the Carreira tab.`);
      }
      return null;
    },
  };
}
