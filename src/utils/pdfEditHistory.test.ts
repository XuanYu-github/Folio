import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCropToPages,
  commitPdfEdit,
  createInitialDescriptors,
  createPdfEditHistory,
  insertBlankPageAfter,
  redoPdfEdit,
  reorderSelectedPages,
  rotatePages,
  toggleSoftDeletePages,
  undoPdfEdit,
} from './pdfEditHistory';

test('PDF edit history supports rotate, soft-delete/restore, reorder, crop, undo and redo', () => {
  const initial = createInitialDescriptors(4, 'main');
  let history = createPdfEditHistory(initial);

  // Rotate page 0 by +90 deg
  const p0 = initial[0].uid;
  const p1 = initial[1].uid;
  const p3 = initial[3].uid;

  history = commitPdfEdit(history, rotatePages(history.present, new Set([p0]), 90));
  assert.equal(history.present[0].rotation, 90);

  // Soft delete page 1
  history = commitPdfEdit(history, toggleSoftDeletePages(history.present, new Set([p1]), true));
  assert.equal(history.present[1].deleted, true);

  // Reorder multi-select [p0, p1] after p3
  history = commitPdfEdit(
    history,
    reorderSelectedPages(history.present, new Set([p0, p1]), p3)
  );
  assert.deepEqual(
    history.present.map((p) => p.sourcePageIndex),
    [2, 3, 0, 1]
  );

  // Insert blank page after index 0
  history = commitPdfEdit(history, insertBlankPageAfter(history.present, 0));
  assert.equal(history.present.length, 5);
  assert.equal(history.present[1].sourcePageIndex, -1);

  // Apply CropBox to all
  const crop = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
  history = commitPdfEdit(history, applyCropToPages(history.present, crop, 'all', new Set()));
  assert.equal(history.present.every((p) => p.cropBox?.width === 0.8), true);

  // Undo & Redo
  history = undoPdfEdit(history);
  assert.equal(history.present[0].cropBox, undefined);
  history = redoPdfEdit(history);
  assert.equal(history.present[0].cropBox?.width, 0.8);
});
