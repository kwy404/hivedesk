// The phone's voice runtime (sherpa-onnx AAR, pinned in the Android workflow) must be a release that still has
// espeak-ng inside, like the computer's: from 2.0 on the Piper voices cannot turn text into sounds and the
// phone stays silent. Both pins name the same release.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHERPA_RUNTIMES } from '../../src/voice/catalog.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'android.yml'), 'utf8');
const pin = (name) => (workflow.match(new RegExp(`^\\s*${name}:\\s*(\\S+)`, 'm')) || [])[1];

describe('phone voice runtime pin', () => {
  it('uses a sherpa-onnx release before 2.0, the same as the computer', () => {
    const version = pin('SHERPA_VERSION');
    expect(version).toMatch(/^v1\.\d+\.\d+$/);
    expect(SHERPA_RUNTIMES[0].url).toContain(`/${version}/`);
  });
  it('checks the AAR and its C header by SHA-256', () => {
    expect(pin('SHERPA_AAR_SHA256')).toMatch(/^[0-9a-f]{64}$/);
    expect(pin('SHERPA_CAPI_SHA256')).toMatch(/^[0-9a-f]{64}$/);
  });
});
