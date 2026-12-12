// The engine's editor code (src/video/studio: the project model and its edits, the presets with safe zones, the
// text pieces of titles and captions), loaded by the browser from the engine (GET /api/studio/lib/*.js) so the
// window edits and previews exactly what the export renders. Tests put the modules in globalThis.hivedeskStudioLib.
let loading = null;

/** { model, presets, render, captions, effects, edits, scopes, shortcuts } */
export function lib() {
  if (globalThis.hivedeskStudioLib) return Promise.resolve(globalThis.hivedeskStudioLib);
  if (!loading) {
    const get = (n) => import(/* @vite-ignore */ `/api/studio/lib/${n}.js`);
    loading = Promise.all(['model', 'presets', 'render', 'captions', 'effects', 'edits', 'scopes', 'shortcuts'].map(get))
      .then(([model, presets, render, captions, effects, edits, scopes, shortcuts]) => ({ model, presets, render, captions, effects, edits, scopes, shortcuts }))
      .catch((err) => { loading = null; throw err; });
  }
  return loading;
}
