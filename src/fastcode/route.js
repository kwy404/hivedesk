// Which model writes a piece of code: a fast small coder for simple edits (rename, change a text or a color,
// fix a typo, add one field), the big model only for hard reasoning (architecture, a bug whose cause is
// unknown, an algorithm, a refactor over many files). The router (src/brain/catalog/router.js) gets the
// profile: 'edit' (coding quality, speed first), 'code' (balanced) or 'think' (quality first).

const HARD = /\b(?:architect\w*|design (?:the|a) (?:system|api|schema)|refactor\w* (?:the )?(?:whole|entire|all)|migrat\w*|algorithm\w*|optimi[sz]\w*|race condition|deadlock|memory leak|why (?:does|is|do)\b|root cause|debug\w*|concurren\w*|security|vulnerab\w*|prove|complexity|arquitetura|refator\w* (?:todo|tudo|inteiro)|algoritmo|otimiz\w*|por ?que (?:o|a|isso|esse|essa|nao)|causa raiz|depura\w*|vazamento de memoria|seguranca)\b/;
const SIMPLE = /\b(?:rename|renomei\w*|typo|erro de digitacao|change (?:the )?(?:text|title|label|color|colour|font|size|margin|padding|word)|troca\w* (?:o |a )?(?:texto|titulo|cor|fonte|tamanho|palavra|nome)|mud\w* (?:o |a )?(?:texto|titulo|cor|fonte|tamanho|palavra|nome)|add (?:a |one )?(?:field|column|prop|import|comment|class|line)|adiciona\w* (?:um |uma )?(?:campo|coluna|import|comentario|classe|linha)|remove (?:the |a )?(?:line|import|comment|log)|remov\w* (?:a |o )?(?:linha|import|comentario|log)|bump|update (?:the )?version|format|indent|fix (?:the )?(?:spelling|import|indent))\b/;

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * The kind of a coding request.
 * @param {string} text
 * @param {{ files?: number, lines?: number }} [o] how many files and lines it touches, when known
 * @returns {'edit' | 'code' | 'think'}
 */
export function classifyCodeTask(text, o = {}) {
  const f = fold(text);
  if (HARD.test(f)) return 'think';
  const files = Number(o.files) || 0;
  const lines = Number(o.lines) || 0;
  if (files > 4 || lines > 400) return 'think';
  if (SIMPLE.test(f) && files <= 2) return 'edit';
  // a short request about one place is an edit; a long description is a feature
  const words = f.split(/\s+/).filter(Boolean).length;
  if (words <= 14 && files <= 1 && !/\b(?:create|build|make|implement|crie|cria|faca|faz|construa|implementa)\b/.test(f)) return 'edit';
  return 'code';
}

/** The router profile of a code task kind. */
export function profileOf(kind) {
  return kind === 'edit' ? 'edit' : kind === 'think' ? 'think' : 'code';
}

/**
 * Picks the fast coder among installed catalog picks for an edit: the best coding score per second.
 * Used when the router is off (one fixed model) to say which model would be faster, and by the Dev UI.
 * @param {Array<{ id: string, params?: number, quality?: { coding?: number }, tasks?: string[], tps?: number }>} installed
 * @param {'edit'|'code'|'think'} kind
 * @returns {{ id: string, why: string } | null}
 */
export function pickCoder(installed, kind) {
  const list = (installed || []).filter((m) => m && m.id);
  if (!list.length) return null;
  const coding = (m) => Number(m.quality?.coding) || (/coder/.test(m.id) ? 40 : 25);
  const tps = (m) => Number(m.tps) || Math.max(1, 60 / Math.max(0.5, Number(m.params) || 7));
  let best = null;
  for (const m of list) {
    const score = kind === 'edit' ? coding(m) * Math.min(1, tps(m) / 30) + (/coder/.test(m.id) ? 5 : 0)
      : kind === 'think' ? coding(m) + Math.min(10, Number(m.params) || 0)
        : coding(m) * Math.sqrt(Math.min(1, tps(m) / 15));
    if (!best || score > best.score) best = { id: m.id, score };
  }
  return { id: best.id, why: kind === 'edit' ? 'fast_coder' : kind === 'think' ? 'strongest' : 'balanced' };
}
