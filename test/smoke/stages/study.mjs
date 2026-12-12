// Smoke stage "study": the college toolkit of the PACKAGED app through the engine commands the Estudos window
// and the chat use (src/study/plugin.js):
//   1. an ABNT TCC project (study.project.create, chapters written with study.project.update, references from
//      BibTeX) exported as PDF, DOCX and the abnTeX2 LaTeX project: the PDF parses and has the capa (institution
//      first, then the title), the SUMARIO before the INTRODUCAO, and REFERENCIAS at the end with the reference
//      in ABNT form; the DOCX is a valid Word file with the same parts; the LaTeX ZIP has main.tex with the
//      abntex2 class, \cite of the key, \bibliography and the .bib file
//   2. references exported as BibTeX and RIS, each one imported back into a new project with the same records
//   3. flashcards with daily review (FSRS): new cards are due now, "Good" moves the due date about days ahead,
//      "Again" about 10 minutes, the reviewed cards leave today's queue and the progress counts the reviews
//   4. statistics of a small CSV (study.stats): exact means, a t test by group and a correlation
//   5. with the chat model: a quiz (study.quiz.make, then study.quiz.grade gives totals and a grade) and the
//      ENEM essay correction returning the five competencias on the 0 to 200 grid and a total out of 1000
// Parts 1 to 4 need no model. Part 5 is skipped when the chat model is not ready.
import fs from 'node:fs';
import path from 'node:path';
import { checkPdf, checkDocx, pdfText, zipEntries, zipRead } from '../lib/validate.mjs';
import { tools } from '../lib/stage.mjs';

const BIB = `@book{silva2020,
  author = {Silva, Joao Pedro},
  title = {Sono e aprendizagem},
  publisher = {Editora Exemplo},
  address = {Sao Paulo},
  year = {2020}
}
@article{costa2019,
  author = {Costa, Maria and Lima, Ana},
  title = {Habitos de estudo no ensino superior},
  journal = {Revista Brasileira de Educacao},
  volume = {24},
  number = {2},
  pages = {10--25},
  year = {2019}
}`;

const ESSAY = [
  'A educacao financeira ainda e pouco presente nas escolas brasileiras, embora seja essencial para a vida adulta.',
  'Segundo dados do Banco Central, grande parte das familias brasileiras esta endividada, o que mostra a falta de',
  'planejamento e de conhecimento sobre juros, credito e poupanca. Nesse contexto, convem analisar as causas desse',
  'problema e propor caminhos para mudar essa realidade.',
  'Em primeiro lugar, o curriculo escolar prioriza conteudos tradicionais e deixa de lado temas praticos do cotidiano.',
  'Assim, muitos jovens terminam o ensino medio sem saber montar um orcamento ou comparar formas de pagamento, o que',
  'favorece o consumo impulsivo e o endividamento precoce, como alerta o economista Gustavo Cerbasi em suas obras.',
  'Alem disso, a publicidade estimula o consumo constante e associa felicidade a compra de bens. Sem uma formacao',
  'critica, o cidadao torna se vulneravel a essas mensagens e assume dividas que comprometem sua renda por anos,',
  'o que afeta tambem a saude emocional das familias e a economia do pais como um todo.',
  'Portanto, e necessario que o Ministerio da Educacao inclua a educacao financeira como tema transversal obrigatorio,',
  'por meio de oficinas praticas e materiais didaticos gratuitos, a fim de formar cidadaos conscientes. Ademais, as',
  'escolas, em parceria com bancos publicos, devem promover simulacoes de orcamento familiar com os estudantes, para',
  'que aprendam desde cedo a planejar gastos e a poupar. Desse modo, o pais tera adultos mais preparados e menos',
  'endividados, capazes de tomar decisoes financeiras responsaveis ao longo da vida.'
].join('\n');

const CSV = 'turma;nota;horas\nA;7,5;10\nA;8,0;12\nA;6,5;8\nA;9,0;14\nB;5,0;4\nB;6,0;6\nB;5,5;5\nB;6,5;7\n';

const flat = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').toUpperCase();

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const dir = path.join(ctx.out, 'study');
  fs.mkdirSync(dir, { recursive: true });
  const detail = {};
  const made = [];
  const bytesOf = async (f) => {
    const { bytes } = await ctx.client.getBytes(f.url);
    fs.writeFileSync(path.join(dir, f.name), bytes);
    return bytes;
  };

  try {
    /* ---------- 1. ABNT TCC as PDF, DOCX and abnTeX2 ---------- */
    const created = await cmd('study.project.create', {
      title: 'O sono e o desempenho academico', kind: 'tcc', style: 'abnt', lang: 'pt-BR', authors: ['Ana Souza Lima'],
      institution: 'Universidade Federal de Exemplo', course: 'Curso de Psicologia', city: 'Recife', year: '2026', advisor: 'Prof. Dr. Carlos Mendes'
    });
    const p = created.project;
    made.push(p.id);
    const intro = p.chapters.find((c) => /Introdu/.test(c.title));
    const last = p.chapters[p.chapters.length - 1];
    if (!intro) fail('the TCC outline has no Introducao chapter', p.chapters.map((c) => c.title));
    await cmd('study.project.update', { id: p.id, chapter: { id: intro.id, patch: { markdown: 'Dormir bem melhora a memoria e a atencao [@silva2020]. Estudantes que dormem menos estudam pior [@costa2019, p. 12].' } } });
    await cmd('study.project.update', { id: p.id, chapter: { id: last.id, patch: { markdown: 'O sono e parte do estudo.' } } });
    const imp = await cmd('study.refs.import', { id: p.id, text: BIB });
    if (imp.added !== 2) fail(`BibTeX import added ${imp.added} references, 2 expected`, imp);
    const ex = await cmd('study.project.export', { id: p.id, formats: ['pdf', 'docx', 'latex'] }, 180000);
    const byExt = Object.fromEntries((ex.files || []).map((f) => [f.name.split('.').pop(), f]));
    for (const ext of ['pdf', 'docx', 'zip']) if (!byExt[ext]) fail(`the export has no .${ext} file`, ex.files);

    const pdf = await bytesOf(byExt.pdf);
    const v = checkPdf(pdf);
    if (!v.ok) fail(`the ABNT PDF is not valid: ${v.error}`, v);
    const text = flat(pdfText(pdf));
    const at = (needle) => text.indexOf(flat(needle));
    const order = { institution: at('Universidade Federal de Exemplo'), title: at('O sono e o desempenho academico'), sumario: at('SUMARIO'), introducao: text.indexOf('INTRODU', at('SUMARIO') + 7), referencias: text.lastIndexOf('REFERENCIAS'), silva: text.lastIndexOf('SILVA, JOAO PEDRO') };
    detail.pdf = { pages: v.pages, bytes: pdf.length, order };
    if (Object.values(order).some((i) => i < 0)) fail('the ABNT PDF misses a part (capa, sumario, introducao, referencias or the ABNT reference)', detail.pdf);
    if (!(order.institution < order.title && order.title < order.sumario && order.sumario < order.introducao && order.introducao < order.referencias && order.referencias < order.silva)) fail('the ABNT parts are out of order (capa, sumario, introducao, referencias)', detail.pdf);
    if (v.pages < 4) fail(`the TCC PDF has ${v.pages} pages; capa, folha de rosto, sumario and text need at least 4`, detail.pdf);
    if (!text.includes('(SILVA, 2020)')) fail('the citation [@silva2020] did not become (SILVA, 2020)', { sample: text.slice(0, 400) });

    const docx = await bytesOf(byExt.docx);
    const dv = checkDocx(docx, ['UNIVERSIDADE FEDERAL DE EXEMPLO', 'O SONO E O DESEMPENHO', 'SUMÁRIO', 'REFERÊNCIAS', 'SILVA']);
    detail.docx = { ok: dv.ok, bytes: docx.length, ...(dv.ok ? {} : { error: dv.error }) };
    if (!dv.ok) fail(`the ABNT DOCX is not right: ${dv.error}`, dv);

    const zip = await bytesOf(byExt.zip);
    const entries = zipEntries(zip);
    const names = entries.map((e) => e.name);
    const tex = zipRead(zip, entries.find((e) => e.name === 'main.tex') || fail('no main.tex in the LaTeX ZIP', names)).toString('utf8');
    const bib = zipRead(zip, entries.find((e) => /\.bib$/.test(e.name)) || fail('no .bib file in the LaTeX ZIP', names)).toString('utf8');
    detail.latex = { files: names, abntex2: /\\documentclass\[[^\]]*\]\{abntex2\}/.test(tex), cite: /\\cite[a-z]*(\[[^\]]*\])?\{silva2020\}/.test(tex), bibliography: /\\bibliography\{/.test(tex), sumario: /\\tableofcontents|\\sumario/.test(tex) };
    for (const [k, ok] of Object.entries(detail.latex)) if (ok === false) fail(`the abnTeX2 project misses ${k}`, detail.latex);
    if (!/@book\{silva2020/.test(bib)) fail('the .bib of the LaTeX project lacks @book{silva2020', bib.slice(0, 300));
    ctx.log(`ABNT TCC: PDF ${v.pages} pages in order capa, sumario, introducao, referencias; DOCX ok; abnTeX2 ${names.join(', ')}`);

    /* ---------- 2. BibTeX and RIS out and back in ---------- */
    detail.refs = {};
    for (const format of ['bibtex', 'ris']) {
      const out = await cmd('study.refs.export', { id: p.id, format });
      const body = String(out.text || '');
      const shape = format === 'ris' ? (body.match(/^TY {2}- /gm) || []).length === 2 && (body.match(/^ER {2}- ?/gm) || []).length === 2 : (body.match(/^@\w+\{/gm) || []).length === 2;
      if (!shape) fail(`the ${format} export is not 2 well formed records`, body.slice(0, 400));
      const q = await cmd('study.project.create', { title: `Volta ${format}`, kind: 'trabalho' });
      made.push(q.project.id);
      const back = await cmd('study.refs.import', { id: q.project.id, text: body });
      const titles = back.references.map((r) => r.title).sort();
      detail.refs[format] = { bytes: body.length, file: out.files?.[0]?.name, back: back.added, titles };
      if (back.added !== 2 || titles[0] !== 'Habitos de estudo no ensino superior' || titles[1] !== 'Sono e aprendizagem') fail(`the ${format} export did not import back to the same 2 references`, detail.refs[format]);
    }
    ctx.log('BibTeX and RIS exported and imported back (2 of 2 each)');

    /* ---------- 3. flashcards with due dates ---------- */
    const subject = `smoke-${Date.now().toString(36)}`;
    const add = await cmd('study.cards.add', { subject, cards: [{ front: 'Capital da Franca', back: 'Paris' }, { front: '2 + 2', back: '4' }, { front: 'H2O', back: 'Agua' }] });
    if (add.added !== 3) fail(`3 cards sent, ${add.added} added`, add);
    const t0 = Date.now();
    const due = await cmd('study.cards.due', { subject });
    if (due.queue.length !== 3) fail(`${due.queue.length} new cards due now, 3 expected`, due);
    const [good, again, easy] = due.queue.map((x) => x.card);
    const iv = due.queue[0].intervals;
    if (!(iv[1] < iv[2] && iv[2] <= iv[3] && iv[3] <= iv[4])) fail('the answer buttons do not give growing intervals (again < hard <= good <= easy)', iv);
    const rGood = await cmd('study.cards.review', { id: good.id, grade: 3 });
    const rAgain = await cmd('study.cards.review', { id: again.id, grade: 1 });
    const rEasy = await cmd('study.cards.review', { id: easy.id, grade: 4 });
    const days = (c) => (c.due - t0) / 86400000;
    detail.srs = { good: days(rGood.card), again: days(rAgain.card) * 1440, easy: days(rEasy.card), buttons: iv };
    if (!(days(rGood.card) >= 0.9 && days(rGood.card) < 30)) fail(`"Good" on a new card is due in ${days(rGood.card).toFixed(2)} days`, detail.srs);
    if (!(detail.srs.again >= 5 && detail.srs.again <= 20)) fail(`"Again" is due in ${detail.srs.again.toFixed(1)} minutes, about 10 expected`, detail.srs);
    if (!(days(rEasy.card) > days(rGood.card))) fail('"Easy" is not due later than "Good"', detail.srs);
    const after = await cmd('study.cards.due', { subject });
    if (after.queue.length !== 0) fail(`${after.queue.length} cards still due right after the review`, after.queue);
    const prog = await cmd('study.progress', {});
    detail.srs.progress = { reviews: prog.reviews ?? prog.today?.reviews ?? null };
    await cmd('study.cards.remove', { ids: [good.id, again.id, easy.id] });
    ctx.log(`flashcards: good in ${detail.srs.good.toFixed(1)} d, again in ${detail.srs.again.toFixed(0)} min, easy in ${detail.srs.easy.toFixed(1)} d`);

    /* ---------- 4. statistics of a CSV ---------- */
    const st = await cmd('study.stats', { csv: CSV, tests: [{ test: 'ttest', column: 'nota', by: 'turma' }, { test: 'pearson', x: 'horas', y: 'nota' }] });
    const nota = st.describe.find((d) => d.column === 'nota');
    detail.stats = { rows: st.rows, nota: nota && { mean: nota.mean, sd: nota.sd, median: nota.median }, ttest: st.tests[0]?.p, pearson: st.tests[1]?.result?.r };
    if (st.rows !== 8 || !nota || Math.abs(nota.mean - 6.75) > 1e-9 || nota.median !== 6.5) fail('the statistics of the CSV are wrong (8 rows, mean 6.75, median 6.5 expected)', detail.stats);
    if (!(st.tests[0]?.p < 0.05) || !(st.tests[1]?.result?.r > 0.9)) fail('the t test by turma or the correlation horas x nota is wrong', detail.stats);
    if (!/\|/.test(st.markdown)) fail('the statistics have no table', st.markdown.slice(0, 200));
    ctx.log(`stats: mean ${nota.mean}, t test p ${detail.stats.ttest.toFixed(4)}, r ${detail.stats.pearson.toFixed(3)}`);

    /* ---------- 5. quiz and essay with the chat model ---------- */
    const status = await ctx.client.getJson('/api/assist/status').catch(() => ({}));
    if (!status.ready || /scripted|demo|fake/i.test(String(status.model || ''))) {
      detail.model = `not checked: ${status.ready ? `the engine runs a scripted demo brain (${status.model})` : `the chat model is not ready (${status.state || 'unknown'})`}`;
      ctx.log(detail.model);
    } else {
      const t1 = Date.now();
      // a tiny model can write two equal options; the engine drops such a question and says "try again", as the app does
      let quiz = null;
      for (let attempt = 1; !quiz; attempt++) {
        try {
          quiz = await cmd('study.quiz.make', { topic: 'Fotossintese', text: 'A fotossintese transforma luz, agua e gas carbonico em glicose e oxigenio nos cloroplastos.', n: 2, lang: 'pt-BR', subject }, 15 * 60 * 1000);
        } catch (err) {
          if (err.code !== 'unavailable' || attempt >= 3) throw err;
          ctx.log(`quiz attempt ${attempt}: ${err.message}; trying again`);
        }
      }
      if (!quiz.quizId || !quiz.questions?.length) fail('study.quiz.make gave no questions', quiz);
      if (quiz.questions.some((q) => 'answer' in q)) fail('the quiz sent to the student carries the answers', quiz.questions);
      const answers = Object.fromEntries(quiz.questions.map((q) => [q.id, q.options?.length ? 'A' : 'C']));
      const g = await cmd('study.quiz.grade', { quizId: quiz.quizId, answers, gradeSystem: 'br' });
      detail.quiz = { questions: quiz.questions.length, total: g.total, right: g.right, percent: g.percent, grade: g.grade, ms: Date.now() - t1 };
      if (g.total !== quiz.questions.length || !(g.percent >= 0 && g.percent <= 100) || g.grade?.system !== 'br') fail('the quiz grade is not consistent', detail.quiz);
      const t2 = Date.now();
      const e = await cmd('study.essay', { text: ESSAY, theme: 'Educacao financeira nas escolas brasileiras', lang: 'pt-BR' }, 15 * 60 * 1000);
      const comps = e.competencias || [];
      detail.essay = { total: e.total, scores: comps.map((c) => c.score), zero: e.zero, grade: e.grade, ms: Date.now() - t2 };
      if (comps.length !== 5 || comps.map((c) => c.n).join() !== '1,2,3,4,5') fail('the essay correction does not return the five ENEM competencias', detail.essay);
      if (comps.some((c) => ![0, 40, 80, 120, 160, 200].includes(c.score))) fail('a competencia score is off the 0 to 200 grid', detail.essay);
      if (e.total !== comps.reduce((s, c) => s + c.score, 0) || e.total > 1000) fail('the essay total is not the sum of the competencias', detail.essay);
      if (!/compet/i.test(e.markdown || '')) fail('the essay correction has no readable text', (e.markdown || '').slice(0, 200));
      ctx.log(`quiz ${g.right}/${g.total} (${g.grade.label}); essay ${e.total} (${comps.map((c) => c.score).join(' ')})`);
    }
  } finally {
    for (const id of made) await cmd('study.project.remove', { id }).catch(() => {});
  }
  return { ok: true, detail };
}
