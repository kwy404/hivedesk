// The coding agent's fix loop tells the model where the failing check points (file:line from the stack), and
// a site gets the a11ymedic accessibility check offered (never run until the person turns it on).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSession } from '../../src/code/agent.js';
import { a11yCheckFor } from '../../src/code/project.js';
import { createFakeBrain } from '../../src/brain/fake.js';

describe('fix loop with file:line hints', () => {
  it('a thrown error in the project becomes "Where it fails: src/sum.js:2"', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-places-agent-'));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-places-home-'));
    const write = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    try {
      write('package.json', JSON.stringify({ name: 'sample', type: 'module' }));
      write('src/sum.js', 'export function sum(a, b) {\n  if (b === 3) throw new Error("no threes");\n  return a + b;\n}\n');
      write('test.js', "import { sum } from './src/sum.js';\nsum(2, 3);\nconsole.log('ok');\n");
      let seen = '';
      const list = [
        { thought: 'touch', tool: 'edit', args: { path: 'src/sum.js', search: 'return a + b;', replace: 'return b + a;' } },
        { thought: 'done', tool: 'done', args: { summary: 'x' } },
        (messages) => { seen = messages[messages.length - 1].content; return { thought: 'fix', tool: 'edit', args: { path: 'src/sum.js', search: '  if (b === 3) throw new Error("no threes");\n', replace: '' } }; },
        { thought: 'done', tool: 'done', args: { summary: 'fixed' } }
      ];
      const brain = createFakeBrain({ respond: (messages, opts, n) => { const x = list[n] ?? 'Fix'; return typeof x === 'function' ? x(messages) : x; } });
      const events = [];
      const s = await createSession({ root: dir, home, chat: (m, op) => brain.chat(m, op), onEvent: (e) => events.push(e) });
      s.settings.patch({ checks: { test: 'node test.js' } });
      const r = await s.act('make it pass');
      expect(seen).toContain('Where it fails: src/sum.js:2, test.js:2');
      expect(r.checks.ok).toBe(true);
      const failed = events.find((e) => e.type === 'checks' && !e.ok);
      expect(failed.results[0].places[0]).toMatchObject({ file: 'src/sum.js', line: 2 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('a11ymedic in the coding agent', () => {
  it('is offered for a site, never run until turned on', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-a11y-site-'));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-a11y-home-'));
    try {
      expect(a11yCheckFor(dir)).toBe(null);
      fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>x</title>');
      expect(a11yCheckFor(dir)).toBe('npx --yes a11ymedic@0.2.0 "*.html" --fail-on serious');
      fs.mkdirSync(path.join(dir, 'dist'));
      fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<!doctype html>');
      expect(a11yCheckFor(dir)).toMatch(/"dist\/\*\*\/\*\.html"/);
      const brain = createFakeBrain({ respond: () => 'ok' });
      const s = await createSession({ root: dir, home, chat: (m, op) => brain.chat(m, op) });
      const c = await s.check();
      expect(c.ran).toBe(0);
      expect(c.offer.a11y).toMatch(/a11ymedic/);
      s.settings.patch({ checks: { a11y: 'node -e "process.exit(0)"' } });
      const on = await s.check();
      expect(on.results.map((r) => [r.kind, r.ok])).toEqual([['a11y', true]]);
      expect(on.offer).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
