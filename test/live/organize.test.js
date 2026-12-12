// "Organize my downloads": the file tool of voice control (src/control/organize.js), on a temp folder.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  categoryOf, freeName, folderFromGoal, wantsOrganize, knownFolder, xdgDirs, planOrganize, applyPlan, undoOrganize, createFileTools
} from '../../src/control/organize.js';
import { sayer } from '../../src/live/strings.js';

const tmps = [];
function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-org-'));
  tmps.push(d);
  return d;
}
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const OLD = Date.now() - 3600_000;
function file(dir, name, { old = true } = {}) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, name);
  if (old) fs.utimesSync(p, OLD / 1000, OLD / 1000);
  return p;
}
const names = (cat) => ({ images: 'Images', pdfs: 'PDFs', documents: 'Documents', other: 'Other' }[cat] || cat);

describe('what the words ask', () => {
  it('finds the folder named in ten languages', () => {
    expect(folderFromGoal('organiza meus downloads por tipo')).toBe('downloads');
    expect(folderFromGoal('arruma a area de trabalho')).toBe('desktop');
    expect(folderFromGoal('Range mes téléchargements')).toBe('downloads');
    expect(folderFromGoal('整理下载文件夹')).toBe('downloads');
    expect(folderFromGoal('what time is it')).toBe(null);
  });
  it('knows an organize request', () => {
    expect(wantsOrganize('Organize my downloads')).toBe(true);
    expect(wantsOrganize('arrume meus documentos')).toBe(true);
    expect(wantsOrganize('open the browser')).toBe(false);
  });
  it('sorts names into type folders', () => {
    expect(categoryOf('a.JPG')).toBe('images');
    expect(categoryOf('report.pdf')).toBe('pdfs');
    expect(categoryOf('setup.exe')).toBe('programs');
    expect(categoryOf('README')).toBe('other');
    expect(categoryOf('x.unknownext')).toBe('other');
  });
  it('never takes a name twice', () => {
    const taken = new Set(['a.pdf', 'a (2).pdf']);
    expect(freeName('a.pdf', taken)).toBe('a (3).pdf');
    expect(freeName('b.pdf', taken)).toBe('b.pdf');
  });
  it('reads the localized Linux folders', () => {
    const home = tmp();
    fs.mkdirSync(path.join(home, '.config'));
    fs.writeFileSync(path.join(home, '.config', 'user-dirs.dirs'), 'XDG_DOWNLOAD_DIR="$HOME/Transferências"\n');
    expect(xdgDirs(home).downloads).toBe(path.join(home, 'Transferências'));
    expect(knownFolder('downloads', { home, platform: 'linux' })).toBe(path.join(home, 'Transferências'));
    expect(knownFolder('videos', { home, platform: 'darwin' })).toBe(path.join(home, 'Movies'));
    expect(knownFolder('nope', { home })).toBe(null);
  });
});

describe('plan, move and undo', () => {
  it('plans only old plain files and leaves the rest', () => {
    const dir = tmp();
    file(dir, 'photo.png');
    file(dir, 'doc.pdf');
    file(dir, '.hidden');
    file(dir, 'big.iso.part');
    file(dir, 'fresh.txt', { old: false });
    fs.mkdirSync(path.join(dir, 'a folder'));
    const plan = planOrganize(dir, { folderName: names });
    expect(plan.moves.map((m) => path.basename(m.to)).sort()).toEqual(['doc.pdf', 'photo.png']);
    expect(plan.byCategory).toEqual({ images: 1, pdfs: 1 });
    expect(plan.skipped).toBe(3);
  });

  it('moves without overwriting, keeps an undo list and puts everything back', () => {
    const dir = tmp();
    const undoDir = tmp();
    file(dir, 'a.pdf');
    fs.mkdirSync(path.join(dir, 'PDFs'));
    fs.writeFileSync(path.join(dir, 'PDFs', 'a.pdf'), 'already there');
    const plan = planOrganize(dir, { folderName: names });
    expect(path.basename(plan.moves[0].to)).toBe('a (2).pdf');
    const r = applyPlan(plan, { undoDir });
    expect(r).toMatchObject({ moved: 1, failed: 0 });
    expect(fs.readFileSync(path.join(dir, 'PDFs', 'a.pdf'), 'utf8')).toBe('already there');
    expect(fs.existsSync(path.join(dir, 'PDFs', 'a (2).pdf'))).toBe(true);
    expect(undoOrganize(r.undoFile)).toEqual({ back: 1 });
    expect(fs.readFileSync(path.join(dir, 'a.pdf'), 'utf8')).toBe('a.pdf');
  });

  it('stops moving when the stop key aborts', () => {
    const dir = tmp();
    file(dir, 'a.png');
    file(dir, 'b.png');
    const ac = new AbortController();
    ac.abort();
    const r = applyPlan(planOrganize(dir, { folderName: names }), { signal: ac.signal });
    expect(r.moved).toBe(0);
  });
});

describe('the file tool of voice control', () => {
  function setup() {
    const home = tmp();
    const dl = path.join(home, 'Downloads');
    fs.mkdirSync(dl);
    return { home, dl, liveHome: tmp() };
  }

  it('asks first with the plan, then moves and says how many', async () => {
    const { home, dl, liveHome } = setup();
    file(dl, 'a.png');
    file(dl, 'b.pdf');
    const steps = [];
    const asked = [];
    const tools = createFileTools({ home, liveHome, platform: 'win32', lang: 'en' });
    const r = await tools.runAgent({ goal: 'organize my downloads', confirm: async (a) => { asked.push(a); return true; }, onStep: async (e) => steps.push(e) });
    expect(r).toMatchObject({ done: true, moved: 2, failed: 0 });
    expect(asked[0]).toMatchObject({ irreversible: true, type: 'organize' });
    expect(asked[0].say).toBe(sayer('en')('live.say.organizePlan', { files: 2, folders: 2, folder: 'Downloads' }));
    expect(asked[0].say).toContain('2 files');
    expect(fs.existsSync(path.join(dl, 'Images', 'a.png'))).toBe(true);
    expect(fs.existsSync(path.join(dl, 'PDFs', 'b.pdf'))).toBe(true);
    expect(steps.at(-1)).toMatchObject({ phase: 'check' });
    expect(steps.at(-1).action.say).toContain('2 files');
    expect(fs.existsSync(r.undoFile)).toBe(true);
  });

  it('uses the type folder names of the language', async () => {
    const { home, dl, liveHome } = setup();
    file(dl, 'a.png');
    const tools = createFileTools({ home, liveHome, platform: 'win32', lang: () => 'pt-BR' });
    await tools.runAgent({ goal: 'organiza meus downloads', confirm: async () => true });
    expect(fs.existsSync(path.join(dl, 'Imagens', 'a.png'))).toBe(true);
  });

  it('moves nothing on a no', async () => {
    const { home, dl, liveHome } = setup();
    file(dl, 'a.png');
    const r = await createFileTools({ home, liveHome, platform: 'win32' }).runAgent({ goal: 'organize my downloads', confirm: async () => false });
    expect(r).toMatchObject({ done: false, stoppedBy: 'refused' });
    expect(fs.existsSync(path.join(dl, 'a.png'))).toBe(true);
  });

  it('says when there is nothing to sort or no folder', async () => {
    const { home, liveHome } = setup();
    const said = [];
    const onStep = async (e) => said.push(e.action?.say);
    const tools = createFileTools({ home, liveHome, platform: 'win32' });
    expect(await tools.runAgent({ goal: 'organize my downloads', confirm: async () => true, onStep })).toMatchObject({ done: true, moved: 0 });
    expect(await tools.runAgent({ goal: 'organize my music', confirm: async () => true, onStep })).toMatchObject({ done: false, reason: 'no_folder' });
    expect(said[0]).toContain('nothing to sort');
    expect(said[1]).toContain('Music');
    expect(await tools.runAgent({ goal: 'open the calculator' })).toMatchObject({ reason: 'not_a_file_goal' });
  });
});
