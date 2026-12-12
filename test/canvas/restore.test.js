import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { restoreStep, undoRestore } from '../../src/canvas/restore.js';

// A canvas model with three steps: index.html written at 1 and rewritten at 3, app.js created at 2,
// styles.css only known after its first write (no seed), notes.txt seeded and never changed.
function fakeModel() {
  const versions = {
    'index.html': { seed: 'old page', list: [[1, 'page v1'], [3, 'page v2']] },
    'app.js': { seed: null, list: [[2, 'app()']] },
    'styles.css': { seed: undefined, list: [[3, 'body{}']] }
  };
  return {
    timeline: () => ({ job: { id: 'j1' }, files: Object.keys(versions).map((p) => ({ path: p })) }),
    fileAt(p, seq) {
      const v = versions[p];
      let out = v.seed;
      for (const [s, c] of v.list) if (s <= seq) out = c;
      return out;
    }
  };
}

describe('restore a build step', () => {
  it('puts the files back as they were at a step, keeps a backup and undoes it exactly', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-restore-'));
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
    put('index.html', 'page v2 edited by hand');
    put('app.js', 'app()');
    put('styles.css', 'body{}');
    const resolve = (rel) => { const abs = path.resolve(root, rel); if (!abs.startsWith(root)) throw new Error('outside'); return abs; };
    const read = (rel) => (fs.existsSync(path.join(root, rel)) ? fs.readFileSync(path.join(root, rel), 'utf8') : null);

    const r = restoreStep({ model: fakeModel(), root, resolve, seq: 1 });
    expect(r.written).toEqual(['index.html']);
    expect(r.removed).toEqual(['app.js']);
    expect(r.unknown).toEqual(['styles.css']);
    expect(read('index.html')).toBe('page v1');
    expect(read('app.js')).toBeNull();
    expect(read('styles.css')).toBe('body{}');

    expect(undoRestore({ root, resolve, backup: r.backup })).toEqual({ restored: 2 });
    expect(read('index.html')).toBe('page v2 edited by hand');
    expect(read('app.js')).toBe('app()');
    expect(fs.existsSync(path.join(root, '.hivedesk', 'restore', r.backup))).toBe(false);

    // the step before any write: the seed comes back
    const r0 = restoreStep({ model: fakeModel(), root, resolve, seq: 0 });
    expect(read('index.html')).toBe('old page');
    expect(r0.removed).toEqual(['app.js']);
    expect(() => undoRestore({ root, resolve, backup: '../../etc' })).toThrow(/unknown restore/);
    fs.rmSync(root, { recursive: true, force: true });
  });
});
