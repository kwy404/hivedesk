// Standard MIDI files (SMF format 1) in and out, and guitar tablature from notes. Pure functions, no node: imports.
// Notes are { t, dur, midi, vel } in seconds (vel 0..1); drum hits { t, kind, vel } map to General MIDI drums on
// channel 10.

export const GM_DRUMS = { kick: 36, snare: 38, hat: 42, open: 46, crash: 49, ride: 51, tom: 45, clap: 39 };
const DRUM_OF = Object.fromEntries(Object.entries(GM_DRUMS).map(([k, v]) => [v, k]));
Object.assign(DRUM_OF, { 35: 'kick', 40: 'snare', 44: 'hat', 57: 'crash', 41: 'tom', 43: 'tom', 47: 'tom', 48: 'tom', 50: 'tom', 37: 'snare' });
/** General MIDI programs for the studio's instruments. */
export const GM_PROGRAM = { piano: 0, epiano: 4, bell: 14, pluck: 25, guitar: 25, drive: 30, bass: 33, sawbass: 38, subpad: 89, strings: 48, brass: 61, woodwinds: 73, pad: 89, lead: 80, saw: 81, organ: 19 };

const vlq = (n) => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n) => [(n >>> 8) & 255, n & 255];
const text = (s) => Array.from(new TextEncoder().encode(String(s).slice(0, 120)));

/**
 * @param {{ bpm: number, tracks: Array<{ name: string, notes?: object[], hits?: object[], program?: number, drums?: boolean }>, ppq?: number }} song
 * @returns {Uint8Array}
 */
export function writeMidi({ bpm = 120, tracks = [], ppq = 480, key = null }) {
  const sec = (t) => Math.max(0, Math.round(t * bpm / 60 * ppq));
  const chunks = [];
  // tempo track
  const tempo = Math.round(60000000 / bpm);
  const t0 = [0, 0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255, 0, 0xff, 0x58, 4, 4, 2, 24, 8];
  if (key) t0.push(0, 0xff, 0x59, 2, (key.sharps ?? 0) & 255, key.minor ? 1 : 0);
  t0.push(0, 0xff, 0x2f, 0);
  chunks.push(t0);
  let ch = 0;
  for (const tr of tracks) {
    const drums = !!tr.drums || !!tr.hits;
    const channel = drums ? 9 : (ch === 9 ? ++ch : ch) % 16;
    if (!drums) ch++;
    const ev = [];
    const list = drums ? (tr.hits || tr.notes || []).map((h) => ({ t: h.t, dur: h.dur || 0.1, midi: h.midi ?? GM_DRUMS[h.kind] ?? 38, vel: h.vel ?? 0.8 })) : (tr.notes || []);
    for (const n of list) {
      const v = Math.max(1, Math.min(127, Math.round((n.vel ?? 0.8) * 127)));
      const m = Math.max(0, Math.min(127, Math.round(n.midi)));
      ev.push({ at: sec(n.t), on: true, m, v });
      ev.push({ at: Math.max(sec(n.t) + 1, sec(n.t + Math.max(0.02, n.dur))), on: false, m, v: 0 });
    }
    ev.sort((a, b) => a.at - b.at || (a.on === b.on ? 0 : a.on ? 1 : -1));
    const bytes = [0, 0xff, 0x03, ...vlq(text(tr.name || '').length), ...text(tr.name || '')];
    if (!drums) bytes.push(0, 0xc0 | channel, Math.max(0, Math.min(127, tr.program ?? 0)));
    let last = 0;
    for (const e of ev) { bytes.push(...vlq(e.at - last), (e.on ? 0x90 : 0x80) | channel, e.m, e.v); last = e.at; }
    bytes.push(0, 0xff, 0x2f, 0);
    chunks.push(bytes);
  }
  const out = [0x4d, 0x54, 0x68, 0x64, ...u32(6), ...u16(1), ...u16(chunks.length), ...u16(ppq)];
  for (const c of chunks) out.push(0x4d, 0x54, 0x72, 0x6b, ...u32(c.length), ...c);
  return Uint8Array.from(out);
}

/**
 * Reads a MIDI file. @returns {{ bpm, ppq, tracks: Array<{ name, program, drums, notes: [{ t, dur, midi, vel, beat, beats }] , hits? }>, tempos }}
 */
export function readMidi(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const str = (o, n) => String.fromCharCode(...b.subarray(o, o + n));
  if (b.length < 14 || str(0, 4) !== 'MThd') throw Object.assign(new Error('not a MIDI file'), { code: 'bad_request' });
  const r32 = (o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
  const r16 = (o) => (b[o] << 8) + b[o + 1];
  const ntr = r16(10), division = r16(12);
  if (division & 0x8000) throw Object.assign(new Error('time code MIDI files are not supported'), { code: 'bad_request' });
  const ppq = division || 480;
  let p = 8 + r32(4);
  const raw = [];
  const tempos = [];
  for (let t = 0; t < ntr && p + 8 <= b.length; t++) {
    if (str(p, 4) !== 'MTrk') break;
    const end = Math.min(b.length, p + 8 + r32(p + 4));
    let q = p + 8, tick = 0, status = 0;
    const tr = { name: '', program: 0, events: [] };
    const readVlq = () => { let v = 0, c; do { c = b[q++]; v = (v << 7) | (c & 0x7f); } while (c & 0x80 && q < end); return v; };
    while (q < end) {
      tick += readVlq();
      let st = b[q];
      if (st & 0x80) { q++; status = st; } else st = status;
      if (st === 0xff) {
        const type = b[q++]; const len = readVlq();
        if (type === 0x51 && len === 3) tempos.push({ tick, us: (b[q] << 16) + (b[q + 1] << 8) + b[q + 2] });
        if (type === 0x03 && !tr.name) tr.name = new TextDecoder().decode(b.subarray(q, q + len));
        q += len;
        if (type === 0x2f) break;
      } else if (st === 0xf0 || st === 0xf7) { q += readVlq(); } else {
        const kind = st & 0xf0, chn = st & 15;
        const d1 = b[q++]; const d2 = kind === 0xc0 || kind === 0xd0 ? 0 : b[q++];
        if (kind === 0xc0) tr.program = d1;
        if (kind === 0x90 || kind === 0x80) tr.events.push({ tick, on: kind === 0x90 && d2 > 0, m: d1, v: d2, ch: chn });
      }
    }
    raw.push(tr);
    p = end;
  }
  tempos.sort((x, y) => x.tick - y.tick);
  if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, us: 500000 });
  const toSec = (tick) => {
    let s = 0;
    for (let i = 0; i < tempos.length; i++) {
      const a = tempos[i], nb = tempos[i + 1];
      if (nb && nb.tick < tick) s += (nb.tick - a.tick) / ppq * a.us / 1e6;
      else { s += (tick - a.tick) / ppq * a.us / 1e6; break; }
    }
    return s;
  };
  const tracks = [];
  for (const tr of raw) {
    // split by channel: channel 10 is drums
    const chans = [...new Set(tr.events.map((e) => e.ch))];
    for (const chn of chans) {
      const open = new Map();
      const notes = [];
      for (const e of tr.events.filter((x) => x.ch === chn)) {
        if (e.on) { if (!open.has(e.m)) open.set(e.m, e); continue; }
        const s = open.get(e.m);
        if (!s) continue;
        open.delete(e.m);
        const t = toSec(s.tick);
        notes.push({ t: rd(t), dur: rd(Math.max(0.02, toSec(e.tick) - t)), midi: e.m, vel: rd(s.v / 127), beat: rd(s.tick / ppq), beats: rd((e.tick - s.tick) / ppq) });
      }
      if (!notes.length) continue;
      notes.sort((x, y) => x.t - y.t);
      const drums = chn === 9;
      tracks.push({ name: tr.name || (drums ? 'drums' : `track ${tracks.length + 1}`), program: tr.program, drums, notes, ...(drums ? { hits: notes.map((n) => ({ t: n.t, kind: DRUM_OF[n.midi] || 'snare', vel: n.vel })) } : {}) });
    }
  }
  return { bpm: Math.round(60e6 / tempos[0].us * 100) / 100, ppq, tracks, tempos: tempos.map((x) => ({ t: rd(toSec(x.tick)), bpm: Math.round(60e6 / x.us * 100) / 100 })) };
}
const rd = (x) => Math.round(x * 1000) / 1000;

export const TUNING = [64, 59, 55, 50, 45, 40]; // high E to low E (first line of the tab is the high string)
const STRING_NAMES = ['e', 'B', 'G', 'D', 'A', 'E'];

/**
 * Guitar tablature (standard tuning) of monophonic notes: the string for each note is chosen to stay near the
 * hand's position. Notes out of the guitar's range are moved by octaves.
 * @returns {{ text: string, positions: Array<{ t, string, fret, midi }> }}
 */
export function tabFromNotes(notes, { bpm = 120, perLine = 16, maxFret = 19 } = {}) {
  const sixteenth = 60 / bpm / 4;
  const pos = [];
  let hand = 0; // start in open position
  for (const n of notes) {
    let m = Math.round(n.midi);
    while (m < 40) m += 12;
    while (m > TUNING[0] + maxFret) m -= 12;
    let best = null;
    TUNING.forEach((open, s) => {
      const fret = m - open;
      if (fret < 0 || fret > maxFret) return;
      const cost = Math.abs(fret - hand) + (fret === 0 ? -0.5 : 0) + fret * 0.05;
      if (!best || cost < best.cost) best = { string: s, fret, cost };
    });
    if (!best) continue;
    if (best.fret > 0) hand = best.fret;
    pos.push({ t: n.t, string: best.string, fret: best.fret, midi: m, step: Math.round(n.t / sixteenth) });
  }
  if (!pos.length) return { text: '', positions: [] };
  const steps = pos[pos.length - 1].step + 1;
  const lines = [];
  for (let a = 0; a < steps; a += perLine) {
    const cols = Array.from({ length: Math.min(perLine, steps - a) }, () => Array(6).fill('-'));
    for (const p of pos) if (p.step >= a && p.step < a + perLine) cols[p.step - a][p.string] = String(p.fret);
    const w = cols.map((c) => Math.max(...c.map((x) => x.length)));
    lines.push(STRING_NAMES.map((nm, s) => `${nm}|${cols.map((c, i) => c[s].padEnd(w[i], '-') + '-').join('')}|`).join('\n'));
  }
  return { text: lines.join('\n\n'), positions: pos.map(({ step, ...x }) => x) };
}
