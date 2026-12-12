// Moods of the characters: each one has a mood that drifts with their personality (neuroticism swings it more),
// the time of day of their routine and what happens to them (a fight, a breakup, a compliment from the user).
import { trait, clamp } from './util.js';

export const MOODS = ['happy', 'calm', 'bored', 'stressed', 'annoyed', 'sad', 'excited', 'flirty'];

/** The mood a character drifts to on a tick. */
export function driftMood(sheet, current, { hour = 12, weekday = 3, r = Math.random, event = null } = {}) {
  if (event && MOODS.includes(event)) return event;
  const n = trait(sheet, 'n'), e = trait(sheet, 'e'), a = trait(sheet, 'a');
  const swing = 0.08 + n * 0.25;
  if (current && r() > swing) return current;
  const w = {
    happy: 1 + a + e * 0.5, calm: 1 + (1 - n), bored: 0.6 + (1 - e) * 0.6, stressed: 0.4 + n + (weekday === 1 ? 0.8 : 0) + (hour >= 9 && hour <= 18 ? 0.3 : 0),
    annoyed: 0.3 + n * 0.8 + (1 - a), sad: 0.2 + n * 0.6, excited: 0.4 + e + (weekday === 5 || weekday === 6 ? 0.6 : 0), flirty: 0.2 + e * 0.4 + (hour >= 20 ? 0.4 : 0),
  };
  const total = Object.values(w).reduce((s, x) => s + x, 0);
  let x = r() * total;
  for (const [m, v] of Object.entries(w)) { x -= v; if (x <= 0) return m; }
  return 'calm';
}

/** Mood after a message from the user lands (see landing() in util.js). */
export function moodAfter(current, land) {
  if (land.insult) return 'annoyed';
  if (land.flirt) return 'flirty';
  if (land.praise) return 'happy';
  return current || 'calm';
}

/** Meter changes for the character from how the user's message landed, scaled by personality. */
export function meterDelta(sheet, land, { tone = 'normal' } = {}) {
  const a = trait(sheet, 'a'), n = trait(sheet, 'n');
  const thin = 0.6 + n * 0.8; // thin skinned characters take insults harder
  return {
    affection: clamp(land.praise * 4 - land.insult * 8 * thin + land.flirt * 2, -30, 30),
    trust: clamp(land.praise * 1 - land.insult * 4, -30, 30),
    attraction: clamp(land.flirt * (2 + trait(sheet, 'o') * 3) - land.insult * 3, -30, 30),
    respect: clamp(land.praise * 2 - land.insult * 3, -30, 30),
    irritation: clamp(land.insult * (10 + (1 - a) * 10) * (tone === 'gentle' ? 0.6 : 1) - land.praise * 3, -30, 40),
  };
}
