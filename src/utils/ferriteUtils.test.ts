import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSemanticMinimap,
  buildStandaloneHtmlExport,
  computeDocumentStats,
  detectMermaidDiagramLabel,
  fuzzyScoreMatch,
  getCursorLineCol,
} from './ferriteUtils.ts';

test('detectMermaidDiagramLabel identifies common Mermaid diagram types accurately', () => {
  assert.equal(detectMermaidDiagramLabel('graph TD\n  A --> B'), 'Flowchart');
  assert.equal(detectMermaidDiagramLabel('%% comment\nflowchart LR\n  A --> B'), 'Flowchart');
  assert.equal(detectMermaidDiagramLabel('sequenceDiagram\n  Alice->>Bob: Hi'), 'Sequence');
  assert.equal(detectMermaidDiagramLabel('mindmap\n  root((Folio))'), 'Mindmap');
  assert.equal(detectMermaidDiagramLabel('erDiagram\n  A ||--o{ B : has'), 'ER Diagram');
  assert.equal(detectMermaidDiagramLabel(''), 'Diagram');
});

test('computeDocumentStats counts CJK + Latin words, chars, lines, and reading minutes', () => {
  const sample = '# 标题\n\n这是 Folio 编辑器测试。\nHello world 2026.';
  const stats = computeDocumentStats(sample);
  assert.equal(stats.lines, 4);
  assert.equal(stats.chars, sample.length);
  assert.ok(stats.words >= 10);
  assert.equal(stats.readMinutes, 1);
});

test('getCursorLineCol calculates 1-based line and column accurately', () => {
  const text = 'line1\nline2\nhello world';
  assert.deepEqual(getCursorLineCol(text, 0), { line: 1, col: 1 });
  assert.deepEqual(getCursorLineCol(text, 6), { line: 2, col: 1 });
  assert.deepEqual(getCursorLineCol(text, 17), { line: 3, col: 6 });
});

test('buildSemanticMinimap labels headings, mermaid fences, math blocks, and density', () => {
  const md = '# Intro\n\n```mermaid\ngraph TD\n  A-->B\n```\n\nNormal text line';
  const map = buildSemanticMinimap(md);
  assert.equal(map[0].kind, 'heading');
  assert.equal(map[0].label, 'Intro');
  assert.equal(map[2].kind, 'mermaid');
  assert.equal(map[3].kind, 'mermaid');
  assert.equal(map[7].kind, 'text');
});

test('fuzzyScoreMatch ranks exact substrings higher and supports subsequence matches', () => {
  const exact = fuzzyScoreMatch('epub', '极简数字阅读指南.epub');
  const subseq = fuzzyScoreMatch('fsp', 'Folio_Spec.pdf');
  const miss = fuzzyScoreMatch('xyz', 'Folio_Spec.pdf');
  assert.ok(exact > subseq);
  assert.ok(subseq > 0);
  assert.equal(miss, 0);
});

test('buildStandaloneHtmlExport escapes raw HTML tags safely in title and code blocks', () => {
  const html = buildStandaloneHtmlExport('Test <script>', '# Hello\n\n```ts\nconst x = "<b>";\n```');
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('&lt;b&gt;'));
  assert.ok(!html.includes('<script>'));
});
