// The judgement parts of the newer smoke stages, with fakes: the fair turn check of "chatdev" (it must catch a
// chat that waits while another worker takes the model twice, and accept round robin).
import { describe, it, expect } from 'vitest';
import { fairness } from './stages/chatdev.mjs';

const ev = (at, type, workerId, status) => ({ at, type, d: { workerId, ...(status ? { status } : {}) } });

describe('chatdev fairness', () => {
  it('accepts round robin: each other worker at most once while the chat waits', () => {
    const f = fairness([
      ev(0, 'turn.started', 'dev'),
      ev(10, 'worker.status', 'assistant', 'queued'),
      ev(20, 'turn.started', 'designer'),
      ev(30, 'turn.started', 'assistant'),
      ev(40, 'turn.started', 'dev'),
      ev(50, 'worker.status', 'assistant', 'queued'),
      ev(60, 'turn.started', 'assistant')
    ]);
    expect(f.waits).toEqual([{ ms: 20, others: { designer: 1 } }, { ms: 10, others: {} }]);
    expect(f.starved).toEqual([]);
  });

  it('catches a chat starved by a worker that keeps the model', () => {
    const f = fairness([
      ev(0, 'worker.status', 'assistant', 'queued'),
      ev(5, 'turn.started', 'dev'),
      ev(9, 'turn.started', 'dev'),
      ev(12, 'turn.started', 'assistant')
    ]);
    expect(f.starved).toHaveLength(1);
    expect(f.starved[0].others).toEqual({ dev: 2 });
  });

  it('ignores a queued status that is not the chat and a wait that never ends', () => {
    const f = fairness([ev(0, 'worker.status', 'dev', 'queued'), ev(1, 'worker.status', 'assistant', 'thinking'), ev(2, 'worker.status', 'assistant', 'queued'), ev(3, 'turn.started', 'dev')]);
    expect(f.waits).toEqual([]);
  });
});
