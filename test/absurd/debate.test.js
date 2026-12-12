// Expert debate: the effort sets experts and rounds, every expert speaks in every round in order, later rounds
// see the others, and the judge's winner is always one of the experts with an explanation and a final answer.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDebates, pickRoles, matchWinner, EFFORTS } from '../../src/absurd/debate.js';
import { itemStore } from '../../src/absurd/common.js';

const homes = [];
afterEach(() => { while (homes.length) fs.rmSync(homes.pop(), { recursive: true, force: true }); });
const store = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-db-')); homes.push(d); return itemStore(d, 'debates', 'db'); };

function fakeAsk(judge = { winner: 'skeptic', why: 'Best reasons.', answer: 'Do it slowly.' }) {
  const calls = [];
  const ask = async ({ system, user, schema }) => {
    calls.push({ system, user });
    if (schema && /Pick \d expert roles/.test(system)) return { text: '', json: { roles: [{ name: 'Economist', view: 'money' }, { name: 'Skeptic', view: 'doubts' }, { name: 'Economist', view: 'dup' }] } };
    if (schema) return { text: JSON.stringify(judge), json: judge };
    const role = /You are the (.+?) in a debate/.exec(system)[1];
    return { text: `${role} says something (${calls.length})` };
  };
  return { ask, calls };
}

describe('expert debate', () => {
  it('maps effort to the size of the debate', () => {
    expect(EFFORTS.fast).toEqual({ experts: 2, rounds: 1 });
    expect(EFFORTS.max).toEqual({ experts: 4, rounds: 3 });
  });

  it('runs visible rounds and a judge picks one of the experts', async () => {
    const { ask, calls } = fakeAsk();
    const s = store();
    const live = [];
    const d = createDebates({ store: s, ask, live: (t, x) => live.push([t, x]) });
    const r = d.make({ question: 'Should cities ban cars downtown?', effort: 'think', lang: 'en' });
    expect(r).toMatchObject({ experts: 3, rounds: 2 });
    await r.promise;
    const item = s.get(r.id);
    expect(item.state).toBe('done');
    expect(item.roles.map((x) => x.name)).toEqual(['Economist', 'Skeptic', 'Scientist']);
    expect(item.turns.map((t) => `${t.round}:${t.role}`)).toEqual(['1:Economist', '1:Skeptic', '1:Scientist', '2:Economist', '2:Skeptic', '2:Scientist']);
    // a round 2 turn sees the other experts' round 1 answers
    const r2 = calls.find((c) => /Your last answer/.test(c.user) && /You are the Economist/.test(c.system));
    expect(r2.user).toContain('Skeptic says something');
    expect(r2.user.split('What the others said')[1]).not.toMatch(/Economist says/);
    expect(item.verdict).toEqual({ winner: 'Skeptic', why: 'Best reasons.', answer: 'Do it slowly.' });
    expect(live.filter((x) => x[0] === 'debate.turn')).toHaveLength(6);
    expect(live.at(-1)[0]).toBe('debate.done');
  });

  it('falls back to the default roles and a mentioned winner when the model answers loosely', async () => {
    expect(pickRoles(null, 2).map((r) => r.name)).toEqual(['Scientist', 'Skeptic']);
    const roles = pickRoles([], 3);
    expect(matchWinner('nobody', 'I think the Practitioner had it right, not the Scientist.', roles)).toBe('Practitioner');
    expect(matchWinner('the practitioner', '', roles)).toBe('Practitioner');
    expect(matchWinner('', '', roles)).toBeNull();
  });

  it('can be stopped and refuses blocked or empty questions', async () => {
    const s = store();
    let release;
    const ask = () => new Promise((res) => { release = () => res({ text: 'x', json: null }); });
    const d = createDebates({ store: s, ask, check: (t) => ({ blocked: t.includes('BAD') }) });
    expect(() => d.make({ question: 'hi' })).toThrow();
    expect(d.make({ question: 'something BAD here' })).toMatchObject({ refused: true });
    const r = d.make({ question: 'A real hard question?', effort: 'fast' });
    expect(d.stop(r.id)).toBe(true);
    release();
    await r.promise;
    expect(s.get(r.id).state).toBe('stopped');
  });
});
