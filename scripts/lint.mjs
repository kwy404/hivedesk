// Syntax check of every JavaScript file (in parallel), plus a few style rules from .editorconfig.
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { projectFiles, rel } from './files.mjs';
import { checkAll as checkContrast } from './check-contrast.mjs';
import { checkAll as checkStyle } from './check-style.mjs';

const problems = [];
const files = projectFiles();

const check = (f) => new Promise((resolve) => {
  const c = spawn(process.execPath, ['--check', f], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let err = '';
  c.stderr.on('data', (d) => (err += d));
  c.on('close', (code) => {
    if (code !== 0) problems.push(`${rel(f)}: ${err.split('\n').find((l) => /Error/.test(l)) || 'syntax error'}`);
    resolve();
  });
});
const queue = files.filter((x) => /\.(js|mjs|cjs)$/.test(x));
const total = queue.length;
await Promise.all(Array.from({ length: Math.max(2, Math.min(8, os.cpus().length)) }, async () => {
  while (queue.length) await check(queue.shift());
}));

for (const f of files.filter((x) => /\.(js|mjs|cjs|json|md|css|html|yml)$/.test(x))) {
  const text = fs.readFileSync(f, 'utf8');
  if (text.includes('\t') && !/\.md$/.test(f)) problems.push(`${rel(f)}: contains a tab`);
  if (text.length && !text.endsWith('\n')) problems.push(`${rel(f)}: no final newline`);
}
// WCAG contrast of the color tokens in light and dark (scripts/check-contrast.mjs).
for (const r of (await checkContrast()).failing) problems.push(`contrast: ${r.context}: ${r.label} ${r.error || `${r.ratio}:1, needs ${r.min}:1`}`);
// Design system: no new hardcoded colors, bubbly radii or bouncy motion outside the tokens (scripts/check-style.mjs).
for (const f of checkStyle().failing) {
  for (const p of f.items) problems.push(`style: ${p.file}:${p.line}: ${p.kind}: ${p.selector} { ${p.prop}: ${p.value} }`);
}
if (problems.length) {
  console.error(problems.sort().join('\n'));
  console.error(`\n${problems.length} lint problems`);
  process.exit(1);
}
console.log(`lint: ${total} scripts and ${files.length} files ok`);
