// Pure rules of the chat first Dev mode (no DOM, no node: imports, so the engine and the tests import it too):
// what kind of thing a request or a folder is (the right pane adapts to it), which tabs the right pane needs,
// how the split lays out at a window width, the plain words of a crew event for the chat, and the git links
// found in a chat message (a pasted repo link is cloned).

/** Kinds of project the right pane knows. */
export const KINDS = ['web', 'mobile', 'game', 'api', 'script', 'data', 'doc', 'none'];

// Words in the request, in the 10 languages of the app (lower case, accents removed before matching).
const WORDS = {
  mobile: ['app de celular', 'aplicativo', 'app mobile', 'mobile app', 'android', 'iphone', 'ios app', 'react native', 'flutter', 'expo', 'app movil', 'application mobile', 'handy app', 'app per telefono', 'sumaho', 'モバイル', 'アプリ', '모바일', '앱', '手机', '移动应用', 'мобильн', 'приложение для телефона'],
  game: ['jogo', 'game', 'juego', 'jeu', 'spiel', 'gioco', 'ゲーム', '게임', '游戏', 'игр', 'platformer', 'snake', 'tetris', 'pong', 'phaser'],
  api: [' api', 'api ', 'backend', 'back-end', 'endpoint', 'servidor', 'server', 'rest ', 'graphql', 'webhook', 'microservice', 'servicio', 'serveur', 'サーバー', '서버', '服务器', '接口', 'сервер'],
  script: ['script', ' cli ', 'linha de comando', 'command line', 'terminal', 'automat', 'bot ', 'scraper', 'cron', 'línea de comandos', 'ligne de commande', 'kommandozeile', 'riga di comando', 'スクリプト', '스크립트', '脚本', 'скрипт'],
  data: ['planilha', 'dados', 'data analysis', 'analise', 'analysis', 'dashboard', 'grafico', 'chart', 'csv', 'excel', 'estatistic', 'statistic', 'datos', 'donnees', 'daten', 'dati', 'データ', '데이터', '数据', 'данн', 'pandas', 'notebook'],
  doc: ['documento', 'document', 'pdf', 'relatorio', 'report', 'curriculo', 'resume', 'invoice', 'fatura', 'contrato', 'contract', 'apresentacao', 'slides', 'informe', 'rapport', 'bericht', 'rapporto', '報告', '보고서', '报告', 'отчет', 'docx'],
  web: ['site', 'website', 'web', 'pagina', 'page', 'landing', 'loja', 'store', 'shop', 'blog', 'portfolio', 'portfolio', 'html', 'sitio', 'webseite', 'sito', 'サイト', '사이트', '网站', 'сайт', 'dashboard web', 'web app', 'saas']
};
const ORDER = ['mobile', 'game', 'data', 'doc', 'api', 'script', 'web'];

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const WEB_FIRST = ['web app', 'webapp', 'aplicativo web', 'app web', 'aplicacion web', 'application web', 'site', 'sitio', 'website', 'landing'];

/**
 * The kind of a request ("cria um site de pizzaria" -> web). Files already in the folder win over the words.
 * @param {string} text
 * @param {string[]} [files] paths relative to the project
 * @returns {string} one of KINDS
 */
export function kindOf(text, files = []) {
  const byFiles = kindOfFiles(files);
  if (byFiles) return byFiles;
  const t = ` ${norm(text).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  if (!t.trim()) return 'none';
  const hit = (w) => t.includes(norm(w));
  if (WEB_FIRST.some((w) => hit(` ${w}`))) return 'web';
  for (const k of ORDER) if (WORDS[k].some(hit)) return k;
  return 'web';
}

/** The kind a folder's files show, or null when they say nothing. */
export function kindOfFiles(files = []) {
  const f = (files || []).map((p) => String(p).replace(/\\/g, '/').toLowerCase());
  if (!f.length) return null;
  const has = (re) => f.some((p) => re.test(p));
  if (has(/(^|\/)(app\.json|capacitor\.config\.\w+|pubspec\.yaml|androidmanifest\.xml)$/) || has(/(^|\/)ios\/.*\.xcodeproj/)) return 'mobile';
  if (has(/(^|\/)(phaser|pixi)[\w.-]*\.js$/) || has(/(^|\/)game\.(js|ts|py)$/) || has(/\.(godot|unity)$/)) return 'game';
  if (has(/\.(ipynb)$/) || (has(/\.(csv|xlsx|parquet)$/) && !has(/\.html$/))) return 'data';
  if (has(/(^|\/)(server|app|main|index)\.(py|go|rb)$/) && !has(/\.html$/)) return 'api';
  if (has(/(^|\/)(server|api)\.(js|ts|mjs)$/) || has(/(^|\/)routes?\//)) return has(/\.html$/) ? 'web' : 'api';
  if (has(/\.(html|jsx|tsx|vue|svelte)$/)) return 'web';
  if (has(/\.(docx|pdf|md|odt)$/) && !has(/\.(js|ts|py)$/)) return 'doc';
  if (has(/\.(py|sh|ps1|js|mjs|ts|go|rs)$/)) return 'script';
  return null;
}

/**
 * The right pane of a kind: what shows first and the tabs (only the ones it needs).
 * @returns {{ main: string, tabs: string[] }}
 */
export function paneFor(kind) {
  switch (kind) {
    case 'web': return { main: 'canvas', tabs: ['preview', 'code', 'files'] };
    case 'mobile': return { main: 'phone', tabs: ['preview', 'code', 'files'] };
    case 'game': return { main: 'game', tabs: ['preview', 'code', 'files'] };
    case 'api': return { main: 'endpoints', tabs: ['endpoints', 'logs', 'files'] };
    case 'script': return { main: 'terminal', tabs: ['terminal', 'files'] };
    case 'data': return { main: 'table', tabs: ['table', 'files'] };
    case 'doc': return { main: 'output', tabs: ['output', 'files'] };
    default: return { main: 'result', tabs: ['files', 'result'] };
  }
}

/**
 * How the split lays out at a width: side by side from 1000 px, stacked with a Chat | Result switch below.
 * @returns {{ layout: 'side'|'stack', chatWidth: number }}
 */
export function layoutFor(width) {
  const w = Number(width) || 0;
  if (w >= 1000) return { layout: 'side', chatWidth: Math.round(Math.min(440, Math.max(340, w * 0.3))) };
  return { layout: 'stack', chatWidth: w };
}

/**
 * The plain words of a canvas step for the chat (the crew's own steps, short).
 * @param {{ kind?: string, tool?: string, path?: string, text?: string, thought?: string }} step
 * @param {(key: string, vars?: object) => string} t
 */
export function stepLine(step, t) {
  if (!step) return '';
  const file = step.path ? String(step.path).split('/').pop() : '';
  switch (step.kind) {
    case 'write': return t('devchat.step.write', { file });
    case 'read': return t('devchat.step.read', { file: file || t('devchat.step.project') });
    case 'run': return t('devchat.step.run');
    case 'plan': return t('devchat.step.plan');
    case 'done': return t('devchat.step.done');
    case 'qa': return t('devchat.step.check');
    default: return step.text ? String(step.text).slice(0, 140) : '';
  }
}

const HOSTS = /(?:github\.com|gitlab\.com|bitbucket\.org|codeberg\.org|gitea\.com|sr\.ht|dev\.azure\.com)/i;

/**
 * Git links in a message: GitHub, GitLab, Bitbucket and other hosts, any https or ssh link that ends in .git,
 * git@host:owner/repo, and file:// links to a repository on this computer.
 * @returns {string[]} unique links, without a trailing dot or bracket
 */
export function findRepoUrls(text) {
  const s = String(text || '');
  const out = [];
  const add = (u) => {
    const v = u.replace(/[).,;:!?'"\]>]+$/, '');
    if (v && !out.includes(v)) out.push(v);
  };
  for (const m of s.matchAll(/\bhttps?:\/\/[^\s<>"']+/gi)) {
    const u = m[0];
    let url;
    try { url = new URL(u.replace(/[).,;:!?'"\]>]+$/, '')); } catch { continue; }
    const parts = url.pathname.split('/').filter(Boolean);
    if (/\.git\/?$/i.test(url.pathname)) add(u);
    else if (HOSTS.test(url.hostname) && parts.length >= 2 && !['blob', 'issues', 'pulls', 'pull'].includes(parts[0])) {
      // https://github.com/owner/repo/tree/main -> the repository
      const keep = url.hostname.includes('dev.azure.com') ? parts.slice(0, 4) : parts.slice(0, 2);
      add(`${url.protocol}//${url.host}/${keep.join('/')}`);
    }
  }
  for (const m of s.matchAll(/\b(?:ssh|git):\/\/[^\s<>"']+/gi)) add(m[0]);
  for (const m of s.matchAll(/(?:^|\s)([\w.-]+@[\w.-]+:[\w./-]+?\.git)\b/g)) add(m[1]);
  for (const m of s.matchAll(/\bfile:\/\/[^\s<>"']+?\.git\/?(?=$|[\s<>"'.,;:!?)\]])/gi)) add(m[0].replace(/\/$/, ''));
  return out;
}

/** True when a link carries a user name and password or token (it would be written into the clone's config). */
export function hasSecret(url) {
  return /^[a-z+]+:\/\/[^/@\s]*:[^/@\s]*@/i.test(String(url || ''));
}

/** The folder name for a clone: the last part of the link without .git. */
export function repoName(url) {
  const s = String(url || '').replace(/\/+$/, '').replace(/\.git$/i, '');
  const last = s.split(/[/:\\]/).filter(Boolean).pop() || 'project';
  return last.replace(/[^\w.-]+/g, '-').replace(/^\.+/, '') || 'project';
}

/** The host of a git link (for the credential helper). */
export function repoHost(url) {
  const s = String(url || '');
  const scp = /^[\w.-]+@([\w.-]+):/.exec(s);
  if (scp) return scp[1];
  try { return new URL(s).hostname || null; } catch { return null; }
}

/** The advanced tools, moved out of the way: id, window to open, icon and label key. */
export const ADVANCED = [
  { id: 'crew', open: 'timeline', icon: 'hire', key: 'devchat.adv.crew' },
  { id: 'terminal', open: 'runlog', icon: 'terminal', key: 'devchat.adv.terminal' },
  { id: 'git', open: 'github', icon: 'branch', key: 'devchat.adv.git' },
  { id: 'diffs', open: 'dev-pro', icon: 'compare', key: 'devchat.adv.diffs' },
  { id: 'checkpoints', open: 'replay', icon: 'replay', key: 'devchat.adv.checkpoints' },
  { id: 'autogit', open: 'settings', icon: 'upload', key: 'devchat.adv.autogit' },
  { id: 'prs', open: 'github', icon: 'github', key: 'devchat.adv.prs' },
  { id: 'city', open: 'city', icon: 'hive', key: 'devchat.adv.city' },
  { id: 'lend', open: 'lend', icon: 'lend', key: 'devchat.adv.lend' },
  { id: 'desk', open: 'desk', icon: 'canvas', key: 'devchat.adv.desk' }
];
