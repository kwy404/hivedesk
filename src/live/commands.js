// Short spoken orders that need no look at the screen: "abrir o bloco de notas", "abre a calculadora", "digita
// bom dia", "salva", "desfaz", "apaga isso", "envia a mensagem". They map straight to one input action, so they
// work at once and without the vision model; anything longer goes to the look-act-check loop (loop.js).
// Risky ones (delete, send, close a window) carry words the confirmation gate (src/control/gate.js) knows, so
// they wait for a spoken yes like every other irreversible step.
import { fold } from './yesno.js';

const OPEN = ['abrir', 'abre', 'abra', 'abri', 'open', 'launch', 'start', 'inicia', 'iniciar', 'executa', 'executar', 'abrir o', 'ouvre', 'ouvrir', 'offne', 'oeffne', 'apri', 'aprire', 'abreme'];
// typing is only "digita X" / "type X": "escreve um e-mail para..." is a task for the screen loop
const TYPE = ['digita', 'digite', 'digitar', 'type', 'teclea', 'tape', 'tippe', 'digita il'];
// what may follow an app name or a key order and still be the same short order
const TAIL = ['', 'pra mim', 'para mim', 'por favor', 'agora', 'please', 'now', 'for me', 'por favor agora', 'isso', 'isto', 'esse', 'este', 'essa', 'esta', 'tudo', 'it', 'this', 'that', 'all',
  'a mensagem', 'o email', 'o e mail', 'o e-mail', 'o arquivo', 'a selecao', 'the message', 'the email', 'the file', 'the selection', 'el mensaje', 'esto', 'eso', 'le message', 'ca', 'das', 'es', 'questo'];
const tailOk = (rest) => TAIL.includes(rest.trim().replace(/ (pra mim|para mim|por favor|please|agora|now)$/, '').trim()) || TAIL.includes(rest.trim());

// app -> spoken names (folded) and the program per system (Linux: the first one installed)
export const APPS = Object.freeze({
  notepad: {
    names: ['bloco de notas', 'bloco de notas do windows', 'notepad', 'editor de texto', 'editor de textos', 'bloc de notas', 'bloc notes', 'bloc-notes', 'text editor', 'textedit', 'editor'],
    win32: ['notepad'], darwin: ['TextEdit'], linux: ['gnome-text-editor', 'gedit', 'kate', 'mousepad', 'xed', 'pluma', 'leafpad', 'kwrite']
  },
  calculator: {
    names: ['calculadora', 'calculator', 'calculatrice', 'rechner', 'calcolatrice', 'calc'],
    win32: ['calc'], darwin: ['Calculator'], linux: ['gnome-calculator', 'kcalc', 'galculator', 'mate-calc', 'qalculate-gtk']
  },
  terminal: {
    names: ['terminal', 'prompt de comando', 'linha de comando', 'command prompt', 'cmd', 'console', 'powershell'],
    win32: ['cmd'], darwin: ['Terminal'], linux: ['gnome-terminal', 'konsole', 'xfce4-terminal', 'mate-terminal', 'x-terminal-emulator', 'xterm']
  },
  files: {
    names: ['explorador de arquivos', 'gerenciador de arquivos', 'meus arquivos', 'arquivos', 'file explorer', 'files', 'finder', 'explorador', 'explorer'],
    win32: ['explorer'], darwin: ['Finder'], linux: ['nautilus', 'dolphin', 'thunar', 'nemo', 'pcmanfm', 'caja']
  },
  browser: {
    names: ['navegador', 'chrome', 'google chrome', 'browser', 'internet', 'firefox', 'edge', 'navigateur'],
    win32: ['msedge'], darwin: ['Safari'], linux: ['google-chrome', 'chromium', 'chromium-browser', 'firefox', 'x-www-browser']
  }
});

// key orders: words -> combo and what the assistant says it does (in English for the gate and the log)
const KEYS = [
  { words: ['salva', 'salvar', 'salve', 'save', 'guardar', 'guarda', 'enregistre', 'speichern', 'salva il'], keys: 'ctrl+s', say: 'save' },
  { words: ['desfaz', 'desfazer', 'desfaca', 'undo', 'deshacer', 'annule', 'ruckgangig', 'annulla'], keys: 'ctrl+z', say: 'undo' },
  { words: ['copia', 'copiar', 'copie', 'copy', 'copier', 'kopieren', 'copia questo'], keys: 'ctrl+c', say: 'copy' },
  { words: ['cola', 'colar', 'cole', 'paste', 'pegar', 'pega', 'colle', 'einfugen', 'incolla'], keys: 'ctrl+v', say: 'paste' },
  { words: ['seleciona tudo', 'selecionar tudo', 'select all', 'selecciona todo', 'tout selectionner', 'alles auswahlen', 'seleziona tutto'], keys: 'ctrl+a', say: 'select all' },
  { words: ['nova aba', 'abre uma nova aba', 'new tab', 'nueva pestana', 'nouvel onglet', 'neuer tab', 'nuova scheda'], keys: 'ctrl+t', say: 'open a new tab' },
  { words: ['aperta enter', 'pressiona enter', 'press enter', 'enter'], keys: 'enter', say: 'press Enter' },
  // risky: the gate asks first (the words "delete", "send", "close" are in say)
  { words: ['apaga', 'apagar', 'apague', 'exclui', 'excluir', 'exclua', 'deleta', 'deletar', 'delete', 'borra', 'borrar', 'supprime', 'loschen', 'elimina', 'cancella'], keys: 'delete', say: 'delete the selected item', irreversible: true },
  { words: ['envia', 'enviar', 'envie', 'manda', 'mandar', 'mande', 'send', 'envoie', 'senden', 'invia'], keys: 'ctrl+enter', say: 'send the message', irreversible: true },
  { words: ['fecha a janela', 'fechar a janela', 'fecha o programa', 'fechar o programa', 'fecha isso', 'close the window', 'close this window', 'close the app', 'cierra la ventana', 'ferme la fenetre', 'fenster schliessen', 'chiudi la finestra'], keys: 'alt+f4', say: 'close the window (unsaved work is lost)', irreversible: true }
];

const SCROLL = [
  { words: ['rola para baixo', 'desce a pagina', 'desce', 'scroll down', 'baja', 'descend', 'runterscrollen', 'scorri giu'], dy: 5 },
  { words: ['rola para cima', 'sobe a pagina', 'sobe', 'scroll up', 'sube', 'remonte', 'hochscrollen', 'scorri su'], dy: -5 }
];

const clean = (s) => ` ${fold(s).replace(/[.,!?;:"“”'’]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
const startsWithAny = (f, list) => list.find((w) => f.startsWith(` ${w} `));

/**
 * The program for an app on this system: the first installed one on Linux, the system's own elsewhere.
 * @param {string} app key of APPS
 * @param {{ platform?: string, has?: (name: string) => boolean }} [o]
 */
export function programFor(app, o = {}) {
  const platform = o.platform || process.platform;
  const list = APPS[app]?.[platform] || [];
  if (platform === 'linux' && o.has) return list.find((p) => o.has(p)) || list[0] || null;
  return list[0] || null;
}

/**
 * One spoken order to one action, or null when it needs the screen loop.
 * @param {string} text
 * @param {{ platform?: string, has?: (name: string) => boolean }} [o]
 * @returns {null | { type: 'open'|'type'|'key'|'scroll', target?: string, app?: string, text?: string, keys?: string, dy?: number, say: string, irreversible?: boolean }}
 */
export function quickCommand(text, o = {}) {
  const f = clean(text);
  if (f.trim().length < 2 || f.trim().split(' ').length > 9) return null;
  // "abrir o bloco de notas", "abre a calculadora", "open notepad"
  const verb = startsWithAny(f, OPEN.slice().sort((a, b) => b.length - a.length));
  if (verb) {
    const rest = ` ${f.slice(verb.length + 2).replace(/^ ?(o|a|os|as|um|uma|el|la|le|the|my|meu|minha|der|die|das|il|lo) /, ' ').trim()} `;
    for (const [app, def] of Object.entries(APPS)) {
      const name = def.names.find((n) => rest === ` ${fold(n)} ` || (rest.startsWith(` ${fold(n)} `) && tailOk(rest.slice(fold(n).length + 1))));
      if (name) {
        const target = programFor(app, o);
        return target ? { type: 'open', app, target, say: `open the ${app === 'notepad' ? 'text editor' : app}` } : null;
      }
    }
    if (/ (nova aba|new tab|nueva pestana|nouvel onglet|neuer tab|nuova scheda) /.test(rest)) return { type: 'key', keys: 'ctrl+t', say: 'open a new tab' };
    return null;
  }
  // "digita bom dia"
  const tv = startsWithAny(f, TYPE);
  if (tv) {
    const raw = String(text).trim();
    const words = raw.split(/\s+/);
    const typed = words.slice(tv.split(' ').length).join(' ').replace(/^["“']|["”']$/g, '').trim();
    return typed ? { type: 'type', text: typed, say: `type "${typed.slice(0, 60)}"` } : null;
  }
  for (const s of SCROLL) if (s.words.some((w) => f.trim() === w || (startsWithAny(f, [w]) && tailOk(f.trim().slice(w.length))))) return { type: 'scroll', dy: s.dy, say: s.dy > 0 ? 'scroll down' : 'scroll up' };
  // the key orders: the whole sentence is short and starts with (or is) the order
  for (const k of KEYS.slice().sort((a, b) => Math.max(...b.words.map((w) => w.length)) - Math.max(...a.words.map((w) => w.length)))) {
    const w = k.words.find((x) => f.trim() === x || startsWithAny(f, [x]));
    if (!w) continue;
    // "apaga o arquivo relatorio": still the delete key on what is selected; the gate asks before
    const extra = f.trim().slice(w.length).trim();
    if (!tailOk(extra)) return null;
    const keys = (o.platform || process.platform) === 'darwin' ? (k.keys === 'alt+f4' ? 'cmd+w' : k.keys.replace(/^ctrl\+/, 'cmd+')) : k.keys;
    return { type: 'key', keys, say: k.say + (extra && k.irreversible ? ` (${extra.slice(0, 60)})` : ''), ...(k.irreversible ? { irreversible: true } : {}) };
  }
  return null;
}
