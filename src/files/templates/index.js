// The bundled templates: data for the template engine (src/files/template.js). Every template is a
// plain object:
//   { id, name, category, kind?, description, tags, palette, source, tokens, layout, page?, orientation?, sample }
// tokens: { colors, scale: { base, ratio }, fonts: { heading, body }, spacing: { margins: [t, r, b, l] cm,
//   paragraph, section, indentFirst cm }, lineSpacing, radius, align }
// layout: { cover, headings, headingCase, numbered, table, callout, header, footer, columns, sidebar, accentBar }
// Colors come from openly licensed palettes (src/files/templates/palettes.js); layouts marked with a
// source were adapted from openly licensed templates. TEMPLATES-LICENSES at the repository root lists
// each source with its license. No node: imports, so the Android app has the same gallery.
import { PALETTES, SOURCES } from './palettes.js';

/** Where the layout of a template comes from (the same list as TEMPLATES-LICENSES). */
export const LAYOUT_SOURCES = {
  hivedesk: { name: 'hivedesk', url: '', license: 'MIT (this project)' },
  'typst-templates': { name: 'Typst templates (typst/templates)', url: 'https://github.com/typst/templates', license: 'MIT-0' },
  'jake-resume': { name: "Jake's Resume (jakegut/resume)", url: 'https://github.com/jakegut/resume', license: 'MIT, Copyright (c) 2020 Jake Gutierrez' },
  'sb2nov-resume': { name: 'sb2nov resume (sb2nov/resume)', url: 'https://github.com/sb2nov/resume', license: 'MIT, Copyright (c) Sourabh Bajaj' },
  abnt: { name: 'ABNT NBR 14724 page rules (margins, spacing, cover and title page order)', url: 'https://www.abnt.org.br', license: 'Rules only, no text or files copied' },
  apa: { name: 'APA 7 student paper format rules', url: 'https://apastyle.apa.org', license: 'Rules only, no text or files copied' },
  mla: { name: 'MLA 9 paper format rules', url: 'https://style.mla.org', license: 'Rules only, no text or files copied' }
};

/* ---------------- sample content ---------------- */

const REPORT = `# Quarterly Report

## Summary

Sales grew steadily this quarter, led by the online store and two new partner shops. Costs stayed within the plan and the team closed every open support case.

\`\`\`stats
[{ "value": "R$ 1.2M", "label": "revenue" }, { "value": "+18%", "label": "growth" }, { "value": "94%", "label": "on time" }]
\`\`\`

> [!TIP] Key takeaway
> The online store now brings almost half of all sales. Investing in delivery speed pays off.

## Results by channel

\`\`\`chart
{ "kind": "bar", "title": "Sales by month (thousands)", "labels": ["Jul", "Aug", "Sep"], "series": [{ "name": "Online", "values": [120, 150, 185] }, { "name": "Shops", "values": [140, 138, 152] }] }
\`\`\`

| Channel | Sales | Share |
|---|---|---|
| Online store | 455 | 46% |
| Partner shops | 430 | 43% |
| Events | 108 | 11% |

## Next steps

- Open a third partner shop in the south.
- Cut delivery time to two days.
- Hire one more support person.
`;

const ABNT = `# O impacto das redes sociais na leitura de estudantes

## Introdução

Este trabalho investiga como o uso diário de redes sociais altera o hábito de leitura de estudantes do ensino médio. A pesquisa combina um questionário com 120 alunos e entrevistas com cinco professores.

## Fundamentação teórica

Autores da área apontam que a leitura em telas favorece textos curtos e a atenção dividida. Por outro lado, comunidades de leitores nas redes podem estimular novos hábitos.

## Metodologia

A coleta ocorreu entre março e junho. Os dados foram organizados em tabelas e analisados com estatística descritiva.

| Grupo | Alunos | Livros por ano |
|---|---|---|
| Até 2 h por dia | 48 | 6,1 |
| Mais de 2 h por dia | 72 | 3,4 |

## Conclusão

Os resultados indicam relação entre o tempo de uso e a queda no número de livros lidos, mas também mostram interesse por clubes de leitura online.
`;

const PAPER = `# Fast Local Search for Small Devices

## Abstract

We describe a simple method that indexes personal documents on a laptop and answers questions in under a second. The method needs no network and little memory.

## Introduction

People keep notes, papers and receipts on their own computers. Finding the right page is slow. We show that a small index built with BM25 and page anchors is enough for most questions.

## Method

Documents are split into pages, each page into short passages. Every passage keeps the document name and page number, so answers can cite their source.

## Results

| Corpus | Pages | Answer time |
|---|---|---|
| Notes | 1,200 | 0.2 s |
| Papers | 9,800 | 0.6 s |

## Conclusion

A careful index beats a bigger model for finding facts in personal files.
`;

const BOOK = `# The Lighthouse Keeper

## Chapter One

The storm came in the night, as the old keeper had said it would. By morning the harbor was quiet again, and the boats rocked gently against the pier while the gulls circled overhead.

Marina climbed the stairs to the lamp room every evening. She counted the steps out loud, one hundred and twelve, and at the top she wound the clock that turned the great lens.

## Chapter Two

The letter arrived on a Tuesday. It had no stamp and no name on the back, only a drawing of a small boat with a red sail.
`;

const RESUME = {
  title: 'Ana Souza',
  subtitle: 'Product Designer',
  markdown: `## Experience

### Senior Product Designer, Lumen Health (2022 to now)

- Led the redesign of the patient app used by 2 million people.
- Built the design system shared by four product teams.

### Product Designer, Feira Digital (2019 to 2022)

- Designed the checkout that raised conversion by 14%.

## Education

**B.A. in Design**, University of Sao Paulo, 2018

## Projects

- **Open Maps for Schools**: volunteer project mapping safe routes to school.
`,
  fields: { email: 'ana@example.com', phone: '+55 11 90000-0000', location: 'Sao Paulo, Brazil', website: 'ana.design', summary: 'Designer focused on clear, accessible products for health and education.', skills: ['User research', 'Prototyping', 'Design systems', 'Accessibility'], languages: ['Portuguese (native)', 'English (fluent)', 'Spanish (good)'] }
};

const INVOICE = {
  title: 'Invoice',
  org: 'Studio Norte',
  markdown: 'Thank you for your business.',
  fields: {
    number: 'INV-2026-042', date: '2026-12-11', due: '2026-12-26', currency: 'USD',
    from: { name: 'Studio Norte', lines: ['Rua das Flores, 100', 'Sao Paulo, SP', 'hello@studionorte.example'] },
    to: { name: 'Acme Foods Ltd.', lines: ['22 Market Street', 'Lisbon, Portugal'] },
    items: [{ description: 'Brand identity design', qty: 1, price: 2400 }, { description: 'Packaging layouts', qty: 3, price: 350 }, { description: 'Print supervision (hours)', qty: 6, price: 45 }],
    taxRate: 0.1,
    payment: 'Bank transfer to IBAN PT50 0000 0000 0000 0000 0000 0 within 15 days.',
    notes: 'Prices in US dollars.'
  }
};

const SLIDES = {
  title: 'Launch Plan 2027',
  subtitle: 'Product team, December 2026',
  markdown: `## Where we are

- 12,000 active users, growing 9% a month
- Two partner schools signed
- Support time down to 4 hours

## What we will do

- Launch the mobile app in March
- Open the teacher dashboard
- Run three regional events

## Budget

| Area | Share |
|---|---|
| Product | 55% |
| Marketing | 30% |
| Events | 15% |

## Next steps

1. Approve the budget this week
2. Hire two engineers
3. Start the beta in January
`
};

const FLYER = {
  title: 'Community Book Fair',
  subtitle: 'Swap, buy and sell books with your neighbors',
  org: 'Vila Mariana Library',
  markdown: `Bring the books you finished and leave with new stories. Free entry for everyone.

- Children's corner with readings every hour
- Used books from R$ 5
- Local authors signing their books
`,
  fields: { when: 'Sat, March 14', cta: 'Saturday, 10 am to 6 pm', contact: 'Rua Domingos de Morais, 2000  ·  library@example.org' }
};

const CERTIFICATE = {
  title: 'Certificate',
  subtitle: 'of completion',
  org: 'Open Learning Institute',
  date: 'December 11, 2026',
  fields: { recipient: 'Maria Oliveira', reason: 'for completing the 40 hour course Data Analysis for Everyone with distinction.', signatures: [{ name: 'Paulo Lima', role: 'Course Director' }, { name: 'Clara Reis', role: 'Instructor' }] }
};

const LETTER = {
  title: 'Proposal for a reading program',
  org: 'Escola Horizonte',
  date: 'December 11, 2026',
  markdown: `Dear Ms. Carvalho,

Thank you for meeting with us last week. As promised, we are sending our proposal for a reading program for the sixth grade classes, starting in February.

The program has two weekly sessions, a small library in each classroom and a reading fair at the end of the term. We will share a short report with the families every month.

We would be glad to present the details to the school board at a time that suits you.`,
  fields: { address: 'Av. Paulista, 1000, Sao Paulo', phone: '+55 11 3000-0000', email: 'contato@horizonte.example', to: ['Ms. Helena Carvalho', 'City Education Office', 'Sao Paulo, SP'], closing: 'Kind regards,', signature: 'Rafael Moura', role: 'Pedagogical Coordinator' }
};

/* ---------------- building ---------------- */

const pal = (name) => ({ ...PALETTES[name].colors });

/**
 * One template record.
 * @param {string} id
 * @param {string} name
 * @param {string} category
 * @param {string} palette a key of PALETTES
 * @param {object} o tokens, layout, sample, description, tags, source and other fields
 */
function make(id, name, category, palette, o = {}) {
  const { colors, ...tokens } = o.tokens || {};
  return {
    id,
    name,
    category,
    ...(o.kind ? { kind: o.kind } : {}),
    description: o.description || '',
    tags: o.tags || [],
    palette,
    source: o.source || 'hivedesk',
    ...(o.page ? { page: o.page } : {}),
    ...(o.orientation ? { orientation: o.orientation } : {}),
    tokens: { ...tokens, colors: { ...pal(palette), ...(colors || {}) } },
    layout: o.layout || {},
    sample: o.sample,
    builtin: true
  };
}

const SANS = { heading: 'Helvetica', body: 'Helvetica' };
const SERIF = { heading: 'Times', body: 'Times' };
const MIXED = { heading: 'Helvetica', body: 'Times' };
const SERIF_HEAD = { heading: 'Times', body: 'Helvetica' };
const FOOTER_RULE = { left: '{title}', right: '{page} {n} {of} {total}', rule: true };

/** @type {object[]} */
export const TEMPLATES = [
  // Reports
  make('report-navy', 'Navy Report', 'report', 'navy', {
    description: 'A navy band cover, accent bars on headings and solid tables.', tags: ['business', 'elegant', 'blue'],
    tokens: { fonts: SANS, scale: { base: 10.5, ratio: 1.25 } },
    layout: { cover: 'band', headings: 'bar', table: 'solid', footer: FOOTER_RULE }, sample: REPORT
  }),
  make('report-graphite', 'Graphite Executive', 'report', 'graphite', {
    description: 'A full color cover and calm ruled headings for board papers.', tags: ['business', 'dark', 'executive'],
    tokens: { fonts: SANS, scale: { base: 10.5, ratio: 1.28 } },
    layout: { cover: 'full', headings: 'rule', table: 'zebra', footer: FOOTER_RULE, header: { right: '{title}', rule: false } }, sample: REPORT
  }),
  make('report-minimal', 'Minimal Ink', 'report', 'ink', {
    description: 'Black and white, lots of white space, a short accent line under headings.', tags: ['minimal', 'black and white', 'print'],
    tokens: { fonts: SANS, scale: { base: 10.5, ratio: 1.3 }, spacing: { margins: [2.6, 2.4, 2.6, 2.4] } },
    layout: { cover: 'minimal', headings: 'accent', table: 'minimal', callout: 'border' }, sample: REPORT
  }),
  make('report-emerald', 'Emerald Split', 'report', 'emerald', {
    description: 'A split cover with a green panel, tinted heading bands and striped tables.', tags: ['green', 'nature', 'modern'],
    tokens: { fonts: SANS, scale: { base: 10.5, ratio: 1.25 }, radius: 3 },
    layout: { cover: 'split', headings: 'band', table: 'zebra', footer: FOOTER_RULE }, sample: REPORT
  }),
  make('report-gov', 'Public Service', 'report', 'govuk', {
    description: 'Plain public service style: strong black type, a blue accent and a top bar.', tags: ['government', 'accessible', 'plain'],
    tokens: { fonts: SANS, scale: { base: 11, ratio: 1.25 } },
    layout: { cover: 'none', headings: 'rule', table: 'lines', accentBar: 'top', footer: FOOTER_RULE }, sample: REPORT
  }),
  make('report-nord', 'Nord Two Column', 'report', 'nord', {
    description: 'A cool gray palette and a two column body, good for briefs and digests.', tags: ['two columns', 'cool', 'digest'],
    tokens: { fonts: SANS, scale: { base: 9.5, ratio: 1.22 }, align: 'justify' },
    layout: { cover: 'none', headings: 'accent', table: 'grid', columns: 2, footer: { center: '{n}' } }, sample: REPORT
  }),
  make('report-solarized', 'Solarized Notes', 'report', 'solarized', {
    description: 'Warm paper tones and serif text for study notes and long reading.', tags: ['warm', 'serif', 'notes'],
    tokens: { fonts: MIXED, scale: { base: 11, ratio: 1.22 } },
    layout: { cover: 'none', headings: 'bar', table: 'zebra', accentBar: 'left', footer: { center: '{n}' } }, sample: REPORT
  }),
  make('report-primer', 'Product Brief', 'report', 'primer', {
    description: 'Clean product team style with blue accents and grid tables.', tags: ['tech', 'product', 'blue'],
    tokens: { fonts: SANS, scale: { base: 10, ratio: 1.25 }, radius: 4 },
    layout: { cover: 'minimal', headings: 'rule', table: 'grid', callout: 'border', footer: FOOTER_RULE }, sample: REPORT
  }),
  make('newsletter-coral', 'Department News', 'report', 'rose', {
    description: 'A bold newsletter: uppercase headings and a colored edge. Layout adapted from the dashing-dept-news template.', tags: ['newsletter', 'bold', 'news'],
    source: 'typst-templates',
    tokens: { fonts: SANS, scale: { base: 11, ratio: 1.3 }, spacing: { margins: [2, 2.4, 2, 2.5] }, colors: { accent: '#ff7d79' } },
    layout: { cover: 'none', headings: 'caps', headingCase: 'upper', table: 'solid', accentBar: 'right', footer: { left: '{org}', right: '{n}' } }, sample: REPORT
  }),
  // Academic
  make('abnt-tcc', 'ABNT Thesis (TCC)', 'academic', 'ink', {
    description: 'Brazilian ABNT rules: Times 12, margins 3 and 2 cm, 1.5 spacing, cover and title page, numbered sections.', tags: ['abnt', 'tcc', 'brazil', 'monografia'],
    source: 'abnt',
    tokens: { fonts: SERIF, scale: { base: 12, ratio: 1.0001, sizes: { h1: 12, h2: 12, h3: 12, h4: 12, small: 10, display: 14 } }, lineSpacing: 1.5, align: 'justify', spacing: { margins: [3, 2, 2, 3], indentFirst: 1.25, paragraph: 0, section: 18 } },
    layout: { cover: 'abnt', headings: 'plain', headingCase: 'upper', numbered: true, table: 'lines', footer: null, header: { right: '{n}' }, headerOffset: 2 },
    sample: { markdown: ABNT, author: 'Joana Pereira', org: 'Universidade Federal de Exemplo', date: '2026', lang: 'pt', fields: { city: 'São Paulo', year: '2026', nature: 'Trabalho de Conclusão de Curso apresentado ao curso de Letras como requisito parcial para obtenção do título de licenciada.', advisor: 'Prof. Dr. Carlos Lima' } }
  }),
  make('abnt-artigo', 'ABNT Article', 'academic', 'ink', {
    description: 'An ABNT style article: title block, Times 12, 1.5 spacing and numbered sections.', tags: ['abnt', 'artigo', 'brazil'],
    source: 'abnt',
    tokens: { fonts: SERIF, scale: { base: 12, ratio: 1.0001, sizes: { h1: 12, h2: 12, h3: 12, h4: 12, small: 10, display: 14 } }, lineSpacing: 1.5, align: 'justify', spacing: { margins: [3, 2, 2, 3], indentFirst: 1.25, paragraph: 0, section: 18 } },
    layout: { cover: 'none', headings: 'plain', headingCase: 'upper', numbered: true, table: 'lines', footer: { right: '{n}' } },
    sample: { markdown: ABNT, author: 'Joana Pereira', org: 'Universidade Federal de Exemplo', date: '2026', lang: 'pt' }
  }),
  make('apa7-paper', 'APA 7 Student Paper', 'academic', 'ink', {
    description: 'APA 7: Times 12, double spacing, 1 inch margins, a title page and the page number at the top right.', tags: ['apa', 'paper', 'usa'],
    source: 'apa', page: 'Letter',
    tokens: { fonts: SERIF, scale: { base: 12, ratio: 1.0001, sizes: { h1: 12, h2: 12, h3: 12, h4: 12, small: 12, display: 12 } }, lineSpacing: 2, spacing: { margins: [2.54, 2.54, 2.54, 2.54], indentFirst: 1.27, paragraph: 0, section: 12 } },
    layout: { cover: 'apa', headings: 'plain', table: 'lines', footer: null, header: { right: '{p}' } },
    sample: { markdown: PAPER, author: 'Sam Rivera', org: 'Department of Computer Science, Example University', date: 'December 11, 2026', fields: { course: 'CS 410: Information Retrieval', instructor: 'Dr. Lee Park' } }
  }),
  make('mla9-paper', 'MLA 9 Paper', 'academic', 'ink', {
    description: 'MLA 9: Times 12, double spacing, 1 inch margins and the surname with the page number at the top right.', tags: ['mla', 'essay', 'humanities'],
    source: 'mla', page: 'Letter',
    tokens: { fonts: SERIF, scale: { base: 12, ratio: 1.0001, sizes: { h1: 12, h2: 12, h3: 12, h4: 12, small: 12, display: 12 } }, lineSpacing: 2, spacing: { margins: [2.54, 2.54, 2.54, 2.54], indentFirst: 1.27, paragraph: 0, section: 12 } },
    layout: { cover: 'none', headings: 'plain', table: 'lines', footer: null, header: { right: '{author} {p}' } },
    sample: { markdown: PAPER, author: 'Sam Rivera', date: '11 December 2026' }
  }),
  make('ieee-conference', 'IEEE Conference Paper', 'academic', 'ink', {
    description: 'Two columns, Times 10, compact margins. Layout adapted from the charged-ieee template.', tags: ['ieee', 'engineering', 'two columns', 'conference'],
    source: 'typst-templates',
    tokens: { fonts: SERIF, scale: { base: 10, ratio: 1.08, sizes: { display: 24 } }, lineSpacing: 1.15, align: 'justify', spacing: { margins: [2.84, 1.46, 3.16, 1.46], indentFirst: 0.35, paragraph: 2, section: 10 } },
    layout: { cover: 'none', headings: 'plain', headingCase: 'upper', numbered: true, table: 'lines', columns: 2, footer: null },
    sample: { markdown: PAPER, author: 'Sam Rivera, Lee Park', org: 'Example University' }
  }),
  make('ams-article', 'Mathematics Article', 'academic', 'ink', {
    description: 'Wide margins, justified serif text and indented paragraphs. Layout adapted from the unequivocal-ams template.', tags: ['math', 'ams', 'article'],
    source: 'typst-templates',
    tokens: { fonts: SERIF, scale: { base: 10.5, ratio: 1.12 }, lineSpacing: 1.25, align: 'justify', spacing: { margins: [4.1, 4.2, 3.3, 4.2], indentFirst: 0.42, paragraph: 1, section: 12 } },
    layout: { cover: 'none', headings: 'plain', headingCase: 'upper', numbered: true, table: 'lines', footer: { center: '{n}' } },
    sample: { markdown: PAPER, author: 'Sam Rivera', org: 'Example University' }
  }),
  make('thesis-classic', 'Classic Thesis', 'academic', 'navy', {
    description: 'A quiet serif thesis with a minimal cover, numbered chapters and running headers.', tags: ['thesis', 'dissertation', 'serif'],
    tokens: { fonts: SERIF, scale: { base: 11.5, ratio: 1.2 }, lineSpacing: 1.4, align: 'justify', spacing: { margins: [3, 2.5, 3, 3], indentFirst: 0.8, paragraph: 2 } },
    layout: { cover: 'minimal', headings: 'plain', numbered: true, table: 'lines', header: { left: '{title}', right: '{n}', rule: true }, footer: null },
    sample: { markdown: PAPER, author: 'Sam Rivera', org: 'Example University', date: '2026' }
  }),
  // Ebooks
  make('book-serif', 'Serif Book', 'ebook', 'stone', {
    description: 'Book typography: justified serif text, indented paragraphs and running headers. Layout adapted from the wonderous-book template.', tags: ['book', 'novel', 'serif'],
    source: 'typst-templates',
    tokens: { fonts: SERIF, scale: { base: 11, ratio: 1.25 }, lineSpacing: 1.35, align: 'justify', spacing: { margins: [2.25, 2.2, 1.75, 2.2], indentFirst: 0.42, paragraph: 1 } },
    layout: { cover: 'minimal', headings: 'plain', table: 'lines', header: { center: '{title}' }, footer: { center: '{n}' } },
    sample: { markdown: BOOK, author: 'L. M. Costa', date: '2026' }
  }),
  make('ebook-plum', 'Modern Ebook', 'ebook', 'plum', {
    description: 'A full color cover, airy sans text and soft callouts for guides and courses.', tags: ['ebook', 'guide', 'purple'],
    tokens: { fonts: SANS, scale: { base: 11, ratio: 1.28 }, lineSpacing: 1.4, radius: 4 },
    layout: { cover: 'full', headings: 'accent', table: 'zebra', callout: 'border', footer: FOOTER_RULE }, sample: REPORT
  }),
  // Resumes
  make('resume-navy', 'Navy Sidebar Resume', 'resume', 'navy', {
    description: 'A dark sidebar with contact, skills and languages next to the experience.', tags: ['resume', 'cv', 'sidebar'],
    tokens: { fonts: SANS, scale: { base: 9.5, ratio: 1.22 } }, layout: { sidebar: { side: 'left', width: 6.2 }, headings: 'caps' }, sample: RESUME
  }),
  make('resume-teal-light', 'Teal Light Resume', 'resume', 'teal', {
    description: 'A light tinted sidebar on the right and teal accents.', tags: ['resume', 'cv', 'light'],
    tokens: { fonts: SANS, scale: { base: 9.5, ratio: 1.22 } }, layout: { sidebar: { side: 'right', width: 6, fill: 'light' }, headings: 'caps' }, sample: RESUME
  }),
  make('resume-jake', 'Classic One Column Resume', 'resume', 'ink', {
    description: 'One column, centered name, ruled uppercase sections. Layout adapted from Jake\'s Resume.', tags: ['resume', 'cv', 'ats', 'one column'],
    source: 'jake-resume',
    tokens: { fonts: SERIF, scale: { base: 10.5, ratio: 1.15 }, spacing: { margins: [1.5, 1.6, 1.5, 1.6], section: 10 } }, layout: { sidebar: 'none', headings: 'rule' }, sample: RESUME
  }),
  make('resume-sb2nov', 'Compact Tech Resume', 'resume', 'primer', {
    description: 'Compact sans one column resume with a blue accent. Layout adapted from the sb2nov resume.', tags: ['resume', 'cv', 'tech', 'one column'],
    source: 'sb2nov-resume',
    tokens: { fonts: SANS, scale: { base: 9.5, ratio: 1.18 }, spacing: { margins: [1.4, 1.5, 1.4, 1.5], section: 9 } }, layout: { sidebar: 'none', headings: 'rule' }, sample: RESUME
  }),
  make('resume-rose', 'Rose Resume', 'resume', 'rose', {
    description: 'A deep rose sidebar with warm accents.', tags: ['resume', 'cv', 'creative'],
    tokens: { fonts: SERIF_HEAD, scale: { base: 9.5, ratio: 1.22 } }, layout: { sidebar: { side: 'left', width: 6.4 }, headings: 'caps' }, sample: RESUME
  }),
  // Invoices
  make('invoice-graphite', 'Graphite Invoice', 'invoice', 'graphite', {
    description: 'A clear invoice with a solid header row and a dark total box.', tags: ['invoice', 'billing', 'business'],
    tokens: { fonts: SANS, scale: { base: 10, ratio: 1.25 } }, layout: { table: 'solid', footer: null }, sample: INVOICE
  }),
  make('invoice-indigo', 'Indigo Invoice', 'invoice', 'indigo', {
    description: 'An indigo invoice with an accent bar at the top.', tags: ['invoice', 'billing', 'blue'],
    tokens: { fonts: SANS, scale: { base: 10, ratio: 1.25 }, radius: 4 }, layout: { table: 'solid', accentBar: 'top', footer: null }, sample: INVOICE
  }),
  make('invoice-minimal', 'Minimal Invoice', 'invoice', 'ink', {
    description: 'Black and white invoice that prints well anywhere.', tags: ['invoice', 'minimal', 'print'],
    tokens: { fonts: SANS, scale: { base: 10, ratio: 1.25 } }, layout: { table: 'lines', footer: null }, sample: INVOICE
  }),
  // Slides
  make('slides-navy', 'Navy Slides', 'slides', 'navy', {
    description: '16:9 slides with a navy title slide and gold accents.', tags: ['slides', 'presentation', 'business'],
    tokens: { fonts: SANS, scale: { base: 12, ratio: 1.3 } }, layout: { table: 'solid', footer: { right: '{n}' } }, sample: SLIDES
  }),
  make('slides-jade', 'Jade Slides', 'slides', 'jade', {
    description: '16:9 slides in deep green with a warm yellow accent.', tags: ['slides', 'presentation', 'green'],
    tokens: { fonts: SANS, scale: { base: 12, ratio: 1.3 } }, layout: { table: 'zebra', footer: { right: '{n}' } }, sample: SLIDES
  }),
  make('slides-dracula', 'Night Slides', 'slides', 'dracula', {
    description: '16:9 slides with a dark violet title slide.', tags: ['slides', 'presentation', 'dark'],
    tokens: { fonts: SANS, scale: { base: 12, ratio: 1.3 } }, layout: { table: 'solid', footer: { right: '{n}' } }, sample: SLIDES
  }),
  make('slides-orange', 'Orange Slides', 'slides', 'orange', {
    description: '16:9 slides with an energetic orange title slide.', tags: ['slides', 'presentation', 'bright'],
    tokens: { fonts: SANS, scale: { base: 12, ratio: 1.3 } }, layout: { table: 'zebra', footer: { right: '{n}' } }, sample: SLIDES
  }),
  make('slides-defense', 'Thesis Defense Slides', 'slides', 'slate', {
    description: 'Sober 16:9 slides for a thesis or project defense.', tags: ['slides', 'defense', 'academic'],
    tokens: { fonts: SERIF_HEAD, scale: { base: 12, ratio: 1.28 } }, layout: { table: 'lines', footer: { left: '{author}', right: '{n}' } }, sample: { ...SLIDES, author: 'Joana Pereira' }
  }),
  // Flyers
  make('flyer-orange', 'Event Flyer', 'flyer', 'orange', {
    description: 'A big colored band, a date badge and a call to action box.', tags: ['flyer', 'event', 'poster'],
    tokens: { fonts: SANS, scale: { base: 11, ratio: 1.3 } }, layout: {}, sample: FLYER
  }),
  make('flyer-teal', 'Teal Flyer', 'flyer', 'teal', {
    description: 'A calm teal poster for workshops and classes.', tags: ['flyer', 'workshop', 'poster'],
    tokens: { fonts: SANS, scale: { base: 11, ratio: 1.3 } }, layout: {}, sample: FLYER
  }),
  make('flyer-grape', 'Grape Flyer', 'flyer', 'grape', {
    description: 'A vivid purple poster for parties and launches.', tags: ['flyer', 'party', 'poster'],
    tokens: { fonts: SANS, scale: { base: 11, ratio: 1.3 } }, layout: {}, sample: FLYER
  }),
  // Certificates
  make('certificate-classic', 'Classic Certificate', 'certificate', 'bronze', {
    description: 'Landscape, double border, serif title and signature lines.', tags: ['certificate', 'award', 'classic'],
    tokens: { fonts: SERIF, scale: { base: 12, ratio: 1.3 } }, layout: {}, sample: CERTIFICATE
  }),
  make('certificate-indigo', 'Modern Certificate', 'certificate', 'indigo', {
    description: 'Landscape, clean sans title and an indigo border.', tags: ['certificate', 'course', 'modern'],
    tokens: { fonts: SANS, scale: { base: 12, ratio: 1.3 } }, layout: {}, sample: CERTIFICATE
  }),
  // Letters
  make('letter-appreciated', 'Simple Letter', 'letter', 'graphite', {
    description: 'A friendly sans letter with a clear letterhead. Layout adapted from the appreciated-letter template.', tags: ['letter', 'simple'],
    source: 'typst-templates',
    tokens: { fonts: SANS, scale: { base: 11, ratio: 1.25 }, spacing: { margins: [2, 2.5, 2.5, 2.5] } }, layout: {}, sample: LETTER
  }),
  make('letter-navy', 'Business Letter', 'letter', 'navy', {
    description: 'A navy letterhead with a gold rule for formal business mail.', tags: ['letter', 'business', 'formal'],
    tokens: { fonts: SANS, scale: { base: 10.5, ratio: 1.25 } }, layout: {}, sample: LETTER
  }),
  make('letter-formal', 'Formal Serif Letter', 'letter', 'stone', {
    description: 'Serif type and a quiet letterhead for formal requests.', tags: ['letter', 'formal', 'serif'],
    tokens: { fonts: SERIF, scale: { base: 11.5, ratio: 1.22 } }, layout: {}, sample: LETTER
  })
];

/** A bundled template by id (null when unknown). */
export function getTemplate(id) {
  return TEMPLATES.find((t) => t.id === id) || null;
}

/** Source and license of a template: its layout source and its palette source. */
export function licenseOf(tpl) {
  const layout = LAYOUT_SOURCES[tpl?.source] || LAYOUT_SOURCES.hivedesk;
  const palette = SOURCES[PALETTES[tpl?.palette]?.source] || SOURCES.hivedesk;
  return { layout, palette };
}

export { PALETTES, SOURCES };
