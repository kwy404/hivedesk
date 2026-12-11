// LaTeX export of a paper (src/study/paper.js shape): abnTeX2 for ABNT (capa, folha de rosto, resumo,
// abstract, sumario, textual part, references through abntex2cite and a .bib file), the apa7 class for APA
// and a plain article with the MLA header for MLA. Returns the project files and a ZIP. Isomorphic.
import { parseMarkdown, parseInline } from '../files/markdown.js';
import { zip } from '../files/zip.js';
import { normalize, toBibtex } from './refs.js';
import { natureText } from './paper.js';

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Escapes text for LaTeX (UTF-8 input with inputenc, so accents stay as they are). */
export function texEscape(s) {
  return String(s ?? '').replace(/[\\{}$&#^_%~]/g, (c) => ({
    '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', $: '\\$', '&': '\\&', '#': '\\#', '^': '\\textasciicircum{}', _: '\\_', '%': '\\%', '~': '\\textasciitilde{}'
  })[c]);
}

/** Inline Markdown runs to LaTeX. */
function inline(text) {
  return parseInline(String(text ?? '')).map((r) => {
    let t = texEscape(r.text).replace(/\n/g, '\\\\\n');
    if (r.code) t = `\\texttt{${t}}`;
    if (r.i) t = `\\textit{${t}}`;
    if (r.b) t = `\\textbf{${t}}`;
    if (r.link) t = r.link === r.text ? `\\url{${r.link.replace(/[%#]/g, '\\$&')}}` : `\\href{${r.link.replace(/[%#]/g, '\\$&')}}{${t}}`;
    return t;
  }).join('');
}

/**
 * Citations [@key, p. 12] to \cite commands (abntex2cite and biblatex both read \cite[p.~12]{key}).
 * Runs before escaping, with placeholders that survive it.
 */
function citations(md, keys) {
  const found = [];
  const text = String(md ?? '').replace(/\[((?:\s*@[\w:.-]+(?:\s*,\s*[^;\]]+)?\s*;?)+)\]/g, (all, inner) => {
    const items = inner.split(';').map((s) => /^\s*@([\w:.-]+?)(?:\s*,\s*(.+?))?\s*$/.exec(s)).filter(Boolean);
    if (!items.length || items.some((m) => !keys.has(m[1]))) return all;
    if (items.length === 1 && items[0][2]) {
      found.push(`\\cite[${texEscape(items[0][2]).replace(/^(p{1,2}\.)\s*/, '$1~')}]{${items[0][1]}}`);
    } else found.push(`\\cite{${items.map((m) => m[1]).join(',')}}`);
    return `CITEX${found.length - 1}XCITE`;
  });
  return { text, put: (s) => s.replace(/CITEX(\d+)XCITE/g, (_, i) => found[+i]) };
}

/** Markdown blocks to LaTeX body text. */
export function markdownToLatex(md, o = {}) {
  const keys = o.keys || new Set();
  const c = citations(md, keys);
  const cmds = o.sectioning || ['chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'];
  const out = [];
  const walk = (blocks) => {
    for (const b of blocks) {
      switch (b.type) {
        case 'heading': out.push(`\\${cmds[Math.min(cmds.length - 1, (b.level || 1) - 1 + (o.shift || 0))]}{${inline(b.text)}}`, ''); break;
        case 'paragraph': out.push(inline(b.text), ''); break;
        case 'list': {
          const env = b.ordered ? 'enumerate' : 'itemize';
          out.push(`\\begin{${env}}`);
          for (const it of b.items) {
            out.push(`  \\item ${inline(it.text)}`);
            if (it.children) walk(it.children);
          }
          out.push(`\\end{${env}}`, '');
          break;
        }
        case 'table': {
          const cols = b.header.length;
          out.push('\\begin{table}[htbp]', '\\centering', `\\begin{tabular}{${(b.align || []).slice(0, cols).map((a) => (a === 'right' ? 'r' : a === 'center' ? 'c' : 'l')).join('').padEnd(cols, 'l')}}`, '\\hline');
          out.push(`${b.header.map((h) => `\\textbf{${inline(h)}}`).join(' & ')} \\\\`, '\\hline');
          for (const r of b.rows) out.push(`${r.map(inline).join(' & ')} \\\\`);
          out.push('\\hline', '\\end{tabular}', '\\end{table}', '');
          break;
        }
        case 'quote':
          out.push(`\\begin{${o.quoteEnv || 'quote'}}`);
          walk(b.blocks || []);
          out.push(`\\end{${o.quoteEnv || 'quote'}}`, '');
          break;
        case 'code': out.push('\\begin{verbatim}', b.text, '\\end{verbatim}', ''); break;
        case 'hr': out.push('\\noindent\\rule{\\linewidth}{0.4pt}', ''); break;
        case 'pagebreak': out.push('\\newpage', ''); break;
        case 'image': out.push(`% ${texEscape(b.alt || 'image')}: add the file and \\includegraphics here`, ''); break;
        default: if (b.text) out.push(inline(b.text), '');
      }
    }
  };
  walk(parseMarkdown(c.text).blocks);
  return c.put(out.join('\n')).replace(/\n{3,}/g, '\n\n');
}

const KIND_TEX = { tese: 'Tese (Doutorado)', dissertacao: 'Dissertação (Mestrado)', tcc: 'Trabalho de Conclusão de Curso (Graduação)', monografia: 'Monografia (Especialização)', relatorio: 'Relatório', trabalho: 'Trabalho acadêmico', artigo: 'Artigo' };

function abntTex(p, keys) {
  const article = p.kind === 'artigo';
  const L = [];
  L.push(`\\documentclass[12pt,openright,oneside,a4paper,${article ? 'article,' : ''}brazil,english]{abntex2}`);
  L.push('\\usepackage[T1]{fontenc}', '\\usepackage[utf8]{inputenc}', /arial|helvetica/i.test(p.font || '') ? '\\usepackage{helvet}\\renewcommand{\\familydefault}{\\sfdefault}' : '\\usepackage{lmodern}', '\\usepackage{indentfirst}', '\\usepackage{graphicx}', '\\usepackage{microtype}', '\\usepackage[brazilian,hyperpageref]{backref}', '\\usepackage[alf]{abntex2cite}', '');
  L.push(`\\titulo{${texEscape(clean(p.title))}${p.subtitle ? `: ${texEscape(clean(p.subtitle))}` : ''}}`);
  L.push(`\\autor{${(p.authors || []).map((a) => texEscape(clean(a))).join(' \\and ')}}`);
  L.push(`\\local{${texEscape(clean(p.city || ''))}}`, `\\data{${texEscape(String(p.year || new Date().getFullYear()))}}`);
  if (p.institution) L.push(`\\instituicao{${[p.institution, p.faculty, p.program || p.course].filter(Boolean).map((x) => texEscape(clean(x))).join(' \\par ')}}`);
  if (p.advisor) L.push(`\\orientador{${texEscape(clean(p.advisor))}}`);
  if (p.coadvisor) L.push(`\\coorientador{${texEscape(clean(p.coadvisor))}}`);
  L.push(`\\tipotrabalho{${KIND_TEX[p.kind] || KIND_TEX.trabalho}}`);
  if (!article) L.push(`\\preambulo{${texEscape(natureText(p))}}`);
  L.push('', '\\definecolor{blue}{RGB}{41,5,195}', '\\makeatletter', '\\hypersetup{pdftitle={\\@title}, pdfauthor={\\@author}, colorlinks=true, linkcolor=black, citecolor=black, urlcolor=black}', '\\makeatother', '\\setlength{\\parindent}{1.25cm}', '\\setlength{\\parskip}{0cm}', '\\makeindex', '', '\\begin{document}', '\\selectlanguage{brazil}', '\\frenchspacing');
  if (!article) {
    L.push('\\imprimircapa', '\\imprimirfolhaderosto');
    if (p.dedication) L.push('\\begin{dedicatoria}', '\\vspace*{\\fill}', '\\begin{flushright}', texEscape(clean(p.dedication)), '\\end{flushright}', '\\end{dedicatoria}');
    if (p.acknowledgments) L.push('\\begin{agradecimentos}', markdownToLatex(p.acknowledgments), '\\end{agradecimentos}');
    if (p.epigraph) L.push('\\begin{epigrafe}', '\\vspace*{\\fill}', '\\begin{flushright}', `\\textit{${texEscape(clean(p.epigraph))}}`, '\\end{flushright}', '\\end{epigrafe}');
  } else L.push('\\maketitle');
  const resumo = (env, a, label, lang) => {
    if (!a?.text) return;
    L.push(lang ? `\\begin{${env}}[${lang}]` : `\\begin{${env}}`);
    if (lang) L.push('\\begin{otherlanguage*}{english}');
    L.push(texEscape(clean(a.text)), '');
    if (a.keywords?.length) L.push(`\\noindent ${label}: ${a.keywords.map((k) => texEscape(clean(k))).join('; ')}.`);
    if (lang) L.push('\\end{otherlanguage*}');
    L.push(`\\end{${env}}`);
  };
  resumo('resumo', p.abstract, '\\textbf{Palavras-chave}');
  resumo('resumo', p.abstractEn, '\\textbf{Keywords}', 'Abstract');
  if (!article) L.push('\\pdfbookmark[0]{\\contentsname}{toc}', '\\tableofcontents*', '\\cleardoublepage');
  L.push('\\textual', '');
  const sectioning = article ? ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'] : ['chapter', 'section', 'subsection', 'subsubsection', 'paragraph'];
  for (const s of p.sections || []) {
    const lvl = Math.min(sectioning.length, Math.max(1, s.level || 1));
    if (clean(s.title)) L.push(`\\${sectioning[lvl - 1]}${s.numbered === false ? '*' : ''}{${texEscape(clean(s.title))}}`, '');
    L.push(markdownToLatex(s.markdown || '', { keys, sectioning, shift: lvl, quoteEnv: 'citacao' }), '');
  }
  L.push('\\postextual');
  if (keys.size) L.push('\\nocite{*}', '\\bibliography{referencias}');
  if (p.appendices?.length) {
    L.push('\\begin{apendicesenv}', '\\partapendices');
    for (const a of p.appendices) L.push(`\\chapter{${texEscape(clean(a.title))}}`, markdownToLatex(a.markdown || '', { keys }));
    L.push('\\end{apendicesenv}');
  }
  if (p.annexes?.length) {
    L.push('\\begin{anexosenv}', '\\partanexos');
    for (const a of p.annexes) L.push(`\\chapter{${texEscape(clean(a.title))}}`, markdownToLatex(a.markdown || '', { keys }));
    L.push('\\end{anexosenv}');
  }
  L.push('\\end{document}', '');
  return L.join('\n');
}

function apaTex(p, keys) {
  const L = [];
  L.push('\\documentclass[stu,12pt,donotrepeattitle]{apa7}', '\\usepackage[T1]{fontenc}', '\\usepackage[utf8]{inputenc}', `\\usepackage[${/^pt/i.test(p.lang || '') ? 'brazil' : 'american'}]{babel}`, '\\usepackage{csquotes}', '\\usepackage[style=apa,sortcites=true,sorting=nyt,backend=biber]{biblatex}', '\\addbibresource{referencias.bib}', '');
  L.push(`\\title{${texEscape(clean(p.title))}${p.subtitle ? `: ${texEscape(clean(p.subtitle))}` : ''}}`);
  L.push(`\\authorsnames{${(p.authors || []).map((a) => texEscape(clean(a))).join(', ')}}`);
  L.push(`\\authorsaffiliations{{${texEscape(clean([p.faculty, p.institution].filter(Boolean).join(', ')))}}}`);
  if (p.course || p.discipline) L.push(`\\course{${texEscape(clean(p.course || p.discipline))}}`);
  if (p.instructor) L.push(`\\professor{${texEscape(clean(p.instructor))}}`);
  L.push(`\\duedate{${texEscape(clean(p.date || p.year || ''))}}`);
  if (p.abstract?.text) L.push(`\\abstract{${texEscape(clean(p.abstract.text))}}`, p.abstract.keywords?.length ? `\\keywords{${p.abstract.keywords.map(texEscape).join(', ')}}` : '');
  L.push('', '\\begin{document}', '\\maketitle', '');
  for (const s of p.sections || []) {
    const cmds = ['section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'];
    if (clean(s.title)) L.push(`\\${cmds[Math.min(4, (s.level || 1) - 1)]}{${texEscape(clean(s.title))}}`, '');
    L.push(markdownToLatex(s.markdown || '', { keys, sectioning: cmds, shift: s.level || 1 }), '');
  }
  if (keys.size) L.push('\\nocite{*}', '\\printbibliography');
  L.push('\\end{document}', '');
  return L.join('\n');
}

function mlaTex(p, keys) {
  const surname = clean((p.authors || [])[0] || '').split(' ').pop();
  const L = [];
  L.push('\\documentclass[12pt,letterpaper]{article}', '\\usepackage[T1]{fontenc}', '\\usepackage[utf8]{inputenc}', '\\usepackage{mathptmx}', '\\usepackage[margin=1in]{geometry}', '\\usepackage{setspace}', '\\usepackage{fancyhdr}', '\\usepackage{csquotes}', '\\usepackage[style=mla,backend=biber]{biblatex}', '\\addbibresource{referencias.bib}', '\\pagestyle{fancy}', '\\fancyhf{}', `\\rhead{${texEscape(surname)} \\thepage}`, '\\renewcommand{\\headrulewidth}{0pt}', '\\doublespacing', '\\setlength{\\parindent}{0.5in}', '', '\\begin{document}');
  for (const line of [(p.authors || []).join(', '), p.instructor, p.course || p.discipline, p.date || p.year]) if (clean(line)) L.push(`\\noindent ${texEscape(clean(line))}\\\\`);
  L.push(`\\begin{center}${texEscape(clean(p.title))}${p.subtitle ? `: ${texEscape(clean(p.subtitle))}` : ''}\\end{center}`, '');
  for (const s of p.sections || []) {
    const cmds = ['section*', 'subsection*', 'subsubsection*', 'paragraph', 'subparagraph'];
    if (clean(s.title)) L.push(`\\${cmds[Math.min(4, (s.level || 1) - 1)]}{${texEscape(clean(s.title))}}`, '');
    L.push(markdownToLatex(s.markdown || '', { keys, sectioning: cmds, shift: s.level || 1 }), '');
  }
  if (keys.size) L.push('\\newpage', '\\nocite{*}', '\\printbibliography[title={Works Cited}]');
  L.push('\\end{document}', '');
  return L.join('\n');
}

/**
 * The LaTeX project of a paper.
 * @param {object} p
 * @returns {Array<{ name: string, data: string }>}
 */
export function latexFiles(p) {
  const refs = (p.references || []).map(normalize);
  const keys = new Set(refs.map((r) => r.key));
  const style = p.style || 'abnt';
  const tex = style === 'apa' ? apaTex(p, keys) : style === 'mla' ? mlaTex(p, keys) : abntTex(p, keys);
  const files = [{ name: 'main.tex', data: tex }];
  if (refs.length) files.push({ name: 'referencias.bib', data: toBibtex(refs) });
  const how = style === 'abnt'
    ? 'Compile com: pdflatex main && bibtex main && pdflatex main && pdflatex main (pacote abntex2 do TeX Live ou MiKTeX).\n'
    : 'Compile with: pdflatex main && biber main && pdflatex main (TeX Live or MiKTeX, packages apa7 or biblatex-mla).\n';
  files.push({ name: 'LEIAME.txt', data: how });
  return files;
}

/** The LaTeX project as a ZIP archive. */
export function latexZip(p) {
  return zip(latexFiles(p));
}
