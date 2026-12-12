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

/** The raw (accented) end of the text whose folded form is `tail`. */
function rawTail(raw, tail) {
  const t = String(tail || '').trim();
  if (!t) return '';
  for (let i = raw.length - 1; i >= 0; i--) if (fold(raw.slice(i)) === t) return raw.slice(i).replace(/[?.!\s]+$/, '').trim();
  return t.replace(/[?.!\s]+$/, '');
}

const GIF = '(?:gifs?|gifzinho|gifinho|гифк[ауи]|гиф|gif-?animation)';
const ANIM = '(?:\\s+(?:animated|animado|animada|anime|animee|animiertes|animierte|animato|animata|анимированн\\w*))?';
const TURN = '(?:transforma|transformar|transforme|converte|converter|converta|vira|turn|convert|convierte|convertir|transforma|transformer|convertis|verwandle|wandle|umwandeln|trasforma|converti|преврати|конвертируй|сделаи|сделай)';
const THIS = '(?:disso|disto|desse|deste|dessa|desta|isso|isto|esse|este|essa|esta|this|that|it|esto|eso|esta|ese|este|ca|cela|ceci|daraus|davon|das|dies|questo|questa|quello|di questo|этого|это|из этого|from this|of this|from it|of it|de esto|de eso|de ca|dieses)';
const GIF_THIS = [
  new RegExp(`(?<![\\p{L}])${VERB}${FILL}${ANIM}\\s+${GIF}(?:\\s+(?:de|do|da|of|from|del|du|aus|von|di|из))?\\s+${THIS}(?:\\s+(?:video|clip|clipe|filme|gravacao|recording|видео))?\\s*[?.!]*$`, 'u'),
  new RegExp(`(?<![\\p{L}])${TURN}\\s+(?:${THIS}\\s+)?(?:em|in|into|en|in ein|in eine|in un|in una|в)\\s+(?:um\\s+|uma\\s+|a\\s+|an\\s+|un\\s+|une\\s+|ein\\s+|eine\\s+)?${GIF}`, 'u'),
  new RegExp(`^${GIF}\\s+(?:${THIS}|(?:de|do|da|of|from|del|du|aus|von|di|из)\\s+${THIS})\\s*[?.!]*$`, 'u'),
];
const GIF_OF = new RegExp(`(?<![\\p{L}])${VERB}${FILL}${ANIM}\\s+${GIF}(?:\\s+animad[oa]s?|\\s+animated|\\s+anime|\\s+animiert(?:es|en)?|\\s+animat[oa])?\\s+(?:de|do|da|dos|das|of|about|sobre|con|com|with|del|de la|du|des|von|vom|mit|di|della|del|с|про|из)\\s+(.+)$`, 'u');
const GIF_CJK_THIS = /(?:これ|それ|この動画)を?\s*GIF|(?:이걸|이것을|이 영상을?)\s*GIF|(?:把)?(?:这个|这段视频|它)(?:做成|转成|变成)\s*GIF/i;
const GIF_CJK = /GIF\s*(?:を作って|作成|만들어|생성)|(?:做|生成|制作)(?:一个|一张)?\s*GIF/i;

/**
 * A GIF request: { mode: 'this' } for "faz um gif disso" (the attached or the last video of the chat), or
 * { mode: 'prompt', prompt } for "faz um gif de um gato dançando". null when the text is not about a GIF.
 */
export function detectGif(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const f = fold(raw);
  if (GIF_THIS.some((re) => re.test(f)) || GIF_CJK_THIS.test(raw)) return { mode: 'this' };
  const m = GIF_OF.exec(f);
  if (m) {
    const tail = rawTail(raw, m[1]);
    if (new RegExp(`^${THIS}(?:\\s+(?:video|clip|clipe|видео))?$`, 'u').test(fold(tail))) return { mode: 'this' };
    return { mode: 'prompt', prompt: tail || raw };
  }
  if (GIF_CJK.test(raw)) return { mode: 'prompt', prompt: raw };
  return null;
}

const SVG_KIND = [
  ['icons', '(?:icones|icons|iconos|icones|icon set|set de icones|conjunto de icones|pacote de icones|ikonen|иконки|набор иконок)'],
  ['icon', '(?:icone|icon|icono|ikone|icona|иконк[ау]|значок)'],
  ['pattern', '(?:padrao|padronagem|estampa|pattern|patron|motif|muster|motivo|trama|узор|паттерн)'],
  ['chart', '(?:grafico|chart|graph|graphique|diagramm|grafik|grafico|график|диаграмм[ау])'],
  ['diagram', '(?:diagrama|fluxograma|organograma|diagram|flowchart|flow chart|organigrama|diagramme|organigramme|ablaufdiagramm|flussdiagramm|схем[ау]|блок-схем[ау])'],
  ['logo', '(?:logo|logotipo|logomarca|logotype|логотип)'],
  ['art', '(?:ilustracao|ilustracao vetorial|desenho|illustration|drawing|ilustracion|dibujo|dessin|zeichnung|illustrazione|disegno|иллюстраци[юя]|рисунок)'],
];
const VECTOR = '(?:svg|vetor|vetorial|vector|vectorial|vectoriel|vektor|vektoriell|vettoriale|вектор\\w*)';
const OF_WORD = '(?:de|do|da|dos|das|of|for|para|about|sobre|del|de la|du|des|pour|von|vom|fur|di|della|per|для|с|из)';

/**
 * An SVG request: { kind: 'icon'|'icons'|'pattern'|'chart'|'diagram'|'logo'|'art'|'trace', prompt } or null ('trace': a
 * picture to turn into vector shapes, "vetoriza essa imagem").
 * "cria um icone svg de casa", "make a set of icons for a weather app", "desenha um diagrama em svg do login".
 * Without the word SVG (or vector) only icons, icon sets and patterns count (they are vector by nature).
 */
export function detectSvg(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const f = fold(raw);
  if (/(?<![\p{L}])(?:vetorize|vetoriza|vetorizar|vectorize|vectoriza|vectorizar|vectorise|vectoriser|vectorisez|vektorisiere|vektorisieren|vettorizza|vettorizzare|векторизуй|векторизовать)(?![\p{L}])/u.test(f) || /ベクター化|벡터화|矢量化/.test(raw)) return { kind: 'trace', prompt: raw };
  const vector = new RegExp(`(?<![\\p{L}])${VECTOR}(?![\\p{L}])`, 'u').test(f) || /SVG/i.test(raw);
  const verb = new RegExp(`(?<![\\p{L}])(?:${VERB.slice(3, -1)}|desenhe|desenha|desenhar|draw|dibuja|dessine|zeichne|disegna|нарисуй|vetorize|vetoriza|vectorize|vectoriza|vectorise|vektorisiere|vettorizza|векторизуй)(?![\\p{L}])`, 'u').test(f)
    || /(?:作って|作成|描いて|만들어|그려|생성|做|画|生成|制作)/.test(raw);
  if (!verb) return null;
  let kind = null, at = -1, len = 0;
  for (const [k, re] of SVG_KIND) {
    const m = new RegExp(`(?<![\\p{L}])${re}(?![\\p{L}])`, 'u').exec(f);
    if (m) { kind = k; at = m.index; len = m[0].length; break; }
  }
  if (!kind && /アイコン|아이콘|图标/.test(raw)) kind = /セット|세트|一套|套/.test(raw) ? 'icons' : 'icon';
  if (!vector && !['icon', 'icons', 'pattern'].includes(kind)) return null;
  if (!kind) kind = 'art';
  // the subject: what follows "de/of/for" after the noun (or after "svg"), else the whole text
  let prompt = raw;
  const after = at >= 0 ? f.slice(at + len) : f;
  const m = new RegExp(`^(?:\\s+(?:em|in|en|als|in formato|in format|format|формате)?\\s*${VECTOR})?(?:\\s+${OF_WORD})?\\s+(.+)$`, 'u').exec(after)
    || new RegExp(`(?<![\\p{L}])${VECTOR}\\s+${OF_WORD}\\s+(.+)$`, 'u').exec(f);
  if (m && m[1]) prompt = rawTail(raw, m[1].replace(new RegExp(`\\s+(?:em|in|en|als)\\s+${VECTOR}\\s*$`, 'u'), '')) || raw;
  return { kind, prompt };
}
