// "Organiza meus downloads por tipo": a file tool that does this more reliably than clicking around in a
// file manager. It finds the folder the person named (Downloads, Desktop, Documents, Pictures, Music,
// Videos), plans which file goes into which type folder, asks a yes first (the plan is said out loud and
// shown), moves the files, and keeps an undo list in the live folder so nothing is lost.
//
// Rules: only plain files directly in that folder; hidden files, downloads still in progress (.part,
// .crdownload, .download, .tmp) and files changed in the last minute stay where they are; a name that is
// already taken in the type folder gets " (2)", " (3)". Nothing is deleted or overwritten.
import nodeFs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sayer } from '../live/strings.js';

export const CATEGORIES = Object.freeze({
  images: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif', 'tif', 'tiff', 'ico', 'raw', 'cr2', 'nef', 'avif'],
  pdfs: ['pdf'],
  documents: ['doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'pages', 'tex', 'epub'],
  spreadsheets: ['xls', 'xlsx', 'ods', 'csv', 'tsv', 'numbers'],
  presentations: ['ppt', 'pptx', 'odp', 'key'],
  audio: ['mp3', 'wav', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus', 'wma', 'mid', 'midi'],
  videos: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'wmv', 'm4v', 'flv', '3gp'],
  archives: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst'],
  programs: ['exe', 'msi', 'msix', 'dmg', 'pkg', 'deb', 'rpm', 'appimage', 'apk', 'flatpakref', 'snap'],
  code: ['js', 'mjs', 'ts', 'py', 'java', 'c', 'cpp', 'h', 'cs', 'go', 'rs', 'rb', 'php', 'html', 'css', 'json', 'xml', 'yml', 'yaml', 'sh', 'ps1', 'bat', 'sql', 'ipynb'],
  fonts: ['ttf', 'otf', 'woff', 'woff2'],
  torrents: ['torrent'],
  disk_images: ['iso', 'img', 'vhd', 'vmdk']
});

const PARTIAL = new Set(['part', 'crdownload', 'download', 'tmp', 'partial', 'opdownload']);
const RECENT_MS = 60_000;
export const MAX_FILES = 5000;

/** Words that name each known folder, in the ten UI languages (folded: lower case, no accents). */
const FOLDER_WORDS = {
  downloads: ['download', 'downloads', 'baixados', 'descargas', 'telechargements', 'herunterladen', 'scaricati', 'загрузк', 'ダウンロード', '다운로드', '下载'],
  desktop: ['desktop', 'area de trabalho', 'escritorio', 'bureau', 'schreibtisch', 'scrivania', 'рабочий стол', 'рабочем столе', 'デスクトップ', '바탕화면', '바탕 화면', '桌面'],
  documents: ['documents', 'documentos', 'meus documentos', 'dokumente', 'documenti', 'документ', 'ドキュメント', '문서', '文档'],
  pictures: ['pictures', 'photos', 'imagens', 'fotos', 'imagenes', 'images', 'bilder', 'immagini', 'изображен', 'фото', 'ピクチャ', '사진', '图片'],
  music: ['music', 'musicas', 'musica', 'musique', 'musik', 'музык', 'ミュージック', '음악', '音乐'],
  videos: ['videos', 'filmes', 'video', 'vidéos', 'видео', 'ビデオ', '동영상', '视频']
};

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** The XDG user folders of Linux (~/.config/user-dirs.dirs), so a localized "Downloads" folder is found. */
export function xdgDirs(home, fs = nodeFs) {
  const out = {};
  try {
    const text = fs.readFileSync(path.join(home, '.config', 'user-dirs.dirs'), 'utf8');
    const map = { XDG_DOWNLOAD_DIR: 'downloads', XDG_DESKTOP_DIR: 'desktop', XDG_DOCUMENTS_DIR: 'documents', XDG_PICTURES_DIR: 'pictures', XDG_MUSIC_DIR: 'music', XDG_VIDEOS_DIR: 'videos' };
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*(XDG_[A-Z]+_DIR)\s*=\s*"(.*)"\s*$/);
      if (m && map[m[1]]) out[map[m[1]]] = /^\$HOME(\/|$)/.test(m[2]) ? path.join(home, m[2].replace(/^\$HOME\/?/, '')) : m[2];
    }
  } catch { /* not a Linux desktop, or no file */ }
  return out;
}

/** The path of one known folder on this computer. */
export function knownFolder(id, { home = os.homedir(), platform = process.platform, fs = nodeFs } = {}) {
  const names = { downloads: 'Downloads', desktop: 'Desktop', documents: 'Documents', pictures: 'Pictures', music: 'Music', videos: platform === 'darwin' ? 'Movies' : 'Videos' };
  if (!names[id]) return null;
  if (platform === 'linux') {
    const x = xdgDirs(home, fs)[id];
    if (x) return x;
  }
  return path.join(home, names[id]);
}

/** Which known folder the words name ('downloads' when none is named but the goal is about downloads). */
export function folderFromGoal(goal) {
  const f = fold(goal);
  const compact = f.replace(/\s+/g, '');
  for (const [id, words] of Object.entries(FOLDER_WORDS)) {
    for (const w of words) {
      const p = fold(w);
      if (/[^\x00-\x7f]/.test(p) && !/[a-z]/.test(p) ? compact.includes(p.replace(/\s+/g, '')) : f.includes(p)) return id;
    }
  }
  return null;
}

/** The type folder of a file name ('other' when the extension is not known). */
export function categoryOf(name) {
  const ext = path.extname(String(name)).slice(1).toLowerCase();
  if (!ext) return 'other';
  for (const [cat, list] of Object.entries(CATEGORIES)) if (list.includes(ext)) return cat;
  return 'other';
}

/** A file name not taken yet in `dir`: "a.pdf", then "a (2).pdf", "a (3).pdf". */
export function freeName(name, taken) {
  if (!taken.has(name.toLowerCase())) return name;
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  for (let i = 2; i < 10000; i++) {
    const n = `${base} (${i})${ext}`;
    if (!taken.has(n.toLowerCase())) return n;
  }
  return `${base} (${Date.now()})${ext}`;
}

/**
 * What would move where. Pure apart from reading the folder.
 * @param {string} dir
 * @param {{ folderName: (cat: string) => string, now?: number, fs?: typeof nodeFs }} o
 * @returns {{ dir: string, moves: Array<{ from: string, to: string, category: string }>, byCategory: Record<string, number>, skipped: number }}
 */
export function planOrganize(dir, o) {
  const fs = o.fs || nodeFs;
  const now = o.now ?? Date.now();
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const moves = [];
  const byCategory = {};
  let skipped = 0;
  const takenIn = new Map();
  const taken = (sub) => {
    if (!takenIn.has(sub)) {
      let names = [];
      try { names = fs.readdirSync(path.join(dir, sub)); } catch { names = []; }
      takenIn.set(sub, new Set(names.map((n) => n.toLowerCase())));
    }
    return takenIn.get(sub);
  };
  const ownFolders = new Set([...Object.keys(CATEGORIES), 'other'].map((c) => o.folderName(c).toLowerCase()));
  for (const e of entries) {
    if (!e.isFile()) continue;
    const name = e.name;
    if (name.startsWith('.') || /^desktop\.ini$/i.test(name) || /^thumbs\.db$/i.test(name)) { skipped++; continue; }
    if (PARTIAL.has(path.extname(name).slice(1).toLowerCase())) { skipped++; continue; }
    let st;
    try { st = fs.statSync(path.join(dir, name)); } catch { skipped++; continue; }
    if (now - st.mtimeMs < RECENT_MS) { skipped++; continue; }
    if (moves.length >= MAX_FILES) { skipped++; continue; }
    const category = categoryOf(name);
    const sub = o.folderName(category);
    if (ownFolders.has(name.toLowerCase())) { skipped++; continue; }
    const set = taken(sub);
    const target = freeName(name, set);
    set.add(target.toLowerCase());
    moves.push({ from: path.join(dir, name), to: path.join(dir, sub, target), category });
    byCategory[category] = (byCategory[category] || 0) + 1;
  }
  return { dir, moves, byCategory, skipped };
}

/**
 * Moves the files of a plan. Writes the undo list first, then moves one by one; stops when the signal aborts.
 * @returns {{ moved: number, failed: number, undoFile: string | null }}
 */
export function applyPlan(plan, { fs = nodeFs, undoDir, signal } = {}) {
  let undoFile = null;
  if (undoDir && plan.moves.length) {
    fs.mkdirSync(undoDir, { recursive: true });
    undoFile = path.join(undoDir, `organize-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(undoFile, JSON.stringify({ dir: plan.dir, at: new Date().toISOString(), moves: plan.moves }, null, 2));
  }
  let moved = 0;
  let failed = 0;
  for (const m of plan.moves) {
    if (signal?.aborted) break;
    try {
      fs.mkdirSync(path.dirname(m.to), { recursive: true });
      if (fs.existsSync(m.to)) { failed++; continue; }
      fs.renameSync(m.from, m.to);
      moved++;
    } catch { failed++; }
  }
  return { moved, failed, undoFile };
}

/** Puts the files of an undo list back where they were (only files that are still where they were moved). */
export function undoOrganize(undoFile, { fs = nodeFs } = {}) {
  const u = JSON.parse(fs.readFileSync(undoFile, 'utf8'));
  let back = 0;
  for (const m of u.moves || []) {
    try {
      if (fs.existsSync(m.to) && !fs.existsSync(m.from)) { fs.renameSync(m.to, m.from); back++; }
    } catch { /* leave it */ }
  }
  return { back };
}

/** "organize", "sort" words: the goal asks to put files in order. */
const ORGANIZE = ['organiz', 'organis', 'sort', 'arrum', 'ordena', 'range', 'ordne', 'sortier', 'riordin', 'упорядоч', 'рассортир', 'разлож', '整理', '정리', '分类'];
export const wantsOrganize = (goal) => { const f = fold(goal); return ORGANIZE.some((w) => f.includes(fold(w))); };

/**
 * The file tools of voice control: { runAgent({ goal, confirm, onStep, signal }) } (src/live/voicecontrol.js).
 * @param {{ home?: string, liveHome?: string, platform?: string, lang?: () => string, fs?: typeof nodeFs, now?: () => number }} [o]
 */
export function createFileTools(o = {}) {
  const fs = o.fs || nodeFs;
  const lang = () => (typeof o.lang === 'function' ? o.lang() : o.lang) || 'en';
  return {
    async runAgent({ goal, confirm, onStep, signal } = {}) {
      const s = sayer(lang());
      const id = folderFromGoal(goal) || (wantsOrganize(goal) ? 'downloads' : null);
      if (!id || !wantsOrganize(goal)) return { done: false, stoppedBy: 'error', reason: 'not_a_file_goal', steps: [] };
      const dir = knownFolder(id, { home: o.home, platform: o.platform, fs });
      const folder = s(`live.org.folder.${id}`);
      if (!dir || !fs.existsSync(dir)) {
        await onStep?.({ phase: 'plan', action: { type: 'organize', say: s('live.say.noFolder', { folder }) } });
        return { done: false, stoppedBy: 'error', reason: 'no_folder', steps: [] };
      }
      const plan = planOrganize(dir, { fs, now: o.now?.(), folderName: (cat) => s(`live.org.cat.${cat}`) });
      if (!plan.moves.length) {
        await onStep?.({ phase: 'plan', action: { type: 'organize', say: s('live.say.nothingToSort', { folder }) } });
        return { done: true, steps: [], moved: 0 };
      }
      const kinds = Object.keys(plan.byCategory).length;
      // the plan is said once, by the confirmation question
      const say = s('live.say.organizePlan', { files: plan.moves.length, folders: kinds, folder });
      await onStep?.({ phase: 'plan', action: { type: 'organize' } });
      if (signal?.aborted) return { done: false, stoppedBy: 'user', steps: [] };
      const yes = await confirm?.({ type: 'organize', irreversible: true, kind: 'other', say, target: dir });
      if (!yes) return { done: false, stoppedBy: 'refused', steps: [] };
      await onStep?.({ phase: 'act', action: { type: 'organize', say } });
      const r = applyPlan(plan, { fs, undoDir: o.liveHome, signal });
      await onStep?.({ phase: 'check', action: { type: 'organize', say: s('live.say.organized', { files: r.moved, folder }) } });
      if (signal?.aborted) return { done: false, stoppedBy: 'user', steps: [], moved: r.moved };
      return { done: r.failed === 0, stoppedBy: r.failed ? 'error' : undefined, steps: plan.moves.map((m) => ({ type: 'move', ...m })), moved: r.moved, failed: r.failed, undoFile: r.undoFile };
    }
  };
}
