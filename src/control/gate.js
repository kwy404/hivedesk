// The confirmation gate of computer control and of tool calls. Some steps cannot be taken back: deleting files,
// sending a message or an email, paying or buying, installing or removing software, changing system settings.
// Those need a yes from the person first. Everything else runs without asking, so the assistant stays useful.
//
// classifyAction(x) takes either a control action ({ type, text, target, say, keys, screen, irreversible })
// or a tool call ({ name, arguments, description?, annotations? } or { tool: { name, description, annotations }, arguments }).
// Keywords cover the 10 UI languages; the text is folded (lower case, no accents) before matching.

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Keyword lists per kind. Latin words match on word starts (a final $ asks for the whole word); others match anywhere. */
export const KEYWORDS = {
  delete: [
    'delete', 'deleting', 'remove file', 'remove the file', 'remove folder', 'erase', 'trash', 'empty the bin', 'empty recycle', 'permanently', 'wipe', 'shred', 'rm -rf', 'rm -r', 'del /', 'rmdir', 'format c:', 'format the disk', 'drop table', 'drop database', 'truncate',
    'excluir', 'apagar', 'deletar', 'remover arquivo', 'remover pasta', 'lixeira', 'esvaziar',
    'eliminar', 'borrar', 'papelera', 'vaciar',
    'supprimer', 'effacer', 'corbeille', 'vider',
    'loschen', 'entfernen', 'papierkorb',
    'elimina', 'cancella', 'cestino', 'svuota',
    'удалить', 'удали', 'удаление', 'стереть', 'корзин',
    '削除', 'ゴミ箱', '삭제', '휴지통', '删除', '回收站', '清空'
  ],
  send: [
    'send', 'sending', 'submit', 'publish', 'post it', 'post the', 'tweet', 'reply all', 'forward the', 'share with', 'send email', 'send message', 'compose and send', 'transmit',
    'enviar', 'envie', 'enviando', 'mandar', 'mande', 'publicar', 'postar', 'responder a todos', 'encaminhar', 'compartilhar com',
    'envia', 'reenviar', 'compartir con',
    'envoyer', 'envoie', 'publier', 'transferer', 'partager avec',
    'senden', 'absenden', 'veroffentlichen', 'weiterleiten', 'teilen mit',
    'invia', 'inviare', 'pubblica', 'inoltra', 'condividi con',
    'отправ', 'опубликовать', 'переслать', 'поделиться',
    '送信', '投稿', '転送', '보내기', '전송', '게시', '발송', '发送', '发布', '转发'
  ],
  payment: [
    'pay', 'payment', 'purchase', 'buy', 'checkout', 'check out', 'place order', 'place your order', 'order now', 'confirm order', 'subscribe', 'donate', 'transfer money', 'wire transfer', 'card number', 'credit card', 'billing', 'add to cart and pay',
    'pagar', 'pagamento', 'comprar', 'compra', 'finalizar compra', 'finalizar pedido', 'assinar plano', 'assinatura', 'pix$', 'transferir dinheiro', 'cartao de credito', 'boleto',
    'pago', 'tarjeta', 'suscribir',
    'payer', 'paiement', 'acheter', 'commander', 'abonner', 'carte bancaire',
    'bezahlen', 'zahlung', 'kaufen', 'kasse', 'bestellen', 'abonnieren', 'uberweisung',
    'paga', 'pagamento', 'acquista', 'ordina', 'abbonati',
    'оплат', 'купить', 'покупк', 'заказать', 'подписаться', 'перевести деньги',
    '購入', '支払', '決済', '注文', '결제', '구매', '주문', '송금', '支付', '购买', '付款', '下单', '转账'
  ],
  install: [
    'install', 'installer', 'uninstall', 'setup.exe', '.msi', '.dmg', '.pkg', 'apt install', 'apt-get install', 'brew install', 'winget', 'choco install', 'pip install', 'npm install -g', 'snap install', 'flatpak install',
    'instalar', 'instale', 'instalando', 'desinstalar', 'desinstale',
    'installer', 'desinstaller', 'installieren', 'deinstallieren', 'installa', 'disinstalla',
    'установ', 'удалить программу',
    'インストール', 'アンインストール', '설치', '제거', '安装', '卸载'
  ],
  settings: [
    'system settings', 'system preferences', 'control panel', 'registry', 'regedit', 'group policy', 'gpedit', 'firewall', 'antivirus', 'defender', 'sudo', 'run as administrator', 'admin password', 'change password', 'reset password', 'factory reset', 'reset this pc', 'bios', 'uefi', 'defaults write', 'privacy settings', 'security settings', 'network settings', 'user accounts', 'disk management', 'partition',
    'configuracoes do sistema', 'preferencias do sistema', 'painel de controle', 'registro do windows', 'alterar senha', 'redefinir senha', 'restaurar padrao de fabrica', 'formatar',
    'configuracion del sistema', 'panel de control', 'cambiar contrasena', 'restablecer',
    'parametres systeme', 'panneau de configuration', 'changer le mot de passe', 'reinitialiser',
    'systemeinstellungen', 'systemsteuerung', 'passwort andern', 'zurucksetzen',
    'impostazioni di sistema', 'pannello di controllo', 'cambia password', 'ripristina',
    'системные настройки', 'панель управления', 'реестр', 'сменить пароль', 'сброс',
    'システム設定', 'コントロールパネル', 'レジストリ', '시스템 설정', '제어판', '레지스트리', '系统设置', '控制面板', '注册表'
  ]
};

const CJK = /[぀-ヿ㐀-鿿가-힯]/;
const ORDER = ['payment', 'delete', 'install', 'settings', 'send'];

const compiled = Object.fromEntries(ORDER.map((k) => [k, KEYWORDS[k].map((w) => fold(w))]));

function hit(text, words) {
  for (const w of words) {
    if (CJK.test(w) || /^[^a-z0-9]/.test(w)) {
      if (text.includes(w)) return w;
      continue;
    }
    // Start of a word (so "pay" matches "payment" but not "display").
    const whole = w.endsWith('$');
    const word = whole ? w.slice(0, -1) : w;
    let i = text.indexOf(word);
    while (i !== -1) {
      const before = i === 0 ? ' ' : text[i - 1];
      const after = text[i + word.length] || ' ';
      if (!/[\p{L}\p{N}]/u.test(before) && (!whole || !/[\p{L}\p{N}]/u.test(after))) return w;
      i = text.indexOf(word, i + 1);
    }
  }
  return null;
}

/** The first kind whose keywords appear in the text. */
export function kindOfText(text) {
  const t = fold(text);
  if (!t.trim()) return null;
  for (const k of ORDER) {
    const w = hit(t, compiled[k]);
    if (w) return { kind: k, word: w };
  }
  return null;
}

// Commands typed into a terminal or a run box that cannot be taken back.
const DANGEROUS_TYPED = /\b(rm\s+-[a-z]*r|rm\s+-[a-z]*f|rmdir\s|del\s+\/|rd\s+\/s|format\s+[a-z]:|mkfs|dd\s+if=|shutdown|reboot|diskpart|reg\s+(add|delete)|sudo\s|apt(-get)?\s+(install|remove|purge)|brew\s+(install|uninstall)|winget\s+(install|uninstall)|pip\s+install|npm\s+(i|install)\s+-g|curl[^|]*\|\s*(ba)?sh)\b/i;

const READ_VERB = /^(get|list|read|search|find|fetch|query|describe|show|view|lookup|look_up|status|info|count|stat|check|preview|browse|inspect|resolve|download|summari[sz]e)(_|-|$|[A-Z])/;

function toolKind(name, description) {
  const n = String(name || '');
  const words = n.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const has = (...xs) => words.some((w) => xs.includes(w));
  if (has('pay', 'payment', 'charge', 'purchase', 'buy', 'checkout', 'refund', 'transfer', 'invoice', 'order', 'subscribe')) return 'payment';
  if (has('delete', 'remove', 'rm', 'drop', 'destroy', 'purge', 'erase', 'trash', 'unlink', 'truncate', 'wipe')) return 'delete';
  if (has('install', 'uninstall')) return 'install';
  if (has('send', 'post', 'publish', 'reply', 'email', 'mail', 'message', 'notify', 'tweet', 'comment', 'invite', 'share', 'forward', 'sms', 'dm')) return READ_VERB.test(n) ? null : 'send';
  if (has('settings', 'setting', 'config', 'configure', 'preferences', 'registry')) return READ_VERB.test(n) ? null : 'settings';
  const d = kindOfText(description || '');
  return d && !READ_VERB.test(n) && ['delete', 'payment', 'install'].includes(d.kind) ? d.kind : null;
}

const REASONS = {
  delete: 'deletes files or data',
  send: 'sends something to other people',
  payment: 'pays or buys something',
  install: 'installs or removes software',
  settings: 'changes system settings',
  other: 'cannot be undone'
};

/**
 * Decides whether a step needs a yes from the person first.
 * @param {object} x an action of the control loop or a tool call
 * @returns {{ irreversible: boolean, reason?: string, kind?: 'delete'|'send'|'payment'|'install'|'settings'|'other' }}
 */
export function classifyAction(x) {
  if (!x || typeof x !== 'object') return { irreversible: false };
  const isTool = !x.type && (x.name || x.tool);
  if (isTool) {
    const tool = x.tool || x;
    const ann = tool.annotations || x.annotations || {};
    const name = tool.name || x.name;
    const args = x.arguments ?? x.args ?? {};
    if (ann.readOnlyHint === true) return { irreversible: false };
    const k = toolKind(name, tool.description || x.description);
    if (k) return { irreversible: true, kind: k, reason: REASONS[k] };
    if (ann.destructiveHint === true) {
      const t = kindOfText(`${name} ${tool.description || ''}`);
      return { irreversible: true, kind: t?.kind || 'other', reason: REASONS[t?.kind || 'other'] };
    }
    // Arguments that are commands (a shell tool) are checked like typed text.
    const argText = typeof args === 'string' ? args : JSON.stringify(args || {});
    if (DANGEROUS_TYPED.test(argText)) return { irreversible: true, kind: /install|uninstall/i.test(argText) ? 'install' : 'delete', reason: 'runs a command that cannot be undone' };
    return { irreversible: false };
  }

  const type = String(x.type || '');
  if (['done', 'ask', 'wait'].includes(type)) return { irreversible: false };
  // The words around the step: what it targets, what the assistant says it does, and what is on the screen.
  const around = [x.target, x.say, x.screen, x.context, type === 'key' ? '' : type === 'type' ? '' : x.text].filter(Boolean).join(' \n ');
  if (type === 'type') {
    const typed = String(x.text || '');
    if (DANGEROUS_TYPED.test(typed)) return { irreversible: true, kind: /install|uninstall/i.test(typed) ? 'install' : 'delete', reason: 'types a command that cannot be undone' };
  }
  if (type === 'key') {
    const combo = String(x.keys || x.text || '').toLowerCase().replace(/\s+/g, '');
    if (/shift\+(delete|del)$/.test(combo)) return { irreversible: true, kind: 'delete', reason: 'deletes without the bin' };
    // Enter or Ctrl+Enter only matters when the screen around it is about sending, paying or deleting.
    if (!/^(ctrl\+|cmd\+|meta\+)?(enter|return)$/.test(combo) && !/^(delete|del)$/.test(combo)) {
      return x.irreversible === true ? { irreversible: true, kind: 'other', reason: REASONS.other } : { irreversible: false };
    }
  }
  if (type === 'open') {
    const target = String(x.target || x.text || '');
    if (/\.(exe|msi|dmg|pkg|deb|rpm|appimage|msix|appx)$/i.test(target.trim())) return { irreversible: true, kind: 'install', reason: REASONS.install };
  }
  const k = kindOfText(around);
  if (k) return { irreversible: true, kind: k.kind, reason: REASONS[k.kind] };
  if (x.irreversible === true) return { irreversible: true, kind: 'other', reason: REASONS.other };
  return { irreversible: false };
}
