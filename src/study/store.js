// Where the study data lives on this computer: <home>/study/ with one JSON file per project (projects/<id>.json),
// the flashcards (cards.json), the review log (reviews.json, the last 20000), quiz and simulado results
// (results.json), study plans (plans.json), saved quizzes waiting for answers (quizzes.json, the last 50) and the
// person's own paper templates, "minha universidade" (templates.json).
// Writes go to a temporary file first and are renamed, so a crash never leaves half a file.
import fs from 'node:fs';
import path from 'node:path';

const ID = /^[a-z0-9_-]{1,64}$/i;

/** @param {string} home */
export function createStudyStore(home) {
  const dir = path.join(home, 'study');
  const pdir = path.join(dir, 'projects');
  fs.mkdirSync(pdir, { recursive: true });

  const read = (file, fallback) => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
  };
  const write = (file, value) => {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value));
    fs.renameSync(tmp, file);
    return value;
  };
  const list = (name, cap) => ({
    all: () => read(path.join(dir, `${name}.json`), []),
    save: (arr) => write(path.join(dir, `${name}.json`), cap ? arr.slice(-cap) : arr)
  });
  const projectFile = (id) => {
    if (!ID.test(String(id || ''))) throw Object.assign(new Error('bad project id'), { code: 'bad_request' });
    return path.join(pdir, `${id}.json`);
  };

  return {
    dir,
    projects: {
      list() {
        let names = [];
        try { names = fs.readdirSync(pdir).filter((n) => n.endsWith('.json')); } catch { /* empty */ }
        return names.map((n) => read(path.join(pdir, n), null)).filter(Boolean).sort((a, b) => (b.updated || 0) - (a.updated || 0));
      },
      get(id) {
        const p = read(projectFile(id), null);
        if (!p) throw Object.assign(new Error('no project with that id'), { code: 'not_found' });
        return p;
      },
      save(p) { p.updated = Date.now(); return write(projectFile(p.id), p); },
      remove(id) {
        try { fs.unlinkSync(projectFile(id)); return true; } catch { return false; }
      }
    },
    cards: list('cards'),
    reviews: list('reviews', 20000),
    results: list('results', 5000),
    plans: list('plans', 50),
    quizzes: list('quizzes', 50),
    templates: list('templates', 200)
  };
}
