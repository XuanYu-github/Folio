import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addReplyToAnnotation,
  filterAnnotationsByReviewStatus,
  formatHeaderFooterTemplate,
  getPaperToneFilterCss,
  groupTextSpansIntoReflowBlocks,
  normalizeSignatureStrokes,
  parseKeywordsCsv,
  toggleAnnotationResolved,
} from './pdfCraftUtils';
import type { PdfAnnotation } from '../types';

test('groupTextSpansIntoReflowBlocks sorts reading order and classifies headings, bullets, and paragraphs', () => {
  const blocks = groupTextSpansIntoReflowBlocks([
    // Intentionally out of order horizontally on the same heading line
    { str: 'Architecture', left: 160, top: 40, fontSize: 22 },
    { str: 'Folio', left: 60, top: 40, fontSize: 22 },
    // Body paragraph split across two wrapped lines with hyphenation
    { str: 'High-fidelity local-', left: 60, top: 90, fontSize: 12 },
    { str: 'first PDF workbench.', left: 60, top: 106, fontSize: 12 },
    // Bullet point
    { str: '• Incremental safe saves', left: 60, top: 140, fontSize: 12 },
  ]);

  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].kind, 'heading');
  assert.equal(blocks[0].text, 'Folio Architecture');
  assert.equal(blocks[1].kind, 'paragraph');
  assert.equal(blocks[1].text, 'High-fidelity localfirst PDF workbench.');
  assert.equal(blocks[2].kind, 'list');
  assert.equal(blocks[2].text, 'Incremental safe saves');
});

test('threaded comment replies and resolved status filtering work deterministically', () => {
  const initial: PdfAnnotation[] = [
    {
      id: 'n1',
      kind: 'note',
      pageNumber: 1,
      x: 0.2,
      y: 0.3,
      color: '#E5A00D',
      content: 'Check equation 2',
      createdAt: 1000,
    },
    {
      id: 'p1',
      kind: 'pen',
      pageNumber: 1,
      points: [
        { x: 0.1, y: 0.1 },
        { x: 0.2, y: 0.2 },
      ],
      color: '#1C1B18',
      strokeWidth: 2,
      createdAt: 1001,
    },
  ];

  const withReply = addReplyToAnnotation(initial, 'n1', 'Verified against page 5', 'Alice');
  const note = withReply[0];
  assert.equal(note.kind, 'note');
  if (note.kind === 'note') {
    assert.equal(note.replies?.length, 1);
    assert.equal(note.replies?.[0].author, 'Alice');
    assert.equal(note.replies?.[0].text, 'Verified against page 5');
  }

  const resolvedList = toggleAnnotationResolved(withReply, 'n1');
  assert.equal(filterAnnotationsByReviewStatus(resolvedList, 'resolved').length, 1);
  assert.equal(filterAnnotationsByReviewStatus(resolvedList, 'open').length, 1);
  assert.equal(filterAnnotationsByReviewStatus(resolvedList, 'all').length, 2);
});

test('normalizeSignatureStrokes maps raw canvas points cleanly into [0, 1] space', () => {
  const normalized = normalizeSignatureStrokes(
    [
      [
        { x: 50, y: 40 },
        { x: 150, y: 90 },
      ],
    ],
    300,
    120
  );
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].length, 2);
  assert.ok(normalized[0][0].x > 0 && normalized[0][0].x < 0.2);
  assert.ok(normalized[0][1].x > 0.8 && normalized[0][1].x < 1);
  assert.ok(normalized[0][0].y > 0 && normalized[0][0].y < 0.2);
  assert.ok(normalized[0][1].y > 0.8 && normalized[0][1].y < 1);
});

test('formatHeaderFooterTemplate, parseKeywordsCsv, and paper tone filters behave cleanly', () => {
  assert.equal(
    formatHeaderFooterTemplate('Page {page} of {total}', 3, 12),
    'Page 3 of 12'
  );
  assert.deepEqual(parseKeywordsCsv('pdf, rust；mupdf，local'), [
    'pdf',
    'rust',
    'mupdf',
    'local',
  ]);
  assert.equal(getPaperToneFilterCss('original'), 'none');
  assert.ok(getPaperToneFilterCss('dark').includes('invert'));
  assert.ok(getPaperToneFilterCss('sepia').includes('sepia'));
});
