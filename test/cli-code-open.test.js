import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { splitCommand } from '../src/cli.js';

describe('hivedesk code <folder>', () => {
  it('opens an existing folder or file in the window and keeps requests for the terminal agent', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-code-open-'));
    const file = path.join(dir, 'index.html');
    fs.writeFileSync(file, '<p>oi</p>');
    expect(splitCommand(['code', '.'])).toEqual({ command: 'start', rest: ['.'] });
    expect(splitCommand(['code', dir])).toEqual({ command: 'start', rest: [dir] });
    expect(splitCommand(['code', file])).toEqual({ command: 'start', rest: [file] });
    expect(splitCommand(['code', 'fix the failing test'])).toEqual({ command: 'code', rest: ['fix the failing test'] });
    expect(splitCommand(['code', '--plan', 'x'])).toEqual({ command: 'code', rest: ['--plan', 'x'] });
    expect(splitCommand(['code'])).toEqual({ command: 'code', rest: [] });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
