// Editing by prompt: the person's words become an edit plan (a list of operations), then the plan is applied to
// the project. Rules understand the usual requests in the ten languages; the local chat model is asked only when
// the rules find nothing. Pure and import free (the engine, src/video/studio/smart.js, runs what needs ffmpeg,
// the speech model, the picture engine or the music maker).
//
// Ops: removeSilences | removeFillers | keepBest { seconds } | beatSync | captions { style } | music { mood } |
//      grade { look } | removeBackground | stabilize | upscale | reframe { preset, follow } | broll { prompt } |
//      styleOf { mediaId }
import { subtract, pickBest, snapToBeats, speechFrom } from './analyze.js';
import { keepRanges, clipLength, normalizeProject } from './model.js';

export const OPS = ['removeSilences', 'removeFillers', 'keepBest', 'beatSync', 'captions', 'music', 'grade', 'removeBackground', 'stabilize', 'upscale', 'reframe', 'broll', 'styleOf'];
export const LOOKS = ['cinema', 'warm', 'cool', 'bw', 'vintage'];
export const MOODS = ['calm', 'happy', 'sad', 'epic', 'energetic', 'dark', 'romantic'];

const fold = (s) => ` ${String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}#']+/gu, ' ').trim()} `;
// list words are folded the same way (so "спокой" and "тёпл" match the folded request too)
const foldKey = (w) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
const any = (f, list) => list.some((w) => (w instanceof RegExp ? w.test(f) : f.includes(foldKey(w))));

const W = {
  silence: ['silenc', 'silenz', 'silent', 'pausa', 'pauses', 'pause', 'stille', 'schweig', '無音', '沈黙', '침묵', '무음', '静音', '沉默', 'тишин', 'пауз', 'dead air'],
  filler: ['ehh', ' eh ', ' ehm', ' uh', ' um ', ' ums', ' uhs', 'umm', 'uhm', 'hum', 'filler', 'muleta', 'muletilla', 'vicio de linguagem', 'vicios de linguagem', 'tics de langage', 'euh', 'fullwort', 'fullworter', 'intercalare', 'えーと', 'フィラー', '추임새', '말버릇', '口头禅', '语气词', 'слова паразит', 'паразит', "'ehh'", 'tipo e ne'],
  best: ['melhores momentos', 'melhor momento', 'best moments', 'best part', 'best bits', 'highlights', 'mejores momentos', 'meilleurs moments', 'besten momente', 'highlights', 'momenti migliori', 'ハイライト', 'ベスト', '하이라이트', '명장면', '精彩', '高光', 'лучшие моменты', 'keep the best', 'so os melhores', 'deixa so', 'keep only'],
  beat: ['batida', 'beat', 'ritmo', 'rhythm', 'takt', 'rythme', 'ritmo', 'ビート', 'リズム', '비트', '박자', '节拍', '节奏', 'бит', 'ритм'],
  sync: ['sincroniz', 'sync', 'no ritmo', 'on the beat', 'al ritmo', 'synchron', 'sincron', '合わせ', '맞춰', '同步', 'синхрон', 'в такт', 'cortes'],
  captions: ['legenda', 'caption', 'subtit', 'subtitle', 'sous titre', 'untertitel', 'sottotitol', '字幕', '자막', 'субтитр'],
  tiktok: ['tiktok', 'animad', 'animated', 'animada', 'anime', 'animiert', 'animat', 'palavra por palavra', 'word by word', 'アニメ', '애니메', '动态', 'анимир'],
  music: ['musica', 'music', 'trilha', 'soundtrack', 'cancion', 'musique', 'musik', 'musica', '音楽', 'bgm', '음악', '배경음', '音乐', '配乐', 'музык'],
  swap: ['troca', 'trocar', 'muda', 'mudar', 'change', 'swap', 'replace', 'cambia', 'reemplaza', 'change', 'remplace', 'ersetz', 'tausch', 'cambia', 'sostitu', '変え', '替え', '바꿔', '교체', '换', '替换', 'замени', 'смени', 'coloca', 'poe uma', 'add', 'adiciona', 'put', 'agrega', 'anade', 'pon ', 'ajoute', 'mets', 'fug', 'hinzu', 'aggiungi', 'metti', '追加', '付け', '넣어', '추가', '加', '配上', 'добав', 'постав'],
  cinema: ['cinema', 'cinemat', 'filme', 'film look', 'movie', 'pelicula', 'cine', 'kino', '映画', '시네마', '영화', '电影', 'кино'],
  warm: ['quente', 'warm', 'calid', 'chaud', 'warm', 'caldo', '暖か', '따뜻', '暖色', 'тёпл', 'тепл'],
  cool: ['fria', 'frio', 'cool', 'cold', 'froid', 'kalt', 'fredd', '寒色', '차가', '冷色', 'холод'],
  bw: ['preto e branco', 'black and white', 'b&w', 'blanco y negro', 'noir et blanc', 'schwarz weiss', 'bianco e nero', '白黒', '흑백', '黑白', 'черно бел', 'чёрно бел', 'monochrom'],
  vintage: ['vintage', 'retro', 'antig', 'old film', 'anos 70', 'annees 70', 'レトロ', '빈티지', '复古', 'ретро', 'винтаж'],
  color: ['cor ', 'color', 'colour', 'couleur', 'farbe', 'colore', '色', '색', '颜色', 'цвет', 'look', 'grade', 'grading', 'filtro'],
  background: ['fundo', 'background', 'fondo', 'fond', 'hintergrund', 'sfondo', '背景', '배경', 'фон'],
  remove: ['remove', 'tira', 'tirar', 'apaga', 'quita', 'elimina', 'supprime', 'enleve', 'entfern', 'rimuov', 'togli', '消', '除', '제거', '지워', '去掉', '移除', 'убери', 'удали'],
  stabilize: ['estabiliz', 'stabiliz', 'stabilis', 'tremid', 'shaky', 'tembl', 'trembl', 'verwackel', 'stabilisier', 'mosso', '手ぶれ', '安定', '흔들림', '안정', '防抖', '稳定', 'стабилиз', 'дрож'],
  upscale: ['upscal', 'melhora a qualidade', 'aumenta a resolucao', 'mais nitido', 'nitidez', 'sharper', 'higher resolution', 'mejora la calidad', 'mas nitido', 'ameliore la qualite', 'plus net', 'scharfer', 'aufloesung', 'piu nitido', '高画質', 'アップスケール', '화질', '업스케일', '超分', '高清', 'улучши качество', 'резкост', ' 4k ', ' hd '],
  vertical: ['vertical', 'vertikal', 'retrato', 'portrait', '9 16', '9:16', 'reels', 'shorts', 'stories', 'tiktok', 'hochformat', 'verticale', '縦', '세로', '竖', 'вертикал'],
  face: ['rosto', 'face', 'cara', 'rostro', 'visage', 'gesicht', 'viso', '顔', '얼굴', '人脸', '脸', 'лиц'],
  broll: ['b roll', 'broll', 'b-roll', 'imagens de apoio', 'imagem de apoio', 'cutaway', 'insert', 'planos de apoyo', 'plans de coupe', 'zwischenschnitt', 'immagini di copertura', 'インサート', '보조 화면', '空镜', 'перебивк'],
  style: ['no estilo', 'estilo do', 'estilo da', 'style of', 'in the style of', 'estilo de', 'al estilo de', 'dans le style de', 'im stil von', 'nello stile di', 'のスタイル', '스타일로', '风格', 'в стиле', 'como o video', 'like the video', 'like this video'],
};

/** Seconds named in the request ("30s", "30 segundos", "1 minuto"). */
export function secondsIn(text) {
  const f = fold(text);
  const m = /(\d+(?:[.,]\d+)?)\s*(?:min|minuto|minute|minuten|minuti|minutos|分|분|分钟|мин)/.exec(f);
  if (m) return Math.round(Number(m[1].replace(',', '.')) * 60);
  const s = /(\d+(?:[.,]\d+)?)\s*(?:s\b|seg|sec|secs|segundo|second|sekunde|secondi|segundos|秒|초|сек)/.exec(f);
  return s ? Math.round(Number(s[1].replace(',', '.'))) : null;
}

/**
 * The request in words to an edit plan by rules. `refs` are media of the bin ({ id, name }) a style request may name.
 * @returns {{ ops: object[] }}
 */
export function planByRules(text, { refs = [] } = {}) {
  const f = fold(text);
  const ops = [];
  const secs = secondsIn(text);
  if (any(f, W.silence)) ops.push({ op: 'removeSilences' });
  if (any(f, W.filler)) ops.push({ op: 'removeFillers' });
  if (any(f, W.best) || (secs && any(f, ['reels', 'short', 'tiktok', 'clip', 'corte', 'resumo', 'summary', 'resumen', 'resume', 'zusammenfassung', 'riassunto', '要約', '요약', '摘要', 'нарезк']))) ops.push({ op: 'keepBest', seconds: secs || 30 });
  else if (secs && any(f, ['deixa', 'keep', 'deja', 'garde', 'behalte', 'tieni', 'corta para', 'cut to', 'reduz', 'shorten', 'encurta'])) ops.push({ op: 'keepBest', seconds: secs });
  if (any(f, W.beat) && any(f, W.sync)) ops.push({ op: 'beatSync' });
  if (any(f, W.captions)) ops.push({ op: 'captions', style: any(f, W.tiktok) ? 'pop' : 'words' });
  if (any(f, W.music) && (any(f, W.swap) || MOODS.some((m) => f.includes(m)))) {
    const mood = any(f, ['calm', 'tranquil', 'suave', 'relax', 'calme', 'ruhig', 'rilass', '穏やか', '잔잔', '平静', 'спокой']) ? 'calm'
      : any(f, ['alegre', 'feliz', 'happy', 'joyeu', 'frohlich', 'allegr', '明る', '밝은', '欢快', 'весел']) ? 'happy'
        : any(f, ['triste', 'sad', 'traurig', '悲し', '슬픈', '悲伤', 'грустн']) ? 'sad'
          : any(f, ['epic', 'epica', 'episch', '壮大', '웅장', '史诗', 'эпич']) ? 'epic'
            : any(f, ['energ', 'agitad', 'animad', 'upbeat', 'dance', 'festa', 'ノリ', '신나', '动感', 'энерг']) ? 'energetic' : 'calm';
    ops.push({ op: 'music', mood });
  }
  const look = any(f, W.bw) ? 'bw' : any(f, W.vintage) ? 'vintage' : any(f, W.cinema) && (any(f, W.color) || any(f, ['look', 'cara de', 'jeito de'])) ? 'cinema' : any(f, W.color) && any(f, W.warm) ? 'warm' : any(f, W.color) && any(f, W.cool) ? 'cool' : null;
  if (look) ops.push({ op: 'grade', look });
  if (any(f, W.background) && any(f, W.remove)) ops.push({ op: 'removeBackground' });
  if (any(f, W.stabilize)) ops.push({ op: 'stabilize' });
  if (any(f, W.upscale) && !ops.some((o) => o.op === 'keepBest')) ops.push({ op: 'upscale' });
  if (any(f, W.vertical) && any(f, ['versao', 'version', 'versione', 'fassung', 'formato', 'format', 'deixa', 'make', 'haz', 'faz', 'fais', 'mach', 'fai', '縦', '세로', '竖', 'вертикал', 'acompanh', 'follow', 'sigu', 'suiv', 'folg', 'segu'])) {
    ops.push({ op: 'reframe', preset: f.includes('shorts') ? 'youtube_shorts' : f.includes('tiktok') ? 'tiktok' : 'instagram_reels', follow: any(f, W.face) ? 'face' : 'center' });
  }
  if (any(f, W.broll)) ops.push({ op: 'broll', prompt: String(text).replace(/.*?(?:b[- ]?roll|imagens? de apoio|cutaway)s?\s*(?:de|of|com|with|sobre|about)?\s*/i, '').trim().slice(0, 300) });
  if (any(f, W.style)) {
    const ref = refs.find((r) => r.name && fold(r.name).trim().length >= 3 && f.includes(fold(r.name).trim())) || refs.find((r) => r.reference);
    if (ref) ops.push({ op: 'styleOf', mediaId: ref.id });
    else ops.push({ op: 'styleOf', mediaId: null });
  }
  return { ops };
}

const SYSTEM = `You turn a request to edit a video into a plan. Answer JSON only: {"ops": [...]} with any of
{"op":"removeSilences"} {"op":"removeFillers"} {"op":"keepBest","seconds":n} {"op":"beatSync"} {"op":"captions","style":"line"|"words"|"pop"}
{"op":"music","mood":"calm"|"happy"|"sad"|"epic"|"energetic"|"dark"|"romantic"} {"op":"grade","look":"cinema"|"warm"|"cool"|"bw"|"vintage"}
{"op":"removeBackground"} {"op":"stabilize"} {"op":"upscale"} {"op":"reframe","preset":"instagram_reels"|"tiktok"|"youtube_shorts","follow":"face"|"center"}
{"op":"broll","prompt":"what the picture shows"}. Use only what is asked, in the order it should happen.`;

/** A plan op list kept to known ops and values. */
export function cleanOps(list) {
  const out = [];
  for (const o of Array.isArray(list) ? list.slice(0, 12) : []) {
    if (!o || !OPS.includes(o.op)) continue;
    if (o.op === 'keepBest') { const s = Number(o.seconds); if (s > 0) out.push({ op: 'keepBest', seconds: Math.min(3600, Math.max(1, Math.round(s))) }); continue; }
    if (o.op === 'captions') { out.push({ op: 'captions', style: ['line', 'words', 'pop'].includes(o.style) ? o.style : 'words' }); continue; }
    if (o.op === 'music') { out.push({ op: 'music', mood: MOODS.includes(o.mood) ? o.mood : 'calm' }); continue; }
    if (o.op === 'grade') { if (LOOKS.includes(o.look)) out.push({ op: 'grade', look: o.look }); continue; }
    if (o.op === 'reframe') { out.push({ op: 'reframe', preset: ['instagram_reels', 'tiktok', 'youtube_shorts', 'instagram_stories'].includes(o.preset) ? o.preset : 'instagram_reels', follow: o.follow === 'face' ? 'face' : 'center' }); continue; }
    if (o.op === 'broll') { out.push({ op: 'broll', prompt: String(o.prompt || '').slice(0, 300) }); continue; }
    if (o.op === 'styleOf') { out.push({ op: 'styleOf', mediaId: /^med_[a-z0-9]{6,40}$/.test(String(o.mediaId || '')) ? o.mediaId : null }); continue; }
    out.push({ op: o.op });
  }
  return out;
}

/** Rules first; the chat model only when they find nothing. @returns {Promise<{ ops, source: 'rules'|'model' }>} */
export async function planEdit(text, { turn = null, refs = [], signal } = {}) {
  const r = planByRules(text, { refs });
  if (r.ops.length || !turn) return { ops: cleanOps(r.ops), source: 'rules' };
  try {
    const a = await turn({ messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: String(text).slice(0, 800) }], options: { temperature: 0, maxTokens: 400, json: true }, signal });
    const t = String(a?.text || '');
    const j = a?.json || (() => { const x = t.indexOf('{'), y = t.lastIndexOf('}'); try { return JSON.parse(t.slice(x, y + 1)); } catch { return null; } })();
    const ops = cleanOps(j?.ops);
    return { ops, source: ops.length ? 'model' : 'rules' };
  } catch { return { ops: [], source: 'rules' }; }
}

const GRADES = {
  cinema: { brightness: -0.03, contrast: 1.12, saturation: 0.85, temperature: 12 },
  warm: { brightness: 0.02, contrast: 1.05, saturation: 1.1, temperature: 35 },
  cool: { brightness: 0, contrast: 1.05, saturation: 0.95, temperature: -35 },
  bw: { brightness: 0, contrast: 1.15, saturation: 0, temperature: 0 },
  vintage: { brightness: 0.03, contrast: 0.9, saturation: 0.7, temperature: 25 },
};

/**
 * The timing ops of a plan (silences, fillers, best moments, beats) as one list of source ranges to keep for a
 * clip, then applied with ripple on every track. Look ops (grade, stabilize, background, upscale) set the clip's
 * color and fx. Ops that need the engine (captions, music, reframe, broll, styleOf) are left in `pending`.
 * @param {object} project
 * @param {string} clipId
 * @param {object[]} ops
 * @param {{ silences?, words?, fillers?, highlights?, beats?, shots?, keyColor? }} analysis source times
 * @returns {{ project, applied: object[], skipped: Array<{ op, reason }>, pending: object[], keep: Array<{ s, e }>|null }}
 */
export function applyPlan(project, clipId, ops, analysis = {}) {
  let p = normalizeProject(project);
  const c = p.clips.find((x) => x.id === clipId);
  if (!c) throw Object.assign(new Error('no such clip'), { code: 'not_found' });
  const applied = [], skipped = [], pending = [];
  const src = c.kind === 'video' || c.kind === 'audio';
  const from = src ? c.in : 0, to = src ? c.out : clipLength(c);
  let keep = [{ s: from, e: to }];
  let timing = false;
  const bounds = [...(analysis.shots || []).map((s) => s.s), ...(analysis.silences || []).flatMap((s) => [s.s, s.e])];
  for (const op of ops) {
    switch (op.op) {
      case 'removeSilences': {
        if (!analysis.silences) { skipped.push({ op: op.op, reason: 'no_sound' }); break; }
        const speech = speechFrom(analysis.silences.map((x) => ({ s: x.s + 0.1, e: x.e - 0.1 })).filter((x) => x.e > x.s), from, to, { minLen: 0.05 });
        keep = intersect(keep, speech);
        timing = true; applied.push(op); break;
      }
      case 'removeFillers': {
        const fil = analysis.fillers;
        if (!fil) { skipped.push({ op: op.op, reason: 'no_transcript' }); break; }
        keep = subtract(keep, fil.map((x) => ({ s: x.s - 0.03, e: x.e + 0.03 })));
        timing = true; applied.push({ ...op, count: fil.length }); break;
      }
      case 'keepBest': {
        const total = keep.reduce((n, r) => n + r.e - r.s, 0);
        const want = op.seconds * (c.speed || 1);
        if (total <= want + 0.05) { applied.push({ ...op, already: true }); break; }
        keep = pickBest(want, { keep, moments: analysis.highlights || [], bounds });
        timing = true; applied.push(op); break;
      }
      case 'beatSync': {
        if (!analysis.beats?.length) { skipped.push({ op: op.op, reason: 'no_beat' }); break; }
        keep = snapToBeats(keep, analysis.beats);
        timing = true; applied.push(op); break;
      }
      case 'grade':
        for (const x of p.clips) if (x.kind === 'video' || x.kind === 'image') { x.color = { ...x.color, ...GRADES[op.look] }; x.fx = { ...(x.fx || {}), grade: op.look }; }
        applied.push(op); break;
      case 'stabilize': for (const x of p.clips) if (x.kind === 'video') x.fx = { ...(x.fx || {}), stabilize: true }; applied.push(op); break;
      case 'upscale': for (const x of p.clips) if (x.kind === 'video' || x.kind === 'image') x.fx = { ...(x.fx || {}), upscale: true, sharpen: Math.max(0.4, x.fx?.sharpen || 0) }; applied.push(op); break;
      case 'removeBackground':
        if (!analysis.keyColor) { skipped.push({ op: op.op, reason: 'no_plain_background' }); break; }
        c.fx = { ...(c.fx || {}), key: { color: analysis.keyColor, similarity: 0.22, blend: 0.08 } };
        applied.push({ ...op, color: analysis.keyColor }); break;
      default: pending.push(op);
    }
  }
  if (timing) {
    keep = keep.filter((r) => r.e - r.s >= 0.05);
    if (!keep.length) { skipped.push({ op: 'cut', reason: 'nothing_left' }); keep = null; } else p = keepRanges(p, c.id, keep, { ripple: true, allTracks: true });
  } else keep = null;
  return { project: normalizeProject(p), applied, skipped, pending, keep };
}

function intersect(a, b) {
  const out = [];
  for (const x of a) for (const y of b) { const s = Math.max(x.s, y.s), e = Math.min(x.e, y.e); if (e - s > 0.01) out.push({ s, e }); }
  return out.sort((m, n) => m.s - n.s);
}
