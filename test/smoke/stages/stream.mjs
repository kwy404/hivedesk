// Smoke stage "stream": tricky text streamed into the REAL chat page of the packaged app, in Chrome, through
// the chat's own streaming path (hivedeskChat.chat.stream: the same answerWith, stream renderer and final
// render a model answer uses), in pieces cut at the worst places: inside emoji surrogate pairs and ZWJ
// sequences, between a letter and its combining accent, inside "$$", inside a table row, inside a long URL and
// between list markers. The text holds Portuguese accents, emoji (family, flag, skin tone), a LaTeX display
// block, a table of 12 wide columns, a 300 character URL, nested bullet and numbered lists, and soft line breaks.
// Asserted on the DOM, at the last streamed frame and after the final render:
//   characters  no U+FFFD, no lone surrogate, every accented word and emoji present as written;
//   same text   the streamed DOM and the final DOM read the same (nothing lost or doubled between frames);
//   math        the LaTeX block is MathML inside .cx-math, not raw dollars;
//   table       inside .cx-table, which stays inside the answer and scrolls sideways itself; the page never
//               scrolls sideways;
//   URL         one link with the whole address, wrapped inside the answer column;
//   lists       a bullet list with a nested bullet list, and a numbered list with a nested numbered list;
//   line breaks a soft break is a <br> inside one paragraph, a blank line starts a new paragraph, no "\n"
//               or "<br>" shown as text.
// Run at 1280 and at 360 px wide (same page, viewport changed and put back).
import path from 'node:path';
import { tools, openPage, closeVoicePanel } from '../lib/stage.mjs';

const URL_LONG = `https://example.com/${'caminho/'.repeat(30)}fim?consulta=${'x'.repeat(40)}&lingua=pt-BR`;
const COLS = Array.from({ length: 12 }, (_, i) => `Coluna larga ${i + 1}`);
export const TEXT = [
  'Ação, coração e pão: acentuação çãõéíú. Decomposto: cafe\u0301 e nai\u0308ve.',
  'Primeira linha\nsegunda linha na mesma frase',
  'Emoji: \u{1F469}\u200D\u{1F4BB} \u{1F1E7}\u{1F1F7} \u{1F44D}\u{1F3FD} \u{1F600} fim.',
  '$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$',
  `| ${COLS.join(' | ')} |\n|${COLS.map(() => '---').join('|')}|\n| ${COLS.map((c, i) => `valor ${i + 1} com texto comprido`).join(' | ')} |`,
  `Link: ${URL_LONG}`,
  '- item um\n  - subitem a\n  - subitem b\n- item dois\n\n1. passo um\n   1. detalhe um\n2. passo dois',
  'Fim do teste.'
].join('\n\n');

/** Cuts the text at the worst places for a streaming renderer (inside pairs, accents, markers). */
export function badChunks(text) {
  const cuts = new Set();
  for (let i = 1; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const p = text.charCodeAt(i - 1);
    if (p >= 0xd800 && p <= 0xdbff) cuts.add(i); // between the halves of a surrogate pair
    if (c === 0x200d || c === 0x301 || c === 0x308) cuts.add(i); // before a joiner or a combining accent
    if (text[i - 1] === '$' && text[i] === '$') cuts.add(i);
    if (text[i] === '|' && i % 3 === 0) cuts.add(i);
    if (i % 17 === 0) cuts.add(i);
  }
  const list = [...cuts].sort((a, b) => a - b);
  const out = [];
  let at = 0;
  for (const c of list) { out.push(text.slice(at, c)); at = c; }
  out.push(text.slice(at));
  return out.filter((s) => s.length);
}

export default async function stage(ctx) {
  const { fail } = tools(ctx);
  const { page, why } = await openPage(ctx);
  if (!page) fail(`the streamed text check needs the chat page in Chrome: ${why}`);
  const chunks = badChunks(TEXT);
  const detail = { chunks: chunks.length, sizes: {} };
  const bad = [];
  const viewport = page.viewportSize();
  try {
    await page.evaluate(() => window.hivedeskChat?.setMode?.('chat'));
    await closeVoicePanel(page);
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 800 });
      const r = await page.evaluate(async ({ chunks, text, url }) => {
        const chat = window.hivedeskChat.chat;
        await chat.newChat?.();
        let streamed = null;
        const res = await chat.stream(async (onToken) => {
          for (const c of chunks) { onToken(c); await new Promise((r) => setTimeout(r, 4)); }
          // two frames: the last piece is painted by the stream renderer
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const live = [...document.querySelectorAll('.cx-msg.cx-a')].pop()?.querySelector('.cx-body');
          streamed = live ? live.innerText : null;
          return {};
        });
        await new Promise((r) => setTimeout(r, 300));
        const msg = [...document.querySelectorAll('.cx-msg.cx-a')].pop();
        const body = msg?.querySelector('.cx-body');
        if (!body) return { error: 'no answer in the thread' };
        const final = body.innerText;
        const box = body.getBoundingClientRect();
        const tableBox = body.querySelector('.cx-table');
        const table = tableBox?.querySelector('table');
        const tb = tableBox?.getBoundingClientRect();
        const links = [...body.querySelectorAll('a[href]')];
        const link = links.find((a) => a.href.startsWith('https://example.com/'));
        const lr = link ? [...link.getClientRects()] : [];
        const paras = [...body.querySelectorAll(':scope > p, :scope > * > p')];
        const soft = paras.find((p) => p.textContent.includes('Primeira linha'));
        const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
        return {
          saved: res?.msg?.content === text,
          streamedSame: streamed !== null && streamed.replace(/\s+/g, ' ').trim() === final.replace(/\s+/g, ' ').trim(),
          replacement: final.includes('\ufffd') || (streamed || '').includes('\ufffd'),
          lone: lone.test(final),
          words: ['Ação', 'coração', 'pão', 'çãõéíú', 'cafe\u0301', 'nai\u0308ve', '\u{1F469}\u200D\u{1F4BB}', '\u{1F1E7}\u{1F1F7}', '\u{1F44D}\u{1F3FD}', '\u{1F600}'].filter((w) => !final.includes(w)),
          math: { mathml: !!body.querySelector('.cx-math math'), dollars: (() => { const c = body.cloneNode(true); c.querySelectorAll('annotation').forEach((a) => a.remove()); return /\$\$|\\int|\\frac/.test(c.textContent); })() },
          table: tableBox ? { cols: table.querySelectorAll('thead th').length, inside: tb.left >= box.left - 1 && tb.right <= box.right + 1, scrolls: tableBox.scrollWidth > tableBox.clientWidth, overflowX: getComputedStyle(tableBox).overflowX } : null,
          link: link ? { full: link.href === url || decodeURI(link.href) === url, lines: lr.length, inside: lr.every((q) => q.right <= box.right + 1 && q.left >= box.left - 1) } : null,
          lists: { nestedUl: !!body.querySelector('ul > li > ul > li'), nestedOl: !!body.querySelector('ol > li > ol > li'), items: body.querySelectorAll('li').length },
          breaks: { softBr: !!soft?.querySelector('br') && soft.textContent.includes('segunda linha'), paragraphs: paras.length, literal: /\\n|<br>/.test(final) },
          sideways: document.documentElement.scrollWidth > innerWidth + 1,
          box: { left: Math.round(box.left), right: Math.round(box.right) }
        };
      }, { chunks, text: TEXT, url: URL_LONG });
      detail.sizes[width] = r;
      await page.screenshot({ path: path.join(ctx.out, `stream-${width}.png`) }).catch(() => {});
      const at = `${width} px`;
      if (r.error) { bad.push(`${at}: ${r.error}`); continue; }
      if (!r.saved) bad.push(`${at}: the saved answer is not the streamed text`);
      if (!r.streamedSame) bad.push(`${at}: the streamed DOM and the final DOM differ`);
      if (r.replacement || r.lone) bad.push(`${at}: broken characters (U+FFFD ${r.replacement}, lone surrogate ${r.lone})`);
      if (r.words.length) bad.push(`${at}: missing as written: ${r.words.join(' ')}`);
      if (!r.math.mathml || r.math.dollars) bad.push(`${at}: the LaTeX block is not MathML (${JSON.stringify(r.math)})`);
      if (!r.table || r.table.cols !== 12 || !r.table.inside || !r.table.scrolls || !/auto|scroll/.test(r.table.overflowX)) bad.push(`${at}: the wide table does not scroll inside its box: ${JSON.stringify(r.table)}`);
      if (!r.link || !r.link.full || !r.link.inside) bad.push(`${at}: the long URL is not one link inside the column: ${JSON.stringify(r.link)}`);
      if (!r.lists.nestedUl || !r.lists.nestedOl) bad.push(`${at}: nested lists lost: ${JSON.stringify(r.lists)}`);
      if (!r.breaks.softBr || r.breaks.literal || r.breaks.paragraphs < 4) bad.push(`${at}: line breaks wrong: ${JSON.stringify(r.breaks)}`);
      if (r.sideways) bad.push(`${at}: the page scrolls sideways`);
    }
  } finally {
    if (viewport) await page.setViewportSize(viewport).catch(() => {});
  }
  if (bad.length) fail(`${bad.length} streamed text problems: ${bad.join(' | ')}`, detail);
  ctx.log(`${chunks.length} pieces cut inside emoji, accents, math, table and URL: same text streamed and final at 1280 and 360 px, MathML, table scrolls in its box, URL wraps, nested lists, soft breaks`);
  return { ok: true, detail };
}
