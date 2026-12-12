// The step list of the assistant's browser shows each step kind in the app language (wiring.browser.step.<kind>)
// and what it touched on the page as content. Every kind the agent writes (src/browser/agent.js stepOf) must be in
// STEP_KINDS of ui/browser/index.js, and every kind (plus "other") must have its words in all 10 languages.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODES } from '../../i18n/index.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ui = fs.readFileSync(path.join(ROOT, 'ui', 'browser', 'index.js'), 'utf8');
const agent = fs.readFileSync(path.join(ROOT, 'src', 'browser', 'agent.js'), 'utf8');
const listed = JSON.parse(ui.match(/export const STEP_KINDS = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
const written = [...new Set([...agent.matchAll(/(?:return|onStep\()\s*\{ kind: (?:a\.direction === 'up' \? )?'([a-z_]+)'(?: : '([a-z_]+)')?/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean))];

describe('browser step kinds', () => {
  it('lists every kind the agent writes', () => {
    expect(written.length).toBeGreaterThan(10);
    expect(written.filter((k) => !listed.includes(k))).toEqual([]);
  });
  it('has the words of every kind in all languages', () => {
    const keys = [...listed, 'other'].map((k) => `wiring.browser.step.${k}`);
    for (const code of CODES) {
      const part = JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'parts', `fixes151.${code}.json`), 'utf8'));
      const missing = keys.filter((k) => typeof part[k] !== 'string' || !part[k].trim());
      expect(missing, code).toEqual([]);
    }
  });
});
