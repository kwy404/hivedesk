import { describe, it, expect } from 'vitest';
import {
  stateTone, stateKey, toolModeKey, parsePairs, addData, pairsText, installValues, firstOption, withInstalled, updateFor, shortName
} from '../../ui/mcp/view.js';

describe('MCP window helpers', () => {
  it('reads server states', () => {
    expect([stateTone(null), stateKey(null)]).toEqual(['quiet', 'mcp.state.idle']);
    expect([stateTone({ enabled: false, state: 'ready' }), stateKey({ enabled: false })]).toEqual(['quiet', 'mcp.state.off']);
    expect([stateTone({ state: 'error' }), stateKey({ error: 'x' })]).toEqual(['bad', 'mcp.state.error']);
    expect([stateTone({ state: 'ready' }), stateKey({ state: 'ready' })]).toEqual(['ok', 'mcp.state.ready']);
    expect([stateTone({ state: 'starting' }), stateKey({ state: 'starting' })]).toEqual(['info', 'mcp.state.starting']);
    expect(toolModeKey({ mode: 'free' })).toBe('mcp.tool.free');
    expect(toolModeKey({ mode: 'blocked' })).toBe('mcp.tool.blocked');
    expect(toolModeKey({})).toBe('mcp.tool.ask');
  });

  it('parses KEY=value and header lines', () => {
    expect(parsePairs('A=1\n bad line\n=x\nB_2 = two = 2\n9X=no')).toEqual({ A: '1', B_2: 'two = 2' });
    expect(parsePairs('Authorization: Bearer abc', ':')).toEqual({ Authorization: 'Bearer abc' });
    expect(pairsText({ A: '1' })).toBe('A=1');
    expect(pairsText({ H: 'v' }, ':')).toBe('H: v');
  });

  it('checks the add form', () => {
    expect(addData({ type: 'url', url: 'ftp://x' })).toEqual({ ok: false, error: 'mcp.add.err.url' });
    expect(addData({ type: 'command', command: ' ' })).toEqual({ ok: false, error: 'mcp.add.err.command' });
    expect(addData({ type: 'url', url: 'https://x.dev/sse', headers: 'X-Key: 1', permission: 'ask' })).toEqual({ ok: true, data: { name: undefined, transport: 'sse', url: 'https://x.dev/sse', headers: 'X-Key: 1', permission: 'ask' } });
    expect(addData({ type: 'url', url: 'https://x.dev/mcp', name: 'X' }).data).toMatchObject({ transport: 'http', name: 'X', permission: 'auto' });
    expect(addData({ type: 'command', command: 'npx -y @a/b', env: 'TOKEN=1', permission: 'nope' })).toEqual({ ok: true, data: { name: undefined, transport: 'stdio', command: 'npx -y @a/b', env: 'TOKEN=1', permission: 'auto' } });
  });

  it('builds install values with defaults and missing required keys', () => {
    const inputs = [{ key: 'env:A', required: true }, { key: 'env:B', default: 'b' }, { key: 'arg:C' }, { key: 'env:D', required: true }];
    expect(installValues(inputs, { 'env:A': ' a ', 'arg:C': '' })).toEqual({ values: { 'env:A': 'a', 'env:B': 'b' }, missing: ['env:D'] });
  });

  it('marks installed entries, finds updates and short names', () => {
    expect(firstOption([{ key: 'a', available: false }, { key: 'b', available: true }])).toEqual({ key: 'b', available: true });
    expect(firstOption([])).toBe(null);
    const items = withInstalled([{ id: 'io.x/a' }, { id: 'io.x/b', installed: 's9' }], [{ id: 's1', catalogId: 'io.x/a' }, { id: 's2' }]);
    expect(items.map((e) => e.installed)).toEqual(['s1', 's9']);
    expect(updateFor('s1', [{ id: 's1', newer: '2.0.0' }])).toBe('2.0.0');
    expect(updateFor('s2', [])).toBe(null);
    expect(shortName('io.github.owner/name-mcp')).toBe('name-mcp');
    expect(shortName('plain')).toBe('plain');
  });
});
