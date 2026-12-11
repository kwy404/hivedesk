// Questions that wait for a yes from the person: a tool that writes or sends, a step that cannot be undone.
// ask() sends a live frame to every open window and resolves with the answer, or false after a timeout or when
// the signal aborts. answer() is called by the window's command. Used by the MCP plug-in and by Matrix missions.

const DEFAULT_TIMEOUT_MS = 180_000;

/**
 * @param {{ live: (type: string, data: object) => void, frame: string, timeoutMs?: number, prefix?: string }} o
 */
export function createConfirmHub(o) {
  const pending = new Map();
  let seq = 0;

  return {
    /**
     * @param {object} req what the window shows (tool, title, kind, reason, args, ...)
     * @param {{ signal?: AbortSignal, timeoutMs?: number }} [x]
     * @returns {Promise<boolean>}
     */
    ask(req, x = {}) {
      const confirmId = `${o.prefix || 'q'}${Date.now().toString(36)}${++seq}`;
      return new Promise((resolve) => {
        const done = (yes) => {
          if (!pending.has(confirmId)) return;
          pending.delete(confirmId);
          clearTimeout(timer);
          try { o.live(`${o.frame}.closed`, { confirmId, yes: yes === true }); } catch { /* a viewer must not break this */ }
          resolve(yes === true);
        };
        const timer = setTimeout(() => done(false), x.timeoutMs ?? o.timeoutMs ?? DEFAULT_TIMEOUT_MS);
        timer.unref?.();
        pending.set(confirmId, { done, req: { confirmId, ...req, at: Date.now() } });
        if (x.signal) {
          if (x.signal.aborted) { done(false); return; }
          x.signal.addEventListener('abort', () => done(false), { once: true });
        }
        try { o.live(o.frame, pending.get(confirmId).req); } catch { /* the question stays open for a window that connects later */ }
      });
    },
    /** @returns {{ answered: boolean }} */
    answer(confirmId, yes) {
      const p = pending.get(String(confirmId || ''));
      if (!p) return { answered: false };
      p.done(yes === true);
      return { answered: true };
    },
    /** The open questions, for a window that connects late. */
    list() { return [...pending.values()].map((p) => p.req); },
    /** Says no to every open question (shutting down, or a mission was cancelled). */
    clear(filter = () => true) { for (const p of [...pending.values()]) if (filter(p.req)) p.done(false); }
  };
}
