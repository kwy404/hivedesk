// What "Olha essa tela" never looks at: a private browsing window, a password manager, a window whose focused
// field is a password (the system says so on Windows and macOS), and the text of password lines in the OCR
// result (masked before anything reads it). The capture happens only on a request or while the watch mode is
// visibly on, and nothing leaves this PC.
import { PRIVATE_TITLES } from '../wow/osinfo.js';

/** Password managers and key stores, by app or window title. */
export const SECRET_APPS = /\b(?:1password|bitwarden|keepass(?:xc)?|lastpass|dashlane|enpass|nordpass|keeper|proton ?pass|keychain access|acesso as chaves|seahorse|kwallet|passwords?\.app|gerenciador de senhas|password manager)\b/i;

const PASSWORD_WORDS = /(password|passwort|passcode|senha|contrase[nñ]a|mot de passe|parola d'ordine|пароль|パスワード|비밀번호|密码|密碼|pin\b|cvv|cvc|token|secret|chave pix|api[ _-]?key)/i;

/**
 * Whether the window in front may be captured.
 * @param {{ app?: string, title?: string } | null} win
 * @param {{ password?: boolean } | null} focus
 * @returns {{ ok: boolean, why: null | 'private_window' | 'password_app' | 'password_field' }}
 */
export function mayCapture(win, focus) {
  const text = `${win?.app || ''} ${win?.title || ''}`;
  if (PRIVATE_TITLES.test(text)) return { ok: false, why: 'private_window' };
  if (SECRET_APPS.test(text)) return { ok: false, why: 'password_app' };
  if (focus?.password) return { ok: false, why: 'password_field' };
  return { ok: true, why: null };
}

/**
 * Masks the OCR lines that hold a password or a secret: the label stays, what follows it is replaced.
 * @param {string} text
 * @returns {{ text: string, masked: number }}
 */
export function maskSecrets(text) {
  let masked = 0;
  const out = String(text || '').split('\n').map((line) => {
    const m = PASSWORD_WORDS.exec(line);
    if (m) {
      const cut = m.index + m[0].length;
      const rest = line.slice(cut);
      if (rest.replace(/[\s:=*•●·.]/g, '').length) { masked++; return `${line.slice(0, cut)}: [hidden]`; }
      return line;
    }
    // long runs of letters and digits that look like keys or card numbers
    return line.replace(/\b(?:\d[ -]?){13,19}\b|\b[A-Za-z0-9_-]{32,}\b/g, () => { masked++; return '[hidden]'; });
  });
  return { text: out.join('\n'), masked };
}
