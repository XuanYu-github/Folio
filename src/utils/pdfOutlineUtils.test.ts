import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFallbackOutlineFromPageLines,
  findActivePdfOutlineId,
} from './pdfOutlineUtils';
import type { PdfOutlineItem } from '../types';

test('buildFallbackOutlineFromPageLines extracts dominant heading lines per page', () => {
  const items = buildFallbackOutlineFromPageLines([
    {
      pageNumber: 1,
      lines: [
        { text: '1. Introduction', fontSize: 18 },
        { text: 'Normal paragraph body text here.', fontSize: 10.5 },
        { text: 'More body text on page one.', fontSize: 10.5 },
      ],
    },
    {
      pageNumber: 2,
      lines: [
        { text: '2. System Architecture', fontSize: 17 },
        { text: 'Body sentence on page two.', fontSize: 10.5 },
      ],
    },
  ]);

  assert.equal(items.length, 2);
  assert.equal(items[0].title, '1. Introduction');
  assert.equal(items[0].pageNumber, 1);
  assert.equal(items[1].title, '2. System Architecture');
  assert.equal(items[1].pageNumber, 2);
});

test('findActivePdfOutlineId resolves deepest matching bookmark for current page', () => {
  const outline: PdfOutlineItem[] = [
    {
      id: 'ch-1',
      title: '1. Overview',
      pageNumber: 1,
      items: [
        { id: 'ch-1-1', title: '1.1 Principles', pageNumber: 1, items: [] },
      ],
    },
    {
      id: 'ch-2',
      title: '2. Layout Tree',
      pageNumber: 2,
      items: [],
    },
    {
      id: 'ch-3',
      title: '3. Memory',
      pageNumber: 4,
      items: [],
    },
  ];

  assert.equal(findActivePdfOutlineId(outline, 1), 'ch-1-1');
  assert.equal(findActivePdfOutlineId(outline, 3), 'ch-2');
  assert.equal(findActivePdfOutlineId(outline, 4), 'ch-3');
});
