// Editing a whole picture by plain words ("deixa de noite", "transforma em anime", "troca o fundo por uma praia",
// "tira as pessoas do fundo", "muda a roupa pra terno", "poe neve", "corrige a luz", "envelhece 20 anos").
// Pure helpers, no files and no processes, so the engine (src/image/engine.js editByWords), the chat and the
// tests share them:
//   parseEditRequest(text)   "edita essa imagem: deixa de noite" -> { instruction: 'deixa de noite' } or null
//   classifyEdit(text)       what kind of change it is, the English words for it, the area it touches, the tone
//   instructPrompt(c, text)  the prompt for an instruction editor (Qwen-Image-Edit, FLUX.2 klein, Kontext)
//   fallbackPlan(c, o)       on a machine without an editor: img2img with a strength by kind, or an inpaint with
//                            an automatic mask (background, sky, clothes) on a PNG
//   autoMask(img, region)    that mask from the pixels (border flood for the background, bright top for the sky)
//   meanLuma, isDarker, isBrighter, toneShift: the check that "make it night" really came out darker, and the
//                            gentle grade that makes it so when the model kept it bright
// Nothing here refuses anything: the two hard blocks stay in src/policy/content.js (the engine calls them).

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

// "edita essa imagem: ...", "edit this picture: ...", "edita esta foto ..." in the ten languages.
const PREFIXES = [
  /^(?:por favor,?\s+)?(?:edita|edite|editar|altera|altere|modifica|modifique|muda|mude)\s+(?:essa|esta|a|minha|aquela)\s+(?:imagem|foto|figura|picture|fotografia)\s*(?:[:,\-]|pra|para|e)?\s*/,
  /^(?:please\s+)?(?:edit|change|modify|retouch)\s+(?:this|the|my|that)\s+(?:image|picture|photo|pic)\s*(?:[:,\-]|to|and|so)?\s*/,
  /^(?:por favor,?\s+)?(?:edita|edite|editar|modifica|cambia)\s+(?:esta|esa|la|mi)\s+(?:imagen|foto)\s*(?:[:,\-]|y|para)?\s*/,
  /^(?:s'il te plait,?\s+)?(?:modifie|edite|retouche|change)\s+(?:cette|l'|la|ma)\s*(?:image|photo)\s*(?:[:,\-]|et|pour)?\s*/,
  /^(?:bitte\s+)?(?:bearbeite|andere|edit)\s+(?:dieses|das|mein)\s+(?:bild|foto)\s*(?:[:,\-]|und)?\s*/,
  /^(?:per favore,?\s+)?(?:modifica|edita|cambia)\s+(?:questa|la|mia)\s+(?:immagine|foto)\s*(?:[:,\-]|e)?\s*/,
  /^(?:пожалуйста,?\s+)?(?:отредактируй|измени|поменяй)\s+(?:эту|это|мою)?\s*(?:картинку|фото|изображение)\s*[:,]?\s*/
];
const PREFIX_CJK = /^(?:この(?:画像|写真)を編集(?:して)?[:：、]?|이\s*(?:이미지|사진)\s*(?:편집해\s*줘|편집해|수정해\s*줘|수정해)[:：,]?|(?:编辑|修改)(?:这张|这个)?(?:图片|照片|图)[:：，,]?)\s*/;

/**
 * The instruction in an explicit "edit this picture: ..." message, or null when the message does not start so.
 * @param {string} text
 * @returns {{ instruction: string } | null}
 */
export function parseEditRequest(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 600) return null;
  const m = PREFIX_CJK.exec(raw);
  if (m) return raw.slice(m[0].length).trim() ? { instruction: raw.slice(m[0].length).trim() } : null;
  const low = raw.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  for (const re of PREFIXES) {
    const r = re.exec(low);
    if (r) {
      // the same length in the original (folding only removed combining marks, so count letters back)
      const rest = cutPrefix(raw, r[0]);
      return rest ? { instruction: rest } : null;
    }
  }
  return null;
}

function cutPrefix(raw, foldedPrefix) {
  let i = 0, n = 0;
  const target = foldedPrefix.length;
  while (i < raw.length && n < target) {
    const f = raw[i].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    n += f.length;
    i++;
  }
  return raw.slice(i).replace(/^[\s:,\-]+/, '').trim();
}

// Kinds of change, first match wins. words: what the model is told (English works best for every model);
// region: the area a fallback inpaint touches (null: the whole picture); tone: the light it should end with.
const KINDS = [
  { kind: 'remove_people', region: 'background', re: /\b(?:tira|tire|remove|remova|apaga|apague|sem)\b.{0,25}\b(?:pessoas|gente|pessoa|turistas)\b|\bremove\b.{0,25}\bpeople\b|\b(?:quita|elimina|borra)\b.{0,25}\b(?:personas|gente)\b|\b(?:enleve|retire|supprime)\b.{0,25}\b(?:personnes|gens)\b|\bentferne\b.{0,25}\b(?:menschen|leute|personen)\b|\b(?:togli|rimuovi)\b.{0,25}\b(?:persone|gente)\b|убери.{0,25}людей|人を消して|사람.{0,8}지워|去掉.{0,6}人/,
    words: 'remove the people in the background, empty background, same place without people', fallbackPrompt: 'empty background without people, same place, natural continuation of the surroundings' },
  { kind: 'background', region: 'background', re: /\b(?:fundo|background|fondo|fond|hintergrund|sfondo|cenario|scenario)\b|фон|背景|배경/,
    words: null },
  { kind: 'night', region: null, tone: 'darker', re: /\b(?:de noite|a noite|noturn[ao]|noite|night|nighttime|at night|de nuit|nuit|nachts|nacht|di notte|notte|noche|nocturn[ao])\b|ночь|ночн|夜|밤/,
    words: 'turn the scene into night time: dark night sky, moonlight, warm artificial lights, low light, same scene' },
  { kind: 'darker', region: null, tone: 'darker', re: /\b(?:escurece|escureca|mais escur[ao]|darker|darken|mas oscur[ao]|oscurece|plus sombre|assombris|dunkler|piu scur[ao]|scurisci)\b|темнее|暗く|어둡게|暗一点|变暗/,
    words: 'make the picture darker, lower exposure, deeper shadows, same scene' },
  { kind: 'light', region: null, tone: 'balanced', re: /\b(?:corrige a luz|corrigir a luz|arruma a luz|luz|iluminacao|exposicao|clareia|clareie|mais clar[ao]|lighting|exposure|brighten|brighter|fix the light|iluminacion|lumiere|eclaire|licht|belichtung|heller|luce|illuminazione|schiarisci)\b|свет|ярче|明るく|밝게|光线|亮一点/,
    words: 'fix the lighting: balanced natural light, correct exposure, clear shadows and highlights, true colors, same scene' },
  { kind: 'snow', region: null, re: /\b(?:neve|nevando|snow|snowing|nieve|nevando|neige|schnee|neve)\b|снег|雪|눈이|눈을/,
    words: 'add snow: snow covering the ground and the roofs, falling snowflakes, winter, same scene' },
  { kind: 'rain', region: null, re: /\b(?:chuva|chovendo|rain|raining|lluvia|pluie|regen|pioggia)\b|дожд|雨|비가/,
    words: 'add rain: falling rain, wet reflective ground, overcast sky, same scene' },
  { kind: 'style', region: null, re: /\b(?:anime|manga|desenho|cartoon|pixar|aquarela|watercolor|acuarela|aquarelle|aquarell|acquerello|pintura|painting|oil painting|oleo|pixel art|sketch|esboco|lapis|pencil|ghibli|3d|comic|quadrinho|historieta|bande dessinee|fumetto|cyberpunk|vintage|retro)\b|アニメ|漫画|애니|만화|动漫|卡通|аниме|мульт/,
    words: null },
  { kind: 'clothes', region: 'clothes', re: /\b(?:roupa|roupas|veste|vista|vestido|terno|camisa|camiseta|jaqueta|casaco|uniforme|clothes|outfit|suit|dress|shirt|jacket|wearing|ropa|traje|vestido|chaqueta|vetements|costume|robe|kleidung|anzug|kleid|vestiti|abito)\b|одежд|костюм|服|옷|衣服|西装/,
    words: null },
  { kind: 'age', region: null, re: /\b(?:envelhece|envelheca|envelhecer|mais velh[ao]|rejuvenesce|rejuvenescer|mais nov[ao]|older|younger|age (?:him|her|them|me)|aging|envejece|mas viej[ao]|mas joven|vieillir|plus vieux|plus jeune|alter machen|alter aussehen|junger|invecchia|piu vecchi[ao]|piu giovane)\b|постар|моложе|老け|若く|늙게|젊게|变老|年轻/,
    words: null },
  { kind: 'sky', region: 'sky', re: /\b(?:ceu|sky|cielo|ciel|himmel|por do sol|sunset|atardecer|coucher de soleil|sonnenuntergang|tramonto|aurora)\b|небо|закат|空|하늘|天空|日落/,
    words: null },
  { kind: 'remove', region: null, re: /^(?:tira|tire|remove|remova|apaga|apague|quita|elimina|enleve|retire|entferne|togli|rimuovi|убери|удали)\b/,
    words: null }
];

// Common subjects of the change, for the English line when no fixed words fit ("pra terno" -> "a business suit").
const TERMS = [
  [/\bterno|traje|costume|anzug|abito|suit\b/, 'an elegant business suit'], [/\bpraia|playa|plage|strand|spiaggia|beach\b/, 'a sunny tropical beach with sand and sea'],
  [/\bmontanha|montana|montagne|berg|montagna|mountain/, 'mountains'], [/\bcidade|ciudad|ville|stadt|citta|city\b/, 'a modern city'],
  [/\bfloresta|bosque|foret|wald|foresta|forest\b/, 'a green forest'], [/\bescritorio|oficina|bureau|buro|ufficio|office\b/, 'a bright modern office'],
  [/\bespaco|espacio|espace|weltraum|spazio|space\b/, 'outer space with stars'], [/\bbranco|blanco|blanc|weiss|bianco|white\b/, 'plain white'],
  [/\bazul|bleu|blau|blu|blue\b/, 'blue'], [/\bvermelh|rojo|rouge|rot\b|rosso|red\b/, 'red'], [/\bverde|vert|grun|green\b/, 'green'], [/\bpreto|negro|noir|schwarz|nero|black\b/, 'black'],
  [/\banime|manga|アニメ|애니|动漫|аниме/, 'anime style, cel shading, clean line art'], [/\baquarela|watercolor|acuarela|aquarelle|aquarell|acquerello/, 'watercolor painting style'],
  [/\bpixel art/, 'pixel art style'], [/\bpintura|painting|oleo|peinture|gemalde|dipinto/, 'oil painting style, visible brush strokes'],
  [/\bpixar|3d\b|cartoon|desenho|comic|quadrinho/, '3D cartoon style'], [/\bghibli/, 'soft hand painted animation film style'],
  [/\bsketch|esboco|lapis|pencil|crayon|bleistift|matita/, 'pencil sketch style'], [/\bcyberpunk/, 'cyberpunk style, neon lights'],
  [/\bvintage|retro/, 'vintage photo style, film grain'], [/\bpor do sol|sunset|atardecer|coucher|sonnenuntergang|tramonto/, 'a golden sunset sky'],
  [/\bvestido|dress|robe|kleid/, 'an elegant dress'], [/\buniforme|uniform/, 'a uniform'], [/\bjaqueta|chaqueta|jacket|veste\b|jacke|giacca/, 'a leather jacket']
];

function termsOf(f) {
  const out = [];
  for (const [re, w] of TERMS) if (re.test(f) && !out.includes(w)) out.push(w);
  return out;
}

function yearsOf(f) {
  const m = /(\d{1,2})\s*(?:anos|years|anos|ans|jahre|anni|лет|года|歳|살|岁|年)/.exec(f);
  return m ? Math.min(80, Number(m[1])) : 0;
}

/**
 * What kind of change a plain sentence asks for.
 * @param {string} text the instruction ("deixa de noite")
 * @returns {{ kind: string, region: string|null, tone: 'darker'|'balanced'|null, words: string }}
 */
export function classifyEdit(text) {
  const f = fold(text);
  for (const k of KINDS) {
    if (!k.re.test(f) && !k.re.test(String(text || ''))) continue;
    let words = k.words;
    if (!words) {
      const terms = termsOf(f);
      if (k.kind === 'background') words = `replace the background with ${terms.find((x) => !/style/.test(x)) || 'a new background as asked'}, keep the main subject exactly the same`;
      else if (k.kind === 'style') words = `redraw the whole picture in ${terms.find((x) => /style/.test(x)) || 'the asked art style'}, same composition, same subject and pose`;
      else if (k.kind === 'clothes') words = `change the clothes to ${terms.find((x) => !/style|beach|city|forest|mountain|office|space|sunset/.test(x)) || 'the asked outfit'}, same person, same face and pose`;
      else if (k.kind === 'age') {
        const n = yearsOf(f) || 20;
        const younger = /nov[ao]|rejuven|younger|joven|jeune|junger|giovane|моложе|若く|젊게|年轻/.test(f);
        words = younger ? `make the person look ${n} years younger, same identity and features` : `make the person look older by ${n} years, natural wrinkles and gray hair, same identity and features`;
      } else if (k.kind === 'sky') words = `change the sky to ${terms.find((x) => /sky|blue|sunset/.test(x)) || 'a dramatic sky'}, same scene below`;
      else words = 'remove what was asked, fill the area naturally with the surroundings';
    }
    return { kind: k.kind, region: k.region || null, tone: k.tone || null, words, fallbackPrompt: k.fallbackPrompt || null };
  }
  return { kind: 'other', region: null, tone: null, words: '', fallbackPrompt: null };
}

const KEEP = 'Keep everything else exactly the same: the same people and faces, pose, composition, framing and details.';

/**
 * The prompt for an instruction editor. The person's own words go first (the editors read many languages),
 * then the English line for a known kind of change, then the keep line so nothing else moves.
 * @param {{ words: string }} c from classifyEdit
 * @param {string} instruction the person's words
 */
export function instructPrompt(c, instruction) {
  const own = String(instruction || '').trim().replace(/[.!\s]+$/, '');
  const parts = [own ? `${own}.` : ''];
  if (c?.words) parts.push(`${c.words.charAt(0).toUpperCase()}${c.words.slice(1)}.`);
  parts.push(KEEP);
  return parts.filter(Boolean).join(' ').slice(0, 1500);
}

// How much an img2img pass may change, by kind (more for a new art style, little for light).
const STRENGTH = { night: 0.5, darker: 0.3, light: 0.3, snow: 0.55, rain: 0.5, style: 0.68, age: 0.45, other: 0.55, remove: 0.6, clothes: 0.6, background: 0.6, sky: 0.6, remove_people: 0.6 };

/**
 * What to do on a machine without an instruction editor: a masked redraw of only the area when the kind has an
 * area and the picture is a PNG (the mask comes from autoMask), else one img2img pass over the whole picture.
 * @param {{ kind: string, region: string|null, tone: string|null, words: string, fallbackPrompt?: string|null }} c
 * @param {{ png?: boolean, basePrompt?: string }} [o]
 * @returns {{ mode: 'inpaint'|'img2img', region: string|null, strength: number, prompt: string, pre: 'darken'|'levels'|null }}
 */
export function fallbackPlan(c, o = {}) {
  const base = String(o.basePrompt || '').trim();
  const words = c.fallbackPrompt || (c.words || '').replace(/\b(?:same scene|same subject and pose|same person, same face and pose|keep the main subject exactly the same)\b/g, '').replace(/[,\s]+$/, '');
  const prompt = [words, base || 'same scene, same composition, high quality photo'].filter(Boolean).join(', ').slice(0, 1500);
  const pre = c.tone === 'darker' ? 'darken' : c.kind === 'light' ? 'levels' : null;
  if (c.region && o.png) return { mode: 'inpaint', region: c.region, strength: 0.85, prompt, pre: null };
  return { mode: 'img2img', region: null, strength: STRENGTH[c.kind] ?? 0.55, prompt, pre };
}

/* ---------- pixels ---------- */

/** Mean brightness of an RGBA picture, 0 to 1 (Rec. 601 weights, every 4th pixel is enough). */
export function meanLuma(img) {
  const d = img.data;
  let sum = 0, n = 0;
  for (let i = 0; i + 3 < d.length; i += 16) { sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; n++; }
  return n ? sum / n / 255 : 0;
}

/**
 * Whether the picture after the edit is darker than before by at least margin (0 to 1). Without a before
 * (a JPEG upload the engine cannot read), a picture under 0.32 counts as dark.
 */
export function isDarker(before, after, margin = 0.06) {
  if (typeof after !== 'number') return false;
  if (typeof before !== 'number') return after < 0.32;
  return after <= before - margin;
}

/** Whether it is brighter by at least margin. */
export function isBrighter(before, after, margin = 0.04) {
  return typeof before === 'number' && typeof after === 'number' && after >= before + margin;
}

/**
 * A copy with the tone moved: 'darken' (a cool night grade: lower, bluer, darker shadows), or 'levels' (stretch
 * the darkest and brightest 1 percent to the full range, a plain light fix). Alpha stays.
 * @param {{ width: number, height: number, data: Buffer|Uint8Array }} img
 * @param {'darken'|'levels'} how
 * @param {number} [amount] 0 to 1, how strong the darken is
 */
export function toneShift(img, how, amount = 0.55) {
  const src = img.data;
  const out = Buffer.alloc(src.length);
  if (how === 'levels') {
    const hist = new Uint32Array(256);
    let n = 0;
    for (let i = 0; i + 3 < src.length; i += 4) { hist[Math.round(0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2])]++; n++; }
    let lo = 0, hi = 255, acc = 0;
    for (; lo < 255 && (acc += hist[lo]) < n * 0.01; lo++);
    acc = 0;
    for (; hi > 0 && (acc += hist[hi]) < n * 0.01; hi--);
    const span = Math.max(1, hi - lo);
    for (let i = 0; i < src.length; i += 4) {
      for (let c = 0; c < 3; c++) out[i + c] = Math.max(0, Math.min(255, Math.round(((src[i + c] - lo) * 255) / span)));
      out[i + 3] = src[i + 3];
    }
    return { width: img.width, height: img.height, data: out };
  }
  const k = 1 - Math.max(0, Math.min(0.9, amount));
  for (let i = 0; i < src.length; i += 4) {
    const r = src[i], g = src[i + 1], b = src[i + 2];
    // a gamma lift of the shadows down, then a cool tint like moonlight
    const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const f = k * (0.55 + 0.45 * l);
    out[i] = Math.round(r * f * 0.85);
    out[i + 1] = Math.round(g * f * 0.93);
    out[i + 2] = Math.min(255, Math.round(b * f * 1.12 + 6));
    out[i + 3] = src[i + 3];
  }
  return { width: img.width, height: img.height, data: out };
}

/**
 * An automatic mask (white = redraw) for a region of the picture, from the pixels alone:
 *   background  the colors that touch the border, flooded inward; when that finds too little or too much (a busy
 *               photo), everything outside a centered upright oval where the subject usually stands
 *   sky         the bright or blue pixels connected to the top row, else the top third
 *   clothes     the middle lower part of the frame (from the neck down), where a portrait's clothes are
 * The edge is grown a little so the seam blends.
 * @param {{ width: number, height: number, data: Buffer|Uint8Array }} img RGBA
 * @param {'background'|'sky'|'clothes'} region
 * @returns {{ width: number, height: number, data: Buffer }} RGBA mask (white and black, opaque)
 */
export function autoMask(img, region) {
  const { width: w, height: h, data } = img;
  const m = new Uint8Array(w * h);
  const ellipse = (cx, cy, rx, ry) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const dx = (x - cx) / rx, dy = (y - cy) / ry; if (dx * dx + dy * dy <= 1) m[y * w + x] = 1; } };
  const share = () => { let n = 0; for (let i = 0; i < m.length; i++) n += m[i]; return n / m.length; };
  if (region === 'clothes') {
    for (let y = Math.round(h * 0.45); y < h; y++) for (let x = Math.round(w * 0.2); x < Math.round(w * 0.8); x++) m[y * w + x] = 1;
  } else if (region === 'sky') {
    const ok = (i) => { const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2]; return (b > r + 8 && b > 90) || (r + g + b) / 3 > 170; };
    flood(m, w, h, (i) => ok(i), Array.from({ length: w }, (_, x) => x));
    if (share() < 0.05) { m.fill(0); for (let y = 0; y < Math.round(h / 3); y++) for (let x = 0; x < w; x++) m[y * w + x] = 1; }
  } else {
    const seeds = [];
    for (let x = 0; x < w; x++) seeds.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) seeds.push(y * w, y * w + w - 1);
    const ref = borderColor(data, w, h);
    flood(m, w, h, (i) => {
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
      return Math.abs(r - ref[0]) + Math.abs(g - ref[1]) + Math.abs(b - ref[2]) < 90;
    }, seeds);
    const s = share();
    // a flood that reaches the middle of the frame found no clear subject (a busy or striped photo): use the oval
    const mid = m[Math.round(h * 0.6) * w + Math.round(w / 2)];
    if (s < 0.15 || s > 0.9 || mid) {
      m.fill(0);
      ellipse(w / 2, h * 0.62, w * 0.3, h * 0.5);
      for (let i = 0; i < m.length; i++) m[i] = m[i] ? 0 : 1;
    }
  }
  const grown = grow(m, w, h, Math.max(2, Math.round(Math.min(w, h) / 64)));
  const out = Buffer.alloc(w * h * 4);
  for (let i = 0; i < grown.length; i++) { const v = grown[i] ? 255 : 0; out[i * 4] = v; out[i * 4 + 1] = v; out[i * 4 + 2] = v; out[i * 4 + 3] = 255; }
  return { width: w, height: h, data: out };
}

function borderColor(d, w, h) {
  const s = [0, 0, 0];
  let n = 0;
  const add = (i) => { s[0] += d[i * 4]; s[1] += d[i * 4 + 1]; s[2] += d[i * 4 + 2]; n++; };
  for (let x = 0; x < w; x += 2) { add(x); add((h - 1) * w + x); }
  for (let y = 0; y < h; y += 2) { add(y * w); add(y * w + w - 1); }
  return s.map((v) => v / Math.max(1, n));
}

function flood(m, w, h, ok, seeds) {
  const stack = [];
  for (const i of seeds) if (!m[i] && ok(i)) { m[i] = 1; stack.push(i); }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w, y = (i - x) / w;
    const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const j of next) if (j >= 0 && !m[j] && ok(j)) { m[j] = 1; stack.push(j); }
  }
}

function grow(m, w, h, r) {
  let cur = m;
  for (let k = 0; k < r; k++) {
    const nx = new Uint8Array(cur);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (cur[i]) continue;
      if ((x > 0 && cur[i - 1]) || (x < w - 1 && cur[i + 1]) || (y > 0 && cur[i - w]) || (y < h - 1 && cur[i + w])) nx[i] = 1;
    }
    cur = nx;
  }
  return cur;
}
