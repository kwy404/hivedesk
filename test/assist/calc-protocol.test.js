// The safe calculator and the tool protocol of the chat model (src/assist/calc.js, src/assist/protocol.js).
import { describe, it, expect } from 'vitest';
import { evaluate, formatNumber, tokenize } from '../../src/assist/calc.js';
import { parseToolCalls, looseJson, streamKind, toolInstructions, resultMessage, balancedObject } from '../../src/assist/protocol.js';

describe('calculator', () => {
  it('follows operator precedence and associativity', () => {
    expect(evaluate('2+3*4')).toBe(14);
    expect(evaluate('(2+3)*4')).toBe(20);
    expect(evaluate('2^3^2')).toBe(512);
    expect(evaluate('-2^2')).toBe(-4);
    expect(evaluate('2**10')).toBe(1024);
    expect(evaluate('10 - 4 - 3')).toBe(3);
    expect(evaluate('7 % 3')).toBe(1);
  });
  it('knows functions, constants, factorial, percent and implicit products', () => {
    expect(evaluate('sqrt(144) + abs(-3)')).toBe(15);
    expect(evaluate('5!')).toBe(120);
    expect(evaluate('comb(5, 2)')).toBe(10);
    expect(evaluate('15% * 200')).toBeCloseTo(30);
    expect(evaluate('2pi')).toBeCloseTo(Math.PI * 2);
    expect(evaluate('log(1000)')).toBeCloseTo(3);
    expect(evaluate('log(8, 2)')).toBeCloseTo(3);
    expect(evaluate('round(2.34567, 2)')).toBe(2.35);
    expect(evaluate('mean(2, 4, 9)')).toBe(5);
    expect(evaluate('median(5, 1, 3, 2)')).toBe(2.5);
    expect(evaluate('3 × 4 ÷ 2')).toBe(6);
    expect(evaluate('x*2', { x: 21 })).toBe(42);
  });
  it('refuses anything that is not arithmetic', () => {
    for (const bad of ['process.exit()', 'constructor', 'a=1', '2+', '"x"', 'sqrt', '1;2)', '']) expect(() => evaluate(bad)).toThrow();
    expect(() => tokenize('x'.repeat(3000))).toThrow(/too long/);
    expect(() => evaluate('('.repeat(80) + '1' + ')'.repeat(80))).toThrow(/deeply/);
  });
  it('formats without float noise', () => {
    expect(formatNumber(0.1 + 0.2)).toBe('0.3');
    expect(formatNumber(1 / 3)).toBe('0.333333333333');
    expect(formatNumber(1e6)).toBe('1000000');
    expect(formatNumber(Infinity)).toBe('Infinity');
  });
});

describe('tool protocol', () => {
  it('parses the fenced tool block', () => {
    const r = parseToolCalls('```tool\n{"tool": "calculator", "args": {"expression": "2+2"}}\n```');
    expect(r.calls).toEqual([{ tool: 'calculator', args: { expression: '2+2' } }]);
  });
  it('parses the tags, json fences and bare objects open models write', () => {
    expect(parseToolCalls('<tool_call>{"name": "web_search", "arguments": {"query": "x"}}</tool_call>').calls[0]).toEqual({ tool: 'web_search', args: { query: 'x' } });
    expect(parseToolCalls('Let me compute.\n```json\n{"tool":"calculator","args":{"expression":"1+1"}}\n```').calls[0].tool).toBe('calculator');
    expect(parseToolCalls('Let me compute.\n```json\n{"tool":"calculator","args":{"expression":"1+1"}}\n```').before).toBe('Let me compute.');
    expect(parseToolCalls('{"tool": "run_js", "args": {"code": "return 1"}}').calls[0].args.code).toBe('return 1');
    expect(parseToolCalls('<tool_call>{"name": "x_y", "arguments": "{\\"a\\": 1}"}</tool_call>').calls[0].args).toEqual({ a: 1 });
  });
  it('repairs sloppy JSON', () => {
    expect(looseJson("{tool: 'calculator', args: {expression: '3*3',},}")).toEqual({ tool: 'calculator', args: { expression: '3*3' } });
    expect(looseJson('not json')).toBeUndefined();
    expect(balancedObject('{"a": "}"} tail', 0)).toBe('{"a": "}"}');
  });
  it('ignores ordinary JSON and code in an answer', () => {
    expect(parseToolCalls('Here is the config:\n```json\n{"name": "app", "version": "1.0"}\n```').calls).toEqual([]);
    expect(parseToolCalls('```js\nconsole.log(1)\n```').calls).toEqual([]);
    expect(parseToolCalls('A plain answer.').calls).toEqual([]);
  });
  it('takes the long, hyphenated names of MCP server tools', () => {
    const name = 'hivedesk-smoke-notes__write_note';
    expect(parseToolCalls(`\`\`\`tool\n{"tool": "${name}", "args": {"text": "hi"}}\n\`\`\``, { known: [name] }).calls[0]).toEqual({ tool: name, args: { text: 'hi' } });
    expect(parseToolCalls('```tool\n{"tool": "rm -rf /", "args": {}}\n```').calls).toEqual([]);
  });
  it('marks unknown tools', () => {
    expect(parseToolCalls('```tool\n{"tool": "rm_rf", "args": {}}\n```', { known: ['calculator'] }).calls[0]).toEqual({ tool: 'rm_rf', args: {}, unknown: true });
  });
  it('tells early whether a stream is a tool call', () => {
    expect(streamKind('')).toBe('wait');
    expect(streamKind('``')).toBe('wait');
    expect(streamKind('```tool\n{')).toBe('tool');
    expect(streamKind('  <tool_call>')).toBe('tool');
    expect(streamKind('A resposta')).toBe('text');
    expect(streamKind('```python')).toBe('text');
  });
  it('builds instructions and result messages', () => {
    const s = toolInstructions([{ name: 'calculator', description: 'Exact math.', params: { expression: 'string' } }], { maxCalls: 3 });
    expect(s).toContain('"expression": string');
    expect(s).toContain('At most 3 tool calls');
    expect(toolInstructions([])).toBe('');
    const m = resultMessage({ tool: 'calculator' }, { text: '4' });
    expect(m.role).toBe('user');
    expect(m.content).toMatch(/^TOOL RESULT \(calculator\):\n4/);
  });
});
