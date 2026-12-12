// 3D models from words, made of simple solids: the request names an object ("uma cadeira", "a red car", "un arbre")
// and this file builds a clean low poly model of it with sensible proportions, colors from the words ("vermelha",
// "de madeira") and small seeded variations, so two requests do not give the same chair. Thirty kinds of objects are
// known in the 10 app languages; anything else becomes a plain sculpture on a stand and says so (matched: false), so
// the window can offer the picture route instead. Pure functions, no node: imports.
import { createMesh, addPart, box, lathe, cylinder, cone, sphere, torus, standOnFloor, finish } from './mesh.js';

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function hashText(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

const C = {
  wood: [0.55, 0.36, 0.2], darkwood: [0.36, 0.22, 0.12], metal: [0.62, 0.64, 0.67], white: [0.92, 0.92, 0.9], black: [0.12, 0.12, 0.13],
  red: [0.78, 0.16, 0.14], blue: [0.18, 0.36, 0.75], green: [0.22, 0.58, 0.28], yellow: [0.93, 0.78, 0.2], orange: [0.92, 0.5, 0.16],
  purple: [0.5, 0.28, 0.66], pink: [0.92, 0.55, 0.66], brown: [0.48, 0.3, 0.17], gray: [0.5, 0.5, 0.52], gold: [0.85, 0.66, 0.24],
  leaf: [0.2, 0.52, 0.24], glass: [0.62, 0.8, 0.86], skin: [0.94, 0.78, 0.62], fabric: [0.42, 0.46, 0.55],
};
// color words in the 10 languages (folded)
const COLOR_WORDS = {
  red: ['vermelh', 'red', 'rojo', 'roja', 'rouge', 'rot', 'ross', '赤', '빨간', '红', 'красн'],
  blue: ['azul', 'blue', 'bleu', 'blau', 'blu', '青', '파란', '蓝', 'син', 'голуб'],
  green: ['verde', 'green', 'vert', 'grun', '緑', '초록', '녹색', '绿', 'зелен'],
  yellow: ['amarel', 'yellow', 'amarill', 'jaune', 'gelb', 'giall', '黄', '노란', 'желт'],
  orange: ['laranja', 'orange', 'naranja', 'arancion', 'オレンジ', '주황', '橙', 'оранж'],
  purple: ['roxo', 'roxa', 'purple', 'violet', 'morad', 'lila', 'viola', '紫', '보라', 'фиолет'],
  pink: ['rosa', 'pink', 'rose', 'ピンク', '분홍', '粉', 'розов'],
  white: ['branc', 'white', 'blanc', 'weiss', 'bianc', '白', '흰', 'бел'],
  black: ['pret', 'black', 'negr', 'noir', 'schwarz', 'ner', '黒', '검은', '黑', 'черн'],
  gray: ['cinza', 'gray', 'grey', 'gris', 'grau', 'grigi', '灰', '회색', 'сер'],
  brown: ['marrom', 'castanh', 'brown', 'marron', 'braun', '茶色', '갈색', '棕', 'коричн'],
  gold: ['dourad', 'gold', 'dorad', 'dore', 'oro', '金', '금색', 'золот'],
  wood: ['madeira', 'wood', 'madera', 'bois', 'holz', 'legno', '木', '나무로', '木制', 'дерев'],
  metal: ['metal', 'aco', 'steel', 'acero', 'acier', 'stahl', 'acciaio', '金属', '금속', '金属', 'металл', 'стал'],
  glass: ['vidro', 'glass', 'vidrio', 'verre', 'vetro', 'ガラス', '유리', '玻璃', 'стекл'],
};

/** Where a word (or the start of a longer word) is in folded text: Latin words start at a word edge, short ones
 * (three letters or less) must be whole; other scripts match anywhere. -1 when missing. */
function wordAt(f, w) {
  if (!/^[a-z ]+$/.test(w)) return f.indexOf(w);
  const re = new RegExp(`(?:^|[^a-z])${w}${w.length <= 3 ? '(?![a-z])' : ''}`);
  const m = re.exec(f);
  return m ? m.index + (m[0].length - w.length) : -1;
}

/** The color the words ask for, or null. Earliest word wins. */
export function colorOf(text) {
  const f = fold(text);
  let best = null;
  for (const [name, words] of Object.entries(COLOR_WORDS)) {
    for (const w of words) {
      const i = wordAt(f, fold(w));
      if (i >= 0 && (!best || i < best.i)) best = { i, name };
    }
  }
  return best ? best.name : null;
}

const P = (m, part, at, color, rot) => addPart(m, part, { at, color, rot });
const legs = (m, w, d, h, r, color, inset = 0.04, square = true) => {
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const at = [sx * (w / 2 - inset), h / 2, sz * (d / 2 - inset)];
    P(m, square ? box([r * 2, h, r * 2]) : cylinder(r, h, 12), at, color);
  }
};
const prism = (w, h, d) => {
  // a roof: triangle in x-y, extruded along z
  const x = w / 2; const z = d / 2;
  const s = Math.hypot(x, h);
  const nl = [-h / s, x / s, 0]; const nr = [h / s, x / s, 0];
  const verts = [[-x, 0, -z], [0, h, -z], [0, h, z], [-x, 0, z], [x, 0, -z], [x, 0, z], [0, h, z], [0, h, -z],
    [-x, 0, z], [0, h, z], [x, 0, z], [-x, 0, -z], [x, 0, -z], [0, h, -z], [-x, 0, -z], [-x, 0, z], [x, 0, z], [x, 0, -z]];
  const normals = [nl, nl, nl, nl, nr, nr, nr, nr, [0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, -1], [0, 0, -1], [0, 0, -1], [0, -1, 0], [0, -1, 0], [0, -1, 0], [0, -1, 0]];
  const tris = [[0, 1, 2], [0, 2, 3], [4, 5, 6], [4, 6, 7], [8, 10, 9], [11, 13, 12], [14, 16, 15], [14, 17, 16]];
  return { verts, normals, tris };
};
const hollow = (outer, wall = 0.012) => {
  // a vessel: the outer profile, the rim, then the inner wall down to the floor
  const inner = outer.slice(1).map(([r, y]) => [Math.max(0.001, r - wall), y]).reverse();
  const top = outer[outer.length - 1];
  return lathe([[0.0001, outer[0][1]], ...outer, [top[0] - wall, top[1]], ...inner.slice(1), [0.0001, outer[0][1] + wall]], 32, { capBottom: false, capTop: false });
};

/** Every object: words (folded) in the 10 languages and how to build it. */
export const OBJECTS = [
  { id: 'chair', words: ['cadeira', 'chair', 'silla', 'chaise', 'stuhl', 'sedia', 'стул', '椅子', '의자'], build(m, r, c) {
    const wood = c || C.wood; const w = 0.44 + r() * 0.06; const d = 0.42 + r() * 0.06; const seat = 0.45;
    legs(m, w, d, seat, 0.02, wood);
    P(m, box([w, 0.04, d]), [0, seat + 0.02, 0], wood);
    const back = 0.4 + r() * 0.15;
    for (const sx of [-1, 1]) P(m, box([0.04, back, 0.04]), [sx * (w / 2 - 0.04), seat + 0.04 + back / 2, -d / 2 + 0.04], wood);
    const slats = r() < 0.5 ? 1 : 3;
    for (let i = 0; i < slats; i++) P(m, box([w - 0.08, slats === 1 ? back * 0.45 : 0.05, 0.025]), [0, seat + 0.04 + back - (slats === 1 ? back * 0.25 : 0.05 + i * 0.12), -d / 2 + 0.04], wood);
  } },
  { id: 'table', words: ['mesa', 'table', 'tisch', 'tavolo', 'стол', 'テーブル', '机', '테이블', '桌'], build(m, r, c) {
    const wood = c || C.wood; const w = 1.2 + r() * 0.5; const d = 0.7 + r() * 0.2; const h = 0.74;
    legs(m, w, d, h - 0.04, 0.03, wood, 0.08, r() < 0.6);
    P(m, box([w, 0.04, d]), [0, h - 0.02, 0], wood);
    P(m, box([w - 0.2, 0.08, 0.02]), [0, h - 0.08, d / 2 - 0.09], wood);
    P(m, box([w - 0.2, 0.08, 0.02]), [0, h - 0.08, -d / 2 + 0.09], wood);
  } },
  { id: 'stool', words: ['banquinho', 'banqueta', 'stool', 'taburete', 'tabouret', 'hocker', 'sgabello', 'табурет', 'スツール', '스툴', '凳'], build(m, r, c) {
    const col = c || C.wood; const h = 0.5 + r() * 0.2;
    P(m, cylinder(0.17, 0.04, 28), [0, h, 0], col);
    for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; P(m, cylinder(0.018, h, 10), [Math.cos(a) * 0.12, h / 2, Math.sin(a) * 0.12], col, [Math.sin(a) * 0.08, 0, -Math.cos(a) * 0.08]); }
  } },
  { id: 'cup', words: ['xicara', 'caneca', 'copo', 'cup', 'mug', 'taza', 'tasse', 'becher', 'tazza', 'чашк', 'кружк', 'カップ', 'マグ', '컵', '머그', '杯'], build(m, r, c) {
    const col = c || [C.white, C.blue, C.red, C.yellow][Math.floor(r() * 4)]; const h = 0.1; const rad = 0.042;
    P(m, hollow([[rad * 0.85, 0], [rad, 0.01], [rad, h]]), [0, 0, 0], col);
    P(m, torus(0.028, 0.007, 20, 8), [rad + 0.012, h * 0.52, 0], col, [Math.PI / 2, 0, 0]);
  } },
  { id: 'bowl', words: ['tigela', 'bowl', 'cuenco', 'bol', 'schussel', 'ciotola', 'миск', 'ボウル', '그릇', '碗'], build(m, r, c) {
    const col = c || C.white; const prof = [];
    for (let i = 0; i <= 8; i++) { const a = (i / 8) * Math.PI / 2; prof.push([0.04 + Math.sin(a) * 0.08, (1 - Math.cos(a)) * 0.07]); }
    P(m, hollow(prof, 0.006), [0, 0, 0], col);
  } },
  { id: 'vase', words: ['vaso', 'jarro', 'vase', 'jarron', 'florero', 'ваза', '花瓶', '꽃병'], build(m, r, c) {
    const col = c || [C.blue, C.white, C.orange][Math.floor(r() * 3)]; const prof = []; const b = 0.08 + r() * 0.04;
    for (let i = 0; i <= 12; i++) { const t = i / 12; prof.push([0.03 + b * Math.sin(Math.PI * (0.15 + t * 0.85)) * (1 - t * 0.5) + (t > 0.85 ? (t - 0.85) * 0.25 : 0), t * 0.32]); }
    P(m, hollow(prof, 0.006), [0, 0, 0], col);
  } },
  { id: 'bottle', words: ['garrafa', 'bottle', 'botella', 'bouteille', 'flasche', 'bottiglia', 'бутылк', 'ボトル', '瓶', '병'], build(m, r, c) {
    const col = c || C.green;
    P(m, lathe([[0.0001, 0], [0.035, 0], [0.037, 0.005], [0.037, 0.18], [0.03, 0.22], [0.013, 0.26], [0.013, 0.3], [0.0001, 0.3]], 28), [0, 0, 0], col);
    P(m, cylinder(0.015, 0.02, 16), [0, 0.305, 0], C.gold);
  } },
  { id: 'lamp', words: ['luminaria', 'abajur', 'lampada', 'lamp', 'lampara', 'lampe', 'lampada', 'лампа', '照明', 'ランプ', '램프', '台灯', '灯'], build(m, r, c) {
    const col = c || C.white; const h = 0.45 + r() * 0.15;
    P(m, cylinder(0.09, 0.03, 28), [0, 0.015, 0], C.metal);
    P(m, cylinder(0.01, h, 10), [0, h / 2 + 0.03, 0], C.metal);
    P(m, lathe([[0.15, 0], [0.08, 0.18]], 28, { capBottom: false, capTop: false }), [0, h - 0.05, 0], col);
    P(m, sphere(0.03, 12), [0, h - 0.02, 0], C.yellow);
  } },
  { id: 'house', words: ['casa', 'house', 'maison', 'haus', 'дом', '家', '집', '房子', 'cabana', 'cabin', 'chale'], build(m, r, c) {
    const wall = c || [C.white, [0.93, 0.85, 0.7], [0.75, 0.5, 0.4]][Math.floor(r() * 3)]; const w = 6 + r() * 2; const d = 5 + r() * 2; const h = 3;
    P(m, box([w, h, d]), [0, h / 2, 0], wall);
    P(m, prism(w + 0.6, 1.8 + r(), d + 0.6), [0, h, 0], C.red);
    P(m, box([1, 2, 0.1]), [0, 1, d / 2 + 0.03], C.darkwood);
    for (const sx of [-1, 1]) P(m, box([1.1, 0.9, 0.1]), [sx * w / 4 + sx * 0.2, 1.8, d / 2 + 0.03], C.glass);
    P(m, box([0.6, 1.6, 0.6]), [w / 4, h + 1.2, -d / 6], C.gray);
  } },
  { id: 'tree', words: ['arvore', 'pinheiro', 'tree', 'arbol', 'pino', 'arbre', 'sapin', 'baum', 'tanne', 'albero', 'дерев', 'ель', 'елк', '樹', 'ツリー', '나무', '树'], build(m, r, c, f) {
    const pine = /pinheiro|pino|sapin|tanne|ель|елк|pine|natal|christmas/.test(f) || r() < 0.4;
    const h = 2.5 + r() * 1.5;
    P(m, cylinder(0.14, h * 0.4, 12), [0, h * 0.2, 0], C.brown);
    if (pine) for (let i = 0; i < 3; i++) P(m, cone(0.9 - i * 0.22, 1.1, 16), [0, h * 0.35 + i * 0.6 + 0.55, 0], c || C.leaf);
    else { P(m, sphere(0.95, 16, { squash: 0.85 }), [0, h * 0.55 + 0.5, 0], c || C.leaf); P(m, sphere(0.6, 14), [0.5, h * 0.5 + 0.3, 0.3], c || C.leaf); P(m, sphere(0.55, 14), [-0.5, h * 0.5 + 0.4, -0.2], c || C.leaf); }
  } },
  { id: 'snowman', words: ['boneco de neve', 'snowman', 'muneco de nieve', 'bonhomme de neige', 'schneemann', 'pupazzo di neve', 'снегов', '雪だるま', '눈사람', '雪人'], build(m, r, c) {
    P(m, sphere(0.4, 20), [0, 0.38, 0], C.white); P(m, sphere(0.3, 20), [0, 0.95, 0], C.white); P(m, sphere(0.21, 18), [0, 1.38, 0], C.white);
    P(m, cone(0.04, 0.22, 10), [0, 1.4, 0.3], C.orange, [Math.PI / 2, 0, 0]);
    for (const sx of [-1, 1]) P(m, sphere(0.025, 8), [sx * 0.07, 1.46, 0.18], C.black);
    P(m, cylinder(0.15, 0.22, 20), [0, 1.67, 0], c || C.black); P(m, cylinder(0.24, 0.02, 20), [0, 1.56, 0], c || C.black);
  } },
  { id: 'rocket', words: ['foguete', 'rocket', 'cohete', 'fusee', 'rakete', 'razzo', 'ракет', 'ロケット', '로켓', '火箭'], build(m, r, c) {
    const col = c || C.white; const h = 2.2;
    P(m, lathe([[0.0001, 0], [0.22, 0], [0.26, 0.3], [0.26, h - 0.4], [0.0001, h + 0.25]], 28), [0, 0.3, 0], col);
    P(m, cone(0.27, 0.6, 28), [0, h + 0.05, 0], C.red);
    for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; P(m, box([0.04, 0.6, 0.35]), [Math.cos(a) * 0.32, 0.55, Math.sin(a) * 0.32], C.red, [0, -a, 0]); }
    P(m, cylinder(0.09, 0.03, 20), [0, h * 0.62, 0.25], C.glass, [Math.PI / 2, 0, 0]);
    P(m, cone(0.16, 0.3, 20), [0, 0.15, 0], C.gray, [Math.PI, 0, 0]);
  } },
  { id: 'car', words: ['carro', 'automovel', 'car', 'coche', 'auto', 'voiture', 'wagen', 'macchina', 'машин', 'автомоб', '車', '자동차', '汽车', '车'], build(m, r, c) {
    const col = c || [C.red, C.blue, C.yellow, C.white][Math.floor(r() * 4)];
    P(m, box([4, 0.7, 1.8]), [0, 0.65, 0], col);
    P(m, box([2.1, 0.6, 1.6]), [-0.2, 1.3, 0], col);
    P(m, box([2.0, 0.48, 1.62]), [-0.2, 1.3, 0], C.glass);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) P(m, cylinder(0.36, 0.26, 20), [sx * 1.3, 0.36, sz * 0.86], C.black, [Math.PI / 2, 0, 0]);
    for (const sz of [-1, 1]) { P(m, box([0.05, 0.14, 0.3]), [2.0, 0.75, sz * 0.6], C.yellow); P(m, box([0.05, 0.14, 0.3]), [-2.0, 0.75, sz * 0.6], C.red); }
  } },
  { id: 'sofa', words: ['sofa', 'couch', 'canape', 'divano', 'диван', 'ソファ', '소파', '沙发'], build(m, r, c) {
    const col = c || C.fabric; const w = 2 + r() * 0.4;
    P(m, box([w, 0.3, 0.9]), [0, 0.25, 0], col);
    P(m, box([w, 0.5, 0.22]), [0, 0.65, -0.34], col);
    for (const sx of [-1, 1]) P(m, box([0.22, 0.6, 0.9]), [sx * (w / 2 - 0.11), 0.4, 0], col);
    const n = 2 + Math.floor(r() * 2); const cw = (w - 0.44) / n;
    for (let i = 0; i < n; i++) P(m, box([cw - 0.03, 0.14, 0.66]), [-w / 2 + 0.22 + cw * (i + 0.5), 0.47, 0.08], col.map((x) => Math.min(1, x * 1.12)));
    legs(m, w, 0.9, 0.1, 0.03, C.darkwood, 0.08);
  } },
  { id: 'bed', words: ['cama', 'bed', 'lit', 'bett', 'letto', 'кроват', 'ベッド', '침대', '床'], build(m, r, c) {
    const col = c || C.white;
    P(m, box([1.6, 0.3, 2.1]), [0, 0.25, 0], C.wood);
    P(m, box([1.52, 0.22, 2]), [0, 0.5, 0.02], col);
    P(m, box([0.6, 0.12, 0.35]), [-0.38, 0.67, -0.75], C.white); P(m, box([0.6, 0.12, 0.35]), [0.38, 0.67, -0.75], C.white);
    P(m, box([1.6, 0.9, 0.08]), [0, 0.55, -1.05], C.wood);
    P(m, box([1.54, 0.06, 1.3]), [0, 0.62, 0.35], C.blue);
  } },
  { id: 'castle', words: ['castelo', 'castle', 'castillo', 'chateau', 'burg', 'schloss', 'castello', 'замок', '城', '성', '城堡'], build(m, r, c) {
    const col = c || C.gray; const s = 6;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { P(m, cylinder(0.9, 5, 20), [sx * s / 2, 2.5, sz * s / 2], col); P(m, cone(1.1, 1.8, 20), [sx * s / 2, 5.9, sz * s / 2], C.red); }
    for (const [w, d, x, z] of [[s, 0.6, 0, -s / 2], [s, 0.6, 0, s / 2], [0.6, s, -s / 2, 0], [0.6, s, s / 2, 0]]) P(m, box([w, 3.4, d]), [x, 1.7, z], col);
    for (let i = 0; i < 5; i++) P(m, box([0.5, 0.5, 0.7]), [-s / 2 + 1 + i * 1, 3.65, s / 2], col);
    P(m, box([1.4, 2, 0.1]), [0, 1, s / 2 + 0.32], C.darkwood);
    P(m, box([2.5, 6, 2.5]), [0, 3, 0], col); P(m, prism(2.9, 1.6, 2.9), [0, 6, 0], C.red);
  } },
  { id: 'tower', words: ['torre', 'tower', 'tour', 'turm', 'башн', '塔', '타워', '탑'], build(m, r, c) {
    const col = c || C.gray; const h = 8 + r() * 4;
    P(m, cylinder(1.2, h, 24), [0, h / 2, 0], col);
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; P(m, box([0.4, 0.6, 0.4]), [Math.cos(a) * 1.15, h + 0.3, Math.sin(a) * 1.15], col, [0, -a, 0]); }
    for (let i = 0; i < 3; i++) P(m, box([0.3, 0.7, 0.1]), [0, 2 + i * (h / 3.5), 1.2], C.black);
  } },
  { id: 'mushroom', words: ['cogumelo', 'mushroom', 'seta', 'hongo', 'champignon', 'pilz', 'fungo', 'гриб', 'きのこ', '버섯', '蘑菇'], build(m, r, c) {
    P(m, lathe([[0.0001, 0], [0.09, 0], [0.07, 0.15], [0.08, 0.25], [0.0001, 0.25]], 20), [0, 0, 0], C.white);
    const prof = []; for (let i = 0; i <= 8; i++) { const a = (i / 8) * Math.PI / 2; prof.push([Math.max(0.0001, Math.cos(a) * 0.26), Math.sin(a) * 0.17]); }
    P(m, lathe([[0.0001, 0], ...prof], 28, { capTop: false }), [0, 0.24, 0], c || C.red);
    for (let i = 0; i < 6; i++) { const a = r() * Math.PI * 2; const rr = 0.08 + r() * 0.1; P(m, sphere(0.022, 8), [Math.cos(a) * rr, 0.24 + Math.sqrt(Math.max(0, 1 - (rr / 0.26) ** 2)) * 0.17, Math.sin(a) * rr], C.white); }
  } },
  { id: 'robot', words: ['robo', 'robot', 'roboter', 'робот', 'ロボット', '로봇', '机器人'], build(m, r, c) {
    const col = c || C.metal;
    P(m, box([0.6, 0.7, 0.35]), [0, 1.05, 0], col); P(m, box([0.4, 0.34, 0.34]), [0, 1.62, 0], col);
    for (const sx of [-1, 1]) { P(m, sphere(0.05, 10), [sx * 0.09, 1.65, 0.17], C.blue); P(m, box([0.14, 0.6, 0.14]), [sx * 0.39, 1.05, 0], col); P(m, box([0.17, 0.7, 0.17]), [sx * 0.16, 0.35, 0], col); }
    P(m, cylinder(0.012, 0.18, 8), [0, 1.88, 0], col); P(m, sphere(0.035, 10), [0, 1.98, 0], C.red);
    P(m, box([0.3, 0.2, 0.02]), [0, 1.1, 0.18], C.black);
  } },
  { id: 'donut', words: ['rosquinha', 'donut', 'doughnut', 'rosquilla', 'beignet', 'krapfen', 'ciambella', 'пончик', 'ドーナツ', '도넛', '甜甜圈'], build(m, r, c) {
    P(m, torus(0.06, 0.035, 32, 16), [0, 0.035, 0], [0.82, 0.6, 0.36]);
    P(m, torus(0.06, 0.03, 32, 12), [0, 0.045, 0], c || C.pink);
  } },
  { id: 'planet', words: ['planeta', 'planet', 'planete', 'pianeta', 'планет', '惑星', '행성', '行星', 'saturno', 'saturn'], build(m, r, c) {
    P(m, sphere(1, 32), [0, 1.3, 0], c || C.orange);
    P(m, torus(1.7, 0.18, 48, 6), [0, 1.3, 0], C.gold, [0.35, 0, 0.2]);
  } },
  { id: 'bookshelf', words: ['estante', 'bookshelf', 'shelf', 'librero', 'etagere', 'bibliotheque', 'regal', 'scaffale', 'libreria', 'полк', 'стеллаж', '本棚', '책장', '书架'], build(m, r, c) {
    const col = c || C.wood; const w = 1; const h = 1.8; const d = 0.32;
    for (const sx of [-1, 1]) P(m, box([0.03, h, d]), [sx * (w / 2 - 0.015), h / 2, 0], col);
    for (let i = 0; i <= 4; i++) P(m, box([w, 0.03, d]), [0, 0.015 + i * (h - 0.03) / 4, 0], col);
    P(m, box([w, h, 0.01]), [0, h / 2, -d / 2], col);
    const books = [C.red, C.blue, C.green, C.yellow, C.purple, C.orange];
    for (let s = 0; s < 4; s++) { let x = -w / 2 + 0.05; while (x < w / 2 - 0.12) { const bw = 0.03 + r() * 0.03; const bh = 0.24 + r() * 0.12; P(m, box([bw, bh, 0.22]), [x + bw / 2, 0.03 + s * (h - 0.03) / 4 + bh / 2, 0], books[Math.floor(r() * books.length)]); x += bw + 0.004; if (r() < 0.06) x += 0.08; } }
  } },
  { id: 'sword', words: ['espada', 'sword', 'epee', 'schwert', 'spada', 'меч', '剣', '검', '剑'], build(m, r, c) {
    P(m, box([0.06, 0.8, 0.008]), [0, 0.6, 0], c || C.metal); P(m, cone(0.03, 0.08, 4), [0, 1.04, 0], c || C.metal, [0, Math.PI / 4, 0]);
    P(m, box([0.24, 0.03, 0.04]), [0, 0.19, 0], C.gold); P(m, cylinder(0.016, 0.16, 10), [0, 0.09, 0], C.brown); P(m, sphere(0.025, 10), [0, 0, 0], C.gold);
  } },
  { id: 'boat', words: ['barco', 'boat', 'bateau', 'boot', 'barca', 'лодк', 'корабл', '船', '보트', '배'], build(m, r, c) {
    P(m, lathe([[0.0001, 0], [0.4, 0.05], [0.55, 0.35], [0.0001, 0.35]], 4), [0, 0, 0], c || C.wood, [0, Math.PI / 4, 0]);
    P(m, box([1.6, 0.04, 0.55]), [0, 0.35, 0], C.darkwood);
    P(m, cylinder(0.025, 1.6, 10), [0, 1.15, 0], C.darkwood);
    P(m, prism(0.9, 1.2, 0.02), [0.48, 0.5, 0], C.white, [0, 0, 0]);
  } },
  { id: 'heart', words: ['coracao', 'heart', 'corazon', 'coeur', 'herz', 'cuore', 'сердц', 'ハート', '하트', '心'], build(m, r, c) {
    const col = c || C.red;
    P(m, sphere(0.3, 20), [-0.2, 0.75, 0], col); P(m, sphere(0.3, 20), [0.2, 0.75, 0], col);
    P(m, cone(0.43, 0.75, 24), [0, 0.42, 0], col, [Math.PI, 0, 0]);
  } },
  { id: 'pyramid', words: ['piramide', 'pyramid', 'pyramide', 'пирамид', 'ピラミッド', '피라미드', '金字塔'], build(m, r, c) { P(m, cone(1.4, 1.6, 4), [0, 0.8, 0], c || C.yellow, [0, Math.PI / 4, 0]); } },
  { id: 'cube', words: ['cubo', 'cube', 'wurfel', 'куб', '立方体', '큐브', '正方体', 'caixa', 'box', 'caja', 'boite', 'kiste', 'scatola', 'коробк', '箱', '상자', '盒'], build(m, r, c) { P(m, box([1, 1, 1]), [0, 0.5, 0], c || C.blue); } },
  { id: 'sphere', words: ['esfera', 'bola', 'sphere', 'ball', 'pelota', 'boule', 'balle', 'kugel', 'ball', 'palla', 'сфер', 'мяч', 'шар', '球', '공'], build(m, r, c) { P(m, sphere(0.5, 32), [0, 0.5, 0], c || C.orange); } },
  { id: 'cylinder', words: ['cilindro', 'cylinder', 'cylindre', 'zylinder', 'цилиндр', '円柱', '원기둥', '圆柱'], build(m, r, c) { P(m, cylinder(0.4, 1, 32), [0, 0.5, 0], c || C.green); } },
  { id: 'torus', words: ['toro', 'torus', 'anel', 'ring', 'anillo', 'anneau', 'anello', 'кольц', 'тор', 'リング', '링', '圆环'], build(m, r, c) { P(m, torus(0.5, 0.18, 40, 16), [0, 0.18, 0], c || C.gold, [0, 0, 0]); } },
];

/** Which object the words name (earliest mention wins), or null. */
export function findObject(text) {
  const f = fold(text);
  let best = null;
  for (const o of OBJECTS) {
    for (const w of o.words) {
      const fw = fold(w);
      const i = wordAt(f, fw);
      if (i >= 0 && (!best || i < best.i || (i === best.i && fw.length > best.len))) best = { i, len: fw.length, o };
    }
  }
  return best ? best.o : null;
}

/**
 * Words to a model.
 * @param {string} text
 * @param {{ seed?: number }} [o]
 * @returns {{ mesh: ReturnType<typeof finish>, object: string, matched: boolean, color: string|null, seed: number }}
 */
export function shapeFromText(text, o = {}) {
  const f = fold(text);
  const seed = Number.isInteger(o.seed) ? o.seed >>> 0 : hashText(f);
  const r = rng(seed);
  const colorName = colorOf(text);
  const color = colorName ? C[colorName] : null;
  const obj = findObject(text);
  const m = createMesh();
  if (obj) obj.build(m, r, color, f);
  else {
    // unknown: a smooth sculpture on a stand (the picture route makes a better guess)
    P(m, cylinder(0.3, 0.1, 28), [0, 0.05, 0], C.gray);
    const prof = [];
    for (let i = 0; i <= 14; i++) { const t = i / 14; prof.push([Math.max(0.0001, Math.sin(Math.PI * t) * (0.18 + 0.08 * Math.sin(t * 9 + r() * 6))), t * 0.8]); }
    P(m, lathe(prof, 28, { capBottom: false, capTop: false }), [0, 0.1, 0], color || C.white);
  }
  standOnFloor(m);
  return { mesh: finish(m), object: obj ? obj.id : 'sculpture', matched: !!obj, color: colorName, seed };
}
