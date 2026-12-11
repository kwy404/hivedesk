// Visual effects switch: html[data-fx] = matrix | (absent). Off by default, so the default look stays the
// serious neutral one. Saved in localStorage "hivedesk.fx". No DOM imports: unit tested with fakes
// (test/ui/look.test.js).

export const FX = Object.freeze(['none', 'matrix']);
export const FX_KEY = 'hivedesk.fx';

/** Any saved value to a known effect; unknown or empty means none. */
export const normalizeFx = (v) => (FX.includes(v) ? v : 'none');

const storage = () => { try { return globalThis.localStorage || null; } catch { return null; } };

/** The saved effect. */
export function savedFx(store = storage()) {
  try { return normalizeFx(store?.getItem(FX_KEY)); } catch { return 'none'; }
}

/**
 * Writes the effect on the root element (and saves it unless save is false).
 * @param {string} v none | matrix
 * @param {{ root?: { dataset: Record<string, string|undefined> }, store?: Storage|null, save?: boolean }} [o]
 * @returns {string} the effect applied
 */
export function applyFx(v, { root = globalThis.document?.documentElement, store = storage(), save = true } = {}) {
  const fx = normalizeFx(v);
  if (root) {
    if (fx === 'none') delete root.dataset.fx;
    else root.dataset.fx = fx;
  }
  if (save) { try { store?.setItem(FX_KEY, fx); } catch { /* private mode */ } }
  return fx;
}

/** The effect on the page now. */
export const currentFx = (root = globalThis.document?.documentElement) => normalizeFx(root?.dataset.fx);
