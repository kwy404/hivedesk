// Where kits live: the bundled packs (src/kits/packs/*.json, read once) and the ones the person
// created (<home>/kits/<id>.json). A created kit never replaces a bundled one (ids are kept apart).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validatePack, packSummary, CATEGORIES } from './schema.js';

/** The folder of the bundled packs. */
export const BUNDLED_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'packs');

/**
 * Reads and validates every pack in a folder.
 * @returns {{ packs: object[], problems: Array<{ file: string, errors: string[] }> }}
 */
export function loadPacks(dir, o = {}) {
  const packs = [];
  const problems = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch { return { packs, problems }; }
  for (const f of files) {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (err) { problems.push({ file: f, errors: [`json: ${err.message}`] }); continue; }
    const v = validatePack(raw, o);
    if (!v.ok) { problems.push({ file: f, errors: v.errors }); continue; }
    if (`${v.pack.id}.json` !== f) { problems.push({ file: f, errors: [`id "${v.pack.id}" differs from the file name`] }); continue; }
    packs.push(v.pack);
  }
  return { packs, problems };
}

/**
 * @param {{ home?: string, bundledDir?: string, log?: (s: string) => void }} o
 */
export function createKitStore(o = {}) {
  const bundled = new Map();
  const { packs, problems } = loadPacks(o.bundledDir || BUNDLED_DIR);
  for (const p of packs) bundled.set(p.id, p);
  for (const p of problems) o.log?.(`kit ${p.file} skipped: ${p.errors.join('; ')}`);
  const userDir = o.home ? path.join(o.home, 'kits') : null;
  let user = null;

  function mine() {
    if (user) return user;
    user = new Map();
    if (userDir) for (const p of loadPacks(userDir, { custom: true }).packs) if (!bundled.has(p.id)) user.set(p.id, p);
    return user;
  }

  const order = (a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) || (a.names['pt-BR'] || a.id).localeCompare(b.names['pt-BR'] || b.id, 'pt-BR');

  return {
    problems,
    /** Every pack, bundled first by category and name, then the person's own. */
    all() { return [...[...bundled.values()].sort(order), ...[...mine().values()].sort(order)]; },
    list() { return this.all().map(packSummary); },
    get(id) { const k = String(id || ''); return bundled.get(k) || mine().get(k) || null; },
    has(id) { return !!this.get(id); },
    isBundled(id) { return bundled.has(String(id || '')); },
    /** A free id for a new kit ("nutricao-esportiva", "nutricao-esportiva-2"). */
    freeId(base) {
      const b = String(base || 'meu-kit').slice(0, 44);
      let id = b;
      for (let n = 2; this.has(id); n++) id = `${b}-${n}`;
      return id;
    },
    /** Saves a person's kit (validated again, marked custom). */
    save(pack) {
      if (!userDir) throw Object.assign(new Error('no folder to save kits'), { code: 'unavailable' });
      const v = validatePack({ ...pack, custom: true }, { custom: true });
      if (!v.ok) throw Object.assign(new Error(`invalid kit: ${v.errors.slice(0, 5).join('; ')}`), { code: 'bad_request' });
      if (bundled.has(v.pack.id)) throw Object.assign(new Error('a bundled kit has this id'), { code: 'conflict' });
      fs.mkdirSync(userDir, { recursive: true });
      const file = path.join(userDir, `${v.pack.id}.json`);
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(v.pack, null, 2));
      fs.renameSync(`${file}.tmp`, file);
      mine().set(v.pack.id, v.pack);
      return v.pack;
    },
    /** Deletes a person's kit; bundled kits cannot be deleted. */
    remove(id) {
      const k = String(id || '');
      if (bundled.has(k)) throw Object.assign(new Error('bundled kits cannot be deleted'), { code: 'forbidden' });
      if (!mine().has(k)) return false;
      mine().delete(k);
      try { fs.rmSync(path.join(userDir, `${k}.json`), { force: true }); } catch { /* gone already */ }
      return true;
    }
  };
}
