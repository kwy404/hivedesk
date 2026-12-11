// Chat markdown and TeX math (ui/chat/markdown.js, ui/chat/math.js): pure string functions.
import { describe, it, expect } from 'vitest';
import { renderMarkdown, inline, plainText, safeUrl } from '../../ui/chat/markdown.js';
import { texToMathml } from '../../ui/chat/math.js';

describe('chat markdown', () => {
  it('renders tables with alignment', () => {
    const html = renderMarkdown('| Frente | Verso |\n|:--|--:|\n| a | b |\n| c \\| d | `x|y` |');
    expect(html).toContain('<table>');
    expect(html).toContain('<th style="text-align:left">Frente</th>');
    expect(html).toContain('<td style="text-align:right">b</td>');
    expect(html).toContain('c | d');
    expect(html).toContain('<code class="ic">x|y</code>');
  });
  it('renders nested and task lists', () => {
    const html = renderMarkdown('- a\n  - b\n- [x] feito\n\n1. um\n2. dois');
    expect(html).toMatch(/<ul><li>a<ul><li>b<\/li><\/ul><\/li><li class="task">/);
    expect(html).toContain('<ol><li>um</li><li>dois</li></ol>');
  });
  it('highlights code with the given function and keeps it escaped by default', () => {
    expect(renderMarkdown('```js\nconst a = "<b>";\n```')).toContain('const a = &quot;&lt;b&gt;&quot;;');
    expect(renderMarkdown('```py\nx\n```', { highlight: (c, l) => `[${l}:${c}]` })).toContain('[py:x]');
  });
  it('marks a code block still being written while streaming', () => {
    expect(renderMarkdown('```js\nlet a', { streaming: true })).toContain('cx-code open');
  });
  it('escapes raw HTML and refuses unsafe links', () => {
    const html = renderMarkdown('<script>alert(1)</script> [x](javascript:alert(1)) [ok](https://example.com)');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('href="https://example.com"');
    expect(safeUrl('data:text/html,x')).toBe(null);
  });
  it('renders inline and display math as MathML', () => {
    const html = renderMarkdown('A area e $A = \\pi r^2$.\n\n$$\\frac{a}{b}$$');
    expect(html).toContain('<math');
    expect(html).toContain('<msup><mi>r</mi><mn>2</mn></msup>');
    expect(html).toContain('display="block"');
    expect(html).toContain('<mfrac><mi>a</mi><mi>b</mi></mfrac>');
  });
  it('leaves money amounts alone', () => {
    expect(inline('custa $5 e $10 hoje')).not.toContain('<math');
  });
  it('gives plain text', () => {
    expect(plainText('## Titulo\n**forte** e `code` [link](https://a.b)')).toBe('Titulo\nforte e code link');
  });
});

describe('TeX to MathML', () => {
  it('handles the school subset', () => {
    expect(texToMathml('\\sqrt{x}')).toContain('<msqrt><mi>x</mi></msqrt>');
    expect(texToMathml('\\sqrt[3]{8}')).toContain('<mroot><mn>8</mn><mn>3</mn></mroot>');
    expect(texToMathml('x_i^2')).toContain('<msubsup><mi>x</mi><mi>i</mi><mn>2</mn></msubsup>');
    expect(texToMathml('\\sum_{i=1}^{n} i')).toContain('<munderover>');
    expect(texToMathml('\\alpha + \\Delta')).toContain('α');
    expect(texToMathml('a \\leq b \\neq c')).toContain('≤');
    expect(texToMathml('\\text{velocidade} = \\frac{d}{t}')).toContain('<mtext>velocidade</mtext>');
    expect(texToMathml('\\left( \\frac{1}{2} \\right)')).toContain('<mo fence="true">(</mo>');
    expect(texToMathml('\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}')).toMatch(/<mtable><mtr><mtd><mn>1<\/mn><\/mtd><mtd><mn>2<\/mn><\/mtd><\/mtr><mtr>/);
    expect(texToMathml('f(x) = \\begin{cases} 1 & x > 0 \\\\ 0 & x \\le 0 \\end{cases}')).toContain('columnalign="left left"');
    expect(texToMathml('\\boxed{42}')).toContain('<menclose notation="box"><mn>42</mn></menclose>');
    expect(texToMathml('\\sin x + \\log_2 8')).toContain('<mi>sin</mi>');
    expect(texToMathml('\\vec{v}')).toContain('<mover accent="true">');
    expect(texToMathml('\\mathbb{R}')).toContain('double-struck');
  });
  it('escapes and never throws on broken input', () => {
    expect(texToMathml('\\frac{<script>')).not.toContain('<script>');
    expect(() => texToMathml('\\left( x')).not.toThrow();
    expect(() => texToMathml('^^__{{')).not.toThrow();
    expect(texToMathml('\\unknowncmd')).toContain('unknowncmd');
  });
});
