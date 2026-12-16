// The parts of the Android app that need no phone and no page: the thinking effort, the prompts of the
// on-device model, the casual talk styles, the first run suggestion and the chat backend adapter that the
// chat UI (ui/chat/app.js mountChat) talks to. Tested in node (test/android/).

/** The thinking effort choices, in the order of the selector. Same ids as the desktop and the PC side. */
export const EFFORTS = Object.freeze(['auto', 'fast', 'balanced', 'think', 'max']);

const HARD = /(\d\s*[-+*/^=]\s*\d|\bprove\b|\bderiv|\bintegr|\bequa|\bcalcul|\bsolve|\bresolv|\bcode\b|\bc[oó]digo|\bbug\b|\berro\b|\berror\b|\bwhy\b|\bpor ?que\b|\bstep by step\b|\bpasso a passo\b|\$)/i;

/**
 * What an effort means for the small model on the phone: reply budget, temperature and whether it is asked
 * to reason before answering. 'auto' looks at the question (math, code, why, long text: think more).
 * @param {string} effort
 * @param {string} [question]
 */
export function effortPlan(effort, question = '') {
  let e = EFFORTS.includes(effort) ? effort : 'auto';
  if (e === 'auto') {
    const q = String(question || '');
    e = HARD.test(q) || q.length > 600 ? 'think' : q.length < 40 ? 'fast' : 'balanced';
  }
  const plans = {
    fast: { maxTokens: 512, temperature: 0.6, reason: false },
    balanced: { maxTokens: 1024, temperature: 0.6, reason: false },
    think: { maxTokens: 1536, temperature: 0.4, reason: true },
    max: { maxTokens: 2048, temperature: 0.3, reason: true }
  };
  return { effort: e, ...plans[e] };
}

const REASON = 'Before the final answer, think it through briefly: check the facts and the math step by step, then give a clear answer.';

/** The casual talk styles (JUST TALK). */
export const TALK_STYLES = Object.freeze(['friendly', 'funny', 'serious', 'motivating']);

const STYLE_LINES = {
  friendly: 'Be warm, relaxed and kind, like a good friend.',
  funny: 'Be light and witty, with a playful sense of humor, never mean.',
  serious: 'Be calm, thoughtful and to the point.',
  motivating: 'Be upbeat and encouraging, like a good coach.'
};

/**
 * The system prompt for a casual spoken conversation: short natural replies, no lists, no lecturing.
 * @param {{ style?: string, langName?: string }} o
 */
export function talkPrompt(o = {}) {
  const style = TALK_STYLES.includes(o.style) ? o.style : 'friendly';
  return [
    'You are hivedesk, having a casual spoken conversation with the user. Your words are read aloud.',
    STYLE_LINES[style],
    'Reply in one to three short sentences, the way people talk. No lists, no headings, no Markdown, no emoji, no lecturing or warnings. Ask a short question back now and then to keep the talk going.',
    `Speak ${o.langName || 'the language the user speaks'}, unless the user switches language.`
  ].join('\n');
}

/**
 * The messages for one answer of the on-device model: the system prompt (the chat's focus, or the talk
 * style), the reasoning hint for the higher efforts, then the conversation.
 * @param {{ history: Array<{ role: string, content: string, images?: string[] }>, system: string, plan: { reason: boolean } }} o
 */
export function localMessages(o) {
  const system = o.plan?.reason ? `${o.system}\n${REASON}` : o.system;
  return [{ role: 'system', content: system }, ...o.history.filter((m) => m.role === 'user' || m.role === 'assistant')];
}

/**
 * What to suggest on the first run: the phone's own model when it has the memory for a useful one,
 * else connecting the computer. Both stay available.
 * @param {{ totalRam: number }} info bytes
 */
export function suggestMode(info) {
  const gb = (Number(info?.totalRam) || 0) / 2 ** 30;
  return gb > 0 && gb < 2.5 ? 'computer' : 'local';
}

/** The i18n key of a plain message for an error code of the backends. */
export function errorKey(code) {
  const map = {
    no_vision: 'android.err.noVision', no_image: 'android.err.noImage', not_paired: 'android.err.notPaired',
    offline: 'android.err.offline', not_granted: 'android.err.notGranted', old_desktop: 'android.err.oldDesktop',
    needs_install: 'android.err.needsInstall', no_memory: 'android.err.memory', download_failed: 'android.err.download',
    checksum: 'android.err.checksum', no_space: 'android.err.space', policy: 'android.err.policy',
    // codes of the HiveNative plugin
    bad_checksum: 'android.err.checksum', http: 'android.err.download', network: 'android.err.download', incomplete: 'android.err.download',
    no_model: 'android.err.needModel', load_failed: 'android.err.load', not_loaded: 'android.err.load', missing: 'android.err.load', model_error: 'android.err.model',
    expired: 'android.err.expired', used: 'android.err.expired', bad_invite: 'android.err.badInvite', refused: 'android.err.refused',
    mismatch: 'android.err.refused', relays: 'android.err.offline', no_desktop: 'android.err.offline', unknown_phone: 'android.err.notPaired'
  };
  return map[code] || null;
}

/**
 * The chat backend the chat UI sees (ui/chat/types.js Backend), on top of the Android backend
 * (ui/chat/backend-android.js). On the phone it builds the system prompt and the effort plan itself; in
 * connected mode the computer does that, so the focus, language and effort travel as options.
 * @param {{ backend: any, systemPrompt: (o: object) => string, effort?: () => string, talk?: () => (null | { style: string, langName: string }),
 *   makeFile?: Function, onProgress?: Function, describe?: (err: any) => string | null, online?: any }} o
 *   online: the phone's own online answers (online.js createOnline): weather, money and crypto answered from the
 *   data with the source; a web search handed to the model, its sources listed under the answer.
 */
export function chatBackend(o) {
  const b = o.backend;
  return {
    kind: 'android-local',
    // The chat shows its effort selector next to the input and remembers the choice per conversation.
    effort: true,
    status: () => b.status(),
    async chat(req) {
      const pick = EFFORTS.includes(req.effort) ? req.effort : o.effort?.() || 'auto';
      const history = (req.messages || []).map((m) => ({ role: m.role, content: String(m.content || ''), ...(m.images?.length ? { images: m.images } : {}) }));
      const last = [...history].reverse().find((m) => m.role === 'user');
      const talk = o.talk?.() || null;
      const plan = effortPlan(pick, last?.content);
      try {
        if (b.mode === 'computer') {
          return await b.chat({
            messages: history, signal: req.signal, onToken: req.onToken,
            options: { task: talk ? 'talk' : req.task, lang: req.lang, effort: EFFORTS.includes(pick) ? pick : 'auto', ...(talk ? { style: talk.style, maxTokens: 300 } : {}) }
          });
        }
        let system = talk ? talkPrompt(talk) : o.systemPrompt({ task: req.task, lang: req.lang, profile: req.profile, brief: true });
        let found = null;
        if (o.online && !talk && last && !req.task) {
          try {
            found = await o.online.lookup(last.content);
          } catch (e) {
            const text = o.online.failText(e);
            req.onToken?.(text, text);
            return { text, model: 'web', online: { kind: e?.intent?.kind, error: e?.code || 'failed' } };
          }
          if (found && found.kind !== 'search') {
            const text = o.online.answer(found);
            req.onToken?.(text, text);
            return { text, model: found.source?.name || 'web', online: { kind: found.kind } };
          }
          if (found?.results?.length) system = `${system}\n\n${o.online.context(found)}`;
        }
        const r = await b.chat({
          messages: localMessages({ history, system, plan: talk ? { reason: false } : plan }),
          signal: req.signal, onToken: req.onToken,
          options: { maxTokens: talk ? 200 : plan.maxTokens, temperature: talk ? 0.8 : plan.temperature, onProgress: o.onProgress }
        });
        if (found?.kind === 'search' && r && typeof r.text === 'string') {
          const tail = `\n\n${o.online.sources(found)}`;
          req.onToken?.(tail, r.text + tail);
          return { ...r, text: r.text + tail, online: { kind: 'search', results: found.results.length } };
        }
        return r;
      } catch (err) {
        if (err?.code === 'policy') return { blocked: true, rule: err.rule || 'policy', text: err.message };
        const nice = o.describe?.(err);
        // no model on the phone or no computer: the error box also offers the way out (download or pair)
        const setup = err?.code === 'no_model' || err?.code === 'not_paired' || err?.code === 'unknown_phone';
        if (nice) throw Object.assign(new Error(nice), { code: setup ? 'android_setup' : 'android', cause: err.code, partial: err.partial });
        throw err;
      }
    },
    makeFile: o.makeFile ? (spec) => o.makeFile(spec) : undefined
  };
}

/** A data URL as a File (for the chat's attachments). */
export function dataUrlToFile(dataUrl, name) {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(String(dataUrl || ''));
  if (!m) return null;
  const bytes = m[2] ? Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(m[3]));
  return new File([bytes], name || `photo.${m[1].split('/')[1] || 'jpg'}`, { type: m[1] });
}

/** True when an update check is due (once a day, or always when asked). */
export const updateDue = (lastCheck, now = Date.now(), force = false) => force || !lastCheck || now - Number(lastCheck) > 20 * 3600 * 1000;
