// Click and say: the words a person types or speaks about the part of the page they clicked ("deixa isso maior e
// azul", "make it bold and centered", "sobe isso", "tira isso", "muda o texto para Promoção de hoje") become the
// exact changes of in-place editing (src/devchat/html.js applyEdit), so the source file changes at once, with no
// model. Words it does not understand are handed to the crew (canvas.ask) by the caller.
import { parseStyle } from './html.js';

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const COLORS = [
  [/\b(azul|blue|azul)\b/, '#2563eb'], [/\b(vermelh[oa]|red|roj[oa]|rouge|rot)\b/, '#dc2626'], [/\b(verde|green|vert|grun)\b/, '#16a34a'],
  [/\b(amarel[oa]|yellow|amarill[oa]|jaune|gelb)\b/, '#ca8a04'], [/\b(laranja|orange|naranja)\b/, '#ea580c'], [/\b(rox[oa]|purple|morad[oa]|violet|lila)\b/, '#9333ea'],
  [/\b(rosa|pink|rose)\b/, '#db2777'], [/\b(pret[oa]|black|negr[oa]|noir|schwarz)\b/, '#111827'], [/\b(branc[oa]|white|blanc[oa]?|weiss)\b/, '#ffffff'],
  [/\b(cinza|gr[ae]y|gris|grau)\b/, '#6b7280'], [/\b(dourad[oa]|gold|dorad[oa])\b/, '#b45309']
];
const BIGGER = /\b(maior|aumenta\w*|bigger|larger|grande|mais grande|mas grande|plus grand|grosser)\b/;
const SMALLER = /\b(menor|diminu\w*|smaller|pequen[oa]|mas pequen[oa]|plus petit|kleiner)\b/;
const DEFAULT_SIZE = { h1: 2, h2: 1.5, h3: 1.17, h4: 1, h5: 0.83, h6: 0.67 };

/** The new font size: the current inline one times the factor, else the tag's default size times it. */
export function scaledSize(tag, current, factor) {
  const m = /^(\d+(?:\.\d+)?)(px|rem|em|%)$/.exec(String(current || '').trim());
  if (m) {
    const v = Number(m[1]) * factor;
    return `${m[2] === 'px' ? Math.round(v) : Math.round(v * 100) / 100}${m[2]}`;
  }
  const base = DEFAULT_SIZE[tag] || 1;
  return `${Math.round(base * factor * 100) / 100}em`;
}

/**
 * What the words ask for, as applyEdit changes in order.
 * @param {string} text
 * @param {{ tag?: string, style?: string }} [el] the clicked element's tag and inline style attribute
 * @returns {{ changes: object[], understood: string[] }}
 */
export function understand(text, el = {}) {
  const raw = String(text || '').trim();
  const t = fold(raw);
  const tag = String(el.tag || '').toLowerCase();
  const current = parseStyle(el.style || '');
  const changes = [];
  const understood = [];
  // a new text: "muda o texto para X", "change the text to X", "escreve X"
  const newText = /(?:(?:muda|troca|altera|change|cambia|replace)\s+(?:o\s+|el\s+|the\s+)?(?:texto|text|titulo|title)\s+(?:para|por|to|a)|(?:escreve|write|escribe))\s+["“]?(.+?)["”]?\s*$/i.exec(raw);
  if (newText) { changes.push({ text: newText[1].trim() }); understood.push('text'); return { changes, understood }; }
  if (/\b(remove|apaga|tira|exclui|delete|borra|elimina|supprime|loscht)\b/.test(t)) { changes.push({ remove: true }); understood.push('remove'); return { changes, understood }; }
  const style = {};
  const big = BIGGER.test(t);
  const small = SMALLER.test(t);
  if (big !== small) { style['font-size'] = scaledSize(tag, current.get('font-size'), big ? 1.25 : 0.8); understood.push(big ? 'bigger' : 'smaller'); }
  const color = COLORS.find(([re]) => re.test(t));
  if (color) {
    const bg = /\b(fundo|background|fondo|fond|hintergrund)\b/.test(t);
    style[bg ? 'background-color' : 'color'] = color[1];
    understood.push(`${bg ? 'background' : 'color'} ${color[1]}`);
  }
  if (/\b(negrito|bold|negrita|gras|fett)\b/.test(t)) { style['font-weight'] = '700'; understood.push('bold'); }
  if (/\b(italico|italic|cursiva|kursiv)\b/.test(t)) { style['font-style'] = 'italic'; understood.push('italic'); }
  if (/\b(centraliza\w*|centro|center|centered|centra\w*|centre)\b/.test(t)) { style['text-align'] = 'center'; understood.push('center'); }
  if (/\b(arredonda\w*|rounded|redondead[oa])\b/.test(t)) { style['border-radius'] = '12px'; understood.push('rounded'); }
  if (Object.keys(style).length) changes.push({ style });
  if (/\b(sobe|para cima|move up|mais para cima|arriba|sube)\b/.test(t)) { changes.push({ move: 'up' }); understood.push('move up'); }
  else if (/\b(desce|para baixo|move down|abajo|baja)\b/.test(t)) { changes.push({ move: 'down' }); understood.push('move down'); }
  return { changes, understood };
}
