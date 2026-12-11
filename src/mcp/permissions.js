// Which MCP tools run freely and which ask the person first. Tools that only read run freely; tools that
// write, send, delete, pay, install or change settings ask. The server's annotations decide when present
// (readOnlyHint, destructiveHint, openWorldHint), otherwise the tool name and description. The person can
// override any tool: "allow" (always run) or "ask" (always ask).
import { classifyAction } from '../control/gate.js';

const READ = /^(get|list|read|search|find|fetch|query|describe|show|view|lookup|look|status|info|count|stat|check|preview|browse|inspect|resolve|download|summari[sz]e|explain|retrieve|lookup|analy[sz]e|validate|compare|diff|current|convert|calculate|translate|think|sequentialthinking|resolve)$/;
const WRITE = /^(create|write|update|edit|set|put|add|insert|upsert|move|rename|upload|run|exec|execute|commit|push|merge|save|modify|patch|append|apply|start|stop|kill|restart|deploy|navigate|click|type|fill|press|select|drag|hover|evaluate|close|open|install|archive|assign|approve|reject|cancel|enable|disable|import|export|copy|clone|fork|lock|unlock|tag|label|schedule|book|replace|reset|clear|generate|make|build|launch|trigger|toggle|mark|star|follow|like|react|subscribe|transfer)$/;

const words = (name) => String(name || '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/**
 * @param {{ name: string, description?: string, annotations?: object | null }} tool
 * @param {{ override?: 'allow' | 'ask' | null }} [o]
 * @returns {{ mode: 'free' | 'ask', kind: string, reason: string, source: 'override' | 'annotation' | 'name' }}
 */
export function classifyTool(tool, o = {}) {
  if (o.override === 'allow') return { mode: 'free', kind: 'allowed', reason: 'you allowed this tool', source: 'override' };
  if (o.override === 'ask') return { mode: 'ask', kind: 'asked', reason: 'you asked to confirm this tool', source: 'override' };
  const ann = tool?.annotations || null;
  const gate = classifyAction({ name: tool?.name, description: tool?.description, annotations: ann });
  if (ann && typeof ann === 'object') {
    if (ann.readOnlyHint === true) return { mode: 'free', kind: 'read', reason: 'only reads', source: 'annotation' };
    if (gate.irreversible) return { mode: 'ask', kind: gate.kind, reason: gate.reason, source: 'annotation' };
    if (ann.destructiveHint === true) return { mode: 'ask', kind: 'delete', reason: 'may delete or overwrite data', source: 'annotation' };
    if (ann.openWorldHint === true && ann.readOnlyHint === false) return { mode: 'ask', kind: 'send', reason: 'changes something outside this computer', source: 'annotation' };
    if (ann.readOnlyHint === false) return { mode: 'ask', kind: 'write', reason: 'changes something', source: 'annotation' };
  }
  if (gate.irreversible) return { mode: 'ask', kind: gate.kind, reason: gate.reason, source: 'name' };
  const w = words(tool?.name);
  if (w.some((x) => WRITE.test(x))) return { mode: 'ask', kind: 'write', reason: 'changes something', source: 'name' };
  if (w.length && READ.test(w[0])) return { mode: 'free', kind: 'read', reason: 'only reads', source: 'name' };
  if (w.some((x) => READ.test(x))) return { mode: 'free', kind: 'read', reason: 'only reads', source: 'name' };
  // Nothing tells what it does: ask, the safe default.
  return { mode: 'ask', kind: 'other', reason: 'hivedesk cannot tell whether it changes something', source: 'name' };
}
