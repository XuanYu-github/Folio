import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeArrowHeadPoints,
  detectPaperSizeLabel,
  exportAnnotationsToMarkdown,
  formatFileSize,
  hitTestAnnotation,
  normalizeClientRects,
  simplifyInkPoints,
} from './pdfAnnotations';
import type { PdfAnnotation } from '../types';

test('normalizeClientRects normalizes and merges same-line rects cleanly', () => {
  const container = { left: 100, top: 200, width: 500, height: 1000 };
  const rects = normalizeClientRects(container, [
    { left: 150, top: 300, width: 100, height: 20 },
    { left: 252, top: 301, width: 80, height: 19 },
    { left: 150, top: 360, width: 120, height: 20 },
  ]);

  assert.equal(rects.length, 2);
  assert.ok(Math.abs(rects[0].x - 0.1) < 0.001);
  assert.ok(Math.abs(rects[0].width - 0.364) < 0.005);
  assert.ok(Math.abs(rects[1].y - 0.16) < 0.001);
});

test('simplifyInkPoints reduces dense points while keeping endpoints', () => {
  const dense = [
    { x: 0.1, y: 0.1 },
    { x: 0.1005, y: 0.1005 },
    { x: 0.101, y: 0.101 },
    { x: 0.2, y: 0.2 },
    { x: 0.2005, y: 0.2002 },
    { x: 0.3, y: 0.3 },
  ];
  const simplified = simplifyInkPoints(dense, 0.01);
  assert.equal(simplified.length, 3);
  assert.deepEqual(simplified[0], dense[0]);
  assert.deepEqual(simplified[2], dense[5]);
});

test('hitTestAnnotation detects highlights, pen strokes, shapes, and sticky notes accurately', () => {
  const annotations: PdfAnnotation[] = [
    {
      id: 'h1',
      kind: 'highlight',
      pageNumber: 1,
      rects: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05 }],
      color: '#E5A00D',
      createdAt: 1,
    },
    {
      id: 'p1',
      kind: 'pen',
      pageNumber: 1,
      points: [
        { x: 0.5, y: 0.5 },
        { x: 0.8, y: 0.5 },
      ],
      color: '#C9342C',
      strokeWidth: 3,
      createdAt: 2,
    },
    {
      id: 's1',
      kind: 'arrow',
      pageNumber: 1,
      start: { x: 0.1, y: 0.8 },
      end: { x: 0.4, y: 0.8 },
      color: '#2563EB',
      strokeWidth: 2.4,
      createdAt: 3,
    },
    {
      id: 'r1',
      kind: 'rect',
      pageNumber: 1,
      start: { x: 0.6, y: 0.1 },
      end: { x: 0.8, y: 0.3 },
      color: '#1E8E5A',
      strokeWidth: 2.4,
      createdAt: 4,
    },
    {
      id: 'n1',
      kind: 'note',
      pageNumber: 1,
      x: 0.9,
      y: 0.9,
      color: '#E5A00D',
      content: 'Important',
      createdAt: 5,
    },
  ];

  assert.equal(hitTestAnnotation(annotations, 1, 0.2, 0.22)?.id, 'h1');
  assert.equal(hitTestAnnotation(annotations, 1, 0.65, 0.505)?.id, 'p1');
  assert.equal(hitTestAnnotation(annotations, 1, 0.25, 0.802)?.id, 's1');
  assert.equal(hitTestAnnotation(annotations, 1, 0.7, 0.101)?.id, 'r1');
  assert.equal(hitTestAnnotation(annotations, 1, 0.905, 0.895)?.id, 'n1');
  assert.equal(hitTestAnnotation(annotations, 2, 0.2, 0.22), null);
});

test('exportAnnotationsToMarkdown produces grouped Markdown summary by page', () => {
  const annotations: PdfAnnotation[] = [
    {
      id: 'n2',
      kind: 'note',
      pageNumber: 3,
      x: 0.5,
      y: 0.5,
      color: '#E5A00D',
      content: 'Verify CropBox formula',
      createdAt: 20,
    },
    {
      id: 'h1',
      kind: 'highlight',
      pageNumber: 1,
      rects: [{ x: 0.1, y: 0.1, width: 0.5, height: 0.04 }],
      color: '#E5A00D',
      quotedText: 'Peer Split-Pane Document Workbench',
      comment: 'Core UX invariant',
      createdAt: 10,
    },
    {
      id: 'a1',
      kind: 'arrow',
      pageNumber: 1,
      start: { x: 0.2, y: 0.3 },
      end: { x: 0.5, y: 0.4 },
      color: '#C9342C',
      strokeWidth: 2.4,
      createdAt: 15,
    },
  ];

  const md = exportAnnotationsToMarkdown('Folio_Spec.pdf', annotations);
  assert.ok(md.includes('# Folio_Spec — 批注摘录'));
  assert.ok(md.includes('## 第 1 页'));
  assert.ok(md.includes('> Peer Split-Pane Document Workbench'));
  assert.ok(md.includes('箭头指示'));
  assert.ok(md.includes('## 第 3 页'));
  assert.ok(md.includes('Verify CropBox formula'));
});

test('formatFileSize, detectPaperSizeLabel, and computeArrowHeadPoints behave accurately', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(128 * 1024), '128.0 KB');
  assert.equal(formatFileSize(5.6 * 1024 * 1024), '5.6 MB');

  assert.equal(detectPaperSizeLabel(595.28, 841.89), 'A4');
  assert.equal(detectPaperSizeLabel(841.89, 595.28), 'A4');
  assert.equal(detectPaperSizeLabel(612, 792), 'Letter');
  assert.equal(detectPaperSizeLabel(400, 400), '141×141mm');

  const [left, right] = computeArrowHeadPoints({ x: 0, y: 0 }, { x: 100, y: 0 }, 10);
  assert.ok(left.x < 100 && right.x < 100);
  assert.ok(left.y > 0 && right.y < 0);
});
