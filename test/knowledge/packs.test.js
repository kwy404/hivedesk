// Offline knowledge packs with a fake Kiwix library: the catalog grouped by size with the disk check, a download
// through the model downloader (resume, SHA-256), the library on disk, title search across packs, reading an
// article as text, and the chat tool that cites the offline encyclopedia.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { describe as group, it, expect, beforeEach, afterEach } from 'vitest';
import { createKnowledge, registerKnowledge, articleText } from '../../src/knowledge/index.js';
import { parseFeed, parseMeta4, groupFlavours, kiwixLang, CATALOG_URL } from '../../src/knowledge/catalog.js';
import { writeZim } from './zim-writer.js';
import { SAMPLE } from './sample.js';

const ZIM = writeZim({ entries: SAMPLE, mainPage: 'CIndex', perCluster: 3 });
const SHA = crypto.createHash('sha256').update(ZIM).digest('hex');
const BASE = 'https://download.kiwix.org/zim/wikipedia/';
const entry = (name, flavour, size, file) => `<entry><id>urn:uuid:${crypto.randomUUID()}</id><title>Wikipédia</title><summary>A enciclopédia livre</summary><language>por</language><name>${name}</name><flavour>${flavour}</flavour><category>wikipedia</category><tags>wikipedia;_category:wikipedia;_pictures:no</tags><articleCount>5</articleCount><mediaCount>1</mediaCount><author><name>Wikipedia</name></author><publisher><name>openZIM</name></publisher><dc:issued>2026-11-01T00:00:00Z</dc:issued><link rel="http://opds-spec.org/acquisition/open-access" type="application/x-zim" href="${BASE}${file}.meta4" length="${size}" /></entry>`;
const FEED = `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><totalResults>3</totalResults>${entry('wikipedia_pt_all', 'maxi', 50e9, 'wikipedia_pt_all_maxi_2026-11.zim')}${entry('wikipedia_pt_all', 'mini', ZIM.length, 'wikipedia_pt_all_mini_2026-11.zim')}${entry('wikipedia_pt_all', 'nopic', 9e9, 'wikipedia_pt_all_nopic_2026-11.zim')}<entry><title>no link</title></entry></feed>`;
const META4 = (sha = SHA) => `<?xml version="1.0"?><metalink xmlns="urn:ietf:params:xml:ns:metalink"><publisher><url>https://kiwix.org</url></publisher><file name="wikipedia_pt_all_mini_2026-11.zim"><size>${ZIM.length}</size><hash type="md5">00</hash>${sha ? `<hash type="sha-256">${sha}</hash>` : ''}<url location="de" priority="1">https://mirror.example/zim/wikipedia/wikipedia_pt_all_mini_2026-11.zim</url></file></metalink>`;

function fakeFetch(log, o = {}) {
  return async (url, init = {}) => {
    log.push(url);
    if (url.startsWith(CATALOG_URL)) return new Response(FEED, { status: 200 });
    if (url.endsWith('.meta4')) return new Response(META4(o.sha), { status: 200 });
    if (url === `${BASE}wikipedia_pt_all_mini_2026-11.zim`) {
      const range = /bytes=(\d+)-/.exec(init.headers?.range || '');
      if (range) return new Response(ZIM.subarray(Number(range[1])), { status: 206, headers: { 'content-range': `bytes ${range[1]}-${ZIM.length - 1}/${ZIM.length}`, 'content-length': String(ZIM.length - Number(range[1])) } });
      return new Response(o.body || ZIM, { status: 200, headers: { 'content-length': String((o.body || ZIM).length) } });
    }
    return new Response('', { status: 404 });
  };
}

let home;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-')); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

group('Kiwix catalog', () => {
  it('reads the OPDS feed, groups sizes smallest first and reads the metalink', () => {
    const f = parseFeed(FEED);
    expect(f.total).toBe(3);
    expect(f.entries).toHaveLength(3);
    expect(f.entries[0]).toMatchObject({ name: 'wikipedia_pt_all', lang: 'por', category: 'wikipedia', author: 'Wikipedia', license: 'CC BY-SA 4.0', issued: '2026-11-01' });
    expect(f.entries[0].url).toBe(`${BASE}wikipedia_pt_all_maxi_2026-11.zim`);
    const g = groupFlavours(f.entries);
    expect(g).toHaveLength(1);
    expect(g[0].flavours.map((x) => x.flavour)).toEqual(['mini', 'nopic', 'maxi']);
    const m = parseMeta4(META4());
    expect(m).toMatchObject({ name: 'wikipedia_pt_all_mini_2026-11.zim', size: ZIM.length, sha256: SHA });
    expect(m.urls).toEqual(['https://mirror.example/zim/wikipedia/wikipedia_pt_all_mini_2026-11.zim']);
    expect(kiwixLang('pt-BR')).toBe('por');
    expect(kiwixLang('zh-CN')).toBe('zho');
    expect(() => parseFeed('<html></html>')).toThrow(/feed/);
  });
});

group('knowledge packs', () => {
  it('lists the catalog with a disk check, downloads with SHA-256, searches and reads offline', async () => {
    const log = [];
    const frames = [];
    const k = createKnowledge({ home, fetch: fakeFetch(log), live: (type, data) => frames.push({ type, data }), freeBytes: () => 20e9 });
    const cat = await k.catalog({ lang: 'pt-BR', category: 'wikipedia' });
    expect(log[0]).toMatch(/lang=por/);
    const sizes = cat.items[0].flavours;
    expect(sizes.map((x) => [x.flavour, x.fits])).toEqual([['mini', true], ['nopic', true], ['maxi', false]]);
    const { job } = await k.download({ url: sizes[0].meta4, title: 'Wikipedia (mini)', category: 'wikipedia', flavour: 'mini' });
    expect(job.state).toBe('running');
    const done = await k.wait(job.id);
    expect(done.state).toBe('done');
    expect(frames.some((f) => f.type === 'knowledge.progress' && f.data.state === 'done')).toBe(true);
    expect(fs.existsSync(path.join(home, 'knowledge', 'wikipedia_pt_all_mini_2026-11.zim'))).toBe(true);

    const st = await k.state();
    expect(st.packs).toHaveLength(1);
    expect(st.packs[0]).toMatchObject({ title: 'Wikipedia (mini)', category: 'wikipedia', lang: 'por', creator: 'Wikipedia', license: 'CC BY-SA 4.0', flavour: 'mini' });

    const s = await k.search({ query: 'mitocondria' });
    expect(s.hits[0]).toMatchObject({ title: 'Mitocôndria', url: 'Mitocôndria', packTitle: 'Wikipedia (mini)' });
    const a = await k.read({ pack: s.hits[0].pack, url: s.hits[0].url });
    expect(a.text).toMatch(/organela celular respons.vel pela respira..o celular/);
    expect(a.text).not.toMatch(/<p>/);
    const main = await k.read({ pack: s.hits[0].pack });
    expect(main.title).toBe('Página principal');

    // the chat tool
    const tools = k.chatToolset();
    expect(tools.list()[0].name).toBe('offline_encyclopedia');
    expect(tools.list()[0].description).toMatch(/Segundo a Wikipedia offline/);
    const r = await tools.run({ tool: 'offline_encyclopedia', args: { query: 'Ciclo de Krebs' } });
    expect(r.sources[0].doc).toBe('Wikipedia (mini) offline: Ciclo de Krebs');
    expect(r.sources[0].text).toMatch(/matriz da mitoc.ndria/);
    expect(r.sources[0].text).toMatch(/CC BY-SA 4\.0/);
    expect((await tools.run({ tool: 'offline_encyclopedia', args: { query: 'quasar' } })).text).toMatch(/Nothing/);

    // a second start finds the library on disk
    await k.close();
    const k2 = createKnowledge({ home, fetch: fakeFetch([]) });
    expect((await k2.state()).packs).toHaveLength(1);
    expect((await k2.remove({ id: st.packs[0].id })).removed).toBe(true);
    expect(fs.existsSync(path.join(home, 'knowledge', 'wikipedia_pt_all_mini_2026-11.zim'))).toBe(false);
    expect(k2.chatToolset().list()).toEqual([]);
    await k2.close();
  });

  it('refuses files without a SHA-256, damaged downloads and too little disk', async () => {
    const noSha = createKnowledge({ home, fetch: fakeFetch([], { sha: null }), freeBytes: () => 20e9 });
    await expect(noSha.download({ url: `${BASE}wikipedia_pt_all_mini_2026-11.zim.meta4` })).rejects.toMatchObject({ code: 'checksum' });
    const tiny = createKnowledge({ home, fetch: fakeFetch([]), freeBytes: () => 1000 });
    await expect(tiny.download({ url: `${BASE}wikipedia_pt_all_mini_2026-11.zim.meta4` })).rejects.toMatchObject({ code: 'no_disk' });
    const bad = Buffer.from(ZIM); bad[200] ^= 0xff;
    const broken = createKnowledge({ home, fetch: fakeFetch([], { body: bad }), freeBytes: () => 20e9 });
    const { job } = await broken.download({ url: `${BASE}wikipedia_pt_all_mini_2026-11.zim.meta4` });
    const done = await broken.wait(job.id);
    expect(done.state).toBe('failed');
    expect(done.error.code).toBe('checksum');
    expect((await broken.state()).packs).toEqual([]);
    await expect(broken.download({ url: 'https://evil.example/x.exe' })).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('adds a ZIM file already on the computer and serves the commands to the person only', async () => {
    const file = path.join(home, 'mine.zim');
    fs.writeFileSync(file, ZIM);
    const k = createKnowledge({ home, fetch: fakeFetch([]) });
    const cmds = new Map();
    registerKnowledge({ command: (n, fn) => cmds.set(n, fn) }, k);
    const { pack } = await cmds.get('knowledge.add')({ path: file }, null, { origin: { kind: 'user' } });
    expect(pack.own).toBe(false);
    expect(pack.title).toBe('Wikipédia de teste');
    const hits = await cmds.get('knowledge.search')({ query: 'foto' }, null, {});
    expect(hits.hits[0].title).toBe('Fotossíntese');
    await expect(cmds.get('knowledge.state')({}, null, { origin: { kind: 'remote' } })).rejects.toMatchObject({ code: 'forbidden' });
    await k.remove({ id: pack.id });
    expect(fs.existsSync(file)).toBe(true); // a file the person brought is never deleted
    expect(articleText('<p>a</p><script>x()</script><nav>menu</nav><p>b</p>')).toMatch(/^a\s+b$/);
    await k.close();
  });
});
