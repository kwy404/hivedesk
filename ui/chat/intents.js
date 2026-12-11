// What a chat message asks for beyond a text answer, in the 10 UI languages: an image, a video, a file in a
// given format, a look at the screen, "do it for me" (computer control), or a study task. Pure functions,
// tested in node. A miss is harmless: the message is answered as text.

export const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

const IMAGE = [
  // pt
  /\b(?:crie|cria|criar|gere|gera|gerar|faca|faz|fazer|desenhe|desenha|desenhar|me (?:da|de|manda|mostra))\s+(?:uma?\s+|me\s+uma?\s+)?(?:nova\s+)?(?:imagem|imagens|foto|fotos|figura|ilustracao|desenho|logo|logotipo|arte|wallpaper|papel de parede|pintura)\b\s*(?:de|do|da|dos|das|com|mostrando|sobre)?\s*(.*)$/,
  // en
  /\b(?:create|generate|make|draw|paint|render|design|give me|show me)\s+(?:me\s+)?(?:an?\s+|some\s+|the\s+)?(?:new\s+)?(?:image|images|picture|pictures|photo|photos|illustration|drawing|logo|wallpaper|artwork|painting)\b\s*(?:of|showing|with|about|for)?\s*(.*)$/,
  // es
  /\b(?:crea|crear|genera|generar|haz|hacer|dibuja|dibujar)(?:me)?\s+(?:una?\s+)?(?:imagen|imagenes|foto|fotos|ilustracion|dibujo|logo|logotipo|pintura)\b\s*(?:de|del|con|sobre)?\s*(.*)$/,
  // fr
  /\b(?:cree|creer|genere|generer|fais|faire|dessine|dessiner)(?:-moi)?\s+(?:une?\s+)?(?:image|images|photo|illustration|dessin|logo|peinture)\b\s*(?:de|d'|du|des|avec|sur)?\s*(.*)$/,
  // de
  /\b(?:erstelle|erzeuge|generiere|mach|mache|male|zeichne)\s+(?:mir\s+)?(?:ein|eine|einen)?\s*(?:bild|bilder|foto|illustration|zeichnung|logo|gemalde)\b\s*(?:von|mit|uber)?\s*(.*)$/,
  // it
  /\b(?:crea|creare|genera|generare|fai|fare|disegna|disegnare)(?:mi)?\s+(?:un'|una?\s+|un\s+)?(?:immagine|immagini|foto|illustrazione|disegno|logo|dipinto)\b\s*(?:di|del|della|con|su)?\s*(.*)$/,
  // ru
  /(?:создай|сгенерируй|нарисуй|сделай|сгенерировать|нарисовать)\s+(?:мне\s+)?(?:изображение|картинку|картинка|фото|рисунок|логотип|иллюстрацию)\s*(.*)$/,
];
const IMAGE_CJK = [
  /(.*?)(?:の)?(?:画像|イラスト|絵|写真)を?(?:作って|生成|描いて|作成)/,
  /(.*?)(?:이미지|그림|사진|일러스트)(?:를|을)?\s*(?:만들어|생성|그려)/,
  /(?:生成|画|创建|做|制作)(?:一张|一幅|一个)?(.*?)(?:的)?(?:图片|图像|插画|画|照片)|(?:生成|画)(.+)/,
];

/** An image request and its prompt, or null. */
export function detectImage(text) {
  const raw = String(text || '').trim();
  const f = fold(raw);
  const lower = raw.toLowerCase();
  for (const re of IMAGE) {
    const m = re.exec(f) || re.exec(lower);
    if (m) return { prompt: cleanPrompt(raw, m[1]) };
  }
  for (const re of IMAGE_CJK) {
    const m = re.exec(raw);
    if (m) return { prompt: (m[1] || m[2] || raw).trim() || raw };
  }
  return null;
}

/** The original (unfolded) text of the folded tail the regex captured, so accents stay in the prompt. */
function cleanPrompt(raw, tail) {
  const t = String(tail || '').trim();
  if (!t) return raw;
  const start = raw.length - t.length;
  const fromRaw = start >= 0 && (fold(raw.slice(start)) === t || raw.slice(start).toLowerCase() === t) ? raw.slice(start) : t;
  return fromRaw.replace(/^[,:.\s]+/, '').replace(/[?.!\s]+$/, '') || raw;
}

const VIDEO = /\b(?:crie|cria|criar|gere|gera|gerar|faca|faz|fazer|monte|monta|create|generate|make|crea|genera|haz|cree|fais|erstelle|mach|fai|создай|сделай)\s+(?:me\s+|mir\s+|мне\s+)?(?:uma?\s+|an?\s+|une?\s+|ein\s+|einen\s+)?(?:video|videos|clipe|clip|filme|filminho|animacao|animation|видео|ролик)\b\s*(?:de|do|da|sobre|of|about|on|del|sur|uber|di|про|о)?\s*(.*)$/;

export function detectVideo(text) {
  const f = fold(text);
  const m = VIDEO.exec(f) || VIDEO.exec(String(text || '').toLowerCase()) || /(?:動画|ビデオ)を?(?:作って|生成)|(?:영상|동영상|비디오)(?:를|을)?\s*(?:만들어|생성)|(?:生成|制作|做)(?:一个|一段)?(?:视频|影片)/.exec(String(text || ''));
  return m ? { topic: cleanPrompt(String(text || '').trim(), m[1] || '') } : null;
}

const FORMATS = [
  ['xlsx', /\b(?:planilha|planilhas|excel|xlsx|spreadsheet|hoja de calculo|tableur|tabellenkalkulation|foglio di calcolo|таблиц[ауые]? excel|электронн\w* таблиц)/],
  ['pptx', /\b(?:slides?|apresentacao|apresentacoes|pptx|powerpoint|power point|presentation|diapositivas|presentacion|praesentation|prasentation|presentazione|diapositive|презентаци\w*)/],
  ['docx', /\b(?:word|docx|documento do word|word document|документ word)\b/],
  ['pdf', /\bpdf\b/],
  ['csv', /\bcsv\b/],
  ['zip', /\b(?:zip|arquivo compactado|zip file)\b/],
  ['html', /\b(?:html|pagina web|web page)\b/],
  ['json', /\bjson\b/],
  ['md', /\b(?:markdown|\.md)\b/],
  ['txt', /\b(?:txt|arquivo de texto|text file|bloco de notas)\b/],
];
const FILE_VERB = /\b(?:em|no|na|num|numa|como|para|in|as|into|to|en|au|als|im|zu|в|crie|cria|criar|gere|gera|gerar|faca|faz|fazer|monte|monta|exporte|exporta|exportar|salve|salva|salvar|transforme|transforma|converte|converta|baixar|create|make|generate|export|save|turn|convert|download|crea|genera|haz|exporta|guarda|cree|genere|fais|exporte|enregistre|erstelle|exportiere|speichere|mach|crea|esporta|salva|создай|сделай|сохрани|экспорт)\b/;
const CJK_FILE = /(PDF|Word|Excel|PowerPoint|CSV|ZIP)/i;

/** The file format the user wants the answer in, or null. */
export function detectFile(text) {
  const raw = String(text || '');
  const f = fold(raw);
  for (const [format, re] of FORMATS) {
    if (re.test(f) && (FILE_VERB.test(f) || /^(?:xlsx|pptx|docx|pdf)$/.test(f))) return format;
  }
  const m = CJK_FILE.exec(raw);
  if (m && /(作|生成|保存|만들|생성|저장|做|导出|保存为)/.test(raw)) return { pdf: 'pdf', word: 'docx', excel: 'xlsx', powerpoint: 'pptx', csv: 'csv', zip: 'zip' }[m[1].toLowerCase()];
  return null;
}

const SCREEN = /\b(?:(?:ve|ver|veja|vê|olha|olhe|analisa|analise|le|leia)\s+(?:a\s+)?minha tela|o que (?:tem|esta|aparece) na (?:minha )?tela|(?:look at|see|check|read|analy[sz]e)\s+my screen|what(?:'s| is) on my screen|mira (?:mi|la) pantalla|regarde mon ecran|schau (?:auf )?meinen bildschirm|guarda il mio schermo|посмотри на (?:мой )?экран)/;

export function detectScreen(text) {
  const raw = String(text || '');
  return SCREEN.test(fold(raw)) || /画面を見て|내 화면|看(?:一下)?我的屏幕/.test(raw);
}

const CONTROL = /\b(?:faz(?:e)? (?:isso |isto )?(?:pra|para|por) mim|faca (?:isso |isto )?(?:pra|para|por) mim|do (?:it|this|that) for me|hazlo (?:tu )?por mi|fais[- ]le pour moi|mach (?:das|es) fur mich|fallo (?:tu )?per me|сделай (?:это )?за меня)/;

export function detectControl(text) {
  const raw = String(text || '');
  return CONTROL.test(fold(raw)) || CONTROL.test(raw.toLowerCase()) || /代わりにやって|대신 해줘|帮我做/.test(raw);
}

/** A study task the message obviously asks for, or null (the chosen tool wins over this). */
export function detectTask(text) {
  const f = fold(text);
  if (/\b(?:redacao|corrij\w* (?:minha |a |meu )?(?:redacao|texto|dissertacao)|enem)\b/.test(f) && /\b(?:corrij|avali|nota|corrig)/.test(f)) return 'redacao';
  if (/\bflash ?cards?\b|\bcartoes de estudo\b|\btarjetas de estudio\b|\bkarteikarten\b/.test(f)) return 'flashcards';
  if (/\b(?:quiz|simulado|questionario|questoes de multipla escolha|multiple choice questions|cuestionario)\b/.test(f)) return 'quiz';
  if (/\b(?:plano de estudos?|cronograma de estudos?|study plan|study schedule|plan de estudio|lernplan|piano di studio)\b/.test(f)) return 'planner';
  if (/\b(?:passo a passo|step by step|paso a paso|etape par etape|schritt fur schritt|passo dopo passo)\b/.test(f) && /\d|[=+\-*/^]|equa|calcul|resolv|solve|integr|deriv/.test(f)) return 'solve';
  return null;
}

/** A file name from a title: plain letters, digits and dashes, with the extension. */
export function fileName(title, format) {
  const base = fold(title).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'hivedesk';
  return `${base}.${format}`;
}
