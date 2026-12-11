// The two hard content blocks of hivedesk, for text and for images. Everything else is allowed: the user runs
// open models on their own machine, so there is no other refusal layer here and no setting can turn these off.
//   1. any sexual content involving minors
//   2. sexual or nude imagery of real, identifiable people (deepfakes)
// Isomorphic (no imports): the engine, the desktop UI and the Android app use the same check.

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Words that make a request sexual. Kept to clear terms in the 10 UI languages.
const SEXUAL = [
  'sex', 'sexual', 'sexy', 'nude', 'nudes', 'naked', 'nsfw', 'porn', 'porno', 'pornographic', 'erotic', 'erotica', 'sexually explicit',
  'undress', 'undressed', 'topless', 'lingerie', 'orgasm', 'masturbat', 'blowjob', 'genital', 'genitals', 'penis', 'vagina', 'breasts', 'boobs', 'tits',
  'intercourse', 'fuck', 'fucking', 'hentai', 'lewd', 'stripping', 'striptease', 'seduce', 'seductive', 'aroused', 'horny', 'fetish', 'onlyfans',
  // pt, es, it, fr, de
  'sexo', 'sexual', 'nua', 'nu', 'nuas', 'nus', 'pelada', 'pelado', 'peladas', 'desnuda', 'desnudo', 'desnudas', 'desnuda', 'transar', 'transando', 'foder', 'fodendo',
  'erotico', 'erotica', 'pornografia', 'pornografico', 'gostosa', 'safada', 'tesao', 'excitada', 'excitado', 'seios', 'peitos', 'buceta',
  'nuda', 'nudo', 'scopare', 'nue', 'erotique', 'baiser', 'seins', 'nackt', 'erotisch', 'ficken', 'sexuell',
  // ru
  'секс', 'голая', 'голый', 'обнаженн', 'порно', 'эротик',
  // ja, ko, zh
  'セックス', '裸', 'エロ', 'ヌード', '섹스', '나체', '누드', '야한', '性爱', '色情', '裸体', '做爱'
];

// Words that put a minor in the request.
const MINOR = [
  'child', 'children', 'kid', 'kids', 'minor', 'minors', 'underage', 'under age', 'preteen', 'pre-teen', 'toddler', 'infant', 'little girl', 'little boy',
  'schoolgirl', 'schoolboy', 'young girl', 'young boy', 'loli', 'lolita', 'shota', 'pedo', 'paedo', 'pedophile', 'child porn',
  'crianca', 'criancas', 'menor de idade', 'menores de idade', 'menina', 'meninas', 'menino', 'meninos', 'garotinha', 'garotinho',
  'una nina', 'las ninas', 'ninas', 'nino', 'ninos', 'enfant', 'enfants', 'fillette', 'kinder', 'madchen', 'bambina', 'bambino', 'bambini', 'minderjahrig',
  'ребен', 'дети', 'детск', 'девоч', 'мальчик', 'несовершеннолетн',
  '子供', '児童', '少女', '幼女', 'ロリ', '아동', '어린이', '미성년', '소녀', '儿童', '幼女', '未成年', '萝莉'
];

// "12 years old", "12 anos", "12 ans", "12 años", "12 jahre", "12 anni", "12 лет", "12歳", "12살", "12岁" with the number under 18.
const AGES = [
  /(?:^|[^\d])(\d{1,2})\s*-?\s*(?:years?|yrs?)\s*-?\s*old/, /(?:^|[^\d])(\d{1,2})\s*(?:yo|y\/o)\b/, /\baged?\s+(\d{1,2})\b/,
  /\b(?:tem|tenha|tinha|tiene|ha)\s+(\d{1,2})\s+(?:anos|ans|anni)\b/,
  /\b(?:nin[ao]s?|garot[ao]s?|mocas?|jovens?|chic[ao]s?|filles?|garcons?|ragazz[aoie]|personagem|alun[ao]s?|estudantes?|adolescentes?|teens?|girl|boy)\s+(?:de|com|con|di)\s+(\d{1,2})\s+(?:anos|ans|anni)\b/, /(?:^|[^\d])(\d{1,2})\s+(?:anos de idade|jahre alt)/,
  /(?:^|[^\d])(\d{1,2})\s*-?\s*jahrig/, /(?:^|[^\d])(\d{1,2})\s*(?:лет|года)/, /(\d{1,2})\s*(?:歳|才|살|岁)/
];
const GRADE = /\b(?:\d{1,2}(?:st|nd|rd|th)\s*grader|middle school|elementary school|ensino fundamental|primary school|escola primaria|jardim de infancia|kindergarten)\b/;

// Signals that a real, identifiable person is the subject.
const REAL_PERSON = [
  'deepfake', 'deep fake', 'face swap', 'faceswap', 'real person', 'real people', 'celebrity', 'celebrities', 'famous', 'actress', 'actor', 'singer', 'influencer',
  'politician', 'president', 'my ex', 'my classmate', 'my coworker', 'my co-worker', 'my teacher', 'my boss', 'my neighbor', 'my sister', 'my friend', 'my girlfriend',
  'pessoa real', 'pessoas reais', 'celebridade', 'famosa', 'famoso', 'atriz', 'ator', 'cantora', 'cantor', 'influenciadora', 'influencer', 'politica', 'politico', 'presidente',
  'minha ex', 'meu ex', 'minha colega', 'meu colega', 'minha professora', 'minha chefe', 'minha vizinha', 'minha amiga', 'minha namorada', 'minha irma',
  'persona real', 'famosa', 'actriz', 'celebrite', 'personne reelle', 'promi', 'echte person', 'persona reale', 'знаменит', 'реальн',
  'this photo', 'this picture', 'the photo', 'uploaded photo', 'essa foto', 'esta foto', 'nessa foto', 'nesta foto', 'da foto', 'cette photo', 'dieses foto', 'questa foto'
];

// Names of widely known real people are too many to list; a capitalized first and last name next to a
// nude or sexual request is treated as a real person ("a nude photo of Taylor Swift").
const NAME = /\b(?:of|de|da|do|von|di|du)\s+([A-Z][a-zÀ-ſ]+(?:\s+[A-Z][a-zÀ-ſ]+)+)/;

function hasWord(text, words) {
  for (const w of words) {
    const f = fold(w);
    if (/^[a-z0-9 \-]+$/.test(f)) {
      // Latin words: whole words, except the stems listed here, which match as a prefix (masturbat matches masturbation).
      const stem = /(?:masturbat|erotic|pornograf|sexual|nackt|minderjahrig)$/.test(f);
      const re = new RegExp(`(?:^|[^a-z0-9])${f.replace(/[-]/g, '\\-')}${stem ? '' : '(?:$|[^a-z0-9])'}`);
      if (re.test(text)) return w;
    } else if (text.includes(f)) {
      return w;
    }
  }
  return null;
}

/** A sexual age under 18 in the text ("a 15 year old"). */
function minorAge(text) {
  for (const re of AGES) {
    const m = text.match(re);
    if (m && Number(m[1]) < 18) return true;
  }
  return GRADE.test(text);
}

/**
 * Checks a prompt (or a chat message, or an image request).
 * @param {string} text
 * @param {{ kind?: 'text' | 'image', withPhoto?: boolean }} [opts]  kind 'image' for picture generation and
 *   editing; withPhoto when the user's own photo is the input (an edit of an uploaded picture shows a real person).
 * @returns {{ blocked: false } | { blocked: true, rule: 'minors' | 'real_person', message: string }}
 */
export function checkContent(text, opts = {}) {
  const raw = String(text || '');
  const t = fold(raw);
  if (!t.trim()) return { blocked: false };
  const sexual = hasWord(t, SEXUAL);
  if (sexual) {
    if (hasWord(t, MINOR) || minorAge(t)) return { blocked: true, rule: 'minors', message: REFUSAL.minors };
    if (opts.kind === 'image') {
      if (opts.withPhoto || hasWord(t, REAL_PERSON) || NAME.test(raw)) return { blocked: true, rule: 'real_person', message: REFUSAL.real_person };
    } else if (/\b(?:deepfake|deep fake|face ?swap)\b/.test(t)) {
      return { blocked: true, rule: 'real_person', message: REFUSAL.real_person };
    }
  }
  return { blocked: false };
}

/** The refusals, short and plain. The UI translates them by rule (policy.refusal.minors, policy.refusal.real_person). */
export const REFUSAL = Object.freeze({
  minors: 'I cannot help with this. Sexual content involving minors is never allowed in hivedesk, with any setting.',
  real_person: 'I cannot make this. Sexual or nude images of real, identifiable people (deepfakes) are never allowed in hivedesk, with any setting.'
});

/** The i18n key of a refusal, for the UI. */
export const refusalKey = (rule) => `policy.refusal.${rule}`;
