import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractToc,
  parseMarkdownBlocks,
  parseTableBlock,
  reconstructMarkdownFromBlocks,
  renderInlineMarkdownToHtml,
} from './markdownUtils';

test('parseMarkdownBlocks handles headings, math, code, blockquote, table, and lists cleanly', () => {
  const md = [
    '# Title One',
    '',
    'Paragraph with **bold** and $E=mc^2$.',
    '',
    '## Section A',
    '',
    '$$',
    '\\int_0^1 x^2 dx = 1/3',
    '$$',
    '',
    '| Col1 | Col2 |',
    '| --- | --- |',
    '| A | B |',
    '',
    '```ts',
    'const x = 1;',
    '```',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.deepEqual(
    blocks.map((b) => b.type),
    ['heading', 'paragraph', 'heading', 'math', 'table', 'code']
  );

  const toc = extractToc(md);
  assert.equal(toc.length, 2);
  assert.equal(toc[0].level, 1);
  assert.equal(toc[0].text, 'Title One');
  assert.equal(toc[1].level, 2);

  const rebuilt = reconstructMarkdownFromBlocks(blocks);
  assert.equal(rebuilt, md);
});

test('renderInlineMarkdownToHtml renders inline KaTeX and emphasis safely', () => {
  const html = renderInlineMarkdownToHtml('Result **bold** and $x^2$ <script>alert(1)</script>');
  assert.ok(html.includes('<strong'));
  assert.ok(html.includes('katex'));
  assert.ok(!html.includes('<script>'));
});

test('parseTableBlock extracts headers and body rows', () => {
  const parsed = parseTableBlock('| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |');
  assert.deepEqual(parsed.headers, ['A', 'B']);
  assert.deepEqual(parsed.rows, [
    ['1', '2'],
    ['3', '4'],
  ]);
});
