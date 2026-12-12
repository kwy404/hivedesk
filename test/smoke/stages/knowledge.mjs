// Smoke stage "knowledge": citation styles, offline knowledge packs and the second brain in the packaged app,
// through the engine commands.
//   1. References of two study records in ABNT and APA 7 (bundled styles, no network): the exact reference text and
//      the in-text citations; the CSL credit (CC BY-SA 3.0) is returned; a university style is found in the open CSL
//      collection, fetched, cached and used.
//   2. The Kiwix catalog (OPDS feed) is read, the smallest ZIM under 5 MB is picked by its size, downloaded (resume
//      and SHA-256 from its metalink), opened, its main page read, a title from it searched and that article read.
//   3. The second brain is turned on, a note is added and found again by a question in plain words, exported to
//      Markdown, then erased and turned off again.
import fs from 'node:fs';
import path from 'node:path';

const RECORDS = [
  { key: 'silva2020', type: 'book', authors: ['Silva, Maria'], title: 'Bioquímica básica', year: 2020, publisher: 'Atlas', place: 'São Paulo', edition: '2' },
  { key: 'lee2019', type: 'article', authors: ['Lee, John', 'Park, Ana'], title: 'Cell energy', container: 'Journal of Cells', volume: '3', issue: '2', pages: '10-20', year: 2019, doi: '10.1000/xyz' }
];
const EXPECT = {
  abnt: { refs: ['LEE, John; PARK, Ana. Cell energy. **Journal of Cells**. v. 3, n. 2, p. 10-20, 2019.', 'SILVA, Maria. **Bioquímica básica**. 2. ed. São Paulo: Atlas, 2020.'], cites: ['(Silva, 2020)', '(Lee; Park, 2019)'] },
  apa: { refs: ['Lee, J., & Park, A. (2019). Cell energy. *Journal of Cells*, *3*(2), 10\u201320. https://doi.org/10.1000/xyz', 'Silva, M. (2020). *Bioquímica básica* (2nd ed.). Atlas.'], cites: ['(Silva, 2020)', '(Lee & Park, 2019)'] }
};
const MAX_ZIM = 5 * 1024 * 1024;
const COLLECTIONS = ['wiktionary', 'wikiquote', 'wikibooks', 'wikipedia', ''];

export default async function stage(ctx) {
  const { client, log, out } = ctx;
  const fail = (msg, detail) => { const e = ctx.fail ? ctx.fail(msg, detail) : new Error(msg); throw e instanceof Error ? e : new Error(msg); };
  const cmd = (type, data, ms = 120000) => client.command(type, data, { timeoutMs: ms });
  fs.mkdirSync(out, { recursive: true });
  const detail = { citations: {}, zim: {}, brain: {} };

  /* ---------- 1. citation styles ---------- */
  const styles = await cmd('study.cite.styles', {});
  if (!/CC BY-SA 3\.0/.test(styles?.attribution?.text || '')) fail('study.cite.styles has no CSL credit', styles);
  for (const [style, lang] of [['abnt', 'pt-BR'], ['apa', 'en-US']]) {
    const r = await cmd('study.refs.format', { refs: RECORDS, style, lang });
    const want = EXPECT[style];
    if (JSON.stringify(r.formatted) !== JSON.stringify(want.refs)) fail(`${style} references differ`, { got: r.formatted, want: want.refs });
    if (JSON.stringify(r.cites) !== JSON.stringify(want.cites)) fail(`${style} citations differ`, { got: r.cites, want: want.cites });
    detail.citations[style] = { refs: r.formatted, cites: r.cites, style: r.style?.title };
    log(`${style}: ${r.formatted[1]} | ${r.cites.join(' ')}`);
  }
  const found = await cmd('study.cite.search', { query: 'Universidade de São Paulo', limit: 5 }, 180000);
  if (!found?.full || !found.results?.length) fail('the CSL style collection could not be searched', found);
  const uni = found.results[0];
  await cmd('study.cite.get', { style: uni.name }, 120000);
  const u = await cmd('study.refs.format', { refs: RECORDS, style: uni.name, lang: 'pt-BR' });
  if (!(u.formatted?.length === 2 && u.formatted.every((x) => /Silva|SILVA|Lee|LEE/.test(x)))) fail(`the ${uni.name} style did not format the references`, u);
  detail.citations.university = { name: uni.name, title: uni.title, first: u.formatted[0] };
  log(`university style ${uni.title}: ${u.formatted[0]}`);
  fs.writeFileSync(path.join(out, 'citations.json'), JSON.stringify(detail.citations, null, 2));

  /* ---------- 2. offline knowledge pack ---------- */
  let pick = null;
  for (const category of COLLECTIONS) {
    for (let start = 0; start < 4000 && !pick; start += 500) {
      const cat = await cmd('knowledge.catalog', { lang: 'all', category: category || undefined, count: 500, start }, 180000);
      const small = (cat.items || []).flatMap((g) => g.flavours.map((f) => ({ ...f, title: g.title, lang: g.lang, category: g.category })))
        .filter((f) => f.size > 0 && f.size <= MAX_ZIM && f.articles > 0).sort((a, b) => a.size - b.size);
      if (small.length) pick = small[0];
      if (!cat.items?.length || (cat.total && start + 500 >= cat.total)) break;
    }
    if (pick) break;
  }
  if (!pick) fail('no ZIM file under 5 MB in the Kiwix catalog');
  detail.zim.pick = { title: pick.title, lang: pick.lang, size: pick.size, url: pick.url };
  log(`smallest ZIM: ${pick.title} (${pick.lang}) ${pick.size} bytes ${pick.url}`);
  const started = await cmd('knowledge.download', { url: pick.meta4, title: `${pick.title} (${pick.lang})`, category: pick.category, flavour: pick.flavour, lang: pick.lang }, 120000);
  const done = (await cmd('knowledge.wait', { id: started.job.id }, 900000)).job;
  if (done?.state !== 'done') fail(`the ZIM download ended ${done?.state}`, done);
  const st = await cmd('knowledge.state', {});
  const pack = st.packs.find((p) => p.id === started.job.id);
  if (!pack) fail('the downloaded pack is not in the library', st);
  detail.zim.pack = { id: pack.id, articles: pack.articles, bytes: pack.bytes, license: pack.license };
  const main = await cmd('knowledge.read', { pack: pack.id, url: '' }, 120000);
  if (!main?.title || !main.text?.trim()) fail('the main page of the pack could not be read', main);
  // a word from the main page, then any article title it finds
  const words = [...new Set(`${main.title} ${main.text}`.split(/[^\p{L}]+/u).filter((w) => w.length >= 4))].slice(0, 40);
  let hit = null;
  for (const w of words) {
    const s = await cmd('knowledge.search', { query: w, pack: pack.id, limit: 5 }, 120000);
    hit = s.hits?.find((x) => x.url !== main.url) || s.hits?.[0];
    if (hit) { detail.zim.query = w; break; }
  }
  if (!hit) fail('no title of the pack was found by search', { words: words.slice(0, 10) });
  const art = await cmd('knowledge.read', { pack: pack.id, url: hit.url }, 120000);
  if (!art?.text?.trim()) fail(`the article ${hit.title} has no text`, art);
  detail.zim.article = { title: art.title, chars: art.text.length, start: art.text.slice(0, 160) };
  fs.writeFileSync(path.join(out, 'article.txt'), `${art.title}\n\n${art.text}`);
  log(`read "${art.title}" (${art.text.length} chars) after searching "${detail.zim.query}"`);
  await cmd('knowledge.remove', { id: pack.id });

  /* ---------- 3. second brain ---------- */
  const before = (await cmd('brain.state', {})).settings;
  await cmd('brain.settings', { enabled: true });
  const note = (await cmd('brain.add', { title: 'Smoke: ciclo de Krebs', text: 'O ciclo de Krebs acontece na matriz da mitocondria.', kind: 'note' })).entry;
  const q = await cmd('brain.search', { query: 'o que eu estudei sobre o ciclo de Krebs hoje?' });
  if (!q.hits?.some((e) => e.id === note.id)) fail('the second brain did not find the note it just kept', q);
  const md = await cmd('brain.export', { format: 'md' });
  if (!/Smoke: ciclo de Krebs/.test(md.text || '')) fail('the second brain export does not have the note', { start: String(md.text).slice(0, 300) });
  fs.writeFileSync(path.join(out, md.name || 'second-brain.md'), md.text);
  await cmd('brain.remove', { id: note.id });
  if (!before?.enabled) await cmd('brain.settings', { enabled: false });
  detail.brain = { found: q.hits.length, range: q.question?.range, kind: q.question?.kind, topics: note.topics };
  log(`second brain: found the note (${q.question?.range}, ${q.question?.kind}), topics ${note.topics.join(', ')}`);

  return { ok: true, detail };
}
