// "Design from a description": a person writes how a document should look ("um relatorio elegante azul
// marinho com detalhes dourados, fonte serifada, capa cheia, rodape com numero de pagina") and gets a template
// of the template engine (src/files/template.js): colors, fonts, type size, cover, headings, tables, header and
// footer, columns. The words are read here, in Portuguese, English, Spanish, French, German and Italian, with
// no model, so it works the same on every computer and gives the same template for the same words. A person's
// own templates (designed here or edited) are checked by normalizeTemplate before they are saved.
// Isomorphic (no node: imports).
import { getTemplate, TEMPLATES } from './templates/index.js';
import { mix, inkOn, contrast } from './design.js';

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Color words (folded) to a color, most specific first. */
const COLORS = [
  [/\b(azul[- ]marinho|marinho|navy( blue)?|bleu marine|azul marino|marineblau|blu navy)\b/, '#1f2f4f', 'navy'],
  [/\b(azul[- ]petroleo|petroleo|teal|turquesa|turquoise|petrol(blau)?|ottanio)\b/, '#0f5e66', 'teal'],
  [/\b(verde[- ]musgo|musgo|olive|oliva|moss)\b/, '#4d5b2a', 'olive'],
  [/\b(esmeralda|emerald|smeraldo|smaragd)\b/, '#047857', 'emerald'],
  [/\b(vinho|bordo|bordeaux|burgundy|borgonha|granate|weinrot|bordeaux)\b/, '#6d1a2a', 'burgundy'],
  [/\b(dourad[oa]s?|ouro|gold(en)?|dorad[oa]s?|dore[es]?|oro|golden|(?<=\b(?:et|en|d) )or)\b/, '#b8902f', 'gold'],
  [/\b(prateado|silver|plata|argent|silber|argento)\b/, '#8a9199', 'silver'],
  [/\b(azul|blue|bleu|blau|blu)\b/, '#1d4ed8', 'blue'],
  [/\b(verde|green|vert|grun|grune[nr]?)\b/, '#166534', 'green'],
  [/\b(vermelh[oa]|red|rojo|rouge|rot|rosso)\b/, '#b91c1c', 'red'],
  [/\b(roxo|purpura|purple|violeta|violet|lila|viola)\b/, '#6b21a8', 'purple'],
  [/\b(laranja|orange|naranja|arancione)\b/, '#c2410c', 'orange'],
  [/\b(rosa|pink|rose)\b/, '#be185d', 'pink'],
  [/\b(marrom|castanho|brown|marron|cafe|braun|marrone)\b/, '#6b4226', 'brown'],
  [/\b(cinza|grafite|gray|grey|gris|grau|grigio|graphite)\b/, '#374151', 'gray'],
  [/\b(preto|black|negro|noir|schwarz|nero)\b/, '#111111', 'black'],
  [/\b(amarelo|yellow|amarillo|jaune|gelb|giallo)\b/, '#ca8a04', 'yellow']
];
const has = (t, re) => re.test(t);

/** The palette words of a description in the order they appear: [{ hex, name, at }]. */
export function colorWords(text) {
  const t = fold(text);
  const out = [];
  let rest = t;
  for (const [re, hex, name] of COLORS) {
    const g = new RegExp(re.source, 'g');
    let m;
    while ((m = g.exec(rest))) {
      out.push({ hex, name, at: m.index });
      // blank the words so "azul marinho" does not also count as "azul"
      rest = rest.slice(0, m.index) + ' '.repeat(m[0].length) + rest.slice(m.index + m[0].length);
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

const CATEGORY_WORDS = [
  [/\b(curriculo|resume|cv|lebenslauf|curriculum)\b/, 'resume-navy'],
  [/\b(fatura|nota fiscal|invoice|factura|facture|rechnung|fattura|orcamento)\b/, 'invoice-minimal'],
  [/\b(certificado|certificate|certificat|urkunde|attestato|diploma)\b/, null],
  [/\b(carta|letter|lettre|brief|lettera|oficio)\b/, null],
  [/\b(artigo|article|paper|artikel|articolo)\b/, null]
];

/**
 * A template from a description.
 * @param {string} description
 * @param {{ name?: string }} [o]
 * @returns {{ template: object, understood: string[] }}
 */
export function designFromDescription(description, o = {}) {
  const text = String(description || '').slice(0, 2000);
  const t = fold(text);
  if (!t.trim()) throw Object.assign(new Error('describe the look first (colors, mood, cover, header or footer)'), { code: 'bad_request' });
  const understood = [];
  // the base: a bundled template of the kind of document named, else the navy report
  let base = getTemplate('report-navy');
  for (const [re, id] of CATEGORY_WORDS) {
    if (!has(t, re)) continue;
    const cand = id ? getTemplate(id) : TEMPLATES.find((x) => x.category === (/(certific|urkunde|attestato|diploma)/.test(t) ? 'certificate' : /(carta|letter|lettre|brief|lettera|oficio)/.test(t) ? 'letter' : 'academic') && !/abnt|apa|mla|ieee|ams/.test(x.id));
    if (cand) { base = cand; understood.push(`base:${cand.id}`); }
    break;
  }
  const tokens = JSON.parse(JSON.stringify(base.tokens || {}));
  const layout = JSON.parse(JSON.stringify(base.layout || {}));
  const colors = { ...(tokens.colors || {}) };

  // colors: the first one is the main color, a second one (or one called "detalhes/details/accent") the accent
  const cw = colorWords(text);
  const accentWord = cw.find((c) => {
    const before = t.slice(Math.max(0, c.at - 28), c.at);
    return /(detalhe|detail|acento|accent|toque|touch|destaque|highlight|akzent|dettagl)/.test(before);
  });
  const main = cw.find((c) => c !== accentWord) || null;
  const accent = accentWord || cw.find((c) => c !== main) || null;
  if (main) {
    colors.primary = main.hex;
    colors.secondary = mix(main.hex, '#ffffff', 0.25);
    colors.heading = main.hex;
    colors.surface = mix(main.hex, '#ffffff', 0.93);
    colors.line = mix(main.hex, '#ffffff', 0.78);
    colors.text = main.name === 'black' ? '#111111' : mix(main.hex, '#111111', 0.82);
    understood.push(`color:${main.name}`);
  }
  if (accent) {
    colors.accent = accent.hex;
    understood.push(`accent:${accent.name}`);
  } else if (main) colors.accent = contrast(main.hex, '#b8902f') > 2 ? '#b8902f' : '#0284c7';
  if (has(t, /\b(fundo creme|creme|cream|bege|beige|papel|paper tone|marfim|ivory)\b/)) { colors.surface = '#f5efe4'; layout.background = '#fbf8f1'; understood.push('paper'); }
  delete colors.onPrimary;
  delete colors.onAccent;
  colors.onPrimary = inkOn(colors.primary || '#1f3a5f');
  tokens.colors = colors;

  // mood: fonts, headings and tables
  const serif = has(t, /\b(serifad[ao]|com serifa|serif(e|ed)?|classic[oa]?|classique|klassisch|elegante?s?|elegant|sofisticad[oa]|luxo|luxury|tradicional|traditional|academico|academic)\b/) && !has(t, /\b(sem serifa|sans|sans-serif|serifenlos|senza grazie)\b/);
  const sans = has(t, /\b(sem serifa|sans|sans-serif|serifenlos|senza grazie|modern[oa]?|moderne|tech|tecnologic[oa]|startup|limp[oa]|clean)\b/) && !serif;
  if (serif) { tokens.fonts = has(t, /\b(texto sem serifa|body sans)\b/) ? { heading: 'Times', body: 'Helvetica' } : { heading: 'Times', body: 'Times' }; understood.push('font:serif'); }
  if (sans) { tokens.fonts = { heading: 'Helvetica', body: 'Helvetica' }; understood.push('font:sans'); }
  if (has(t, /\b(elegante?s?|elegant|sofisticad[oa]|luxo|luxury|classic[oa]?)\b/)) { layout.headings = 'rule'; layout.table = 'minimal'; understood.push('mood:elegant'); }
  if (has(t, /\b(modern[oa]?|moderne|tech|tecnologic[oa]|startup|ousad[oa]|bold)\b/)) { layout.headings = 'bar'; layout.table = 'zebra'; understood.push('mood:modern'); }
  if (has(t, /\b(minimal(ista)?|minimalist|clean|limp[oa]|simples|simple|sobri[oa]|sober|discret[oa])\b/)) { layout.headings = 'accent'; layout.table = 'minimal'; layout.callout = 'border'; understood.push('mood:minimal'); }
  if (has(t, /\b(corporativ[oa]|corporate|executiv[oa]|executive|business|empresarial|negocios)\b/)) { layout.table = 'zebra'; understood.push('mood:corporate'); }

  // cover
  if (has(t, /\b(sem capa|no cover|sin portada|sans couverture|ohne deckblatt|senza copertina)\b/)) { layout.cover = 'none'; understood.push('cover:none'); } else if (has(t, /\b(capa (cheia|inteira|colorida|toda)|full(-page)? cover|portada completa|couverture pleine|vollflachig)\b/)) { layout.cover = 'full'; understood.push('cover:full'); } else if (has(t, /\b(capa dividida|split cover|meia capa)\b/)) { layout.cover = 'split'; understood.push('cover:split'); } else if (has(t, /\b(capa minimalista|capa simples|minimal cover|simple cover)\b/)) { layout.cover = 'minimal'; understood.push('cover:minimal'); } else if (has(t, /\b(capa|cover|portada|couverture|deckblatt|copertina)\b/)) { layout.cover = layout.cover && layout.cover !== 'none' ? layout.cover : 'band'; understood.push(`cover:${layout.cover}`); }

  // header and footer
  if (has(t, /\b(sem rodape|no footer|sin pie)\b/)) { layout.footer = null; understood.push('footer:none'); } else if (has(t, /\b(rodape|footer|pie de pagina|pied de page|fusszeile|pie)\b/) || has(t, /\b(numeros? de paginas?|numeracao|page numbers?|numeros? de pagina|numerotation|seitenzahl(en)?|numerazione)\b/)) {
    const center = has(t, /\b(centraliz|centered|centrad|centre|zentriert|centrat)/);
    const withTitle = has(t, /(rodape|footer|pie de pagina|pied de page|fusszeile)[^.,;]{0,30}(titulo|title|titre|titel|titolo)/);
    layout.footer = center ? { center: '{page} {n} {of} {total}' } : { ...(withTitle ? { left: '{title}' } : {}), right: '{page} {n} {of} {total}', rule: true };
    understood.push(center ? 'footer:center' : 'footer:right');
  }
  if (has(t, /\b(sem cabecalho|no header|sin encabezado)\b/)) { layout.header = null; understood.push('header:none'); } else if (has(t, /\b(cabecalho|header|encabezado|en-tete|entete|kopfzeile|intestazione)\b/)) {
    const org = has(t, /(cabecalho|header|encabezado|en-tete|kopfzeile|intestazione)[^.,;]{0,30}(empresa|company|organizacao|organization|instituicao|logo|nome da|name)/);
    layout.header = { [org ? 'left' : 'left']: org ? '{org}' : '{title}', ...(org ? { right: '{title}' } : {}), rule: true };
    understood.push(org ? 'header:org' : 'header:title');
  }
  if (has(t, /\b(duas colunas|two[- ]columns?|dos columnas|deux colonnes|zweispaltig|due colonne)\b/)) { layout.columns = 2; understood.push('columns:2'); }
  if (has(t, /\b(barra lateral|faixa lateral|side bar|sidebar|left bar)\b/)) { layout.accentBar = 'left'; understood.push('bar:left'); } else if (has(t, /\b(faixa no topo|barra no topo|top bar|top band)\b/)) { layout.accentBar = 'top'; understood.push('bar:top'); }

  // size and alignment
  const scale = { ...(tokens.scale || {}) };
  if (has(t, /\b(letra grande|texto grande|large (text|type|print)|grande|big|gross)\b/)) { scale.base = 12; understood.push('size:large'); } else if (has(t, /\b(compact[oa]?|letra pequena|small (text|type)|denso|dense|kompakt)\b/)) { scale.base = 9.5; understood.push('size:small'); }
  tokens.scale = scale;
  if (has(t, /\b(justificad[oa]|justified|justifie|blocksatz|giustificato)\b/)) { tokens.align = 'justify'; understood.push('align:justify'); }
  if (has(t, /\b(carta|letter size|us letter)\b/) && !has(t, /\b(carta de|a carta)\b/)) understood.push('page:letter');

  const name = String(o.name || '').trim() || text.replace(/\s+/g, ' ').trim().slice(0, 60);
  const template = normalizeTemplate({
    name, category: base.category, kind: base.kind, palette: 'custom', description: text.slice(0, 300), tags: understood.map((u) => u.split(':').pop()),
    page: understood.includes('page:letter') ? 'Letter' : base.page, orientation: base.orientation, tokens, layout, from: base.id
  });
  return { template, understood };
}

const HEX = /^#[0-9a-f]{6}$/i;
const COVERS = ['none', 'band', 'full', 'split', 'minimal'];
const HEADINGS = ['plain', 'bar', 'rule', 'accent', 'band', 'caps'];
const TABLES = ['lines', 'solid', 'zebra', 'minimal', 'grid'];
const BAND_KEYS = ['left', 'center', 'right'];
const band = (b) => {
  if (b === null) return null;
  if (!b || typeof b !== 'object') return undefined;
  const out = {};
  for (const k of BAND_KEYS) if (typeof b[k] === 'string') out[k] = b[k].slice(0, 120);
  if (b.rule) out.rule = true;
  return Object.keys(out).length ? out : undefined;
};
const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : undefined; };

/**
 * A person's template checked for saving: known layout words only, colors as #rrggbb, fonts of the PDF writer,
 * bounded sizes and margins, no sample text kept (the person's own content fills it).
 * @param {object} t
 */
export function normalizeTemplate(t = {}) {
  const name = String(t.name || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80);
  if (!name) throw Object.assign(new Error('the template needs a name'), { code: 'bad_request' });
  const base = getTemplate(t.from) || getTemplate('report-navy');
  const tk = t.tokens || {};
  const colors = {};
  for (const [k, v] of Object.entries(base.tokens?.colors || {})) if (HEX.test(String(v))) colors[k] = String(v).toLowerCase();
  // a color the person sends replaces the base one only when it is a real hex value
  for (const [k, v] of Object.entries(tk.colors || {})) if (HEX.test(String(v)) && /^[a-zA-Z]{2,16}$/.test(k)) colors[k] = String(v).toLowerCase();
  const font = (f) => (/times|serif/i.test(String(f || '')) && !/sans/i.test(String(f || '')) ? 'Times' : 'Helvetica');
  const ly = t.layout || {};
  const scale = { base: num(tk.scale?.base, 8, 14) ?? 10.5, ratio: num(tk.scale?.ratio, 1.05, 1.6) ?? 1.25 };
  const margins = Array.isArray(tk.spacing?.margins) && tk.spacing.margins.length === 4 ? tk.spacing.margins.map((m) => num(m, 1, 5) ?? 2) : undefined;
  return {
    id: /^my-[a-z0-9-]{3,60}$/.test(t.id || '') ? t.id : undefined,
    name, category: ['report', 'academic', 'resume', 'invoice', 'letter', 'certificate', 'ebook'].includes(t.category) ? t.category : base.category,
    ...(t.kind ? { kind: String(t.kind) } : base.kind ? { kind: base.kind } : {}),
    description: String(t.description || '').slice(0, 300), tags: (Array.isArray(t.tags) ? t.tags : []).map((x) => String(x).slice(0, 30)).slice(0, 12),
    palette: 'custom', source: 'mine', from: base.id,
    ...(t.page === 'Letter' ? { page: 'Letter' } : {}), ...(t.orientation === 'landscape' ? { orientation: 'landscape' } : {}),
    tokens: {
      ...(tk.radius !== undefined ? { radius: num(tk.radius, 0, 12) } : {}),
      ...(tk.lineSpacing !== undefined ? { lineSpacing: num(tk.lineSpacing, 1, 2.5) } : {}),
      ...(tk.align === 'justify' ? { align: 'justify' } : {}),
      fonts: { heading: font(tk.fonts?.heading ?? base.tokens?.fonts?.heading), body: font(tk.fonts?.body ?? base.tokens?.fonts?.body) },
      scale, colors,
      ...(margins ? { spacing: { margins } } : {})
    },
    layout: {
      cover: COVERS.includes(ly.cover) ? ly.cover : 'none',
      headings: HEADINGS.includes(ly.headings) ? ly.headings : 'plain',
      table: TABLES.includes(ly.table) ? ly.table : 'lines',
      ...(['bar', 'border'].includes(ly.callout) ? { callout: ly.callout } : {}),
      ...(band(ly.header) !== undefined ? { header: band(ly.header) } : {}),
      ...(band(ly.footer) !== undefined ? { footer: band(ly.footer) } : {}),
      ...(ly.columns === 2 ? { columns: 2 } : {}),
      ...(['top', 'left', 'right', 'bottom'].includes(ly.accentBar) ? { accentBar: ly.accentBar } : {}),
      ...(HEX.test(String(ly.background || '')) ? { background: String(ly.background).toLowerCase() } : {}),
      ...(ly.headingCase === 'upper' ? { headingCase: 'upper' } : {})
    },
    sample: base.sample
  };
}
