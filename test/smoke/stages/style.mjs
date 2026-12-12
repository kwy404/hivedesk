// Smoke stage "style": the human writing style and the brief of sloppy requests in the PACKAGED app.
//   fast answer   the tiny real model is asked (fast effort) to repeat a sentence full of em and en dashes with a
//                 "10-20" range: the answer has no U+2013 or U+2014 outside code, and still has "10-20";
//   docx          a chat turn that asks for a Word document (file: "docx") gives a humanized answer, and the DOCX
//                 that files.make builds from it (what "Save as DOCX" under the answer does) has no en or em dash
//                 and keeps "10-20";
//   brief         a sloppy request ("faz um trab de bio sobre celula pra amanha") typed in the real chat composer
//                 shows the brief collapsed (details.und-brief, closed) in the conversation. Without a browser the
//                 same request goes through assist.send and must come back with result.brief and an
//                 assist.event of type "brief".
import { tools, openPage, collect, sleep, closeVoicePanel } from '../lib/stage.mjs';
import { checkDocx, zipEntries, zipRead } from '../lib/validate.mjs';

const DASHES = /[\u2013\u2014]/;
const SENTENCE = 'Study in blocks of 10-20 minutes \u2014 then rest for 5 \u2013 10 minutes \u2014 then review what you learned.';
export const SLOPPY = 'faz um trab de bio sobre celula pra amanha';

/** The text without fenced code blocks and inline code. */
export function outsideCode(text) {
  return String(text || '').replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');
}

/** { ok, dashes, range } for one text: no en or em dash outside code, and the 10-20 range kept. */
export function styleCheck(text) {
  const out = outsideCode(text);
  const dashes = (out.match(/[\u2013\u2014]/g) || []).length;
  const range = /\b10-20\b/.test(out);
  return { ok: dashes === 0 && range, dashes, range };
}

/** The plain text of word/document.xml. */
function docxText(buf) {
  const doc = zipEntries(buf).find((e) => e.name === 'word/document.xml');
  const xml = zipRead(buf, doc).toString('utf8');
  return xml.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

async function modelReady(ctx, ms = 15 * 60_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const s = await ctx.client.getJson('/api/assist/status').catch(() => null);
    if (s?.ready) return s;
    if (s && (s.state === 'needs_download' || s.state === 'none') && Date.now() - t0 > 30_000) return null;
    await sleep(1000);
  }
  return null;
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const detail = {};
  if (!await modelReady(ctx)) fail('the chat model never became ready');
  const send = (content, extra = {}) => cmd('assist.send', { reqId: `smoke-style-${Date.now()}`, messages: [{ role: 'user', content }], lang: 'en', effort: 'fast', ...extra }, 10 * 60_000);

  /* ---------- fast answer ---------- */
  let r = await send(`Repeat this sentence exactly, with its punctuation, and write nothing else:\n${SENTENCE}`);
  let c = styleCheck(r.text);
  detail.fast = { answer: String(r.text || '').slice(0, 300), ...c };
  if (c.dashes) fail('the fast answer still has en or em dashes outside code', detail.fast);
  if (!c.range) {
    r = await send(`Write one sentence that contains the exact text "10-20 minutes" and an em dash (\u2014).`);
    c = styleCheck(r.text);
    detail.fast.retry = { answer: String(r.text || '').slice(0, 300), ...c };
    if (!c.ok) fail('the fast answer lost the 10-20 range or kept a dash', detail.fast);
  }

  /* ---------- docx ---------- */
  const d = await send(`Write a short document titled "Study plan" with two paragraphs. The first paragraph must contain this exact sentence:\n${SENTENCE}`, { file: 'docx' });
  const made = await cmd('files.make', { format: 'docx', name: 'study-plan.docx', title: 'Study plan', content: String(d.text || '') }, 180_000);
  const bytes = (await ctx.client.getBytes(made.url)).bytes;
  const valid = checkDocx(bytes, []);
  if (!valid.ok) fail(`the DOCX is broken: ${valid.error}`, valid);
  const text = docxText(bytes);
  const dc = styleCheck(text);
  detail.docx = { bytes: bytes.length, answer: String(d.text || '').slice(0, 300), dashesInDoc: (text.match(/[\u2013\u2014]/g) || []).length, ...dc };
  if (DASHES.test(text)) fail('the generated DOCX has en or em dashes', detail.docx);
  if (!dc.range) fail('the generated DOCX lost the 10-20 range', detail.docx);

  /* ---------- brief of a sloppy prompt ---------- */
  const { page, why } = await openPage(ctx);
  if (page) {
    await page.evaluate(async () => { const i18n = await import('/js/i18n.js'); if (i18n.locale() !== 'pt-BR') await i18n.setLocale('pt-BR'); window.hivedeskChat?.chat?.newChat?.(); });
    await page.waitForTimeout(300);
    const input = page.locator('textarea.cx-input');
    await closeVoicePanel(page);
    await input.click();
    await input.fill(SLOPPY);
    await page.keyboard.press('Enter');
    const ok = await page.waitForSelector('article.cx-msg .und-brief', { state: 'attached', timeout: 10 * 60_000 }).then(() => true, () => false);
    await page.waitForFunction(() => !document.querySelector('.cx-send.busy'), null, { timeout: 10 * 60_000, polling: 500 }).catch(() => {});
    const seen = await page.evaluate(() => {
      const b = [...document.querySelectorAll('article.cx-msg .und-brief')].pop();
      return b ? { open: b.open, summary: b.querySelector('summary')?.innerText || '', rows: b.querySelectorAll('dt').length } : null;
    });
    detail.brief = { via: 'page', ...(seen || {}) };
    try { await page.screenshot({ path: `${ctx.out}/brief.png` }); } catch { /* fine */ }
    if (!ok || !seen) fail('the sloppy request showed no brief in the chat', detail.brief);
    if (seen.open) fail('the brief is shown open; it should start collapsed', detail.brief);
  } else {
    const ev = collect(ctx.client, (type, data) => (type === 'assist.event' && data?.type === 'brief' ? data : null));
    const b = await cmd('assist.send', { reqId: `smoke-style-brief-${Date.now()}`, messages: [{ role: 'user', content: SLOPPY }], lang: 'pt-BR', effort: 'fast' }, 10 * 60_000);
    ev.off();
    detail.brief = { via: 'assist.send', page: `not checked: ${why}`, brief: b.brief || null, events: ev.list.length };
    if (!b.brief?.request) fail('the sloppy request came back without a brief', detail.brief);
    if (!ev.list.length) fail('no assist.event of type brief reached the client', detail.brief);
  }

  ctx.log(`fast answer and DOCX without dashes, 10-20 kept; brief ${detail.brief.via}`);
  return { ok: true, detail };
}
