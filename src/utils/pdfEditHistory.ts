import type { CropBoxRect, PdfPageDescriptor } from '../types';

export interface PdfEditHistoryState {
  past: PdfPageDescriptor[][];
  present: PdfPageDescriptor[];
  future: PdfPageDescriptor[][];
}

let pageUidCounter = 1;

export function createInitialDescriptors(pageCount: number, sourceId = 'main'): PdfPageDescriptor[] {
  const result: PdfPageDescriptor[] = [];
  for (let i = 0; i < pageCount; i += 1) {
    result.push({
      uid: `pg-${sourceId}-${i}-${pageUidCounter++}`,
      sourceId,
      sourcePageIndex: i,
      rotation: 0,
      deleted: false,
    });
  }
  return result;
}

export function createPdfEditHistory(initial: PdfPageDescriptor[]): PdfEditHistoryState {
  return {
    past: [],
    present: initial,
    future: [],
  };
}

export function commitPdfEdit(
  state: PdfEditHistoryState,
  nextPresent: PdfPageDescriptor[]
): PdfEditHistoryState {
  return {
    past: [...state.past.slice(-39), state.present],
    present: nextPresent,
    future: [],
  };
}

export function undoPdfEdit(state: PdfEditHistoryState): PdfEditHistoryState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function redoPdfEdit(state: PdfEditHistoryState): PdfEditHistoryState {
  if (state.future.length === 0) return state;
  const next = state.future[0];
  return {
    past: [...state.past, state.present],
    present: next,
    future: state.future.slice(1),
  };
}

export function rotatePages(
  pages: PdfPageDescriptor[],
  selectedUids: Set<string>,
  deltaDegrees: 90 | -90
): PdfPageDescriptor[] {
  return pages.map((p) =>
    selectedUids.has(p.uid)
      ? { ...p, rotation: (p.rotation + deltaDegrees + 360) % 360 }
      : p
  );
}

export function toggleSoftDeletePages(
  pages: PdfPageDescriptor[],
  selectedUids: Set<string>,
  deleted: boolean
): PdfPageDescriptor[] {
  return pages.map((p) => (selectedUids.has(p.uid) ? { ...p, deleted } : p));
}

export function insertBlankPageAfter(
  pages: PdfPageDescriptor[],
  afterIndex: number
): PdfPageDescriptor[] {
  const blank: PdfPageDescriptor = {
    uid: `pg-blank-${pageUidCounter++}`,
    sourceId: 'blank',
    sourcePageIndex: -1,
    rotation: 0,
    deleted: false,
    sourceLabel: '空白页',
  };
  const next = [...pages];
  const insertPos = Math.max(0, Math.min(next.length, afterIndex + 1));
  next.splice(insertPos, 0, blank);
  return next;
}

export function insertImportedPages(
  pages: PdfPageDescriptor[],
  sourceId: string,
  pageIndicesZeroBased: number[],
  sourceLabel: string,
  afterIndex: number
): PdfPageDescriptor[] {
  const imported: PdfPageDescriptor[] = pageIndicesZeroBased.map((idx) => ({
    uid: `pg-${sourceId}-${idx}-${pageUidCounter++}`,
    sourceId,
    sourcePageIndex: idx,
    rotation: 0,
    deleted: false,
    sourceLabel,
  }));
  const next = [...pages];
  const insertPos = Math.max(0, Math.min(next.length, afterIndex + 1));
  next.splice(insertPos, 0, ...imported);
  return next;
}

/**
 * Reorders one or multiple selected pages to the position of `targetUid`.
 * Preserves relative order of the dragged selection block.
 */
export function reorderSelectedPages(
  pages: PdfPageDescriptor[],
  draggedUids: Set<string>,
  targetUid: string
): PdfPageDescriptor[] {
  if (draggedUids.size === 0 || draggedUids.has(targetUid)) {
    return pages;
  }

  const targetOriginalIndex = pages.findIndex((p) => p.uid === targetUid);
  if (targetOriginalIndex === -1) return pages;

  const moving = pages.filter((p) => draggedUids.has(p.uid));
  const remaining = pages.filter((p) => !draggedUids.has(p.uid));

  // Determine insertion index in `remaining`
  const targetIndexInRemaining = remaining.findIndex((p) => p.uid === targetUid);
  const firstMovingIndex = pages.findIndex((p) => draggedUids.has(p.uid));
  const insertAfter = firstMovingIndex < targetOriginalIndex;
  const insertPos = insertAfter ? targetIndexInRemaining + 1 : targetIndexInRemaining;

  const next = [...remaining];
  next.splice(insertPos, 0, ...moving);
  return next;
}

export function applyCropToPages(
  pages: PdfPageDescriptor[],
  cropBox: CropBoxRect | undefined,
  scope: 'all' | 'selected',
  targetUids: Set<string>
): PdfPageDescriptor[] {
  return pages.map((p) => {
    if (scope === 'all' || targetUids.has(p.uid)) {
      return {
        ...p,
        cropBox: cropBox ? { ...cropBox } : undefined,
      };
    }
    return p;
  });
}
