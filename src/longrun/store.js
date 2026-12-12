// Where a long project lives: <project>/.hivedesk/longrun/
//   state.json       the whole project (plan, board, memory, log); written atomically after every change,
//                    so the work continues where it stopped after the app restarts
//   ARCHITECTURE.md  the architecture, modules and decisions, readable by the person and the crew
//   BOARD.md         the milestones and the task board with statuses and test results
//   MEMORY.md        the crew's own project memory: decisions, what each finished module added, notes
// The markdown files are rewritten from state.json; edits go through the commands (src/longrun/index.js).
import fs from 'node:fs';
import path from 'node:path';

export const DIR = path.join('.hivedesk', 'longrun');
export const MAX_MEMORY = 300;
export const MAX_LOG = 300;

const MARK = { todo: '[ ]', doing: '[~]', done: '[x]', failed: '[!]', skipped: '[-]' };

/** Writes a file atomically (temp file then rename). */
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

export class ProjectStore {
  /** @param {{ root?: string | null }} o root null keeps everything in memory (tests, demo) */
  constructor(o = {}) {
    this.root = o.root || null;
    this.mem = null;
  }

  get dir() { return this.root ? path.join(this.root, DIR) : null; }

  /** @returns {any | null} the saved project, or null */
  load() {
    if (!this.root) return this.mem ? JSON.parse(JSON.stringify(this.mem)) : null;
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, 'state.json'), 'utf8')); } catch { return null; }
  }

  /** Saves the project and its readable files. */
  save(p) {
    p.updatedAt = new Date().toISOString();
    if (p.memory.length > MAX_MEMORY) p.memory = p.memory.slice(-MAX_MEMORY);
    if (p.log.length > MAX_LOG) p.log = p.log.slice(-MAX_LOG);
    if (!this.root) { this.mem = JSON.parse(JSON.stringify(p)); return; }
    writeAtomic(path.join(this.dir, 'state.json'), `${JSON.stringify(p, null, 2)}\n`);
    writeAtomic(path.join(this.dir, 'ARCHITECTURE.md'), architectureMd(p));
    writeAtomic(path.join(this.dir, 'BOARD.md'), boardMd(p));
    writeAtomic(path.join(this.dir, 'MEMORY.md'), memoryMd(p));
  }

  clear() {
    this.mem = null;
    if (!this.root) return;
    for (const f of ['state.json', 'ARCHITECTURE.md', 'BOARD.md', 'MEMORY.md']) { try { fs.rmSync(path.join(this.dir, f), { force: true }); } catch { /* gone */ } }
  }
}

export function architectureMd(p) {
  const a = p.plan || {};
  const out = [`# ${a.name || 'Project'}: architecture`, '', `Request: ${p.request}`, ''];
  if (p.stack?.label) out.push(`Stack: ${p.stack.label}`, '');
  if (a.summary) out.push(a.summary, '');
  if (a.modules?.length) {
    out.push('## Modules', '');
    for (const m of a.modules) out.push(`- **${m.name}**: ${m.purpose}${m.paths?.length ? ` (${m.paths.join(', ')})` : ''}`);
    out.push('');
  }
  if (a.decisions?.length) {
    out.push('## Decisions', '');
    for (const d of a.decisions) out.push(`- ${d}`);
    out.push('');
  }
  out.push(`Plan made by ${p.planSource === 'model' ? 'the model' : 'HiveDesk without the model (stack and named features)'} on ${String(p.createdAt).slice(0, 10)}.`, '');
  return out.join('\n');
}

export function boardMd(p) {
  const out = [`# ${p.plan?.name || 'Project'}: board`, '', `Status: ${p.status}${p.pausedBy ? ` (${p.pausedBy})` : ''}`, ''];
  for (const m of p.plan?.milestones || []) {
    const done = m.tasks.filter((t) => t.status === 'done' || t.status === 'skipped').length;
    out.push(`## ${m.title} (${done}/${m.tasks.length})`, '');
    if (m.goal) out.push(m.goal, '');
    for (const t of m.tasks) {
      const test = t.tests ? ` (tests: ${t.tests.ran ? (t.tests.passed ? 'pass' : 'fail') : 'not run'})` : '';
      out.push(`- ${MARK[t.status] || '[ ]'} ${t.id} ${t.title}${test}`);
    }
    out.push('');
  }
  return out.join('\n');
}

export function memoryMd(p) {
  const out = [`# ${p.plan?.name || 'Project'}: project memory`, '', 'What the crew keeps in mind on every step of this project.', ''];
  for (const m of p.memory) out.push(`- ${String(m.at).slice(0, 16).replace('T', ' ')} ${m.text}`);
  out.push('');
  return out.join('\n');
}
