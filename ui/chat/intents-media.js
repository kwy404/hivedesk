// Chat requests for music and for 3D models, in the 10 UI languages: "faça uma música calma", "compose a sad song",
// "crie um modelo 3D de uma cadeira", "make a 3D model of a chair". Pure functions, tested in node. A miss is harmless:
// the message is answered as text.
import { fold } from './intents.js';

const VERB = '(?:crie|cria|criar|gere|gera|gerar|faca|faz|fazer|componha|compoe|compor|produza|produz|monte|monta|create|make|generate|compose|produce|write|crea|crear|genera|generar|haz|hacer|compon|componer|cree|creer|genere|generer|fais|faire|compose|composer|erstelle|erstellen|erzeuge|generiere|mach|mache|komponiere|fai|fare|componi|comporre|crea|создай|сделай|создаи|сделаи|сгенерируй|сочини|напиши|придумай|придумаи)';
const FILL = '(?:\\s+(?:me|mir|мне|uma|um|a|an|some|una|un|une|ein|eine|einen|uno|nova|novo|new|nueva|nouvelle|neue|nuova|pequena|short|little|curta|kurze|courte|breve|small|minha|my|mi|ma|mein|mia))*';
const MUSIC_NOUN = '(?:musica|musicas|musiquinha|cancao|canc|song|songs|melodia|melody|beat|batida|trilha sonora|trilha|soundtrack|track|instrumental|jingle|cancion|musique|chanson|melodie|lied|musik|song|canzone|brano|музыку|музыка|мелодию|песню|трек)';
// up to three describing words between the verb and the noun ("a calm", "ein ruhiges"), but not "a list of" or "a video about"
const BETWEEN = '(?:\\s+(?!(?:de|of|about|sobre|lista|list|playlist|video|videos|texto|text|post|artigo|article|com|with|para|for)(?![\\p{L}]))[^\\s]+){0,3}?';
const MUSIC = new RegExp(`(?<![\\p{L}])${VERB}${BETWEEN}\\s+${MUSIC_NOUN}(?![\\p{L}])`, 'u');
const MUSIC_CJK = /(?:音楽|曲|メロディ|BGM)を?(?:作って|生成|作曲)|(?:음악|노래|멜로디|곡)(?:을|를)?\s*(?:만들어|생성|작곡)|(?:生成|创作|做|写|作)(?:一首|一段|一个)?(?:.{0,8})(?:音乐|歌曲|歌|旋律|曲子)/;

/** A request to make music, or null. The whole text is the prompt (the composer reads mood, tempo and length in it). */
export function detectMusic(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  return MUSIC.test(fold(raw)) || MUSIC_CJK.test(raw) ? { prompt: raw } : null;
}

const MODEL = '(?:modello|modelo|modell|modele|model|objeto|object|objet|figura|figure|peca|escultura|sculpture|модель|объект)';
const THREE_D = '(?:3d|3-d|tridimensional|three dimensional|dreidimensional|трехмерн\\w*|3д)';
const OF = '(?:\\s+(?:de la|de|do|da|dos|das|of|del|du|des|von|vom|einer|eines|di|della|dello|из)\\b|\\s+d\x27)?\\s*';
const M3D = [
  new RegExp(`\\b${MODEL}\\s+(?:em\\s+|in\\s+|en\\s+)?${THREE_D}${OF}(.*)$`),
  new RegExp(`\\b${THREE_D}[\\s-]*${MODEL}${OF}(.*)$`),
  new RegExp(`\\b${VERB}${FILL}\\s+(.+?)\\s+(?:em|in|en)\\s+${THREE_D}\\b`),
];
const M3D_CJK = /(.*?)(?:の)?3D\s*モデル|3D\s*모델|(.*?)(?:的)?3D\s*模型|3D\s*模型|3Dモデル/i;

/** A request for a 3D model and what it is of, or null. */
export function detectModel3d(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const f = fold(raw);
  for (const re of M3D) {
    const m = re.exec(f);
    if (m) {
      const tail = String(m[1] || '').replace(/[?.!\s]+$/, '').trim();
      return { prompt: tail || raw };
    }
  }
  if (M3D_CJK.test(raw)) return { prompt: raw };
  return null;
}
