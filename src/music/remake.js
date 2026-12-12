// Remakes in the music studio: words to edits of a project ("troca a bateria por trap", "deixa mais lento e
// triste", "muda o tom pra Dm", "faz versao acustica", "tira a voz"), drum patterns per style, an accompaniment
// for a hummed melody, and the tracks of a song read from analysis or from MIDI. Pure functions, no node: imports;
// what changes recorded audio (tempo and pitch of stems) is done by the engine with src/music/stretch.js.
import { fold as foldText } from './library.js';
import { GM_PROGRAM } from './midi.js';
import { detectKey, keyName } from './analyze.js';

const r4 = (x) => Math.round(x * 10000) / 10000;
const NOTE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const SOLF = { do: 0, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11 };

/** Drum patterns per style (16 steps a bar, trap 32), velocities 0..1, and the kit that plays them. */
export const DRUM_STYLES = {
  trap: { kit: '808', steps: 32, rows: { kick: at(32, [0, 12, 20, 22], 1), clap: at(32, [16], 0.95), hat: hats(32, 2, [26, 27, 28, 29, 30, 31]), open: at(32, [14], 0.5) } },
  rock: { kit: 'studio', steps: 16, rows: { kick: at(16, [0, 8, 10], 1), snare: at(16, [4, 12], 0.95), hat: hats(16, 2), crash: at(16, [0], 0.4) } },
  lofi: { kit: 'lofi', steps: 16, rows: { kick: at(16, [0, 7, 10], 0.9), snare: at(16, [4, 12], 0.8), hat: hats(16, 2) }, swing: 0.16 },
  house: { kit: '808', steps: 16, rows: { kick: at(16, [0, 4, 8, 12], 1), clap: at(16, [4, 12], 0.8), open: at(16, [2, 6, 10, 14], 0.5), hat: hats(16, 1) } },
  acoustic: { kit: 'acoustic', steps: 16, rows: { kick: at(16, [0, 8], 0.7), snare: at(16, [4, 12], 0.45), hat: hats(16, 4) } },
  metal: { kit: 'studio', steps: 16, rows: { kick: hats(16, 1).map(() => 1), snare: at(16, [4, 12], 1), crash: at(16, [0, 8], 0.6) } },
  funk: { kit: 'studio', steps: 16, rows: { kick: at(16, [0, 3, 6, 10], 0.95), snare: at(16, [4, 12, 15], 0.9), hat: hats(16, 1) } },
};
function at(n, steps, v) { const a = Array(n).fill(0); for (const s of steps) a[s] = v; return a; }
function hats(n, every, roll = []) { const a = Array(n).fill(0); for (let i = 0; i < n; i += every) a[i] = i % (every * 2) === 0 ? 0.6 : 0.4; for (const s of roll) a[s] = 0.45; return a; }

/** A drum track for a style covering `bars` bars. */
export function drumTrack(style, bars, name = 'drums') {
  const d = DRUM_STYLES[style] || DRUM_STYLES.rock;
  return { kind: 'notes', name, role: 'drums', kit: d.kit, swing: d.swing || 0, notes: [], pattern: { steps: d.steps, rows: d.rows, from: 0, bars: Math.max(1, Math.ceil(bars)) } };
}

/** Which style words name, in the ten languages. */
const STYLE_WORDS = [
  ['trap', /trap|drill|808/], ['metal', /metal|heavy|double kick|bumbo duplo|doble bombo/], ['rock', /rock|roque|ロック|록|摇滚|рок/], ['lofi', /lo ?fi/],
  ['house', /house|techno|edm|eletronic|electronic|electro|dance|eletr|電子|エレクトロ|일렉|电子|электрон/], ['funk', /funk/],
  ['acoustic', /acust|acoust|akust|unplugged|violao|guitarra acustica|アコースティック|어쿠스틱|原声|акуст/],
];
const styleIn = (f) => STYLE_WORDS.find(([, re]) => re.test(f))?.[0] || null;

/** A key named in the text: "pra Dm", "to D minor", "tom de ré menor", "key of A". @returns {{ root, minor }|null} */
export function keyIn(text) {
  const raw = String(text || '').normalize('NFC');
  const low = raw.toLowerCase();
  const cue = /(tom|tono|tonalidade|tonalidad|tonalit\u00e9|tonalit\u00e0|tonart|key|transpose|transp\u00f5e|\u30ad\u30fc|\ud0a4|\u8c03|\u0442\u043e\u043d\u0430\u043b\u044c\u043d\u043e\u0441\u0442\S*)/.exec(low);
  if (!cue) return null;
  const rest = raw.slice(cue.index + cue[0].length, cue.index + cue[0].length + 40);
  const restLow = foldText(rest);
  const minorW = /^(?:menor|minor|moll|mineur|minore|\u77ed\u8abf|\ub2e8\uc870|\u5c0f\u8c03|\u043c\u0438\u043d\u043e\u0440)/;
  const m = /^[\s:]*(?:(?:de|do|da|pra|para|to|in|en|em|a|nach|di|of|\u043d\u0430|\u0432)\s+|\u3092|\u306f|\ub97c|\uc744|\u4e3a|\u5230|\u6210)?\s*([A-G])([#b\u266f\u266d])?(m(?![a-z])|min\b)?\s*(\S+)?/.exec(rest);
  if (m) {
    let root = NOTE[m[1].toLowerCase()];
    if (m[2] === '#' || m[2] === '\u266f') root += 1;
    if (m[2] === 'b' || m[2] === '\u266d') root -= 1;
    const minor = !!m[3] || minorW.test(foldText(m[4] || ''));
    return { root: ((root % 12) + 12) % 12, minor };
  }
  const sm = /^\s*(?:(?:de|do|da|pra|para|en|em|a|di)\s+)?(do|re|mi|fa|sol|la|si)\s*(#|b|sustenido|bemol|sostenido)?\s*(menor|maior|mayor|minore|maggiore|mineur|majeur)?\b/.exec(restLow);
  if (sm) {
    const root = SOLF[sm[1]] + (/^(#|sustenido|sostenido)$/.test(sm[2] || '') ? 1 : /^(b|bemol)$/.test(sm[2] || '') ? -1 : 0);
    return { root: ((root % 12) + 12) % 12, minor: /menor|minore|mineur/.test(sm[3] || '') };
  }
  return null;
}

/**
 * The remake words to a list of edits.
 * @returns {Array<{ op: 'tempo', factor } | { op: 'bpm', value } | { op: 'key', root, minor } | { op: 'mood', mood } |
 *   { op: 'drums', style } | { op: 'acoustic' } | { op: 'mute', role } | { op: 'only', role } | { op: 'style', style }>}
 */
export function parseRemake(text) {
  const f = ` ${foldText(text)} `;
  const raw = String(text || '');
  const ops = [];
  const bpm = /(\d{2,3})\s*bpm/.exec(f);
  if (bpm) ops.push({ op: 'bpm', value: Math.max(40, Math.min(240, Number(bpm[1]))) });
  else if (/lent|devagar|slow|langsam|piu lento|ゆっくり|遅く|느리게|천천히|慢|медлен/.test(f)) ops.push({ op: 'tempo', factor: /muito|much|mucho|beaucoup|viel|molto|とても|훨씬|很|намного/.test(f) ? 0.75 : 0.85 });
  else if (/rapid|fast|vite|schnell|veloce|速く|빠르게|快一?点|快些|быстр|acelera|mais agitad/.test(f)) ops.push({ op: 'tempo', factor: /muito|much|mucho|beaucoup|viel|molto|とても|훨씬|很|намного/.test(f) ? 1.3 : 1.15 });
  const key = keyIn(raw);
  if (key) ops.push({ op: 'key', ...key });
  if (/triste|sad |traurig|melanc|悲し|슬프|悲伤|伤感|грустн|печал|sombri|dark/.test(f)) ops.push({ op: 'mood', mood: 'sad' });
  else if (/feliz|alegre|happy|joyeu|frohlich|felice|楽し|明る|밝게|신나|欢快|快乐|весел|радост/.test(f)) ops.push({ op: 'mood', mood: 'happy' });
  const drumWord = /bateria|drums?|percuss|batterie|schlagzeug|ドラム|드럼|鼓|ударн|beat/.test(f);
  const style = styleIn(f);
  if (style === 'acoustic') ops.push({ op: 'acoustic' });
  else if (style && drumWord) ops.push({ op: 'drums', style });
  else if (style) ops.push({ op: 'style', style });
  if (/tira a voz|tirar a voz|sem voz|remove (?:the )?vocals?|no vocals|without vocals|instrumental|karaoke|sin voz|quita la voz|sans voix|enleve la voix|ohne gesang|senza voce|togli la voce|ボーカルなし|ボーカルを消|보컬 제거|목소리 빼|去掉人声|伴奏|без вокала|убери голос/.test(f)) ops.push({ op: 'mute', role: 'vocals' });
  if (/so a voz|only (?:the )?vocals?|solo la voz|seulement la voix|nur gesang|solo la voce|ボーカルだけ|보컬만|只要人声|только вокал|acapella|a cappella/.test(f)) ops.push({ op: 'only', role: 'vocals' });
  if (/sem bateria|no drums|without drums|sin bateria|sans batterie|ohne schlagzeug|senza batteria|ドラムなし|드럼 없|去掉鼓|без барабан/.test(f)) ops.push({ op: 'mute', role: 'drums' });
  return ops;
}

const REMAKE_SYSTEM = `You turn a request to change a song into edits. Answer JSON only: {"ops": [...]} where each op is one of
{"op":"tempo","factor":0.5-2} {"op":"bpm","value":40-240} {"op":"key","root":0-11 (C=0),"minor":bool} {"op":"mood","mood":"sad"|"happy"}
{"op":"drums","style":"trap"|"rock"|"lofi"|"house"|"acoustic"|"metal"|"funk"} {"op":"acoustic"} {"op":"style","style":same styles}
{"op":"mute","role":"vocals"|"drums"|"bass"|"other"} {"op":"only","role":"vocals"|"drums"|"bass"|"other"}. Use only what is asked.`;

/** Rules first; the chat model only when the rules find nothing. */
export async function planRemake(text, { turn = null, signal } = {}) {
  const ops = parseRemake(text);
  if (ops.length || !turn) return { ops, source: 'rules' };
  try {
    const r = await turn({ messages: [{ role: 'system', content: REMAKE_SYSTEM }, { role: 'user', content: String(text).slice(0, 600) }], options: { temperature: 0, maxTokens: 300, json: true }, signal });
    const t = String(r?.text || '');
    const j = r?.json || (() => { const a = t.indexOf('{'), b = t.lastIndexOf('}'); try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; } })();
    const ok = (Array.isArray(j?.ops) ? j.ops : []).filter((o) => o && ['tempo', 'bpm', 'key', 'mood', 'drums', 'acoustic', 'style', 'mute', 'only'].includes(o.op)).slice(0, 8);
    return { ops: ok, source: ok.length ? 'model' : 'rules' };
  } catch { return { ops: [], source: 'rules' }; }
}

const SCALE_MAJOR = [0, 2, 4, 5, 7, 9, 11];
/** Notes moved from a major key to its parallel minor (the third, sixth and seventh degrees down), or back. */
export function changeMode(notes, root, toMinor) {
  const minorDeg = new Set([3, 8, 10]);
  return notes.map((n) => {
    const pc = ((n.m - root) % 12 + 12) % 12;
    if (toMinor && [4, 9, 11].includes(pc)) return { ...n, m: n.m - 1 };
    if (!toMinor && minorDeg.has(pc)) return { ...n, m: n.m + 1 };
    return n;
  });
}

/** Instruments per style for the note tracks of each role. */
export const STYLE_INSTRUMENTS = {
  trap: { melody: 'bell', chords: 'pad', bass: 'subpad' }, rock: { melody: 'drive', chords: 'drive', bass: 'sawbass' }, metal: { melody: 'drive', chords: 'drive', bass: 'sawbass' },
  lofi: { melody: 'epiano', chords: 'epiano', bass: 'bass' }, house: { melody: 'lead', chords: 'saw', bass: 'sawbass' }, funk: { melody: 'lead', chords: 'epiano', bass: 'bass' },
  acoustic: { melody: 'pluck', chords: 'pluck', bass: 'bass' }, piano: { melody: 'piano', chords: 'piano', bass: 'bass' }, orchestral: { melody: 'strings', chords: 'strings', bass: 'strings' },
};

const PROGRAM_TO_SYNTH = (prog, drums) => {
  if (drums) return null;
  if (prog < 8) return 'piano'; if (prog < 16) return 'bell'; if (prog < 24) return 'pad'; if (prog < 29) return 'pluck'; if (prog < 32) return 'drive';
  if (prog < 40) return 'bass'; if (prog < 56) return 'strings'; if (prog < 80) return 'lead'; if (prog < 88) return 'lead'; if (prog < 96) return 'pad';
  return 'piano';
};
export { GM_PROGRAM };

/** Note tracks (beats) from a read MIDI file (src/music/midi.js readMidi). Long files keep at most `maxBeats`. */
export function tracksFromMidi(midi, { maxBeats = 4096 } = {}) {
  const out = [];
  for (const tr of midi.tracks.slice(0, 24)) {
    const notes = tr.notes.filter((n) => n.beat < maxBeats).map((n) => ({ b: n.beat, d: Math.max(1 / 16, n.beats), m: n.midi, v: n.vel }));
    if (!notes.length) continue;
    const avg = notes.reduce((s, n) => s + n.m, 0) / notes.length;
    const role = tr.drums ? 'drums' : avg < 52 ? 'bass' : 'melody';
    out.push(tr.drums ? { kind: 'notes', name: tr.name || 'drums', role, kit: 'acoustic', notes } : { kind: 'notes', name: tr.name || role, role, instrument: PROGRAM_TO_SYNTH(tr.program, false), notes });
  }
  return out;
}

/** Seconds notes { t, dur, midi, vel } to beat notes at a tempo. */
export const toBeats = (notes, bpm) => notes.map((n) => ({ b: r4(n.t * bpm / 60), d: r4(Math.max(0.05, n.dur * bpm / 60)), m: n.midi, v: n.vel ?? 0.8 }));

/**
 * An accompaniment for a melody (hummed or played): key from the notes, one triad per bar that fits the bar's
 * notes best, a bass on the chord roots and a drum pattern. Notes in beats.
 * @returns {{ key, chords: Array<{ bar, root, minor, name }>, tracks: object[] }}
 */
export function arrange(melody, { style = 'piano', bars = null } = {}) {
  const hist = new Float32Array(12);
  for (const n of melody) hist[((n.m % 12) + 12) % 12] += n.d;
  const key = detectKey(hist);
  const scale = key.mode === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : SCALE_MAJOR;
  const end = melody.reduce((m, n) => Math.max(m, n.b + n.d), 0);
  const nb = bars || Math.max(1, Math.ceil(end / 4));
  const chords = [];
  for (let bar = 0; bar < nb; bar++) {
    const inBar = melody.filter((n) => n.b < (bar + 1) * 4 && n.b + n.d > bar * 4);
    let best = null;
    for (let deg = 0; deg < 7; deg++) {
      const root = (key.root + scale[deg]) % 12;
      const third = (key.root + scale[(deg + 2) % 7]) % 12, fifth = (key.root + scale[(deg + 4) % 7]) % 12;
      const tones = [root, third, fifth];
      let s = deg === 0 ? 0.3 : deg === 4 || deg === 3 ? 0.15 : 0;
      for (const n of inBar) if (tones.includes(((n.m % 12) + 12) % 12)) s += n.d * (n.b === bar * 4 ? 1.5 : 1);
      if (!best || s > best.s) best = { s, root, minor: ((third - root + 12) % 12) === 3, tones };
    }
    chords.push({ bar, root: best.root, minor: best.minor, name: keyName(best.root, best.minor ? 'minor' : 'major') });
  }
  const ins = STYLE_INSTRUMENTS[style] || STYLE_INSTRUMENTS.piano;
  const chordNotes = [], bassNotes = [];
  for (const c of chords) {
    const base = 48 + c.root;
    for (const iv of [0, c.minor ? 3 : 4, 7]) chordNotes.push({ b: c.bar * 4, d: 4, m: base + iv + (base + iv < 52 ? 12 : 0), v: 0.55 });
    bassNotes.push({ b: c.bar * 4, d: 2, m: 36 + c.root, v: 0.8 }, { b: c.bar * 4 + 2, d: 2, m: 36 + c.root + (c.minor ? 7 : 7), v: 0.65 });
  }
  const tracks = [
    { kind: 'notes', name: 'melody', role: 'melody', instrument: ins.melody, notes: melody },
    { kind: 'notes', name: 'chords', role: 'chords', instrument: ins.chords, notes: chordNotes },
    { kind: 'notes', name: 'bass', role: 'bass', instrument: ins.bass, notes: bassNotes },
  ];
  if (style !== 'piano' && style !== 'orchestral') tracks.push(drumTrack(DRUM_STYLES[style] ? style : 'acoustic', nb));
  return { key, chords, tracks };
}
