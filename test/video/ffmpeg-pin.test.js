// The Linux ffmpeg builds of ffmpeg-static b6.1.1 have no drawtext filter, so studio titles and captions rendered
// without a font ("text_unavailable"). Linux is pinned to b6.0 (which has it): the release file, the refresh script
// and the install folder (a per platform tag, so a b6.1.1 install is not taken for the pinned build) follow it.
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { FFMPEG_RELEASE, ffmpegDir, buildTag } from '../../src/video/ffmpeg.js';
import { pickAssets, PINNED, WANTED } from '../../src/video/refresh-ffmpeg.mjs';

const fakeRelease = (tag) => ({
  tag_name: tag,
  assets: Object.values(WANTED).map((w, i) => ({ name: w.asset, browser_download_url: `https://example.com/${tag}/${w.asset}`, size: 1000 + i, digest: `sha256:${String(i).repeat(64).slice(0, 64)}` }))
});

describe('ffmpeg build pins', () => {
  it('the release file uses the pinned Linux builds', () => {
    for (const key of ['linux-x64', 'linux-arm64']) {
      const f = FFMPEG_RELEASE.platforms[key];
      expect(f.tag).toBe(PINNED[key].tag);
      expect(f.url).toBe(PINNED[key].url);
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(f.sha256).toBe(PINNED[key].sha256);
    }
  });
  it('a refresh keeps the pins and takes the other platforms from the release', () => {
    const p = pickAssets(fakeRelease('b9.9'));
    expect(p['linux-x64'].url).toBe(PINNED['linux-x64'].url);
    expect(p['linux-x64'].tag).toBe('b6.0');
    expect(p['win32-x64'].url).toBe('https://example.com/b9.9/ffmpeg-win32-x64.gz');
    expect(p['win32-x64'].tag).toBeUndefined();
  });
  it('installs a pinned build in a folder of its own tag', () => {
    const rel = { tag: 'b6.1.1', platforms: { 'linux-x64': { tag: 'b6.0' }, 'win32-x64': {} } };
    expect(buildTag(rel, 'linux-x64')).toBe('b6.0');
    expect(buildTag(rel, 'win32-x64')).toBe('b6.1.1');
    expect(ffmpegDir('/h', rel, 'linux-x64')).toBe(path.join('/h', 'runtime', 'ffmpeg-b6.0'));
    expect(ffmpegDir('/h', rel, 'win32-x64')).toBe(path.join('/h', 'runtime', 'ffmpeg-b6.1.1'));
  });
});
