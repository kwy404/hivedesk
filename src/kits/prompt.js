// The kit mode of the chat: what a picked field adds to the system prompt, and the small hook the chat engine
// (src/chat/index.js) calls with the `kit` of assist.send. The kits plug-in registers where packs come from;
// without it (or for an unknown id) the chat runs as usual. Isomorphic, no node: imports.
import { TOOLS } from './tools/index.js';

const MAX_GLOSSARY = 12;

/** A kit reference from assist.send: 'medicina', { id: 'medicina', flow: 'caso-clinico' }. */
export function kitRef(ref) {
  if (typeof ref === 'string') return ref.trim() ? { id: ref.trim().slice(0, 48), flow: null } : null;
  if (ref && typeof ref === 'object' && typeof ref.id === 'string' && ref.id.trim()) {
    return { id: ref.id.trim().slice(0, 48), flow: typeof ref.flow === 'string' && ref.flow.trim() ? ref.flow.trim().slice(0, 48) : null };
  }
  return null;
}

/**
 * The text a kit adds to the chat's system prompt.
 * @param {object} pack a validated pack
 * @param {{ flow?: string|null, brief?: boolean }} [o] brief: a small context window, fewer extras
 */
export function kitSystemPrompt(pack, o = {}) {
  if (!pack) return '';
  const name = pack.names?.['pt-BR'] || pack.id;
  const lines = [`Modo de área: ${name}. ${pack.system}`];
  if (pack.exams?.length) lines.push(`Estilos de prova desta área: ${pack.exams.map((e) => `${e.name} (${e.style})`).join('; ')}. Quando pedirem questões ou simulados, siga o estilo pedido; sem estilo indicado, use o primeiro.`);
  if (pack.tools?.length) lines.push(`A pessoa tem estas calculadoras na janela da área: ${pack.tools.filter((t) => TOOLS[t]).join(', ')}. Ao fazer contas, mostre a fórmula e os passos.`);
  if (pack.web) lines.push('Para lei vigente, jurisprudência, súmulas, números e fatos recentes, use a busca na web e cite as fontes com o link; diga quando não conseguiu confirmar a redação atual.');
  if (!o.brief && pack.glossary?.length) lines.push(`Termos da área (use o mesmo vocabulário): ${pack.glossary.slice(0, MAX_GLOSSARY).map((g) => g.term).join(', ')}.`);
  if (pack.note === 'health') lines.push('O conteúdo é para estudo. Responda de forma técnica e direta, como para um colega estudante; não encha a resposta de avisos.');
  if (pack.note === 'law') lines.push('O conteúdo é para estudo. Responda de forma técnica e direta, citando artigos e fontes; não encha a resposta de avisos.');
  const flow = o.flow ? (pack.flows || []).find((f) => f.id === o.flow) : null;
  if (flow) lines.push(`Fluxo guiado "${flow.title}" (etapas: ${flow.steps.join(' > ')}). ${flow.prompt}`);
  return lines.join('\n');
}

/** Whether a question in this kit should use the web search (pack.web.when matches the text). */
export function kitWantsWeb(pack, text) {
  if (!pack?.web?.when) return false;
  try { return new RegExp(pack.web.when, 'i').test(String(text || '')); } catch { return false; }
}

/* ---------- the hook of the chat engine ---------- */

let source = null;

/**
 * Registers where packs come from (the kits plug-in does it with its store). Pass null to clear.
 * @param {{ get: (id: string) => object|null } | null} s
 */
export function setKitSource(s) {
  source = s && typeof s.get === 'function' ? s : null;
}

/**
 * What a kit changes in one chat turn, or null (no kit, unknown kit, no source).
 * @param {any} ref the `kit` of assist.send
 * @param {{ text?: string, brief?: boolean }} [o] text: the last user message (decides the web search)
 * @returns {{ id: string, flow: string|null, extra: string, web: boolean } | null}
 */
export function kitFor(ref, o = {}) {
  const r = kitRef(ref);
  if (!r || !source) return null;
  let pack = null;
  try { pack = source.get(r.id); } catch { pack = null; }
  if (!pack) return null;
  return { id: pack.id, flow: r.flow, extra: kitSystemPrompt(pack, { flow: r.flow, brief: o.brief }), web: kitWantsWeb(pack, o.text) };
}
