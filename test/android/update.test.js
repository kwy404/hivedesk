// android/web/update.js: the in-app update offer, including the beta channel (prereleases).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { assemble } from '../../android/scripts/assemble.mjs';

// update.js imports ../update/version.js as laid out in the APK, so it runs from an assembled copy.
let www;
let onBeta, newestWithApk, offerFromRelease, checkForUpdate;
beforeAll(async () => {
  const cache = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'node_modules', '.cache');
  fs.mkdirSync(cache, { recursive: true });
  www = fs.mkdtempSync(path.join(cache, 'hd-update-'));
  assemble({ www, vendor: false, log: () => {} });
  ({ onBeta, newestWithApk, offerFromRelease, checkForUpdate } = await import(pathToFileURL(path.join(www, 'android', 'update.js')).href));
});
afterAll(() => { if (www) fs.rmSync(www, { recursive: true, force: true }); });

const rel = (tag, { pre = true, apk = true, draft = false, manifest = false } = {}) => ({
  tag_name: tag, prerelease: pre, draft, body: `notes ${tag}`,
  assets: [apk && { name: 'hivedesk-android.apk', size: 10, browser_download_url: `https://github.com/kwy404/hivedesk/releases/download/${tag}/hivedesk-android.apk` }, manifest && { name: 'latest.json' }].filter(Boolean)
});
const enc = (o) => new TextEncoder().encode(typeof o === 'string' ? o : JSON.stringify(o));

describe('beta channel', () => {
  it('a prerelease install is on the beta channel, a stable one is not', () => {
    expect(onBeta('1.5.0-beta.1')).toBe(true);
    expect(onBeta('1.5.0')).toBe(false);
  });

  it('picks the newest release with the APK, betas included, skipping drafts and older ones', () => {
    const list = [rel('v1.5.0-beta.3', { draft: true }), rel('v1.5.0-beta.2'), rel('v1.5.0-beta.1'), rel('v1.1.0', { pre: false, apk: false })];
    expect(newestWithApk(list, '1.5.0-beta.1').offer.version).toBe('1.5.0-beta.2');
    expect(newestWithApk(list, '1.5.0-beta.2')).toBe(null);
    expect(offerFromRelease(rel('v1.5.0'), '1.5.0-beta.2').version).toBe('1.5.0');
  });

  it('beta.1 is offered beta.2 from the releases list', async () => {
    const get = async (url) => {
      if (url.includes('/releases?')) return { status: 200, bytes: enc([rel('v1.5.0-beta.2'), rel('v1.5.0-beta.1'), rel('v1.1.0', { pre: false, apk: false })]) };
      return { status: 404, bytes: new Uint8Array() };
    };
    const r = await checkForUpdate('1.5.0-beta.1', get);
    expect(r.offer.version).toBe('1.5.0-beta.2');
    expect(r.offer.url).toMatch(/v1\.5\.0-beta\.2\/hivedesk-android\.apk$/);
  });

  it('a manifest with a bad signature refuses the offer', async () => {
    const get = async (url) => {
      if (url.includes('/releases?')) return { status: 200, bytes: enc([rel('v1.5.0-beta.2', { manifest: true })]) };
      if (url.endsWith('latest.json')) return { status: 200, bytes: enc({ version: '1.5.0-beta.2', android: { url: 'https://github.com/kwy404/hivedesk/releases/download/v1.5.0-beta.2/hivedesk-android.apk' } }) };
      if (url.endsWith('.sig')) return { status: 200, bytes: enc(btoa('x'.repeat(64))) };
      return { status: 404, bytes: new Uint8Array() };
    };
    const r = await checkForUpdate('1.5.0-beta.1', get);
    // Node has Ed25519 in WebCrypto: the forged signature does not verify.
    expect(r.offer).toBe(null);
    expect(r.reason).toBe('bad_signature');
  });

  it('offline on the beta channel says so', async () => {
    expect((await checkForUpdate('1.5.0-beta.1', async () => ({ status: 0 }))).reason).toBe('offline');
  });
});

describe('a failed check says why', () => {
  it('the network error or the HTTP status is kept for the screen', async () => {
    const down = async () => ({ status: 0, bytes: new Uint8Array(), error: 'cannot find api.github.com (no internet)' });
    const r = await checkForUpdate('1.5.0', down);
    expect(r).toMatchObject({ offer: null, reason: 'offline', detail: 'cannot find api.github.com (no internet)' });
    const limited = async () => ({ status: 403, bytes: new Uint8Array() });
    expect((await checkForUpdate('1.5.0-beta.1', limited)).detail).toBe('HTTP 403 from api.github.com');
    const throws = async () => { throw new Error('boom'); };
    expect((await checkForUpdate('1.5.0-beta.1', throws)).detail).toBe('boom');
  });
});
