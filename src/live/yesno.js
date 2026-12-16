// A spoken yes or no, in the 10 languages of the app. Used before an irreversible action ("send the
// e-mail?"): only a short, clear answer counts. "Yes, but first..." is not a yes, "yes no" is not clear,
// and anything not understood is treated as no by the caller. Every language also accepts English.

/** Lower case, accents removed, punctuation as spaces. */
export function fold(text) {
  return String(text || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[-.,!?;:"'()[\]{}、。！？，「」‘’“”¿¡]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const EN = {
  yes: ['yes', 'yeah', 'yep', 'yup', 'sure', 'ok', 'okay', 'go ahead', 'do it', 'confirm', 'confirmed', 'of course', 'please do', 'right', 'correct'],
  no: ['no', 'nope', 'nah', 'dont', 'do not', 'stop', 'cancel', 'wait', 'not now', 'never'],
  filler: ['please', 'thanks', 'thank you', 'well', 'um', 'uh', 'hmm', 'mel', 'it', 'that']
};

// Folded forms (no accents). CJK lists are matched as substrings without spaces.
export const YES_NO = Object.freeze({
  en: EN,
  'pt-BR': {
    yes: ['sim', 'pode', 'pode sim', 'claro', 'isso', 'certo', 'confirmo', 'confirma', 'manda', 'pode mandar', 'pode enviar', 'vai', 'beleza', 'ta bom', 'tudo bem', 'com certeza', 'faz', 'faca', 'positivo', 'pode continuar', 'continua', 'continue', 'pode seguir', 'pode fazer', 'pode apagar'],
    no: ['nao', 'nao pode', 'para', 'pare', 'cancela', 'cancelar', 'espera', 'agora nao', 'nunca', 'negativo'],
    filler: ['por favor', 'obrigado', 'obrigada', 'bom', 'entao', 'hum', 'mel', 'isso ai']
  },
  es: {
    yes: ['si', 'claro', 'vale', 'dale', 'adelante', 'confirmo', 'correcto', 'de acuerdo', 'por supuesto', 'hazlo', 'venga', 'bueno'],
    no: ['no', 'para', 'detente', 'cancela', 'cancelar', 'espera', 'ahora no', 'nunca'],
    filler: ['por favor', 'gracias', 'pues', 'eh', 'mel']
  },
  fr: {
    yes: ['oui', 'ouais', 'bien sur', 'daccord', 'd accord', 'ok', 'vas y', 'allez', 'confirme', 'je confirme', 'exactement', 'carrement', 'volontiers'],
    no: ['non', 'pas maintenant', 'arrete', 'annule', 'annuler', 'attends', 'jamais'],
    filler: ['sil te plait', 's il te plait', 'merci', 'bon', 'euh', 'mel']
  },
  de: {
    yes: ['ja', 'jawohl', 'klar', 'genau', 'sicher', 'okay', 'mach', 'mach das', 'los', 'bestatige', 'bestaetige', 'richtig', 'gerne', 'natuerlich', 'naturlich', 'jep'],
    no: ['nein', 'nee', 'nicht', 'stopp', 'stop', 'abbrechen', 'warte', 'jetzt nicht', 'niemals'],
    filler: ['bitte', 'danke', 'also', 'ahm', 'mel']
  },
  it: {
    yes: ['si', 'certo', 'va bene', 'ok', 'vai', 'confermo', 'esatto', 'giusto', 'certamente', 'fallo', 'daccordo', 'd accordo'],
    no: ['no', 'fermati', 'ferma', 'annulla', 'aspetta', 'non ora', 'mai'],
    filler: ['per favore', 'grazie', 'allora', 'ehm', 'mel']
  },
  ru: {
    yes: ['da', 'да', 'конечно', 'ага', 'хорошо', 'давай', 'верно', 'подтверждаю', 'ладно', 'ок', 'угу'],
    no: ['net', 'нет', 'не надо', 'стоп', 'отмена', 'подожди', 'не сейчас'],
    filler: ['пожалуйста', 'спасибо', 'ну', 'мел']
  },
  ja: {
    yes: ['はい', 'うん', 'いいよ', 'いいです', 'お願い', 'おねがい', 'どうぞ', '大丈夫', 'もちろん', 'そうです', 'オッケー', 'よろしく'],
    no: ['いいえ', 'いや', 'だめ', 'ダメ', 'やめて', '待って', 'まって', 'キャンセル', 'しないで', 'いらない', 'ううん'],
    filler: ['です', 'えっと', 'じゃあ', 'メル', 'ね', 'よ']
  },
  ko: {
    yes: ['네', '예', '응', '좋아', '좋아요', '그래', '그래요', '해줘', '해주세요', '맞아', '맞아요', '확인', '물론'],
    no: ['아니', '아니요', '아니야', '하지마', '하지 마', '하지 마세요', '멈춰', '취소', '잠깐', '안 돼', '안돼'],
    filler: ['요', '음', '그럼', '멜']
  },
  'zh-CN': {
    yes: ['是', '是的', '对', '对的', '好', '好的', '可以', '行', '没问题', '确定', '确认', '嗯', '当然', '去吧'],
    no: ['不', '不是', '不要', '不行', '不用', '别', '算了', '取消', '停', '等一下', '等等', '没有'],
    filler: ['吧', '啊', '呢', '请', '谢谢', '那', '梅尔']
  }
});

const isCjk = (lang) => /^(ja|ko|zh)/i.test(lang || '');
const sortLong = (list) => [...new Set(list.map(fold).filter(Boolean))].sort((a, b) => b.length - a.length);

function words(lang) {
  const own = YES_NO[lang] || YES_NO[String(lang || '').split('-')[0]] || EN;
  const merge = (k) => sortLong([...(own[k] || []), ...(own === EN ? [] : EN[k])]);
  return { yes: merge('yes'), no: merge('no'), filler: merge('filler') };
}

function strip(text, list, cjk) {
  let s = cjk ? text : ` ${text} `;
  let hit = false;
  for (const p of list) {
    if (cjk) { if (s.includes(p)) { hit = true; s = s.split(p).join(' '); } continue; }
    let prev;
    do { prev = s; s = s.replace(` ${p} `, ' '); } while (s !== prev && (hit = true));
  }
  return { rest: s.replace(/\s+/g, ' ').trim(), hit };
}

/**
 * "yes", "no" or null (not a clear short answer).
 * @param {string} text what speech to text heard
 * @param {string} lang locale code (en, pt-BR, es, fr, de, it, ja, ko, zh-CN, ru)
 */
export function parseYesNo(text, lang = 'en') {
  const f = fold(text);
  if (!f) return null;
  const cjk = isCjk(lang) || /[぀-ヿ一-鿿가-힯]/.test(f);
  const w = words(lang);
  if (cjk ? f.replace(/\s/g, '').length > 14 : f.split(' ').length > 6) return null;
  // the no words first: a no phrase may contain a yes word ("bu shi" contains "shi", "nao pode" contains "pode")
  const a = strip(cjk ? f.replace(/\s/g, '') : f, w.no, cjk);
  const b = strip(a.rest, w.yes, cjk);
  if (!a.hit && !b.hit) return null;
  if (a.hit && b.hit) return null;
  const rest = strip(b.rest, w.filler, cjk).rest;
  if (cjk ? rest.replace(/\s/g, '').length > 1 : rest.length > 0) return null;
  return b.hit ? 'yes' : 'no';
}
