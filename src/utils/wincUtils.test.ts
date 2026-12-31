import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSideBySideDiff,
  computeWordDiff,
  detectCodeLanguageLabel,
  findTextMatches,
  formatDocumentText,
  replaceTextMatches,
  tokenizeCodeLine,
} from './wincUtils';

test('computeWordDiff highlights inserted and deleted words inline', () => {
  const { leftSpans, rightSpans } = computeWordDiff(
    'Folio renders PDF quickly',
    'Folio renders PDF and SVG instantaneously'
  );
  assert.ok(leftSpans.some((s) => s.type === 'delete' && s.text.includes('quickly')));
  assert.ok(rightSpans.some((s) => s.type === 'insert' && s.text.includes('SVG')));
  assert.ok(leftSpans.some((s) => s.type === 'equal' && s.text.includes('Folio')));
});

test('computeSideBySideDiff pairs modified lines and counts added/removed/changed rows', () => {
  const diff = computeSideBySideDiff(
    'line 1\nold value\nline 3\nremoved line',
    'line 1\nnew value\nline 3\nadded line\nextra line'
  );
  assert.equal(diff.changedCount, 2);
  assert.equal(diff.addedCount, 1);
  assert.equal(diff.removedCount, 0);
  const modifiedRow = diff.rows.find((r) => r.leftLineNumber === 2);
  assert.equal(modifiedRow?.kind, 'modified');
  assert.ok(modifiedRow?.leftSpans?.length);
});

test('findTextMatches and replaceTextMatches support plain, case-sensitive, and regex modes', () => {
  const text = 'Alpha beta\nalpha GAMMA\nAlpha 123';
  const insensitive = findTextMatches(text, 'alpha', {
    caseSensitive: false,
    useRegex: false,
  });
  assert.equal(insensitive.regexError, null);
  assert.equal(insensitive.matches.length, 3);
  assert.equal(insensitive.matches[1].lineNumber, 2);

  const sensitive = findTextMatches(text, 'alpha', {
    caseSensitive: true,
    useRegex: false,
  });
  assert.equal(sensitive.matches.length, 1);

  const regexRes = findTextMatches(text, '\\d+', { caseSensitive: false, useRegex: true });
  assert.equal(regexRes.matches.length, 1);
  assert.equal(regexRes.matches[0].lineNumber, 3);

  const replacedOne = replaceTextMatches(
    text,
    'alpha',
    'OMEGA',
    { caseSensitive: false, useRegex: false },
    1
  );
  assert.equal(replacedOne.replacedCount, 1);
  assert.ok(replacedOne.nextText.includes('OMEGA GAMMA'));
  assert.ok(replacedOne.nextText.startsWith('Alpha beta'));

  const replacedAll = replaceTextMatches(text, 'alpha', 'OMEGA', {
    caseSensitive: false,
    useRegex: false,
  });
  assert.equal(replacedAll.replacedCount, 3);
});

test('formatDocumentText formats Markdown, JSON, and SVG cleanly', () => {
  assert.equal(formatDocumentText('{"b":1,"a":2}', 'config.json'), '{\n  "b": 1,\n  "a": 2\n}\n');
  assert.equal(
    formatDocumentText('##Heading   \n\n\n-   Item', 'notes.md'),
    '## Heading\n\n- Item\n'
  );
  const svgOut = formatDocumentText('<svg><g><rect/></g></svg>', 'icon.svg');
  assert.ok(svgOut.includes('  <g>'));
  assert.equal(detectCodeLanguageLabel('engine.rs'), 'Rust');
  const tokens = tokenizeCodeLine('const count = 42; // items', 'app.ts');
  assert.ok(tokens.some((t) => t.type === 'keyword' && t.text === 'const'));
  assert.ok(tokens.some((t) => t.type === 'number' && t.text === '42'));
  assert.ok(tokens.some((t) => t.type === 'comment'));
});
