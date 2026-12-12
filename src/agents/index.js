// Custom assistants ("agents") of the chat: a name, an icon, instructions, starter prompts, knowledge files
// searched with citations, chosen tools, a default model and effort. Each one has its own chats (the chat keeps
// conv.agentId). A gallery of ready-made ones comes from the knowledge kits. Export and import as a file.
//
// Commands (the person at this computer only):
//   agents.list {}                                  -> { agents, tools, icons, efforts }
//   agents.get { id }                               -> { agent }
//   agents.save { agent }                           -> { agent }          (new without id, else an update)
//   agents.remove { id }                            -> { removed }
//   agents.gallery {}                               -> { gallery: [{ id, kit, icon, tools, prompts }] }
//   agents.install { id, name?, description?, starters? } -> { agent }  a gallery entry as the person's own
//   agents.file.add { id, name, text }              -> { file, agent }    (the UI extracts the text of PDFs and documents)
//   agents.file.remove { id, fileId }               -> { removed, agent }
//   agents.search { id, text, k? }                  -> { hits: [{ file, text, score }] }
//   agents.export { id }                            -> { name, data }     data: the hivedesk-agent JSON text
//   agents.import { data }                          -> { agent }
// The chat: assist.send { agent: id } adds the instructions and the best passages of the files to the system
// prompt (context() below) and the answer carries `cites: [{ n, file, quote }]`.
import { createAgentStore, AgentError, AGENT_TOOLS, AGENT_ICONS, AGENT_EFFORTS } from './store.js';
import { galleryList, galleryAgent } from './gallery.js';
import { knowledgeBlock } from './search.js';
import { checkContent } from '../policy/content.js';

const PASS = ['bad_request', 'not_found', 'forbidden'];

/**
 * What an assistant adds to one chat turn.
 * @returns {{ id: string, name: string, extra: string, cites: Array<{ n: number, file: string, quote: string }>, effort: string, tools: string[] } | null}
 */
export function agentContext(store, id, { text = '', brief = false } = {}) {
  let a = null;
  try { a = store.get(id); } catch { return null; }
  if (!a) return null;
  const hits = a.files?.length ? store.search(id, text, brief ? 2 : 4) : [];
  const kb = knowledgeBlock(hits, { maxChars: brief ? 1200 : 2400 });
  const lines = [`You are "${a.name}", an assistant the person made.`];
  if (a.instructions) lines.push(`Your instructions (follow them in every answer):\n${a.instructions}`);
  if (!a.tools.includes('web')) lines.push('Do not search the web for this assistant.');
  if (kb.text) lines.push(kb.text);
  return { id: a.id, name: a.name, extra: lines.join('\n\n'), cites: kb.sources, effort: a.effort, tools: a.tools };
}

export default function agentsPlugin({ server, config = {} } = {}) {
  if (!config.home) return null;
  const store = createAgentStore({ home: config.home });
  const cmd = (type, fn) => server.command(type, async (d, client, ctx) => {
    if ((ctx?.origin?.kind || 'user') !== 'user' || (d && typeof d === 'object' && d.as)) throw Object.assign(new Error(`${type} is for the person at this computer`), { code: 'forbidden' });
    try { return await fn(d && typeof d === 'object' ? d : {}); } catch (err) {
      const e = new Error(String(err?.message || err));
      e.code = PASS.includes(err?.code) ? err.code : 'internal';
      throw e;
    }
  }, { local: true });
  const checked = (a) => {
    const v = checkContent(`${a?.name || ''}\n${a?.instructions || ''}`, { kind: 'text' });
    if (v.blocked) throw new AgentError('bad_request', v.message || 'not allowed');
    return a;
  };

  cmd('agents.list', () => ({ agents: store.list(), tools: AGENT_TOOLS, icons: AGENT_ICONS, efforts: AGENT_EFFORTS }));
  cmd('agents.get', (d) => ({ agent: store.must(d.id) }));
  cmd('agents.save', (d) => ({ agent: store.save(checked(d.agent || {})) }));
  cmd('agents.remove', (d) => ({ removed: store.remove(d.id) }));
  cmd('agents.gallery', () => ({ gallery: galleryList() }));
  cmd('agents.install', (d) => {
    const g = galleryAgent(String(d.id || ''), { name: d.name, description: d.description, starters: d.starters });
    if (!g) throw new AgentError('not_found', 'no such assistant in the gallery');
    const have = store.list().find((a) => a.from === g.from);
    return { agent: have || store.save(g), existed: !!have };
  });
  cmd('agents.file.add', (d) => ({ file: store.addFile(d.id, { name: d.name, text: d.text }), agent: store.must(d.id) }));
  cmd('agents.file.remove', (d) => ({ removed: store.removeFile(d.id, d.fileId), agent: store.must(d.id) }));
  cmd('agents.search', (d) => ({ hits: store.search(d.id, String(d.text || ''), Math.min(10, Math.max(1, Number(d.k) || 4))) }));
  cmd('agents.export', (d) => {
    const data = store.exportAgent(d.id);
    return { name: `${data.agent.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'assistant'}.hivedesk-agent.json`, data: JSON.stringify(data, null, 1) };
  });
  cmd('agents.import', (d) => {
    let data = d.data;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { throw new AgentError('bad_request', 'this is not a hivedesk assistant file'); } }
    checked(data?.agent);
    return { agent: store.importAgent(data) };
  });

  return { store, context: (id, o) => agentContext(store, id, o), close() {} };
}
