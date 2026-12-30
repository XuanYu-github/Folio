import type { PdfOutlineItem } from '../types';

export interface PageTextLineCandidate {
  text: string;
  fontSize: number;
}

/**
 * Fallback heading extractor for PDFs that do not embed native /Outlines bookmarks.
 * Picks the most prominent heading-like line per page based on relative font size.
 */
export function buildFallbackOutlineFromPageLines(
  pages: Array<{ pageNumber: number; lines: PageTextLineCandidate[] }>
): PdfOutlineItem[] {
  const results: PdfOutlineItem[] = [];

  for (const page of pages) {
    const valid = page.lines
      .map((l) => ({ text: l.text.trim(), fontSize: l.fontSize }))
      .filter((l) => l.text.length >= 3 && l.text.length <= 120 && !/^\d+$/.test(l.text));

    if (valid.length === 0) continue;

    const sizes = valid.map((l) => l.fontSize).sort((a, b) => a - b);
    const bodyBaseline = sizes[Math.floor((sizes.length - 1) / 2)] || 10;
    const maxSize = sizes[sizes.length - 1] || bodyBaseline;

    // Require heading font size to stand out above body baseline
    if (maxSize < bodyBaseline * 1.15) continue;
    const threshold = Math.max(bodyBaseline * 1.15, maxSize * 0.9);
    const topCandidate = valid.find((l) => l.fontSize >= threshold);
    if (topCandidate) {
      results.push({
        id: `auto-p-${page.pageNumber}`,
        title: topCandidate.text,
        pageNumber: page.pageNumber,
        items: [],
      });
    }
  }

  return results;
}

/**
 * Returns the deepest outline item id whose pageNumber <= currentPage (best-match active section).
 */
export function findActivePdfOutlineId(
  items: PdfOutlineItem[],
  currentPage: number
): string | null {
  let bestId: string | null = null;
  let bestPage = -1;

  const walk = (list: PdfOutlineItem[]) => {
    for (const item of list) {
      if (
        item.pageNumber !== null &&
        item.pageNumber <= currentPage &&
        item.pageNumber >= bestPage
      ) {
        bestPage = item.pageNumber;
        bestId = item.id;
      }
      if (item.items.length > 0) {
        walk(item.items);
      }
    }
  };

  walk(items);
  return bestId;
}
