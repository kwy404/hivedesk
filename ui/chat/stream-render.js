// Streamed markdown without flicker: the answer is cut into top level blocks (paragraphs, lists, tables,
// code fences, display math) and only the last block, the one still growing, is rendered again on each
// frame. Finished blocks keep their DOM node, so a selection, a scroll position or a highlighted code
// block above the cursor never jumps while the model writes.

/**
 * Splits markdown into top level blocks at blank lines outside code fences and display math. A list or a
 * table interrupted by a blank line still splits there; the final render of the whole message joins them.
 * @param {string} md
 * @returns {string[]}
 */
export function splitBlocks(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let cur = [];
  let fence = null;
  let math = false;
  const flush = () => { if (cur.length && cur.some((l) => l.trim())) blocks.push(cur.join('\n')); cur = []; };
  for (const line of lines) {
    const f = /^\s*(```+|~~~+)/.exec(line);
    if (fence) {
      cur.push(line);
      if (f && line.trim().startsWith(fence)) { fence = null; flush(); }
      continue;
    }
    if (math) {
      cur.push(line);
      if (/\$\$|\\\]/.test(line)) { math = false; flush(); }
      continue;
    }
    if (f) { flush(); fence = f[1]; cur.push(line); continue; }
    const dm = /^\s*(\$\$|\\\[)(.*)$/.exec(line);
    if (dm) {
      flush();
      cur.push(line);
      const rest = dm[2];
      if (!(dm[1] === '$$' ? rest.includes('$$') : rest.includes('\\]'))) math = true;
      else flush();
      continue;
    }
    if (!line.trim()) {
      // A blank line inside a list item that continues (an indented line follows) stays in the block;
      // the splitter cannot see ahead, so lists split here and are joined by the final render.
      flush();
      continue;
    }
    cur.push(line);
  }
  // The tail (maybe an open fence) is the growing block.
  if (cur.length) blocks.push(cur.join('\n'));
  return blocks;
}

/**
 * Incremental renderer for one streaming message body.
 * @param {HTMLElement} root   the element that receives the rendered blocks
 * @param {(md: string, streaming: boolean) => string} render   markdown to safe HTML
 */
export function createStreamRenderer(root, render) {
  /** @type {Array<{ md: string, el: HTMLElement }>} */
  const shown = [];
  let lastMd = null;
  return {
    /** Renders the text so far: new and changed blocks only. Returns how many blocks were rendered. */
    update(md) {
      // A piece may end in the first half of an emoji (a UTF-16 surrogate pair cut in two): it waits for its
      // second half instead of showing as a broken character.
      const src = /[\uD800-\uDBFF]$/.test(md) ? md.slice(0, -1) : md;
      if (src === lastMd) return 0;
      lastMd = src;
      const blocks = splitBlocks(src);
      let painted = 0;
      for (let i = 0; i < blocks.length; i++) {
        const md1 = blocks[i];
        const growing = i === blocks.length - 1;
        if (shown[i] && shown[i].md === md1) continue;
        let el = shown[i]?.el;
        if (!el) {
          el = root.ownerDocument.createElement('div');
          el.className = 'cx-blk';
          root.append(el);
        }
        el.innerHTML = render(md1, growing);
        shown[i] = { md: md1, el };
        painted++;
      }
      while (shown.length > blocks.length) shown.pop().el.remove();
      return painted;
    },
    reset() { shown.length = 0; lastMd = null; root.replaceChildren(); },
    get blocks() { return shown.length; }
  };
}
