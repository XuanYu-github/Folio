import type {
  NormalizedPoint,
  PdfAnnotation,
  PdfCommentReply,
  PdfPaperTone,
} from '../types';
import { clamp01 } from './pdfAnnotations';

export interface TextSpanLike {
  str: string;
  left: number;
  top: number;
  fontSize: number;
}

export interface PdfReflowBlock {
  kind: 'heading' | 'paragraph' | 'list';
  level?: 1 | 2 | 3;
  text: string;
}

/**
 * Groups raw PDF positioned text spans into clean, reading-order reflow blocks
 * (headings, bullet lists, and merged paragraphs) inspired by PdfCraft's Read/Reflow mode.
 */
export function groupTextSpansIntoReflowBlocks(spans: TextSpanLike[]): PdfReflowBlock[] {
  const cleaned = spans.filter((s) => s.str && s.str.trim().length > 0);
  if (cleaned.length === 0) return [];

  // Estimate body font size using the median font size of non-empty spans
  const sortedFonts = cleaned.map((s) => s.fontSize).sort((a, b) => a - b);
  const medianFont = sortedFonts[Math.floor(sortedFonts.length / 2)] || 12;

  // Cluster spans into visual lines using top coordinate tolerance
  const sortedByPos = [...cleaned].sort((a, b) => {
    const lineTol = Math.max(4, Math.min(a.fontSize, b.fontSize) * 0.45);
    if (Math.abs(a.top - b.top) <= lineTol) {
      return a.left - b.left;
    }
    return a.top - b.top;
  });

  interface VisualLine {
    top: number;
    maxFont: number;
    left: number;
    text: string;
  }

  const lines: VisualLine[] = [];
  for (const span of sortedByPos) {
    const prev = lines[lines.length - 1];
    const tol = Math.max(4, Math.min(prev?.maxFont ?? span.fontSize, span.fontSize) * 0.5);
    if (prev && Math.abs(span.top - prev.top) <= tol) {
      const needsSpace =
        prev.text.length > 0 &&
        !/[\s\u4e00-\u9fff]$/.test(prev.text) &&
        !/^[\s.,;:!?)\]\u4e00-\u9fff]/.test(span.str);
      prev.text = `${prev.text}${needsSpace ? ' ' : ''}${span.str.trim()}`.replace(/\s+/g, ' ').trim();
      prev.maxFont = Math.max(prev.maxFont, span.fontSize);
    } else {
      lines.push({
        top: span.top,
        maxFont: span.fontSize,
        left: span.left,
        text: span.str.trim(),
      });
    }
  }

  const blocks: PdfReflowBlock[] = [];
  let pendingParagraph = '';
  let lastLineTop = -Infinity;
  let lastLineFont = medianFont;

  const flushParagraph = () => {
    const trimmed = pendingParagraph.trim();
    if (trimmed) {
      blocks.push({ kind: 'paragraph', text: trimmed });
    }
    pendingParagraph = '';
  };

  for (const line of lines) {
    const text = line.text.trim();
    if (!text) continue;

    const isBullet = /^[•\-–—*]\s+/.test(text) || /^\d+[.)]\s+/.test(text);
    const endsLikeSentence = /[.,;!?。，；！？)]$/.test(text);
    const isLargeHeading = line.maxFont >= medianFont * 1.55 && text.length <= 120;
    const isMidHeading =
      line.maxFont >= medianFont * 1.28 && text.length <= 72 && !endsLikeSentence;
    const gap = line.top - lastLineTop;
    const isParagraphBreak = gap > lastLineFont * 1.75;

    if (isLargeHeading || isMidHeading) {
      flushParagraph();
      blocks.push({
        kind: 'heading',
        level: isLargeHeading ? 1 : line.maxFont >= medianFont * 1.4 ? 2 : 3,
        text,
      });
    } else if (isBullet) {
      flushParagraph();
      blocks.push({
        kind: 'list',
        text: text.replace(/^[•\-–—*]\s+/, ''),
      });
    } else {
      if (pendingParagraph && isParagraphBreak) {
        flushParagraph();
      }
      if (!pendingParagraph) {
        pendingParagraph = text;
      } else if (pendingParagraph.endsWith('-')) {
        pendingParagraph = `${pendingParagraph.slice(0, -1)}${text}`;
      } else {
        const joiner = /[\u4e00-\u9fff]$/.test(pendingParagraph) && /^[\u4e00-\u9fff]/.test(text)
          ? ''
          : ' ';
        pendingParagraph = `${pendingParagraph}${joiner}${text}`;
      }
    }

    lastLineTop = line.top;
    lastLineFont = line.maxFont;
  }

  flushParagraph();
  return blocks;
}

/**
 * Adds a threaded reply to a PDF note or highlight/underline annotation.
 */
export function addReplyToAnnotation(
  annotations: PdfAnnotation[],
  annotationId: string,
  replyText: string,
  author = '我'
): PdfAnnotation[] {
  const cleanText = replyText.trim();
  if (!cleanText) return annotations;
  const reply: PdfCommentReply = {
    id: `reply-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    author: author.trim() || '我',
    text: cleanText,
    createdAt: Date.now(),
  };

  return annotations.map((ann) => {
    if (ann.id !== annotationId) return ann;
    if (ann.kind === 'note' || ann.kind === 'highlight' || ann.kind === 'underline') {
      return {
        ...ann,
        replies: [...(ann.replies ?? []), reply],
      };
    }
    return ann;
  });
}

/**
 * Toggles resolved status on a threaded PDF comment or highlight annotation.
 */
export function toggleAnnotationResolved(
  annotations: PdfAnnotation[],
  annotationId: string
): PdfAnnotation[] {
  return annotations.map((ann) => {
    if (ann.id !== annotationId) return ann;
    if (ann.kind === 'note' || ann.kind === 'highlight' || ann.kind === 'underline') {
      return {
        ...ann,
        resolved: !ann.resolved,
      };
    }
    return ann;
  });
}

export type AnnotationReviewFilter = 'all' | 'open' | 'resolved';

export function filterAnnotationsByReviewStatus(
  annotations: PdfAnnotation[],
  filter: AnnotationReviewFilter
): PdfAnnotation[] {
  if (filter === 'all') return annotations;
  return annotations.filter((ann) => {
    const isResolved =
      (ann.kind === 'note' || ann.kind === 'highlight' || ann.kind === 'underline') &&
      Boolean(ann.resolved);
    return filter === 'resolved' ? isResolved : !isResolved;
  });
}

/**
 * Normalizes raw canvas pixel strokes into [0, 1] x [0, 1] coordinates tightly fitted
 * with subtle breathing padding while preserving stroke aspect ratio.
 */
export function normalizeSignatureStrokes(
  rawStrokes: Array<Array<{ x: number; y: number }>>,
  canvasWidth: number,
  canvasHeight: number
): NormalizedPoint[][] {
  const valid = rawStrokes.filter((stroke) => stroke.length >= 2);
  if (valid.length === 0 || canvasWidth <= 0 || canvasHeight <= 0) return [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const stroke of valid) {
    for (const pt of stroke) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
  }

  const spanX = Math.max(12, maxX - minX);
  const spanY = Math.max(12, maxY - minY);
  const padX = spanX * 0.06;
  const padY = spanY * 0.1;
  const totalW = spanX + padX * 2;
  const totalH = spanY + padY * 2;

  return valid.map((stroke) =>
    stroke.map((pt) => ({
      x: clamp01((pt.x - minX + padX) / totalW),
      y: clamp01((pt.y - minY + padY) / totalH),
    }))
  );
}

/**
 * Interpolates {page} and {total} placeholders for PDF headers & footers.
 */
export function formatHeaderFooterTemplate(
  template: string,
  pageNumber: number,
  totalPages: number
): string {
  return template
    .replace(/\{page\}/gi, String(pageNumber))
    .replace(/\{total\}/gi, String(totalPages));
}

/**
 * Non-destructive paper tone CSS filter applied strictly to PDF page canvas surfaces.
 */
export function getPaperToneFilterCss(tone: PdfPaperTone): string {
  switch (tone) {
    case 'sepia':
      return 'sepia(0.22) brightness(0.97) contrast(0.96)';
    case 'dark':
      return 'invert(0.88) hue-rotate(180deg) contrast(0.94)';
    default:
      return 'none';
  }
}

export function parseKeywordsCsv(raw: string): string[] {
  return raw
    .split(/[,;，；]/)
    .map((s) => s.trim())
    .filter(Boolean);
}
