// Songs by name in the music studio.
//   Public domain works: the real notes from free public domain editions. An offline pack ships with the app
//   (src/music/pd: MIDI files of the Mutopia Project marked Public Domain); more can be searched and fetched from
//   mutopiaproject.org on request.
//   Modern songs (still under copyright): never their melody, lyrics or recording. The song is only a style
//   reference (tempo, key, mood, era, structure, instruments) for a new original piece, and the studio offers
//   three ways forward: import your own file of the song, hum or play the melody, or make an original in its mood.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMidi } from './midi.js';
import { MOOD_NAMES, STYLE_NAMES } from './compose.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PD_DIR = path.join(HERE, 'pd');
export const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}#]+/gu, ' ').trim();

let pack = null;
/** The offline public domain pack: [{ id, title, composer, file, source, license, aliases }]. */
export function pdPack() {
  if (!pack) { try { pack = JSON.parse(fs.readFileSync(path.join(PD_DIR, 'index.json'), 'utf8')).items; } catch { pack = []; } }
  return pack;
}

/** The pack piece named in a text, or null. */
export function findPiece(text) {
  const t = ` ${fold(text)} `;
  let best = null;
  for (const it of pdPack()) {
    for (const a of [it.title, ...(it.aliases || [])]) {
      const f = fold(a);
      if (f.length >= 3 && t.includes(` ${f} `) && (!best || f.length > best.len)) best = { item: it, len: f.length };
      else if (f.length >= 2 && /[^\x20-\x7e]/.test(f) && t.includes(f) && (!best || f.length > best.len)) best = { item: it, len: f.length };
    }
  }
  return best?.item || null;
}

/** A pack piece read as MIDI (tracks of notes in seconds). */
export function loadPiece(id) {
  const it = pdPack().find((x) => x.id === id);
  if (!it) return null;
  const midi = readMidi(fs.readFileSync(path.join(PD_DIR, it.file)));
  return { ...it, midi };
}

// words that put a song name after them, in the ten languages
const CUES = [
  /(?:in the style of|in the mood of|like|similar to|inspired\s+by|a remake of|a cover of|a version of|remake|cover|version of)\s+(.+)/i,
  /(?:no estilo de|no clima de|estilo|parecid[ao] com|inspirad[ao] em|tipo|vers[aã]o de|remake de|cover de|igual a)\s+(.+)/i,
  /(?:al estilo de|en el estilo de|en el clima de|como|parecid[ao] a|inspirad[ao] en|versi[oó]n de)\s+(.+)/i,
  /(?:dans le style de|fa[cç]on|comme|inspir[ée]e? de|version de|reprise de)\s+(.+)/i,
  /(?:im stil von|wie|ähnlich wie|inspiriert von|version von)\s+(.+)/i,
  /(?:nello stile di|come|simile a|ispirat[ao] a|versione di)\s+(.+)/i,
  /(.+?)(?:風の|みたいな|のような|っぽい)/, /(.+?)(?:\s*같은|\s*스타일|\s*느낌)/, /(?:像|类似|风格的?)\s*(.+)/, /(?:в стиле|как|похож(?:ую|ая|ее) на|в духе)\s+(.+)/i,
];
const KNOWN_ARTISTS = /\b(beatles|queen|metallica|nirvana|ac ?dc|iron maiden|black sabbath|led zeppelin|pink floyd|rolling stones|michael jackson|madonna|adele|taylor swift|ed sheeran|coldplay|radiohead|u2|bon jovi|guns n roses|linkin park|eminem|drake|beyonce|rihanna|bruno mars|billie eilish|the weeknd|daft punk|abba|elvis|bob marley|oasis|red hot chili peppers|foo fighters|slipknot|megadeth|slayer|pantera|tom jobim|caetano|gilberto gil|anitta|marilia mendonca|legiao urbana|tim maia|roberto carlos|shakira|bad bunny|stromae|rammstein|bts|blackpink)\b/i;

/**
 * What a prompt names: a public domain piece of the pack, a modern song (style reference only), or nothing.
 * @returns {{ kind: 'pd', piece, rest } | { kind: 'named', name, artist? } | { kind: 'none' }}
 */
export function classifySongPrompt(text) {
  const raw = String(text || '').trim();
  const piece = findPiece(raw);
  if (piece) return { kind: 'pd', piece, rest: raw };
  const quoted = /["“”«»']([^"“”«»']{2,80})["“”«»']/.exec(raw)?.[1];
  const artist = KNOWN_ARTISTS.exec(raw)?.[1] || null;
  if (quoted) return { kind: 'named', name: quoted.trim(), artist };
  for (const re of CUES) {
    const m = re.exec(raw);
    if (!m) continue;
    const name = m[1].replace(/[.!?]+$/, '').trim();
    // a name has a capital letter, a known artist or a non latin script; plain words ("like rain") are not a song
    if (name.length >= 2 && name.length <= 80 && (/\p{Lu}/u.test(name) || KNOWN_ARTISTS.test(name) || /[^\x00-\x7fÀ-ɏ]/.test(name))) return { kind: 'named', name, artist };
  }
  if (artist) return { kind: 'named', name: raw.slice(0, 80), artist };
  return { kind: 'none' };
}

// style hints by genre words (the rules fallback when the chat model is not there)
const GENRE = [
  [/ballad|balada|bohemian|in my life|yesterday|let it be|hallelujah|imagine/i, { style: 'piano', mood: 'romantic', bpm: 76, minor: false, era: 'ballad' }],
  [/metal|metallica|megadeth|slayer|pantera|iron maiden|slipknot|black sabbath|thrash|djent/i, { style: 'rock', mood: 'dark', bpm: 150, minor: true, era: 'metal', drums: 'rock' }],
  [/rock|queen|beatles|ac ?dc|led zeppelin|nirvana|foo fighters|rolling stones|guns n roses|oasis|u2|bon jovi|punk|grunge/i, { style: 'rock', mood: 'energetic', bpm: 124, minor: false, era: 'rock', drums: 'rock' }],
  [/trap|drill|hip ?hop|rap|eminem|drake/i, { style: 'electronic', mood: 'dark', bpm: 140, minor: true, era: 'trap', drums: 'trap' }],
  [/house|techno|edm|daft punk|disco|dance|eletr|electr/i, { style: 'electronic', mood: 'energetic', bpm: 124, minor: true, era: 'dance', drums: 'house' }],
  [/lofi|lo-fi|chill|jazz|bossa|jobim/i, { style: 'lofi', mood: 'calm', bpm: 84, minor: false, era: 'lofi', drums: 'lofi' }],
  [/reggae|bob marley/i, { style: 'acoustic', mood: 'happy', bpm: 76, minor: false, era: 'reggae' }],
  [/pop|taylor swift|ed sheeran|bruno mars|madonna|michael jackson|abba|bts|blackpink|anitta|shakira/i, { style: 'electronic', mood: 'happy', bpm: 112, minor: false, era: 'pop', drums: 'house' }],
  [/sad|triste|melanc|adele|billie eilish|radiohead|coldplay/i, { style: 'piano', mood: 'sad', bpm: 72, minor: true, era: 'ballad' }],
  [/orchestr|epic|film|cinema|trilha|soundtrack|hans zimmer|john williams/i, { style: 'orchestral', mood: 'epic', bpm: 90, minor: true, era: 'score' }],
  [/acoustic|acustic|folk|country|sertanej/i, { style: 'acoustic', mood: 'happy', bpm: 100, minor: false, era: 'folk' }],
];

/** Style reference from the name by rules: tempo, mood, style, mode. */
export function styleByRules(name) {
  for (const [re, s] of GENRE) if (re.test(name)) return { ...s, source: 'rules' };
  return { style: 'piano', mood: 'calm', bpm: 96, minor: false, era: 'pop', source: 'rules' };
}

const STYLE_SYSTEM = `You describe the musical style of a song so a composer can write a NEW, ORIGINAL piece in its spirit.
Never write its melody, chords in order, lyrics or any line of it. Answer JSON only:
{"title": string, "artist": string, "publicDomain": boolean, "bpm": number, "minor": boolean, "mood": one of ${JSON.stringify(MOOD_NAMES)}, "style": one of ${JSON.stringify(STYLE_NAMES)}, "era": short words, "structure": short words, "instruments": short words}`;

/**
 * Style reference for a named song: the chat model's knowledge when it is there (tempo, mood, era, instruments;
 * never notes or lyrics), else the rules. @returns {{ bpm, minor, mood, style, era, structure?, instruments?, source }}
 */
export async function styleOf(name, { turn = null, signal } = {}) {
  const rules = styleByRules(name);
  if (!turn) return rules;
  try {
    const r = await turn({ messages: [{ role: 'system', content: STYLE_SYSTEM }, { role: 'user', content: `Song: ${String(name).slice(0, 200)}` }], options: { temperature: 0.2, maxTokens: 300, json: true }, signal });
    const t = String(r?.text || '');
    const j = r?.json || (() => { const a = t.indexOf('{'), b = t.lastIndexOf('}'); try { return a >= 0 && b > a ? JSON.parse(t.slice(a, b + 1)) : null; } catch { return null; } })();
    if (!j) return rules;
    const bpm = Number(j.bpm);
    return {
      bpm: bpm >= 40 && bpm <= 240 ? Math.round(bpm) : rules.bpm, minor: typeof j.minor === 'boolean' ? j.minor : rules.minor,
      mood: MOOD_NAMES.includes(j.mood) ? j.mood : rules.mood, style: STYLE_NAMES.includes(j.style) ? j.style : rules.style,
      era: String(j.era || rules.era).slice(0, 60), structure: String(j.structure || '').slice(0, 80), instruments: String(j.instruments || '').slice(0, 80),
      title: String(j.title || '').slice(0, 80), artist: String(j.artist || '').slice(0, 80), publicDomain: j.publicDomain === true, source: 'model',
    };
  } catch { return rules; }
}

/** Mutopia search results page to items with a MIDI file. */
export function parseMutopia(html) {
  const out = [];
  for (const b of String(html || '').split('result-table').slice(1)) {
    const tds = [...b.matchAll(/<td>([\s\S]*?)<\/td>/g)].map((m) => m[1].replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim());
    const mid = /href="(https:\/\/www\.mutopiaproject\.org\/ftp\/[^"]+\.mid)"/.exec(b)?.[1];
    if (!mid || !tds[0]) continue;
    out.push({ title: tds[0].slice(0, 120), composer: (tds.find((x) => /^by /.test(x)) || '').replace(/^by /, '').slice(0, 80) || 'Traditional', license: (tds.find((x) => /Public Domain|Creative Commons/.test(x)) || 'unknown').slice(0, 80), url: mid });
  }
  return out.slice(0, 30);
}
export const MUTOPIA_SEARCH = (q) => `https://www.mutopiaproject.org/cgibin/make-table.cgi?searchingfor=${encodeURIComponent(String(q).slice(0, 80))}`;
export const isMutopiaMidi = (u) => /^https:\/\/www\.mutopiaproject\.org\/ftp\/[\w./-]+\.mid$/.test(String(u || ''));
