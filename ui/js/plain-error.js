// Errors in plain words. Engine and browser errors often arrive as technical text ("ENOSPC: no space left
// on device, write", "fetch failed", "Cannot read properties of undefined"). plainError() recognizes the
// common ones and returns an i18n key with a sentence a regular person understands; the original text is
// kept as a detail the person can open. Messages it does not recognize are left alone: they are usually
// already written for people. Pure (no DOM), so it is unit tested.

/** Ordered: the first match wins, so the specific ones come before the general ones. */
const RULES = [
  ['plainerr.stopped', /\bAbortError\b|\bthe operation was aborted\b|\brequest aborted\b/i],
  ['plainerr.disk', /\bENOSPC\b|no space left|disk (is )?full|not enough (disk )?space|QuotaExceededError/i],
  ['plainerr.memory', /\bENOMEM\b|out of memory|bad_alloc|failed to allocate|cannot allocate memory|heap out of memory|insufficient memory/i],
  ['plainerr.checksum', /sha-?256|checksum|hash mismatch|integrity check/i],
  ['plainerr.permission', /\bEACCES\b|\bEPERM\b|permission denied|operation not permitted|access is denied|NotAllowedError/i],
  ['plainerr.notFound', /\bENOENT\b|no such file|ENOTDIR|file not found|cannot find (the )?(file|path)/i],
  ['plainerr.busy', /\bEBUSY\b|\bEADDRINUSE\b|resource busy|address already in use|locked by another/i],
  ['plainerr.timeout', /\bETIMEDOUT\b|\bESOCKETTIMEDOUT\b|timed? ?out\b|TimeoutError/i],
  ['plainerr.network', /\bECONNREFUSED\b|\bECONNRESET\b|\bENOTFOUND\b|\bEAI_AGAIN\b|\bENETUNREACH\b|\bEHOSTUNREACH\b|fetch failed|failed to fetch|NetworkError|network error|socket hang up|getaddrinfo/i],
  ['plainerr.server', /\bHTTP\s*5\d\d\b|\b50[0234] (Internal|Bad Gateway|Service Unavailable|Gateway Timeout)/i],
  ['plainerr.denied', /\bHTTP\s*40[13]\b|\b40[13] (Unauthorized|Forbidden)\b/i],
  ['plainerr.badData', /Unexpected token|Unexpected end of JSON|is not valid JSON|JSON\.parse|SyntaxError: JSON/i],
  ['plainerr.internal', /\b(TypeError|ReferenceError|RangeError)\b|Cannot read propert(y|ies) of (undefined|null)|is not a function|is not defined|Maximum call stack/i],
];

/**
 * @param {unknown} err an Error, a message string or anything with a message
 * @returns {{ key: string, detail: string } | null} null when the text is not a known technical error
 */
export function plainError(err) {
  const detail = String((err && typeof err === 'object' && 'message' in err ? /** @type {any} */ (err).message : err) ?? '').trim();
  if (!detail) return null;
  const code = err && typeof err === 'object' ? String(/** @type {any} */ (err).code || '') : '';
  for (const [key, re] of RULES) if (re.test(detail) || (code && re.test(code))) return { key, detail };
  return null;
}

/**
 * Body and detail for a message shown to a person: the plain sentence when the text is technical.
 * @param {unknown} err
 * @param {(key: string) => string} t
 * @returns {{ text: string, detail: string | null }}
 */
export function explain(err, t) {
  const p = plainError(err);
  if (!p) return { text: String((err && typeof err === 'object' && 'message' in err ? /** @type {any} */ (err).message : err) ?? ''), detail: null };
  return { text: t(p.key), detail: p.detail };
}

export const PLAIN_KEYS = RULES.map(([k]) => k);
