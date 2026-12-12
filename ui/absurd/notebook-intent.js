// Whether a chat message with an attached photo asks to turn handwritten notes into digital notes ("passa a limpo
// minhas anotacoes", "turn my notes into digital notes", "digitaliza meu caderno"). Pure, so the tests read it.
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

const NOUN = /\b(?:anotac(?:ao|oes)|anotacoes|caderno|notas?|resumo da aula|materia do quadro|apuntes|cuaderno|notes?|notebook|handwrit\w*|lecture notes|cahier|notizen|heft|mitschrift|appunti|quaderno)\b|ノート|メモ|노트|필기|笔记|конспект|заметк/;
const VERB = /\b(?:passa(?:r)? a limpo|transforma\w*|converte\w*|organiza\w*|digitaliza\w*|transcreve\w*|transcrev\w*|faz(?:er)? (?:um )?resumo|turn|convert|digiti[sz]e|transcribe|organi[sz]e|clean up|type up|pasa(?:r)? a limpio|convierte|digitaliza|transcribe|organiza|transforme|numerise|retranscris|organise|digitalisiere|abtippen|ordne|trascrivi|digitalizza|organizza|trasforma)\b|デジタル|整理|정리|디지털|整理成|数字化|оцифруй|перепиши|оформи/;
const DIRECT = /\b(?:passa a limpo|type up my notes|digitize my notes|pasa a limpio)\b/;

/** True when the text asks to make notes out of a photographed page (needs a photo attached to mean it). */
export function isNotebookRequest(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 400) return false;
  const f = fold(raw);
  if (DIRECT.test(f)) return true;
  const low = raw.toLowerCase();
  return (NOUN.test(f) || NOUN.test(low)) && (VERB.test(f) || VERB.test(low));
}

/** The chat answer for finished notes: the summary first, then the notes without the drawing links (files). */
export function notesAnswer(notebook, markdown) {
  const md = String(markdown || '').replace(/!\[[^\]]*\]\(diagram-\d+\.png\)\s*/g, '').trim();
  const sum = String(notebook?.summary || '').trim();
  return [sum ? `**${sum}**` : '', md].filter(Boolean).join('\n\n');
}
