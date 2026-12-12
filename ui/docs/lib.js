// The engine's editor code (src/docs: the models, the formula engine, the themes and chart series), loaded by
// the browser from the engine (GET /api/docs/lib/*.js), so the editors compute exactly what the files keep.
// Tests put the modules in globalThis.hivedeskDocsLib instead.
let loading = null;

/** { model, formula, themes, xlsx } */
export function lib() {
  if (globalThis.hivedeskDocsLib) return Promise.resolve(globalThis.hivedeskDocsLib);
  if (!loading) {
    const base = '/api/docs/lib/';
    const get = (n) => import(/* @vite-ignore */ `${base}${n}.js`);
    loading = Promise.all([get('model'), get('formula'), get('themes'), get('xlsx')])
      .then(([model, formula, themes, xlsx]) => ({ model, formula, themes, xlsx }))
      .catch((err) => { loading = null; throw err; });
  }
  return loading;
}
