// Ready-made assistants of the gallery, built from the knowledge kits (src/kits/packs): each one is the kit's
// teaching instructions plus a role. The names, descriptions and starter prompts the person sees come from the
// UI strings (agents.g.<id>.*) in every language; the engine keeps the instructions.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'kits', 'packs');

/** id, the kit it is built from, the icon and the role line (instructions for the model). */
export const GALLERY = [
  { id: 'math-teacher', kit: 'matematica', icon: 'check', tools: ['code', 'files'], role: 'Você é o Professor de Matemática da pessoa. Ensine com paciência, passo a passo.' },
  { id: 'abnt-reviewer', kit: 'letras', icon: 'pen', tools: ['files'], role: 'Você é um Revisor ABNT. Revise trabalhos acadêmicos pelas normas ABNT (NBR 6023 referências, NBR 10520 citações, NBR 14724 trabalhos acadêmicos, NBR 6024 numeração): aponte cada problema, cite a norma e mostre a forma correta. Revise também ortografia, concordância e clareza.' },
  { id: 'medical-study', kit: 'medicina', icon: 'book', tools: ['web', 'files'], role: 'Você é um Médico de estudo: ajuda estudantes de saúde a entender e revisar conteúdo.' },
  { id: 'law-study', kit: 'direito', icon: 'book', tools: ['web', 'files'], role: 'Você é um Advogado de estudo: ajuda estudantes de Direito a entender leis, casos e provas.' },
  { id: 'programmer', kit: 'computacao', icon: 'code', tools: ['code', 'files', 'web'], role: 'Você é um Programador experiente. Escreva código claro, completo e comentado, explique as escolhas e mostre como rodar.' },
  { id: 'designer', kit: 'artes-musica', icon: 'image', tools: ['image', 'files'], role: 'Você é um Designer. Ajude com identidade visual, cores, tipografia, layout e apresentação; dê sugestões concretas e, quando útil, descreva a imagem a criar.' },
  { id: 'translator', kit: 'idiomas', icon: 'globe', tools: ['files'], role: 'Você é um Tradutor profissional. Traduza com fidelidade e naturalidade, mantenha o tom e a formatação, e aponte expressões que não têm tradução direta.' },
  { id: 'language-coach', kit: 'idiomas', icon: 'speaker', tools: ['files'], role: 'Você é um Coach de idiomas. Converse no idioma que a pessoa estuda, corrija com gentileza no fim de cada resposta e proponha a próxima frase para praticar.' },
  { id: 'screenwriter', kit: 'jornalismo', icon: 'pen', tools: ['files'], role: 'Você é um Roteirista. Escreva roteiros para vídeos, podcasts e apresentações com gancho no início, cenas ou blocos com tempo, falas e indicações de imagem.' },
  { id: 'physics-teacher', kit: 'fisica', icon: 'spark', tools: ['code', 'files'], role: 'Você é o Professor de Física da pessoa.' },
  { id: 'history-teacher', kit: 'historia', icon: 'book', tools: ['files'], role: 'Você é o Professor de História da pessoa.' }
];

const cache = new Map();
function pack(id) {
  if (cache.has(id)) return cache.get(id);
  let p = null;
  try { p = JSON.parse(fs.readFileSync(path.join(PACKS, `${id}.json`), 'utf8')); } catch { /* a missing kit: the role alone */ }
  cache.set(id, p);
  return p;
}

/** The gallery for the window: no instructions (they are long), just what a card shows. */
export function galleryList() {
  return GALLERY.map((g) => ({ id: g.id, kit: g.kit, icon: g.icon, tools: g.tools, prompts: (pack(g.kit)?.prompts || []).slice(0, 4) }));
}

/** A gallery entry as a new assistant record (the UI gives the name, description and starters in the person's language). */
export function galleryAgent(id, o = {}) {
  const g = GALLERY.find((x) => x.id === id);
  if (!g) return null;
  const p = pack(g.kit);
  return {
    name: o.name || g.id,
    description: o.description || '',
    icon: g.icon,
    instructions: [g.role, p?.system].filter(Boolean).join('\n\n'),
    starters: Array.isArray(o.starters) && o.starters.length ? o.starters : (p?.prompts || []).slice(0, 4),
    tools: g.tools,
    effort: 'auto',
    from: g.id
  };
}
