// Errors in plain words: technical engine and browser messages map to a sentence for people.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plainError, explain, PLAIN_KEYS } from '../../ui/js/plain-error.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LOCALES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];

describe('plainError', () => {
  const cases = [
    ['ENOSPC: no space left on device, write', 'plainerr.disk'],
    ['QuotaExceededError: the quota has been exceeded', 'plainerr.disk'],
    ['ggml_aligned_malloc: failed to allocate 4096.00 MB', 'plainerr.memory'],
    ['std::bad_alloc', 'plainerr.memory'],
    ['sha256 mismatch for model.gguf', 'plainerr.checksum'],
    ["EACCES: permission denied, open '/x'", 'plainerr.permission'],
    ["ENOENT: no such file or directory, open 'a.txt'", 'plainerr.notFound'],
    ['listen EADDRINUSE: address already in use :::8080', 'plainerr.busy'],
    ['connect ETIMEDOUT 1.2.3.4:443', 'plainerr.timeout'],
    ['TypeError: fetch failed', 'plainerr.network'],
    ['getaddrinfo ENOTFOUND huggingface.co', 'plainerr.network'],
    ['HTTP 503', 'plainerr.server'],
    ['HTTP 401', 'plainerr.denied'],
    ['Unexpected token < in JSON at position 0', 'plainerr.badData'],
    ["Cannot read properties of undefined (reading 'id')", 'plainerr.internal'],
    ['AbortError: The operation was aborted.', 'plainerr.stopped'],
  ];
  for (const [msg, key] of cases) {
    it(`maps "${msg}"`, () => {
      expect(plainError(msg)).toEqual({ key, detail: msg });
    });
  }

  it('reads Error objects and their code', () => {
    expect(plainError(new Error('ENOSPC: no space left'))?.key).toBe('plainerr.disk');
    expect(plainError(Object.assign(new Error('write failed'), { code: 'EPERM' }))?.key).toBe('plainerr.permission');
  });

  it('leaves messages already written for people alone', () => {
    expect(plainError('The model is still downloading. It will be ready in about 3 minutes.')).toBeNull();
    expect(plainError('')).toBeNull();
    expect(plainError(null)).toBeNull();
    expect(plainError(undefined)).toBeNull();
  });

  it('explain() gives the plain sentence and keeps the original as a detail', () => {
    const t = (k) => `T:${k}`;
    expect(explain('ENOSPC: no space', t)).toEqual({ text: 'T:plainerr.disk', detail: 'ENOSPC: no space' });
    expect(explain(new Error('Already plain.'), t)).toEqual({ text: 'Already plain.', detail: null });
  });

  it('has every sentence in all 10 languages', () => {
    for (const loc of LOCALES) {
      const j = JSON.parse(fs.readFileSync(path.join(root, `i18n/parts/look.${loc}.json`), 'utf8'));
      for (const k of [...PLAIN_KEYS, 'plainerr.details']) expect(typeof j[k] === 'string' && j[k].length > 0, `${loc} ${k}`).toBe(true);
    }
  });
});
