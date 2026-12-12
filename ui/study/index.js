// Study: the daily flashcard review with spaced repetition, making cards from a topic or pasted text, quizzes
// and simulados in the style of a banca with grading, essay correction by the ENEM criteria, a study plan until the
// exam (with a spreadsheet), the thesis and paper projects with their chapters (outline, chunked draft, export to
// PDF and DOCX in ABNT, APA, MLA, Vancouver, IEEE, Chicago, Harvard, a university's rules or the person's own saved
// university template), and progress per subject. The engine side is src/study/plugin.js
// (commands study.*). A lean view: one tab at a time, built again on each change.
import { h, icon, clear } from '../js/dom.js';
import * as net from '../js/net.js';
import { t, onLocale, fmtNumber, locale } from '../js/i18n.js';
import { notify } from '../js/notify.js';
import { definePanel, openPanel, call, ask } from '../js/panel.js';
import { renderMarkdown } from '../chat/markdown.js';
import { paintRefs } from './refs.js';

const TABS = ['review', 'cards', 'quiz', 'essay', 'plan', 'projects', 'refs', 'progress'];
const LONG = { timeout: 180000 };
const GRADE_KEYS = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' };

/** "10 min", "3 d" for the answer buttons (days, fractions for minutes). */
export function intervalText(days, tr = t) {
  if (!(days >= 0)) return '';
  if (days < 1 / 24) return tr('wiring.study.ivl.min', { n: Math.max(1, Math.round(days * 1440)) });
  if (days < 1) return tr('wiring.study.ivl.h', { n: Math.round(days * 24) });
  if (days < 30) return tr('wiring.study.ivl.d', { n: Math.round(days) });
  if (days < 365) return tr('wiring.study.ivl.mo', { n: Math.round(days / 30) });
  return tr('wiring.study.ivl.y', { n: Math.round(days / 36.5) / 10 });
}

function build(host, ctx, opts = {}) {
  host.classList.add('wp');
  const S = { templates: null, tab: TABS.includes(opts.tab) ? opts.tab : 'review', queue: null, stats: null, shown: false, quiz: null, answers: {}, graded: null, projects: null, project: null, busy: false, progress: null, essay: null, plan: null };
  const tabs = h('div', { class: 'wp-tabs', role: 'tablist' });
  const body = h('div', { class: 'wp-list' });
  host.append(tabs, body);

  const busy = async (fn) => { S.busy = true; paint(); try { return await fn(); } finally { S.busy = false; paint(); } };

  function paint() {
    clear(tabs);
    for (const id of TABS) tabs.append(h('button', { type: 'button', role: 'tab', class: 'wp-tab', 'aria-selected': String(S.tab === id), tx: id === 'refs' ? 'kn.refs.tab' : `wiring.study.tab.${id}`, on: { click: () => go(id) } }));
    clear(body);
    if (S.busy) body.append(h('div', { class: 'wp-empty', role: 'status', tx: 'wiring.working' }));
    else ({ review: paintReview, cards: paintCards, quiz: paintQuiz, essay: paintEssay, plan: paintPlan, projects: paintProjects, refs: () => paintRefs(body, S, paint), progress: paintProgress })[S.tab]();
  }

  function go(id) {
    S.tab = id;
    if (id === 'review') loadDue();
    else if (id === 'projects' && !S.project) loadProjects();
    else if (id === 'essay' && !S.templates) loadTemplates();
    else if (id === 'progress') loadProgress();
    else paint();
  }

  /* ---------- review ---------- */
  async function loadDue() {
    const r = await call('study.cards.due', {}, { quiet: true });
    S.queue = r?.queue || [];
    S.stats = r?.stats || null;
    S.shown = false;
    paint();
  }

  function paintReview() {
    if (S.stats) {
      ctx.setSub?.(t('wiring.study.sub', { due: S.queue?.length || 0, total: S.stats.total }));
    }
    const item = S.queue?.[0];
    if (!item) {
      body.append(h('div', { class: 'wp-empty' }, h('p', { tx: S.stats?.total ? 'wiring.study.done' : 'wiring.study.noCards' }),
        h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'wiring.study.makeCards', on: { click: () => go('cards') } })));
      return;
    }
    const c = item.card;
    // the card is the person's study material (written by them or made from their notes), not app text
    const card = h('div', { class: 'wp-flash', 'aria-live': 'polite', 'data-user-content': '' },
      c.subject ? h('span', { class: 'hchip', text: c.subject }) : null,
      h('div', { class: 'wp-flash-f', text: c.front }),
      S.shown ? h('div', { class: 'wp-flash-b', text: c.back }) : null);
    body.append(h('p', { class: 'wp-muted', text: t('wiring.study.left', { n: S.queue.length }) }), card);
    if (!S.shown) {
      body.append(h('button', { type: 'button', class: 'btn btn-primary', 'data-autofocus': '', tx: 'wiring.study.show', on: { click: () => { S.shown = true; paint(); } } }));
      return;
    }
    const grades = h('div', { class: 'wp-grades' });
    for (const g of [1, 2, 3, 4]) {
      grades.append(h('button', { type: 'button', class: `btn btn-sm ${g === 3 ? 'btn-primary' : 'btn-quiet'}`, on: { click: () => grade(c.id, g) } },
        h('span', { tx: `wiring.study.grade.${GRADE_KEYS[g]}` }), h('span', { class: 'wp-muted', text: intervalText(item.intervals?.[g]) })));
    }
    body.append(grades);
  }

  async function grade(id, g) {
    const r = await call('study.cards.review', { id, grade: g });
    if (!r) return;
    S.queue.shift();
    S.shown = false;
    if (!S.queue.length) loadDue(); else paint();
  }

  /* ---------- cards ---------- */
  function paintCards() {
    const topic = h('input', { class: 'wp-in', tp: 'wiring.study.topic' });
    const subject = h('input', { class: 'wp-in', tp: 'wiring.study.subject' });
    const text = h('textarea', { class: 'wp-area', rows: 5, tp: 'wiring.study.pastePh' });
    body.append(
      h('div', { class: 'wp-card' }, h('h3', { tx: 'wiring.study.make' }), h('p', { class: 'wp-muted', tx: 'wiring.study.makeText' }), topic, subject,
        h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.study.makeBtn', on: { click: () => make(topic.value, subject.value) } }))),
      h('div', { class: 'wp-card' }, h('h3', { tx: 'wiring.study.paste' }), h('p', { class: 'wp-muted', tx: 'wiring.study.pasteText' }), text,
        h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'wiring.add', on: { click: () => addText(text.value, subject.value) } }))),
      // a photo of handwritten notes: organized notes, LaTeX math, drawings kept, a summary and these flashcards
      h('div', { class: 'wp-card' }, h('h3', { tx: 'media14.nb.title' }), h('p', { class: 'wp-muted', tx: 'media14.nb.text' }),
        h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', on: { click: () => globalThis.hivedeskAbsurd?.open('notebook') } }, icon('camera'), h('span', { tx: 'media14.nb.open' })))));
  }

  async function make(topic, subject) {
    if (!topic.trim()) return;
    const r = await busy(() => call('study.cards.make', { topic: topic.trim(), subject: subject.trim(), lang: locale() }, LONG));
    if (r?.refused) { notify({ title: r.message || t('wiring.failed'), tone: 'warn' }); return; }
    if (r) { notify({ title: t('wiring.study.added', { n: r.added || 0 }), tone: 'ok' }); go('review'); }
  }

  async function addText(text, subject) {
    if (!text.trim()) return;
    const r = await call('study.cards.add', { text, subject: subject.trim() });
    if (r) { notify({ title: t('wiring.study.added', { n: r.added || 0 }), tone: 'ok' }); go('review'); }
  }

  /* ---------- quiz ---------- */
  function paintQuiz() {
    if (S.quiz) { paintQuestions(); return; }
    const topic = h('input', { class: 'wp-in', tp: 'wiring.study.quizTopic' });
    const n = h('select', { class: 'wp-sel', 'aria-label': t('wiring.study.quizN') }, [5, 10, 20, 45].map((x) => h('option', { value: x, text: fmtNumber(x), selected: x === 10 })));
    const banca = h('select', { class: 'wp-sel', 'aria-label': t('wiring.study.banca') },
      ['generic', 'enem', 'vestibular', 'oab', 'cebraspe', 'fgv', 'fcc', 'vunesp', 'cesgranrio'].map((b) => h('option', { value: b, text: t(`wiring.study.banca.${b}`) })));
    body.append(h('div', { class: 'wp-card' }, h('h3', { tx: 'wiring.study.quizNew' }), topic,
      h('div', { class: 'wp-row' }, h('span', { class: 'wp-muted', tx: 'wiring.study.quizN' }), n, h('span', { class: 'wp-muted', tx: 'wiring.study.banca' }), banca),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.study.quizMake', on: { click: async () => {
        if (!topic.value.trim()) return;
        const r = await busy(() => call('study.quiz.make', { topic: topic.value.trim(), n: +n.value, banca: banca.value, lang: locale() }, { timeout: 600000 }));
        if (r?.refused) { notify({ title: r.message || t('wiring.failed'), tone: 'warn' }); return; }
        if (r?.questions) { S.quiz = r; S.answers = {}; S.graded = null; paint(); }
      } } }))));
  }

  function paintQuestions() {
    const q = S.quiz;
    const byId = new Map((S.graded?.items || []).map((x) => [x.id, x]));
    const full = new Map((S.graded?.questions || []).map((x) => [x.id, x]));
    if (S.graded) body.append(h('div', { class: 'wp-card' }, h('h3', { text: t('wiring.study.score', { right: S.graded.right, total: S.graded.total, pct: fmtNumber(S.graded.percent) }) }),
      S.graded.tri ? h('p', { class: 'wp-muted', text: t('wiring.study.tri', { score: fmtNumber(Math.round(S.graded.tri.score)) }) }) : null));
    q.questions.forEach((x, i) => {
      const res = byId.get(x.id);
      const opts = x.options?.length ? x.options.map((o, k) => [String.fromCharCode(65 + k), o]) : [['C', t('wiring.study.certo')], ['E', t('wiring.study.errado')]];
      const box = h('fieldset', { class: 'wp-card wp-q' }, h('legend', { class: 'wp-muted', text: t('wiring.study.qn', { n: i + 1, total: q.questions.length }) }), h('p', { text: x.stem }));
      for (const [letter, text] of opts) {
        const cls = res ? (letter === res.answer ? ' ok' : letter === res.given ? ' bad' : '') : '';
        box.append(h('label', { class: `wp-opt${cls}` },
          h('input', { type: 'radio', name: `wq-${x.id}`, value: letter, disabled: !!S.graded, checked: S.answers[x.id] === letter, on: { change: () => { S.answers[x.id] = letter; } } }),
          h('span', { text: `${letter}) ${text}` })));
      }
      const exp = full.get(x.id)?.explanation;
      if (exp) box.append(h('p', { class: 'wp-muted', text: exp }));
      body.append(box);
    });
    body.append(h('div', { class: 'wp-row' },
      S.graded ? null : h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.study.grade', on: { click: async () => {
        const r = await call('study.quiz.grade', { quizId: q.quizId, answers: S.answers });
        if (r) { S.graded = r; paint(); }
      } } }),
      h('button', { type: 'button', class: 'btn btn-sm btn-quiet', tx: 'wiring.study.quizAnother', on: { click: () => { S.quiz = null; S.graded = null; paint(); } } })));
  }

  /* ---------- essay ---------- */
  function paintEssay() {
    const theme = h('input', { class: 'wp-in', tp: 'wiring.study.essayTheme' });
    const scale = gradeSelect();
    const text = h('textarea', { class: 'wp-area', rows: 10, tp: 'wiring.study.essayPh' });
    if (S.essay) { theme.value = S.essay.theme; text.value = S.essay.text; }
    body.append(h('div', { class: 'wp-card' }, h('h3', { tx: 'wiring.study.essayNew' }), h('p', { class: 'wp-muted', tx: 'wiring.study.essayText' }), theme, text,
      h('div', { class: 'wp-row' }, h('span', { class: 'wp-muted', tx: 'univ.grade' }), scale, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.study.essayGrade', on: { click: async () => {
        if (!text.value.trim()) return;
        S.essay = { theme: theme.value, text: text.value, result: null };
        const r = await busy(() => call('study.essay', { text: text.value, theme: theme.value.trim(), lang: locale(), gradeSystem: scale.value || undefined }, { timeout: 600000 }));
        if (r?.refused) { notify({ title: r.message || t('wiring.failed'), tone: 'warn' }); return; }
        if (r && S.essay) { S.essay.result = r; paint(); }
      } } }))));
    const r = S.essay?.result;
    if (r) body.append(h('div', { class: 'wp-card' }, h('h3', { text: t('wiring.study.essayScore', { n: fmtNumber(r.total || 0) }) }), r.grade ? h('p', { class: 'wp-muted', text: t('univ.gradeLine', { grade: r.grade.label }) }) : null, h('div', { class: 'wp-md', html: renderMarkdown(r.markdown || '') })));
  }

  /* ---------- plan ---------- */
  function paintPlan() {
    const subjects = h('textarea', { class: 'wp-area', rows: 4, tp: 'wiring.study.planSubjects' });
    const exam = h('input', { class: 'wp-in', type: 'date', 'aria-label': t('wiring.study.planExam') });
    const hours = h('input', { class: 'wp-in', type: 'number', min: 1, max: 12, value: 2, 'aria-label': t('wiring.study.planHours') });
    body.append(h('div', { class: 'wp-card' }, h('h3', { tx: 'wiring.study.planNew' }), h('p', { class: 'wp-muted', tx: 'wiring.study.planText' }), subjects,
      h('div', { class: 'wp-row' }, h('span', { class: 'wp-muted', tx: 'wiring.study.planExam' }), exam, h('span', { class: 'wp-muted', tx: 'wiring.study.planHours' }), hours),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.study.planMake', on: { click: async () => {
        const list = subjects.value.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
        if (!list.length) return;
        const hrs = Math.max(1, Math.min(12, +hours.value || 2));
        const r = await call('study.plan', { subjects: list, exam: exam.value || undefined, hours: [0, hrs, hrs, hrs, hrs, hrs, hrs], lang: locale() });
        if (r) { S.plan = r; paint(); }
      } } }))));
    const p = S.plan;
    if (!p) return;
    const box = h('div', { class: 'wp-card' }, h('div', { class: 'wp-md', html: renderMarkdown(p.markdown || '') }));
    const row = h('div', { class: 'wp-row' });
    for (const f of p.files || []) row.append(h('a', { class: 'btn btn-sm btn-quiet', href: net.withToken(`${f.url}&download=1`), download: f.name }, icon('download'), h('span', { tx: 'wiring.study.planSheet' })));
    box.append(row);
    body.append(box);
  }

  /* ---------- projects ---------- */
  async function loadProjects() {
    const [r, tp] = await Promise.all([call('study.projects', {}, { quiet: true }), S.templates ? null : call('study.templates', {}, { quiet: true })]);
    S.projects = r?.projects || [];
    if (tp) S.templates = tp;
    paint();
  }

  async function loadTemplates() {
    S.templates = (await call('study.templates', {}, { quiet: true })) || { styles: [], universities: [], journals: [], mine: [], grades: [] };
    paint();
  }

  /** The grading system picker (the person's language decides the first choice). */
  function gradeSelect() {
    const list = S.templates?.grades || [];
    const sel = h('select', { class: 'wp-sel', 'aria-label': t('univ.grade') }, list.map((g) => h('option', { value: g.id, text: g.name })));
    const lang = locale();
    sel.value = /^pt-BR/.test(lang) ? 'br' : /^pt/.test(lang) ? 'pt' : /^de/.test(lang) ? 'de' : /^fr/.test(lang) ? 'fr' : /^es/.test(lang) ? 'es' : /^it/.test(lang) ? 'it' : /^en/.test(lang) ? 'us' : 'ects';
    return sel;
  }

  /** Paper styles, university rules and the person's own templates in one picker. */
  function templateSelect() {
    const tp = S.templates;
    if (!tp) return h('select', { class: 'wp-sel', 'aria-label': t('univ.template') }, ['abnt', 'apa7', 'mla9'].map((s) => h('option', { value: s, text: s.toUpperCase() })));
    const group = (key, list) => (list?.length ? h('optgroup', { label: t(key) }, list.map((x) => h('option', { value: x.id, text: x.name }))) : null);
    return h('select', { class: 'wp-sel', 'aria-label': t('univ.template') }, group('univ.group.mine', tp.mine), group('univ.group.styles', tp.styles), group('univ.group.universities', tp.universities));
  }

  /** "Minha universidade": the person's own institution rules, saved and reused. */
  function paintMine() {
    const tp = S.templates;
    if (!tp) return;
    const name = h('input', { class: 'wp-in wp-grow', tp: 'univ.mine.name' });
    const base = h('select', { class: 'wp-sel', 'aria-label': t('univ.mine.base') }, h('option', { value: 'abnt', tx: 'univ.mine.baseAbnt' }), h('option', { value: 'apa', tx: 'univ.mine.baseIntl' }));
    const page = h('select', { class: 'wp-sel', 'aria-label': t('univ.mine.page') }, ['A4', 'Letter'].map((x) => h('option', { value: x, text: x })));
    const margin = (v, k) => h('input', { class: 'wp-in', type: 'number', step: '0.1', min: 1, max: 6, value: v, style: 'width:5em', 'aria-label': `${t('univ.mine.margins')} ${k}` });
    const mg = { top: margin(3, 1), right: margin(2, 2), bottom: margin(2, 3), left: margin(3, 4) };
    const font = h('select', { class: 'wp-sel', 'aria-label': t('univ.mine.font') }, ['Times', 'Arial'].map((x) => h('option', { value: x, text: x === 'Times' ? 'Times New Roman' : 'Arial' })));
    const size = h('input', { class: 'wp-in', type: 'number', min: 9, max: 16, value: 12, style: 'width:5em', 'aria-label': t('univ.mine.size') });
    const spacing = h('input', { class: 'wp-in', type: 'number', step: '0.5', min: 1, max: 3, value: 1.5, style: 'width:5em', 'aria-label': t('univ.mine.spacing') });
    const cite = h('select', { class: 'wp-sel', 'aria-label': t('univ.mine.cite') }, (tp.styles || []).map((x) => h('option', { value: x.citeStyle, text: x.name })));
    const grades = gradeSelect();
    const line = (key, ...els) => h('div', { class: 'wp-row' }, h('span', { class: 'wp-muted', tx: key }), ...els);
    const card = h('div', { class: 'wp-card' }, h('h3', { tx: 'univ.mine.title' }), h('p', { class: 'wp-muted', tx: 'univ.mine.text' }),
      h('div', { class: 'wp-row' }, name, base),
      line('univ.mine.page', page, h('span', { class: 'wp-muted', tx: 'univ.mine.font' }), font, h('span', { class: 'wp-muted', tx: 'univ.mine.size' }), size, h('span', { class: 'wp-muted', tx: 'univ.mine.spacing' }), spacing),
      line('univ.mine.margins', mg.top, mg.right, mg.bottom, mg.left),
      line('univ.mine.cite', cite, h('span', { class: 'wp-muted', tx: 'univ.mine.grades' }), grades),
      h('div', { class: 'wp-row' }, h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'univ.mine.save', on: { click: async () => {
        if (!name.value.trim()) { name.focus(); return; }
        const layout = { page: page.value, font: font.value, size: +size.value, lineSpacing: +spacing.value, margins: Object.fromEntries(Object.entries(mg).map(([k, el]) => [k, +el.value])) };
        const r = await call('study.template.save', { template: { name: name.value.trim(), base: base.value, from: base.value === 'abnt' ? 'abnt' : 'apa7', citeStyle: cite.value, grades: grades.value, lang: locale(), layout } });
        if (r) { S.templates = { ...tp, mine: r.mine }; notify({ title: t('univ.mine.saved'), tone: 'ok' }); paint(); }
      } } })));
    if (!tp.mine?.length) card.append(h('div', { class: 'wp-empty', tx: 'univ.mine.empty' }));
    for (const m of tp.mine || []) {
      card.append(h('div', { class: 'wp-item' }, icon('playbook'),
        h('div', { class: 'wp-grow' }, h('b', { text: m.name }), h('span', { class: 'wp-muted', text: `${m.layout.page}, ${m.layout.font === 'Helvetica' ? 'Arial' : 'Times'} ${m.layout.size}, ${m.layout.lineSpacing}, ${m.citeStyle}` })),
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'univ.mine.remove', on: { click: async () => {
          const r = await call('study.template.remove', { id: m.id });
          if (r) { S.templates = { ...tp, mine: r.mine }; paint(); }
        } } })));
    }
    body.append(card);
  }

  async function openProject(id) {
    const r = await call('study.project.get', { id });
    if (r) { S.project = r; paint(); }
  }

  function paintProjects() {
    if (S.project) { paintProject(); return; }
    const title = h('input', { class: 'wp-in wp-grow', tp: 'wiring.study.projTitle' });
    const kind = h('select', { class: 'wp-sel', 'aria-label': t('wiring.study.projKind') },
      ['trabalho', 'tcc', 'monografia', 'dissertacao', 'tese', 'artigo', 'relatorio'].map((k) => h('option', { value: k, text: t(`wiring.study.kind.${k}`) })));
    const style = templateSelect();
    body.append(h('div', { class: 'wp-card' }, h('h3', { tx: 'wiring.study.projNew' }), h('div', { class: 'wp-row' }, title, kind, style,
      h('button', { type: 'button', class: 'btn btn-sm btn-primary', tx: 'wiring.study.projCreate', on: { click: async () => {
        if (!title.value.trim()) return;
        const r = await call('study.project.create', { title: title.value.trim(), kind: kind.value, template: style.value, lang: locale() });
        if (r) { S.project = r; paint(); }
      } } }))));
    paintMine();
    if (!S.projects?.length) { body.append(h('div', { class: 'wp-empty', tx: 'wiring.study.projEmpty' })); return; }
    for (const p of S.projects) {
      body.append(h('div', { class: 'wp-item' }, icon('playbook'),
        h('div', { class: 'wp-grow' }, h('b', { text: p.title }),
          h('span', { class: 'wp-muted', text: t('wiring.study.projLine', { kind: t(`wiring.study.kind.${p.kind}`), done: p.done, total: p.chapters, words: fmtNumber(p.words || 0), refs: p.references || 0 }) }),
          h('div', { class: 'wp-bar' }, h('i', { style: `width:${Math.max(0, Math.min(100, p.pct || 0))}%` }))),
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.open', on: { click: () => openProject(p.id) } })));
    }
  }

  function paintProject() {
    const { project: p, progress: pr } = S.project;
    body.append(h('div', { class: 'wp-row' },
      h('button', { type: 'button', class: 'btn btn-xs btn-quiet', on: { click: () => { S.project = null; loadProjects(); } } }, icon('arrow'), h('span', { tx: 'wiring.back' })),
      h('h3', { class: 'wp-grow', text: p.title }),
      h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.study.export', on: { click: () => exportProject(p.id) } }),
      h('button', { type: 'button', class: 'ibtn', ta: 'wiring.remove', title: t('wiring.remove'), on: { click: async () => {
        if (!(await ask({ title: t('wiring.remove'), text: t('wiring.study.projRemoveAsk', { title: p.title }), yes: t('wiring.remove') }))) return;
        if (await call('study.project.remove', { id: p.id })) { S.project = null; loadProjects(); }
      } } }, icon('x'))));
    if (pr) body.append(h('p', { class: 'wp-muted', text: t('wiring.study.projProgress', { pct: pr.pct ?? 0, words: fmtNumber(pr.words || 0) }) }));
    // the citation style of the project (any CSL style; the page layout stays ABNT, APA or MLA)
    const cs = h('select', { class: 'wp-sel', 'aria-label': t('kn.refs.projStyle'), on: { change: async () => {
      const r = await call('study.refs.styled', { id: p.id, style: cs.value, lang: locale() });
      if (r) { p.citeStyle = r.style?.id || cs.value; notify({ title: t('kn.refs.projSet', { name: r.style?.title || cs.value }), tone: 'ok' }); }
    } } }, h('option', { value: '', text: p.style.toUpperCase() }),
    ...[['nlm-citation-sequence', 'Vancouver'], ['ieee', 'IEEE'], ['harvard-cite-them-right', 'Harvard'], ['chicago-author-date', 'Chicago'], ['iso690-author-date-en', 'ISO 690'], ...(S.refs?.mine || []).map((m) => [m.id, m.title])]
      .map(([v, l]) => h('option', { value: v, text: l, selected: p.citeStyle === v })));
    body.append(h('div', { class: 'wp-row' }, h('label', { class: 'wp-muted', tx: 'kn.refs.projStyle' }), cs));
    const stats = new Map((pr?.chapters || []).map((c) => [c.id, c]));
    for (const c of p.chapters || []) {
      const s = stats.get(c.id);
      const item = h('div', { class: 'wp-item' },
        h('div', { class: 'wp-grow' }, h('b', { text: c.title }),
          h('span', { class: 'wp-muted', text: `${t(`wiring.study.status.${c.status}`)} · ${t('wiring.study.words', { n: fmtNumber(s?.words || 0) })}` }),
          c.sections?.length ? h('span', { class: 'wp-muted', text: c.sections.join(' · ') }) : null),
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.study.outline', on: { click: () => chapterCmd('study.project.outline', p.id, c.id) } }),
        h('button', { type: 'button', class: 'btn btn-xs btn-quiet', tx: 'wiring.study.draft', on: { click: () => chapterCmd('study.project.draft', p.id, c.id) } }));
      body.append(item);
      if (c.markdown) body.append(h('details', { class: 'wp-card' }, h('summary', { class: 'wp-muted', tx: 'wiring.study.read' }), h('pre', { class: 'wp-pre', text: c.markdown })));
    }
  }

  async function chapterCmd(type, id, chapterId) {
    const r = await busy(() => call(type, { id, chapterId, lang: locale() }, { timeout: 900000 }));
    if (r?.refused) { notify({ title: r.message || t('wiring.failed'), tone: 'warn' }); return; }
    if (r?.project) S.project = { project: r.project, progress: r.progress, checks: r.checks };
    else if (r) await openProject(id);
    paint();
  }

  async function exportProject(id) {
    const r = await busy(() => call('study.project.export', { id, formats: ['pdf', 'docx'] }, { timeout: 300000 }));
    for (const f of r?.files || []) {
      const a = h('a', { href: net.withToken(`${f.url}&download=1`), download: f.name });
      document.body.append(a);
      a.click();
      a.remove();
    }
  }

  /* ---------- progress ---------- */
  async function loadProgress() {
    S.progress = await call('study.progress', {}, { quiet: true });
    paint();
  }

  function paintProgress() {
    const p = S.progress;
    if (!p) { body.append(h('div', { class: 'wp-empty', tx: 'wiring.study.noProgress' })); return; }
    body.append(h('div', { class: 'wp-stats' },
      stat(p.streak || 0, 'wiring.study.streak'), stat(p.today?.reviews || 0, 'wiring.study.today'),
      stat(p.total?.cards || 0, 'wiring.study.cardsN'), stat(p.total?.due || 0, 'wiring.study.dueN')));
    if (!p.subjects?.length) { body.append(h('div', { class: 'wp-empty', tx: 'wiring.study.noProgress' })); return; }
    for (const s of p.subjects) {
      body.append(h('div', { class: 'wp-item' },
        h('div', { class: 'wp-grow' }, h('b', { text: s.subject || t('wiring.study.general') }),
          h('span', { class: 'wp-muted', text: t('wiring.study.subjLine', { acc: s.accuracy == null ? '-' : `${s.accuracy}%`, q: s.questions, cards: s.cards, due: s.due }) }))));
    }
  }
  const stat = (n, key) => h('div', { class: 'wp-stat' }, h('b', { text: fmtNumber(n) }), h('span', { class: 'wp-muted', tx: key }));

  const off = net.on('live', (f) => { if (f.type === 'study.progress' && S.busy) ctx.setSub?.(String(f.data?.label || f.data?.step || '')); });
  const offL = onLocale(paint);
  ctx.onDispose?.(() => { off(); offL(); });
  go(S.tab);
}

definePanel({ id: 'study', titleKey: 'wiring.study.title', icon: 'cap', size: [760, 620], build });

/** Opens Study on a tab: review | cards | quiz | essay | plan | projects | refs | progress. */
export const open = (tab) => openPanel('study', { tab });

let installed = false;
/** Called once by the desktop (main.js). */
export function install() {
  if (installed) return;
  installed = true;
  (globalThis.hivedeskPalette ||= []).push(() => {
    const group = t('wiring.study.title');
    return [
      { group, label: t('wiring.study.pal.review'), icon: 'cap', chat: true, run: () => open('review') },
      { group, label: t('wiring.study.pal.quiz'), icon: 'qa', chat: true, run: () => open('quiz') },
      { group, label: t('wiring.study.pal.projects'), icon: 'playbook', chat: true, run: () => open('projects') },
      { group, label: t('kn.refs.pal'), icon: 'book', chat: true, run: () => open('refs') },
    ];
  });
  window.hivedeskChat?.addFeatures?.({ studyReview: () => open('review'), paper: () => open('projects'), citations: () => open('refs') });
  window.hivedeskStudy = { open };
}
