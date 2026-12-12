// Pure helpers of the picture screens (no DOM): selection masks (brush, rectangle, lasso, magic select by color),
// mask bounds for the face pass, the edit history with layers, crop and rotate math, time estimates in plain words,
// and the chat routing that tells a follow-up edit ("agora deixa o fundo azul") from a new request. Tested in node.

/** Folded text: lower case, no accents, single spaces. */
export const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

/* ---------- selection masks: Uint8Array of width * height, 0 = keep, 255 = change ---------- */

/** An empty mask. */
export const newMask = (w, h) => ({ width: w, height: h, data: new Uint8Array(w * h) });

/** A rectangle into the mask (add, or remove with value 0). */
export function maskRect(m, x0, y0, x1, y1, value = 255) {
  const ax = Math.max(0, Math.floor(Math.min(x0, x1))), bx = Math.min(m.width, Math.ceil(Math.max(x0, x1)));
  const ay = Math.max(0, Math.floor(Math.min(y0, y1))), by = Math.min(m.height, Math.ceil(Math.max(y0, y1)));
  for (let y = ay; y < by; y++) m.data.fill(value, y * m.width + ax, y * m.width + bx);
  return m;
}

/** A round brush stroke from (x0, y0) to (x1, y1) of radius r. */
export function maskStroke(m, x0, y0, x1, y1, r, value = 255) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const n = Math.max(1, Math.ceil(len / Math.max(1, r / 3)));
  for (let i = 0; i <= n; i++) maskDisc(m, x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, r, value);
  return m;
}

function maskDisc(m, cx, cy, r, value) {
  const r2 = r * r;
  const ay = Math.max(0, Math.floor(cy - r)), by = Math.min(m.height - 1, Math.ceil(cy + r));
  for (let y = ay; y <= by; y++) {
    const dy = y + 0.5 - cy;
    const half = Math.sqrt(Math.max(0, r2 - dy * dy));
    const ax = Math.max(0, Math.floor(cx - half)), bx = Math.min(m.width, Math.ceil(cx + half));
    if (bx > ax) m.data.fill(value, y * m.width + ax, y * m.width + bx);
  }
}

/** A closed polygon (lasso) into the mask, even odd rule, sampled at pixel centers. */
export function maskPolygon(m, pts, value = 255) {
  if (!pts || pts.length < 3) return m;
  let minY = Infinity, maxY = -Infinity;
  for (const p of pts) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  const y0 = Math.max(0, Math.floor(minY)), y1 = Math.min(m.height - 1, Math.ceil(maxY));
  for (let y = y0; y <= y1; y++) {
    const sy = y + 0.5;
    const xs = [];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > sy) !== (yj > sy)) xs.push(xi + ((sy - yi) * (xj - xi)) / (yj - yi));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const ax = Math.max(0, Math.ceil(xs[k] - 0.5)), bx = Math.min(m.width, Math.floor(xs[k + 1] - 0.5) + 1);
      if (bx > ax) m.data.fill(value, y * m.width + ax, y * m.width + bx);
    }
  }
  return m;
}

/**
 * Magic select: the connected area around (x, y) whose color is within `tolerance` (0 to 255, per channel
 * distance) of the clicked pixel. `rgba` is the picture's pixels (ImageData.data shape).
 */
export function maskMagic(m, rgba, x, y, tolerance = 32, value = 255) {
  const W = m.width, H = m.height;
  x = Math.floor(x); y = Math.floor(y);
  if (x < 0 || y < 0 || x >= W || y >= H) return m;
  const at = (y * W + x) * 4;
  const r = rgba[at], g = rgba[at + 1], b = rgba[at + 2];
  const tol = Math.max(0, Math.min(255, tolerance));
  const seen = new Uint8Array(W * H);
  const stack = [y * W + x];
  seen[y * W + x] = 1;
  while (stack.length) {
    const i = stack.pop();
    const p = i * 4;
    if (Math.max(Math.abs(rgba[p] - r), Math.abs(rgba[p + 1] - g), Math.abs(rgba[p + 2] - b)) > tol) continue;
    m.data[i] = value;
    const px = i % W, py = (i - px) / W;
    if (px > 0 && !seen[i - 1]) { seen[i - 1] = 1; stack.push(i - 1); }
    if (px < W - 1 && !seen[i + 1]) { seen[i + 1] = 1; stack.push(i + 1); }
    if (py > 0 && !seen[i - W]) { seen[i - W] = 1; stack.push(i - W); }
    if (py < H - 1 && !seen[i + W]) { seen[i + W] = 1; stack.push(i + W); }
  }
  return m;
}

export function maskInvert(m) {
  for (let i = 0; i < m.data.length; i++) m.data[i] = 255 - m.data[i];
  return m;
}

/** Grows the selection by r pixels (a small margin helps the model blend the edit in). */
export function maskGrow(m, r) {
  if (!(r > 0)) return m;
  const src = m.data.slice();
  const W = m.width, H = m.height;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!src[y * W + x]) continue;
      const edge = (x > 0 && !src[y * W + x - 1]) || (x < W - 1 && !src[y * W + x + 1]) || (y > 0 && !src[(y - 1) * W + x]) || (y < H - 1 && !src[(y + 1) * W + x]);
      if (edge) maskDisc(m, x + 0.5, y + 0.5, r, 255);
    }
  }
  return m;
}

/** The selected pixel count. */
export function maskCount(m) {
  let n = 0;
  for (let i = 0; i < m.data.length; i++) if (m.data[i]) n++;
  return n;
}

/** The bounding box of the selection, or null when nothing is selected. */
export function maskBounds(m) {
  let x0 = m.width, y0 = m.height, x1 = -1, y1 = -1;
  for (let y = 0; y < m.height; y++) {
    const row = y * m.width;
    for (let x = 0; x < m.width; x++) {
      if (!m.data[row + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** The mask as RGBA (white where the picture changes, black where it stays), the shape the engine wants. */
export function maskToRgba(m) {
  const out = new Uint8ClampedArray(m.width * m.height * 4);
  for (let i = 0; i < m.data.length; i++) {
    const v = m.data[i] ? 255 : 0;
    out[i * 4] = v; out[i * 4 + 1] = v; out[i * 4 + 2] = v; out[i * 4 + 3] = 255;
  }
  return out;
}

/** A mask scaled to another size (nearest neighbour), used after crop, rotate and size changes. */
export function maskResize(m, w, h) {
  const out = newMask(w, h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(m.height - 1, Math.floor((y * m.height) / h));
    for (let x = 0; x < w; x++) out.data[y * w + x] = m.data[sy * m.width + Math.min(m.width - 1, Math.floor((x * m.width) / w))];
  }
  return out;
}

/* ---------- view: zoom and pan ---------- */

/** The zoom that fits a picture in a box with a margin, never above 1 (no blurry enlargement at start). */
export function fitZoom(imgW, imgH, boxW, boxH, margin = 24) {
  const k = Math.min((boxW - margin * 2) / imgW, (boxH - margin * 2) / imgH);
  return Math.max(0.02, Math.min(1, k));
}

/** Zoom around a screen point: the picture pixel under the pointer stays under the pointer. */
export function zoomAt(view, factor, sx, sy, min = 0.02, max = 32) {
  const z = Math.max(min, Math.min(max, view.zoom * factor));
  const k = z / view.zoom;
  return { zoom: z, x: sx - (sx - view.x) * k, y: sy - (sy - view.y) * k };
}

/** Screen point to picture pixel. */
export const toImage = (view, sx, sy) => [(sx - view.x) / view.zoom, (sy - view.y) / view.zoom];

/* ---------- crop and rotate ---------- */

/** A crop box clamped to the picture, whole pixels, at least 8 by 8. */
export function clampCrop(b, w, h) {
  const x = Math.max(0, Math.min(w - 8, Math.round(b.x)));
  const y = Math.max(0, Math.min(h - 8, Math.round(b.y)));
  return { x, y, w: Math.max(8, Math.min(w - x, Math.round(b.w))), h: Math.max(8, Math.min(h - y, Math.round(b.h))) };
}

/** The size after a rotation by a multiple of 90 degrees. */
export const rotatedSize = (w, h, deg) => (((deg % 360) + 360) % 180 === 90 ? { width: h, height: w } : { width: w, height: h });

/* ---------- history: undo and redo over states of layers ---------- */

/**
 * The edit history. A state is { width, height, layers: [{ id, name, src, visible, opacity, imageId? }] }; `src` is
 * whatever the window draws (a canvas or a bitmap), never changed after it is made, so states share it.
 */
export function createHistory(first, limit = 60) {
  const past = [];
  const future = [];
  let cur = first;
  return {
    get state() { return cur; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    get size() { return past.length + 1; },
    push(next) {
      past.push(cur);
      if (past.length > limit) past.shift();
      future.length = 0;
      cur = next;
      return cur;
    },
    undo() { if (past.length) { future.push(cur); cur = past.pop(); } return cur; },
    redo() { if (future.length) { past.push(cur); cur = future.pop(); } return cur; },
    /** The labels of every step, oldest first, and which one is current (for the history list). */
    steps() { return { items: [...past, cur, ...future.slice().reverse()].map((s) => s.label || ''), current: past.length }; },
    /** Jumps to a step of steps(). */
    go(i) {
      while (past.length > i && past.length) this.undo();
      while (past.length < i && future.length) this.redo();
      return cur;
    }
  };
}

let layerSeq = 0;
/** A new layer record. */
export const layer = (name, src, extra = {}) => ({ id: `l${++layerSeq}`, name, src, visible: true, opacity: 1, ...extra });

/** A state with one change applied to a copy of its layer list. */
export function withLayers(state, fn, label, extra = {}) {
  const layers = fn(state.layers.map((l) => ({ ...l })));
  return { ...state, ...extra, layers, label };
}

/* ---------- words ---------- */

/** "about 40 s", "1 to 3 min": an honest estimate from { seconds, low, high } (low and high optional). */
export function estimateWords(est, t = (k, p) => `${k} ${JSON.stringify(p || {})}`) {
  if (!est || !(est.seconds > 0)) return '';
  const lo = Math.max(1, Math.round(est.low || est.seconds));
  const hi = Math.max(lo, Math.round(est.high || est.seconds));
  if (hi < 90) return lo === hi || hi - lo < 5 ? t('im.est.sec', { n: Math.round(est.seconds) }) : t('im.est.secRange', { a: lo, b: hi });
  const mlo = Math.max(1, Math.round(lo / 60)), mhi = Math.max(mlo, Math.round(hi / 60));
  return mlo === mhi ? t('im.est.min', { n: mlo }) : t('im.est.minRange', { a: mlo, b: mhi });
}

/** Seconds left from the fraction done and the time spent (null until there is enough to say). */
export function remaining(fraction, elapsedMs) {
  if (!(fraction > 0.03) || !(elapsedMs > 1500)) return null;
  return Math.max(0, Math.round((elapsedMs / fraction - elapsedMs) / 1000));
}

/* ---------- chat routing ---------- */

const EDIT_VERBS = [
  // pt
  /^(?:e\s+)?(?:agora\s+|entao\s+|ok\s+|beleza\s+|so\s+|tambem\s+)*(?:deixa|deixe|coloca|coloque|poe|ponha|bota|bote|muda|mude|troca|troque|tira|tire|remove|remova|apaga|apague|adiciona|adicione|acrescenta|acrescente|faz ele|faca ele|faz ela|faca ela|faz o|faz a|transforma|transforme|aumenta|aumente|diminui|diminua|escurece|escureca|clareia|clareie|pinta|pinte|vira|vire|veste|vista|corrige|corrija|envelhece|envelheca|rejuvenesce|rejuvenesca|edita|edite)\b/,
  // en
  /^(?:and\s+)?(?:now\s+|then\s+|ok\s+|also\s+|just\s+)*(?:make (?:it|him|her|them|the)|change|turn|put|add|remove|delete|erase|replace|swap|give (?:him|her|it|them)|paint|color|colour|dress|brighten|darken|fix the (?:light|lighting|colors?)|age (?:him|her|them|me))\b/,
  // es
  /^(?:y\s+)?(?:ahora\s+)?(?:pon|ponle|cambia|quita|elimina|agrega|anade|haz que|hazlo|hazla|convierte|vuelve)\b/,
  // fr
  /^(?:et\s+)?(?:maintenant\s+)?(?:mets|change|enleve|retire|ajoute|rends|transforme|remplace)\b/,
  // de
  /^(?:und\s+)?(?:jetzt\s+)?(?:mach|setze|andere|entferne|fuge|ersetze|gib)\b/,
  // it
  /^(?:e\s+)?(?:ora\s+|adesso\s+)?(?:metti|cambia|togli|rimuovi|aggiungi|rendi|trasforma|sostituisci)\b/,
];
const EDIT_CJK = /(?:にして|に変えて|を消して|を追加|로 바꿔|를 지워|을 지워|추가해|改成|换成|去掉|删除|加上|变成)/;
const EDIT_RU = /^(?:а\s+)?(?:теперь\s+)?(?:сделай|поменяй|измени|убери|удали|добавь|замени)/;

/**
 * Whether a message reads as a change to a picture ("agora deixa o fundo azul", "coloca ele sorrindo",
 * "make the sky purple"), not a question or a new request. Questions are never edits.
 */
export function detectEdit(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 300 || /\?\s*$/.test(raw)) return false;
  const f = fold(raw);
  if (EDIT_VERBS.some((re) => re.test(f))) return true;
  return EDIT_CJK.test(raw) || EDIT_RU.test(raw.toLowerCase());
}

// "edita essa imagem: ...", "edit this picture: ..." (the engine takes the instruction out, src/image/wordedit.js)
const EDIT_PREFIX = /^(?:por favor,?\s+|please\s+|bitte\s+|per favore,?\s+)?(?:edita|edite|editar|edit|modifica|modifique|modify|retouch|retoca|altera|altere|bearbeite|modifie|edite|retouche)\s+(?:essa|esta|esa|this|the|my|minha|mi|cette|la|ma|dieses|das|mein|questa|mia|l')?\s*(?:imagem|imagen|image|picture|photo|foto|fotografia|pic|bild|immagine|figura)\b/;
const EDIT_PREFIX_OTHER = /^(?:この(?:画像|写真)を編集|이\s*(?:이미지|사진)\s*(?:편집|수정)|(?:编辑|修改)(?:这张|这个)?(?:图片|照片|图)|(?:отредактируй|измени|поменяй)\s+(?:эту\s+|это\s+|мою\s+)?(?:картинку|фото|изображение))/;

/** Whether a message starts with an explicit "edit this picture" (then it is an edit even with a long text). */
export function isEditRequest(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 600) return false;
  return EDIT_PREFIX.test(fold(raw)) || EDIT_PREFIX_OTHER.test(raw.toLowerCase());
}

/**
 * The pictures of a conversation's edit chain, from the newest back to the first: [{ id, prompt, words }].
 * Reads the gallery records through meta(id) (an async lookup), at most max steps.
 */
export async function editChain(id, meta, max = 12) {
  const out = [];
  const seen = new Set();
  let cur = id;
  while (cur && !seen.has(cur) && out.length < max) {
    seen.add(cur);
    const m = await meta(cur).catch(() => null);
    if (!m) break;
    out.push({ id: cur, prompt: m.prompt || '', words: m.words || '', route: m.route || '' });
    cur = m.parent || null;
  }
  return out;
}

/** Whether a message asks for something from a reference picture ("this person", "esse produto"). */
export function mentionsReference(text) {
  return /\b(?:dess[ae]|nest[ae]|ess[ae]s?|dest[ae]|this|these|that|the same|mesm[ao]|same)\b.{0,30}\b(?:pessoa|pessoas|produto|personagem|rosto|cara|homem|mulher|crianca|cachorro|gato|person|people|product|character|face|man|woman|dog|cat|logo|garrafa|bottle|tenis|sneaker)\b/.test(fold(text));
}

/**
 * The picture a follow-up edit applies to: only when the newest assistant message is a finished picture (a text
 * answer in between means the talk moved on). Its first picture, or the one the user picked. { id, prompt } or null.
 */
export function lastPicture(messages) {
  for (let i = (messages || []).length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'assistant') continue;
    const pics = (m.images || []).filter((x) => x && x.id && !x.pending && !x.kind);
    if (!pics.length) return null;
    const pick = pics.find((x) => x.picked) || pics[0];
    return { id: pick.id, prompt: pick.prompt || '', fromPhoto: !!pick.fromPhoto };
  }
  return null;
}

/** The short conversation text the prompt writer sees (last few turns, plain). */
export function contextOf(messages, max = 6) {
  return (messages || []).slice(-max).map((m) => `${m.role}: ${String(m.content || '').replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');
}

/** Picture shapes the window offers, and the size words. */
export const ASPECT_CHOICES = ['1:1', '16:9', '9:16', '4:3', '3:4'];

/** Clamp a number. */
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------- editor helpers ---------- */

/** A copy of the layer list with layer i moved one place up (dir 1, drawn later) or down (dir -1). */
export function moveLayer(layers, i, dir) {
  const j = i + dir;
  if (i < 0 || i >= layers.length || j < 0 || j >= layers.length) return layers.slice();
  const out = layers.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/**
 * The area the detail pass (face restore) works on: the marked box with a margin, clamped to the picture,
 * at least 64 pixels a side. `b` is { x, y, w, h } (or maskBounds' { x0, y0, x1, y1 }).
 */
export function detailRegion(b, w, h, pad = 0.15) {
  if (!b) return null;
  const x = b.x ?? b.x0, y = b.y ?? b.y0;
  const bw = b.w ?? b.x1 - b.x0 + 1, bh = b.h ?? b.y1 - b.y0 + 1;
  if (!(bw > 0 && bh > 0)) return null;
  const px = Math.round(bw * pad), py = Math.round(bh * pad);
  let x0 = Math.max(0, Math.round(x) - px), y0 = Math.max(0, Math.round(y) - py);
  let x1 = Math.min(w, Math.round(x + bw) + px), y1 = Math.min(h, Math.round(y + bh) + py);
  const grow = (a0, a1, max) => {
    const target = Math.min(64, max);
    if (a1 - a0 >= target) return [a0, a1];
    const s = Math.max(0, Math.min(max - target, Math.round((a0 + a1) / 2 - target / 2)));
    return [s, s + target];
  };
  [x0, x1] = grow(x0, x1, w);
  [y0, y1] = grow(y0, y1, h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * How many pixels to add on each picked side when expanding the canvas: a share of the picture's size,
 * rounded to 8 pixels (what the model works in) and at most 1024.
 * @param {{ left?: boolean, right?: boolean, top?: boolean, bottom?: boolean }} sides
 */
export function growBy(w, h, sides, share = 0.25) {
  const r8 = (v) => Math.max(8, Math.min(1024, Math.round(v / 8) * 8));
  return {
    left: sides.left ? r8(w * share) : 0, right: sides.right ? r8(w * share) : 0,
    top: sides.top ? r8(h * share) : 0, bottom: sides.bottom ? r8(h * share) : 0
  };
}

/**
 * What the engine gets as the input picture: the gallery id when the document is still exactly one gallery
 * picture (no upload of pixels needed), else null (the window sends the flattened PNG).
 */
export function galleryInput(state) {
  const vis = (state?.layers || []).filter((l) => l.visible);
  if (vis.length !== 1 || state.layers.length !== 1) return null;
  const l = vis[0];
  return l.imageId && l.opacity === 1 && !l.transformed ? { imageId: l.imageId } : null;
}

/** Whether any layer came from a real photo (the engine's content check needs to know). */
export const hasPhoto = (state) => (state?.layers || []).some((l) => l.photo);
