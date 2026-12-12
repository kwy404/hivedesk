// A small model sometimes answers a Chirp moment with the instructions it was given ("Rules that always apply: ...")
// and that showed up as a post in the feed. speak() replaces such a line with a social template line.
import { describe, it, expect } from 'vitest';
import { echoesRules } from '../../../src/chirp/social/util.js';

describe('chirp social: instruction echoes', () => {
  it('flags a line that repeats the rules or the tone and mode lines', () => {
    expect(echoesRules('Rules that always apply: everyone in this world is a grown adult, 21 or older, and fictional')).toBe(true);
    expect(echoesRules('Tone setting: normal. Be honest; sarcasm is fine.')).toBe(true);
    expect(echoesRules('KEEP IT CLEAN: flirting is fine, nothing explicit.')).toBe(true);
    expect(echoesRules('The user ("me") is the only real human in this network and you know it.')).toBe(true);
  });
  it('lets a normal line through', () => {
    expect(echoesRules('Paid for a coffee with my phone. The machine said "approved".')).toBe(false);
    expect(echoesRules('Bom dia! Hoje o tempo esta bonito.')).toBe(false);
    expect(echoesRules('')).toBe(false);
    expect(echoesRules(null)).toBe(false);
  });
});
