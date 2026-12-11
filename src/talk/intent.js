// Is a spoken sentence a chat line or an order to do something on the computer? "Abre o Chrome e pesquisa
// passagem para Recife" goes to computer control (src/live/voicecontrol.js); "escreve um poema" stays a chat.
// Both a doing verb and something on the computer must be named, so casual talk is never taken as an order.
import { classifyIntent } from '../live/voicecontrol.js';
import { fold } from '../live/yesno.js';

// things on the computer, folded; matched as the start of a word
const TARGETS = [
  'chrome', 'navegador', 'firefox', 'edge', 'safari', 'browser', 'site', 'pagina', 'aba', 'janela', 'programa', 'aplicativo', 'app',
  'pasta', 'arquivo', 'download', 'documento', 'planilha', 'word', 'excel', 'powerpoint', 'email', 'e mail', 'gmail', 'outlook', 'whatsapp',
  'spotify', 'youtube', 'google', 'calculadora', 'bloco de notas', 'configurac', 'tela', 'area de trabalho', 'lixeira', 'terminal',
  'window', 'folder', 'file', 'tab', 'settings', 'desktop', 'calculator', 'notepad', 'mail', 'carpeta', 'archivo', 'navegador', 'correo',
  'dossier', 'fichier', 'onglet', 'fenetre', 'ordner', 'datei', 'fenster', 'cartella', 'finestra', 'scheda'
];
// talk about the thing, not an order: "o que voce acha do Chrome", "como funciona uma pasta"
const ASK = ['o que', 'por que', 'porque', 'qual', 'voce acha', 'what', 'why', 'which', 'do you think', 'que es', 'pourquoi', 'warum', 'perche'];

/**
 * True when the sentence asks hivedesk to act on the computer.
 * @param {string} text
 */
export function wantsControl(text) {
  const f = ` ${fold(text)} `;
  if (!f.trim()) return false;
  if (ASK.some((w) => f.startsWith(` ${w} `))) return false;
  if (classifyIntent(text) !== 'do') return false;
  return TARGETS.some((w) => f.includes(` ${w}`));
}
