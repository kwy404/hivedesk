// @vitest-environment happy-dom
// The loading placeholders of Chirp and Favo: one shape per screen, announced as busy, gone when the data comes.
import { describe, it, expect } from 'vitest';
import { skeleton, withSkeleton } from '../../ui/chirp/skeleton.js';

describe('skeleton placeholders', () => {
  it('builds every shape from neutral .sk blocks and says it is loading', () => {
    for (const shape of ['feed', 'profile', 'rows', 'thread', 'bank', 'statement', 'broker', 'market', 'list']) {
      const el = skeleton(shape);
      expect(el.dataset.skeleton).toBe(shape);
      expect(el.getAttribute('role')).toBe('status');
      expect(el.getAttribute('aria-busy')).toBe('true');
      expect(el.querySelectorAll('.sk').length).toBeGreaterThan(2);
    }
    expect(skeleton('nope').querySelectorAll('.sk').length).toBeGreaterThan(2);
  });
  it('shows while the engine works and leaves when it answers or fails', async () => {
    const host = document.createElement('div');
    let done;
    const p = withSkeleton(host, 'feed', new Promise((r) => { done = r; }));
    expect(host.querySelector('[data-skeleton=feed]')).toBeTruthy();
    done(42);
    expect(await p).toBe(42);
    expect(host.querySelector('[data-skeleton]')).toBeNull();
    await expect(withSkeleton(host, 'rows', Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(host.querySelector('[data-skeleton]')).toBeNull();
  });
});
