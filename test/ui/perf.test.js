// Animation tiers picked from the device and the measured frame rate, and the live downgrade.
import { describe, it, expect } from 'vitest';
import { classifyRenderer, deviceTier, fpsTier, pickTier, nextLiveTier, fpsFromFrames, normalizeOverride, cappedTier } from '../../ui/js/perf.js';

describe('renderer classes', () => {
  it('spots software, weak and normal GPUs', () => {
    expect(classifyRenderer('Google SwiftShader')).toBe('software');
    expect(classifyRenderer('llvmpipe (LLVM 15.0.7, 256 bits)')).toBe('software');
    expect(classifyRenderer('Microsoft Basic Render Driver')).toBe('software');
    expect(classifyRenderer('ANGLE (Intel, Intel(R) HD Graphics 520 Direct3D11 vs_5_0 ps_5_0)')).toBe('weak');
    expect(classifyRenderer('Mali-G52')).toBe('weak');
    expect(classifyRenderer('Adreno (TM) 506')).toBe('weak');
    expect(classifyRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)')).toBe('normal');
    expect(classifyRenderer('Apple M2')).toBe('normal');
    expect(classifyRenderer('Adreno (TM) 740')).toBe('normal');
    expect(classifyRenderer('')).toBe('unknown');
  });
});

describe('device tier', () => {
  it('is full on a capable machine', () => {
    expect(deviceTier({ cores: 8, memoryGB: 16, renderer: 'Apple M2' })).toEqual({ tier: 'full', reasons: [] });
  });

  it('honors reduced motion with minimal', () => {
    const d = deviceTier({ reducedMotion: true, cores: 16, memoryGB: 32 });
    expect(d.tier).toBe('minimal');
    expect(d.reasons).toContain('reduced-motion');
  });

  it('goes light for battery saver, save data, a weak GPU, four cores or 4 GB', () => {
    expect(deviceTier({ batterySaver: true, cores: 8 }).tier).toBe('light');
    expect(deviceTier({ saveData: true }).tier).toBe('light');
    expect(deviceTier({ renderer: 'Intel(R) UHD Graphics 620', cores: 8 }).tier).toBe('light');
    expect(deviceTier({ cores: 4 }).tier).toBe('light');
    expect(deviceTier({ memoryGB: 4, cores: 8 }).tier).toBe('light');
  });

  it('goes minimal for a software renderer, two cores or 2 GB', () => {
    expect(deviceTier({ renderer: 'SwiftShader', cores: 8 }).tier).toBe('minimal');
    expect(deviceTier({ cores: 2 }).tier).toBe('minimal');
    expect(deviceTier({ memoryGB: 2, cores: 8 }).tier).toBe('minimal');
  });

  it('keeps the lowest cap and lists every reason', () => {
    const d = deviceTier({ batterySaver: true, cores: 2 });
    expect(d.tier).toBe('minimal');
    expect(d.reasons).toEqual(['battery-saver', 'few-cores']);
  });

  it('ignores missing signals', () => {
    expect(deviceTier({ cores: undefined, memoryGB: 0, renderer: '' }).tier).toBe('full');
  });
});

describe('frame rate and final tier', () => {
  it('maps fps to a tier', () => {
    expect(fpsTier(60)).toBe('full');
    expect(fpsTier(50)).toBe('full');
    expect(fpsTier(42)).toBe('light');
    expect(fpsTier(18)).toBe('minimal');
    expect(fpsTier(0)).toBe('full');
  });

  it('takes the lower of device and frames, and a user override wins', () => {
    expect(pickTier({ device: { tier: 'full' }, fps: 35 })).toBe('light');
    expect(pickTier({ device: { tier: 'light' }, fps: 60 })).toBe('light');
    expect(pickTier({ device: { tier: 'full' }, fps: 20 })).toBe('minimal');
    expect(pickTier({ override: 'full', device: { tier: 'minimal' }, fps: 10 })).toBe('full');
    expect(pickTier({ override: 'minimal', device: { tier: 'full' }, fps: 60 })).toBe('minimal');
    expect(pickTier({ override: 'auto', device: { tier: 'full' } })).toBe('full');
  });

  it('reads the older "reduce" setting as minimal and unknown values as auto', () => {
    expect(normalizeOverride('reduce')).toBe('minimal');
    expect(normalizeOverride('light')).toBe('light');
    expect(normalizeOverride('turbo')).toBe('auto');
    expect(normalizeOverride(null)).toBe('auto');
  });

  it('averages frame timestamps and skips long gaps', () => {
    const at60 = Array.from({ length: 61 }, (_, i) => i * (1000 / 60));
    expect(fpsFromFrames(at60)).toBeCloseTo(60, 0);
    const withGap = [0, 33.3, 66.6, 2000, 2033.3, 2066.6];
    expect(fpsFromFrames(withGap)).toBeCloseTo(30, 0);
    expect(fpsFromFrames([5])).toBe(0);
  });
});

describe('live downgrade', () => {
  it('drops one tier after two low samples in a row', () => {
    let s = { tier: 'full', strikes: 0 };
    s = nextLiveTier(s, 38);
    expect(s).toEqual({ tier: 'full', strikes: 1, dropped: false });
    s = nextLiveTier(s, 36);
    expect(s).toEqual({ tier: 'light', strikes: 0, dropped: true });
  });

  it('forgives a single dip', () => {
    let s = { tier: 'full', strikes: 0 };
    s = nextLiveTier(s, 20);
    s = nextLiveTier(s, 60);
    expect(s).toEqual({ tier: 'full', strikes: 0, dropped: false });
  });

  it('drops one step at a time and stops at minimal', () => {
    let s = { tier: 'light', strikes: 0 };
    s = nextLiveTier(nextLiveTier(s, 12), 12);
    expect(s.tier).toBe('minimal');
    expect(nextLiveTier(s, 5)).toEqual({ tier: 'minimal', strikes: 0, dropped: false });
  });

  it('never climbs back up by itself and ignores empty samples', () => {
    expect(nextLiveTier({ tier: 'light', strikes: 0 }, 60).tier).toBe('light');
    expect(nextLiveTier({ tier: 'full', strikes: 1 }, 0)).toEqual({ tier: 'full', strikes: 0, dropped: false });
  });
});

describe('a cap from the theme', () => {
  it('lowers an automatic tier but never one picked by hand', () => {
    expect(cappedTier('full', 'minimal', 'auto')).toBe('minimal');
    expect(cappedTier('light', 'minimal')).toBe('minimal');
    expect(cappedTier('minimal', 'light')).toBe('minimal');
    expect(cappedTier('full', null)).toBe('full');
    expect(cappedTier('full', 'minimal', 'full')).toBe('full');
    expect(cappedTier('full', 'bogus')).toBe('full');
  });
});

describe('the live monitor loop (watchFrames)', () => {
  it('restarts from a tier and drops one step after two slow samples, leaving a pinned tier alone', async () => {
    const perf = await import('../../ui/js/perf.js');
    const root = { dataset: {} };
    let now = 0;
    const slowFrame = 50; // 20 fps
    const realPerformance = globalThis.performance;
    globalThis.document = { documentElement: root, hidden: false };
    globalThis.performance = { now: () => now };
    globalThis.requestAnimationFrame = (fn) => { now += slowFrame; queueMicrotask(() => fn(now)); return 1; };
    try {
      const stop = perf.watchFrames({ sampleMs: 300, everyMs: 5, from: 'full' });
      expect(root.dataset.motion).toBe('full');
      const until = Date.now() + 3000;
      while (root.dataset.motion === 'full' && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
      stop();
      expect(root.dataset.motion).toBe('light');
      expect(perf.info().fps).toBe(20);
      perf.setOverride('full');
      perf.watchFrames({ sampleMs: 300, everyMs: 5, from: 'minimal' })();
      expect(root.dataset.motion).toBe('full');
      perf.setOverride('auto');
    } finally {
      globalThis.performance = realPerformance;
      delete globalThis.document;
      delete globalThis.requestAnimationFrame;
    }
  });
});
