// The research cache of one project: every version found and every docs digest read, with its date and
// source, in <project>/.hivedesk/research.json. Fresh entries are reused (no network), old ones are
// looked up again, and when the network is down an old entry is still more useful than a guess (it says how
// old it is).
import fs from 'node:fs';
import path from 'node:path';

export const VERSION_TTL_MS = 3 * 24 * 3600 * 1000;
export const DOCS_TTL_MS = 14 * 24 * 3600 * 1000;
const MAX_HISTORY = 200;

const key = (eco, name) => `${eco}:${name}`;

export class ResearchCache {
  /**
   * @param {{ file?: string | null, now?: () => number }} [o] file null keeps the cache in memory (tests, demo)
   */
  constructor(o = {}) {
    this.file = o.file || null;
    this.now = o.now || Date.now;
    this.data = { version: 1, packages: {}, docs: {}, history: [] };
    if (this.file && fs.existsSync(this.file)) {
      try {
        const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (d && typeof d === 'object' && d.version === 1) this.data = { version: 1, packages: d.packages || {}, docs: d.docs || {}, history: Array.isArray(d.history) ? d.history : [] };
      } catch { /* a broken cache starts over */ }
    }
  }

  age(iso) {
    const t = Date.parse(iso || '');
    return Number.isFinite(t) ? this.now() - t : Infinity;
  }

  /** A cached version, only when it is younger than maxAgeMs (Infinity: any age). */
  getPackage(eco, name, maxAgeMs = VERSION_TTL_MS) {
    const e = this.data.packages[key(eco, name)];
    return e && this.age(e.checkedAt) <= maxAgeMs ? { ...e } : null;
  }

  putPackage(finding) {
    const k = key(finding.ecosystem, finding.name);
    const before = this.data.packages[k];
    this.data.packages[k] = { ...finding };
    if (!before || before.version !== finding.version) {
      this.data.history.push({ at: finding.checkedAt, ecosystem: finding.ecosystem, name: finding.name, from: before?.version || null, to: finding.version, source: finding.source });
      if (this.data.history.length > MAX_HISTORY) this.data.history.splice(0, this.data.history.length - MAX_HISTORY);
    }
  }

  getDoc(id, maxAgeMs = DOCS_TTL_MS) {
    const e = this.data.docs[id];
    return e && this.age(e.checkedAt) <= maxAgeMs ? { ...e } : null;
  }

  putDoc(doc) {
    this.data.docs[doc.id] = { ...doc };
  }

  /** Everything, for the research panel: packages newest first, docs, and the version history. */
  view() {
    const packages = Object.values(this.data.packages).sort((a, b) => String(b.checkedAt).localeCompare(String(a.checkedAt)));
    return { packages, docs: Object.values(this.data.docs), history: [...this.data.history].reverse() };
  }

  clear() {
    this.data = { version: 1, packages: {}, docs: {}, history: [] };
    this.save();
  }

  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`);
    fs.renameSync(tmp, this.file);
  }
}
