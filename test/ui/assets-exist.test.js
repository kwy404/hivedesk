// Every stylesheet or script a UI module links by a relative URL exists. The live build canvas linked
// ./canvas.css that was never written: the packaged app smoke test saw the engine answer it with a JSON 404,
// so the canvas had no styles at all.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');
const walk = (d, out = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'vendor' && e.name !== 'node_modules') walk(p, out); } else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
};

describe('linked UI assets', () => {
  it('every new URL("./x.css|js", import.meta.url) points at a file', () => {
    const missing = [];
    for (const file of walk(UI)) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(/new URL\(\s*['"](\.{1,2}\/[^'"?#]+\.(?:css|js|svg|json))['"]\s*,\s*import\.meta\.url\s*\)/g)) {
        if (!fs.existsSync(path.resolve(path.dirname(file), m[1]))) missing.push(`${path.relative(UI, file)}: ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
