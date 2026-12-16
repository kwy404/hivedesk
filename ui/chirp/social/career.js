// Carreira: the professional tab of Chirp. Posts in the corporate tone (and job posts), the user's professional
// profile (headline, skills, experience, open to work, recommendations), jobs with applications and offers,
// company pages, and people with skills to endorse and recommendations to ask for.
import { h, clear, icon } from '../../js/dom.js';
import { t, fmtNumber } from '../../js/i18n.js';
import { cmd, run, onLive, people, loadPeople, nameOf, avatar, when, btn, oops } from './common.js';

const SUBS = ['posts', 'profile', 'jobs', 'companies', 'people'];

/** @param {HTMLElement} host @returns {() => void} */
export function renderCareer(host) {
  host.classList.add('cs-root', 'cs-career');
  const S = { sub: 'posts' };
  const nav = h('div', { class: 'cs-subnav', role: 'tablist' });
  const body = h('div', { class: 'cs-subbody' });
  clear(host).append(nav, body);

  function paintNav() {
    clear(nav);
    for (const s of SUBS) nav.append(h('button', { type: 'button', role: 'tab', 'aria-selected': String(S.sub === s), class: ['cs-tab', S.sub === s && 'on'], tx: `chirp.social.career.${s}`, on: { click: () => { S.sub = s; paintNav(); paint(); } } }));
  }
  const money = (n) => `F$ ${fmtNumber(n)}`;

  function postEl(p) {
    const job = p.kind === 'job' && p.meta?.jobId;
    return h('article', { class: 'cs-post' }, avatar(p.authorId, 36),
      h('div', { class: 'cs-post-b' },
        h('div', { class: 'cs-post-h' }, h('b', { text: nameOf(p.authorId) }), h('span', { class: 'cs-time', text: when(p.at) })),
        h('div', { class: 'cs-text', text: p.text }),
        job ? h('div', { class: 'cs-job' }, icon('office'), h('div', {}, h('b', { text: p.meta.title }), h('div', { class: 'cs-sub', text: `${money(p.meta.salary)} · ${String(p.meta.contract || '').toUpperCase()}` })),
          btn('chirp.social.career.apply', 'check', async () => { if (await run('chirp.career.apply', { jobId: p.meta.jobId })) { S.sub = 'jobs'; paintNav(); paint(); } }, 'btn btn-sm btn-primary')) : null,
        h('div', { class: 'cs-post-f' }, h('button', { type: 'button', class: ['cs-like', (p.likes || []).includes('me') && 'on'], on: { click: async (e) => { const b = e.currentTarget; const r = await run('chirp.react', { id: p.id, kind: 'like' }); if (r && b) { const n = Array.isArray(r.likes) ? r.likes.length : Number(r.likes); b.lastChild.textContent = Number.isFinite(n) && n > 0 ? String(n) : ''; } } } }, icon('star'), h('span', { text: String((p.likes || []).length) })),
          h('span', { class: 'cs-sub', tx: 'chirp.social.repliesN', txArgs: { n: p.replies || 0 } }))));
  }

  async function posts() {
    const f = await cmd('chirp.feed', { tab: 'carreira', limit: 40 }).catch((err) => { oops(err); return null; });
    const box = h('div', { class: 'cs-posts' });
    const compose = h('textarea', { class: 'field-in cs-input', rows: 2, tp: 'chirp.social.career.share', ta: 'chirp.social.career.share' });
    box.append(h('div', { class: 'cs-card cs-composer' }, compose, btn('chirp.social.career.post', 'arrow', async () => { const text = compose.value.trim(); if (!text) return; compose.value = ''; if (await run('chirp.post', { text, tab: 'carreira' })) paint(); }, 'btn btn-sm btn-primary')));
    const items = f?.items || [];
    if (!items.length) box.append(h('p', { class: 'cs-empty', tx: 'chirp.social.career.noPosts' }));
    for (const p of items) box.append(postEl(p));
    return box;
  }

  async function profile() {
    const p = await cmd('chirp.career.profile', { id: 'me' }).catch((err) => { oops(err); return null; });
    if (!p) return h('div');
    const head = h('input', { class: 'field-in', value: p.headline || '', maxLength: 120, tp: 'chirp.social.career.headline', ta: 'chirp.social.career.headline' });
    const skills = h('input', { class: 'field-in', value: (p.skills || []).join(', '), tp: 'chirp.social.career.skillsHint', ta: 'chirp.social.career.skills' });
    const open = h('input', { type: 'checkbox', checked: !!p.openToWork });
    const expTitle = h('input', { class: 'field-in', tp: 'chirp.social.career.role', ta: 'chirp.social.career.role', maxLength: 80 });
    const expCo = h('input', { class: 'field-in', tp: 'chirp.social.career.company', ta: 'chirp.social.career.company', maxLength: 80 });
    const save = async (extra = {}) => {
      const r = await run('chirp.career.edit', { headline: head.value, skills: skills.value.split(',').map((s) => s.trim()).filter(Boolean), openToWork: open.checked, ...extra });
      if (r) paint();
    };
    return h('div', { class: 'cs-cols' },
      h('section', { class: 'cs-card' }, h('div', { class: 'cs-card-h' }, avatar('me', 40), h('b', { tx: 'chirp.social.career.myProfile' }), p.openToWork ? h('span', { class: 'cs-chip ok', tx: 'chirp.social.career.openToWork' }) : null),
        h('label', { class: 'cs-lbl', tx: 'chirp.social.career.headline' }), head,
        h('label', { class: 'cs-lbl', tx: 'chirp.social.career.skills' }), skills,
        h('label', { class: 'cs-check' }, open, h('span', { tx: 'chirp.social.career.openToWork' })),
        h('div', { class: 'cs-sheet-f' }, btn('chirp.social.save', 'check', () => save(), 'btn btn-sm btn-primary'))),
      h('section', { class: 'cs-card' }, h('div', { class: 'cs-card-h' }, icon('office'), h('b', { tx: 'chirp.social.career.experience' })),
        ...(p.experience || []).map((e) => h('div', { class: 'cs-exp' }, h('b', { text: e.title }), h('span', { class: 'cs-sub', text: `${e.company || ''}${e.from ? ` · ${e.from}` : ''}${e.to ? `-${e.to}` : ''}` }))),
        expTitle, expCo, btn('chirp.social.career.addExp', 'plus', () => { if (expTitle.value.trim()) save({ experience: [{ title: expTitle.value.trim(), company: expCo.value.trim(), from: new Date().getFullYear() }, ...(p.experience || [])] }); }),
        p.job ? h('p', { class: 'cs-sub', tx: 'chirp.social.career.worksAt', txArgs: { company: p.job.company || '', title: p.job.title || '' } }) : null),
      h('section', { class: 'cs-card' }, h('div', { class: 'cs-card-h' }, icon('star'), h('b', { tx: 'chirp.social.career.recommendations' })),
        ...(p.recommendations || []).map((r) => h('blockquote', { class: 'cs-rec' }, h('p', { text: r.text }), h('cite', { text: nameOf(r.from) }))),
        (p.recommendations || []).length ? null : h('p', { class: 'cs-sub', tx: 'chirp.social.career.noRecs' }),
        h('p', { class: 'cs-sub', tx: 'chirp.social.career.endorsed', txArgs: { n: p.endorsementCount || 0 } })));
  }

  async function jobs() {
    const [j, apps] = await Promise.all([cmd('chirp.career.jobs', {}).catch(() => null), cmd('chirp.career.applications', {}).catch(() => [])]);
    const applied = new Set((apps || []).map((a) => a.jobId));
    return h('div', { class: 'cs-cols' },
      h('section', { class: 'cs-card' }, h('div', { class: 'cs-card-h' }, icon('office'), h('b', { tx: 'chirp.social.career.openJobs' })),
        j?.myJob ? h('p', { class: 'cs-chip ok', tx: 'chirp.social.career.worksAt', txArgs: { company: j.myJob.company, title: j.myJob.title } }) : null,
        ...(j?.jobs || []).map((x) => h('div', { class: 'cs-job' }, avatar(x.recruiterId, 28), h('div', {}, h('b', { text: x.title }), h('div', { class: 'cs-sub', text: `${x.company} · ${money(x.salary)} · ${x.contract.toUpperCase()}` })),
          applied.has(x.id) ? h('span', { class: 'cs-chip', tx: 'chirp.social.career.applied' }) : btn('chirp.social.career.apply', 'check', async () => { if (await run('chirp.career.apply', { jobId: x.id })) paint(); }, 'btn btn-sm btn-primary'))),
        (j?.jobs || []).length ? null : h('p', { class: 'cs-sub', tx: 'chirp.social.career.noJobs' })),
      h('section', { class: 'cs-card' }, h('div', { class: 'cs-card-h' }, icon('plan'), h('b', { tx: 'chirp.social.career.myApps' })),
        ...(apps || []).map((a) => h('div', { class: 'cs-job' }, h('div', {}, h('b', { text: a.job?.title || '' }), h('div', { class: 'cs-sub', text: a.job?.company || '' })),
          h('span', { class: ['cs-chip', a.status], tx: `chirp.social.career.status.${a.status}` }),
          a.status === 'offer' ? h('span', { class: 'cs-row-btns' }, btn('chirp.social.career.accept', 'check', async () => { if (await run('chirp.career.offer', { id: a.id, accept: true })) paint(); }, 'btn btn-sm btn-primary'), btn('chirp.social.career.decline', 'x', async () => { if (await run('chirp.career.offer', { id: a.id, accept: false })) paint(); })) : null)),
        (apps || []).length ? null : h('p', { class: 'cs-sub', tx: 'chirp.social.career.noApps' })));
  }

  async function companies() {
    const list = await cmd('chirp.career.companies', {}).catch(() => []);
    const page = h('div', { class: 'cs-company' });
    const open = async (id) => {
      const c = await cmd('chirp.career.company', { id }).catch((err) => { oops(err); return null; });
      clear(page);
      if (!c) return;
      page.append(h('section', { class: 'cs-card' }, h('div', { class: 'cs-card-h' }, icon('office'), h('b', { text: c.name }), c.sector ? h('span', { class: 'cs-chip', text: c.sector }) : null),
        c.about ? h('p', { text: c.about }) : null,
        h('label', { class: 'cs-lbl', tx: 'chirp.social.career.team' }), h('div', { class: 'cs-people' }, ...c.people.map((p) => h('span', { class: 'cs-person' }, avatar(p.id, 24), h('span', { text: p.name })))),
        h('label', { class: 'cs-lbl', tx: 'chirp.social.career.openJobs' }), ...c.jobs.map((x) => h('div', { class: 'cs-job' }, h('b', { text: x.title }), h('span', { class: 'cs-sub', text: money(x.salary) }), btn('chirp.social.career.apply', 'check', async () => { await run('chirp.career.apply', { jobId: x.id }); }, 'btn btn-sm btn-primary')))));
    };
    return h('div', { class: 'cs-cols' }, h('section', { class: 'cs-card' }, h('div', { class: 'cs-card-h' }, icon('office'), h('b', { tx: 'chirp.social.career.companies' })),
      ...(list || []).map((c) => h('button', { type: 'button', class: 'cs-row', on: { click: () => open(c.id) } }, h('span', { class: 'cs-ava cs-gava' }, icon('office')), h('span', { class: 'cs-row-t' }, h('b', { text: c.name }), h('span', { class: 'cs-snip', text: c.sector || '' }))))), page);
  }

  async function peopleTab() {
    await loadPeople();
    const detail = h('div', { class: 'cs-company' });
    const open = async (id) => {
      const p = await cmd('chirp.career.profile', { id }).catch((err) => { oops(err); return null; });
      clear(detail);
      if (!p) return;
      detail.append(h('section', { class: 'cs-card' }, h('div', { class: 'cs-card-h' }, avatar(id, 40), h('div', {}, h('b', { text: p.name }), h('div', { class: 'cs-sub', text: p.headline || '' }))),
        ...(p.experience || []).map((e) => h('div', { class: 'cs-exp' }, h('b', { text: e.title }), h('span', { class: 'cs-sub', text: `${e.company || ''}${e.from ? ` · ${e.from}` : ''}` }))),
        h('label', { class: 'cs-lbl', tx: 'chirp.social.career.skills' }),
        h('div', { class: 'cs-skills' }, ...(p.skills || []).map((s) => h('button', { type: 'button', class: ['cs-skill', (p.endorsements?.[s] || []).includes('me') && 'on'], title: t('chirp.social.career.endorse'), on: { click: async () => { if (await run('chirp.career.endorse', { id, skill: s })) open(id); } } }, h('span', { text: s }), h('em', { text: String((p.endorsements?.[s] || []).length) })))),
        h('div', { class: 'cs-sheet-f' }, btn('chirp.social.career.askRec', 'writer', async () => { const r = await run('chirp.career.recommend', { id }); if (r) open(id); }))));
    };
    return h('div', { class: 'cs-cols' }, h('section', { class: 'cs-card' }, ...[...people.values()].map((p) => h('button', { type: 'button', class: 'cs-row', on: { click: () => open(p.id) } }, avatar(p.id, 28), h('span', { class: 'cs-row-t' }, h('b', { text: p.name }), h('span', { class: 'cs-snip', text: p.job || '' }))))), detail);
  }

  async function paint() {
    const view = { posts, profile, jobs, companies, people: peopleTab }[S.sub];
    const el = await view();
    clear(body).append(el);
  }

  const off = onLive(['chirp.career', 'chirp.post'], (type, d) => {
    if (type === 'chirp.post' && d.tab !== 'carreira') return;
    if (S.sub === 'posts' && type === 'chirp.post' && !d.replyTo) { body.querySelector('.cs-composer')?.after(postEl(d)); return; }
    if (type === 'chirp.career' && S.sub === 'jobs') paint();
  });
  paintNav();
  loadPeople().then(paint);
  return () => { off(); };
}
