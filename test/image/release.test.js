// The pinned stable-diffusion.cpp build: asset choice per platform, the zip unpacking, and the install
// that refuses a file whose SHA-256 does not match.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { describe, it, expect, afterAll } from 'vitest';
import { SD_RELEASE, sdPlatformKey, installSd, sdInstalled, findSdBinary } from '../../src/image/release.js';
import { pickAssets, WANTED } from '../../src/image/refresh-release.mjs';
import { unzip, safeTarget, listZip } from '../../src/image/unzip.js';
import { freshHome, makeZip, fakeFetch, ROOT } from './helpers.js';

afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

describe('sd release', () => {
  it('pins every platform with digests from the GitHub release', () => {
    expect(SD_RELEASE.tag).toMatch(/^master-\d+-[0-9a-f]+$/);
    for (const key of Object.keys(WANTED)) {
      const files = SD_RELEASE.platforms[key];
      expect(files?.length, key).toBeGreaterThan(0);
      for (const f of files) {
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(f.url).toMatch(/^https:\/\/github\.com\/leejet\/stable-diffusion\.cpp\/releases\/download\//);
      }
    }
    expect(SD_RELEASE.platforms['win-cuda-x64'].map((f) => f.name).join(' ')).toMatch(/cudart/);
  });

  it('picks the build by OS, CPU and GPU, and none where no build exists', () => {
    const k = (os, arch, backend) => sdPlatformKey({ os, arch, gpu: backend ? { backend } : null });
    expect(k('win32', 'x64', 'cuda')).toBe('win-cuda-x64');
    expect(k('win32', 'x64', 'vulkan')).toBe('win-vulkan-x64');
    expect(k('win32', 'x64', null)).toBe('win-cpu-x64');
    expect(k('darwin', 'arm64', 'metal')).toBe('macos-arm64');
    expect(k('linux', 'x64', 'cuda')).toBe('linux-vulkan-x64');
    expect(k('linux', 'x64', 'vulkan')).toBe('linux-vulkan-x64');
    expect(k('linux', 'x64', null)).toBe('linux-x64');
    expect(k('darwin', 'x64', null)).toBeNull();
    expect(k('linux', 'arm64', null)).toBeNull();
    expect(k('win32', 'arm64', null)).toBeNull();
  });

  it('the refresh script only takes a release where every asset has a digest', () => {
    const asset = (name, digest = `sha256:${'a'.repeat(64)}`) => ({ name, size: 10, digest, browser_download_url: `https://x/${name}` });
    const names = ['sd-master-1-bin-win-cuda12-x64.zip', 'cudart-sd-bin-win-cu12-x64.zip', 'sd-master-1-bin-win-vulkan-x64.zip', 'sd-master-1-bin-win-cpu-x64.zip',
      'sd-master-1-bin-Darwin-macOS-26.1-arm64.zip', 'sd-master-1-bin-Linux-Ubuntu-24.04-x86_64-vulkan.zip', 'sd-master-1-bin-Linux-Ubuntu-24.04-x86_64.zip'];
    const ok = pickAssets({ assets: names.map((n) => asset(n)) });
    expect(Object.keys(ok)).toEqual(Object.keys(WANTED));
    expect(ok['linux-x64'][0].name).toBe('sd-master-1-bin-Linux-Ubuntu-24.04-x86_64.zip');
    expect(pickAssets({ assets: names.map((n, i) => asset(n, i === 3 ? null : undefined)) })).toBeNull();
  });

  it('installs with a matching SHA-256 and finds sd-cli', async () => {
    const home = freshHome('rel');
    const zip = makeZip({ 'build/bin/sd-cli': '#!/bin/sh\necho hi\n', 'build/bin/libstable-diffusion.so': 'lib' }, { modes: { 'build/bin/sd-cli': 0o100755 } });
    const url = 'https://example.test/sd.zip';
    const release = { tag: 'master-1-abc', platforms: { 'linux-x64': [{ name: 'sd.zip', url, bytes: zip.length, sha256: sha(zip) }] } };
    await expect(installSd(home, 'linux-x64', { release, fetchImpl: fakeFetch({ [url]: zip }) })).rejects.toMatchObject({ code: 'needs_consent' });
    const r = await installSd(home, 'linux-x64', { consented: true, release, fetchImpl: fakeFetch({ [url]: zip }) });
    expect(path.basename(r.binary)).toBe('sd-cli');
    expect(sdInstalled(home, 'linux-x64', release)).toBe(r.binary);
    if (process.platform !== 'win32') expect(fs.statSync(r.binary).mode & 0o111).toBeTruthy();
  });

  it('refuses a download whose SHA-256 does not match and keeps nothing', async () => {
    const home = freshHome('rel');
    const zip = makeZip({ 'sd-cli': 'x' });
    const url = 'https://example.test/bad.zip';
    const release = { tag: 'master-2-abc', platforms: { 'linux-x64': [{ name: 'bad.zip', url, bytes: zip.length, sha256: 'b'.repeat(64) }] } };
    await expect(installSd(home, 'linux-x64', { consented: true, release, fetchImpl: fakeFetch({ [url]: zip }) })).rejects.toMatchObject({ code: 'checksum' });
    expect(sdInstalled(home, 'linux-x64', release)).toBeNull();
    const dl = path.join(home, 'runtime', 'sd-master-2-abc-linux-x64', 'download');
    expect(fs.existsSync(path.join(dl, 'bad.zip'))).toBe(false);
    expect(fs.existsSync(path.join(dl, 'bad.zip.part'))).toBe(false);
  });

  it('unzips stored and deflated entries and refuses names that leave the folder', async () => {
    const dir = freshHome('zip');
    const zfile = path.join(dir, 'a.zip');
    fs.writeFileSync(zfile, makeZip({ 'a/b.txt': 'hello', 'c.txt': 'stored' }, { store: false }));
    expect(listZip(zfile).map((e) => e.name)).toEqual(['a/b.txt', 'c.txt']);
    await unzip(zfile, path.join(dir, 'out'));
    expect(fs.readFileSync(path.join(dir, 'out', 'a', 'b.txt'), 'utf8')).toBe('hello');
    fs.writeFileSync(zfile, makeZip({ '../evil.txt': 'x' }, { store: true }));
    await expect(unzip(zfile, path.join(dir, 'out2'))).rejects.toMatchObject({ code: 'bad_build' });
    expect(fs.existsSync(path.join(dir, 'evil.txt'))).toBe(false);
    expect(safeTarget(dir, '/etc/passwd')).toBeNull();
    expect(safeTarget(dir, 'C:/x')).toBeNull();
    expect(findSdBinary(path.join(dir, 'out'))).toBeNull();
  });
});
