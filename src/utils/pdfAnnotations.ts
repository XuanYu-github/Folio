import type {
  NormalizedPoint,
  NormalizedRect,
  PdfAnnotation,
} from '../types';

export const ANNOTATION_COLORS = [
  { name: '炭黑', hex: '#1C1B18' },
  { name: '朱红', hex: '#C9342C' },
  { name: '钴蓝', hex: '#2563EB' },
  { name: '森绿', hex: '#1E8E5A' },
  { name: '暖黄', hex: '#E5A00D' },
  { name: '淡紫', hex: '#7C4DFF' },
] as const;

export const STROKE_WIDTH_PRESETS = [
  { label: '极细', value: 1.4, dotPx: 4 },
  { label: '细', value: 2.4, dotPx: 6 },
  { label: '中', value: 3.6, dotPx: 8 },
  { label: '粗', value: 5.2, dotPx: 10 },
  { label: '特粗', value: 7.2, dotPx: 12 },
] as const;

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function normalizeBoxFromPoints(
  a: NormalizedPoint,
  b: NormalizedPoint
): NormalizedRect {
  const x = clamp01(Math.min(a.x, b.x));
  const y = clamp01(Math.min(a.y, b.y));
  const maxX = clamp01(Math.max(a.x, b.x));
  const maxY = clamp01(Math.max(a.y, b.y));
  return {
    x,
    y,
    width: Math.max(0, maxX - x),
    height: Math.max(0, maxY - y),
  };
}

export function normalizeClientRects(
  containerRect: { left: number; top: number; width: number; height: number },
  clientRects: Array<{ left: number; top: number; width: number; height: number }>
): NormalizedRect[] {
  if (containerRect.width <= 0 || containerRect.height <= 0) return [];
  const raw: NormalizedRect[] = [];

  for (const r of clientRects) {
    if (r.width < 2 || r.height < 2) continue;
    const x = clamp01((r.left - containerRect.left) / containerRect.width);
    const y = clamp01((r.top - containerRect.top) / containerRect.height);
    const right = clamp01((r.left + r.width - containerRect.left) / containerRect.width);
    const bottom = clamp01((r.top + r.height - containerRect.top) / containerRect.height);
    if (right - x > 0.002 && bottom - y > 0.002) {
      raw.push({ x, y, width: right - x, height: bottom - y });
    }
  }

  // Merge adjacent rects on the same line to avoid fragmented boxes
  const sorted = [...raw].sort((a, b) => a.y - b.y || a.x - b.x);
  const merged: NormalizedRect[] = [];
  for (const rect of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - rect.y) < 0.012 &&
      Math.abs(prev.height - rect.height) < 0.015 &&
      rect.x <= prev.x + prev.width + 0.012
    ) {
      const nextRight = Math.max(prev.x + prev.width, rect.x + rect.width);
      const nextBottom = Math.max(prev.y + prev.height, rect.y + rect.height);
      prev.y = Math.min(prev.y, rect.y);
      prev.width = nextRight - prev.x;
      prev.height = nextBottom - prev.y;
    } else {
      merged.push({ ...rect });
    }
  }
  return merged;
}

export function simplifyInkPoints(
  points: NormalizedPoint[],
  minDist = 0.0035
): NormalizedPoint[] {
  if (points.length <= 2) return points;
  const out: NormalizedPoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; i += 1) {
    const last = out[out.length - 1];
    const curr = points[i];
    if (Math.hypot(curr.x - last.x, curr.y - last.y) >= minDist) {
      out.push(curr);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

export function computeArrowHeadPoints(
  start: { x: number; y: number },
  end: { x: number; y: number },
  headLength = 16,
  spreadRad = Math.PI / 6
): [{ x: number; y: number }, { x: number; y: number }] {
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const left = {
    x: end.x - headLength * Math.cos(angle - spreadRad),
    y: end.y - headLength * Math.sin(angle - spreadRad),
  };
  const right = {
    x: end.x - headLength * Math.cos(angle + spreadRad),
    y: end.y - headLength * Math.sin(angle + spreadRad),
  };
  return [left, right];
}

function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Finds the topmost annotation on `pageNumber` hit by normalized point (x, y).
 */
export function hitTestAnnotation(
  annotations: PdfAnnotation[],
  pageNumber: number,
  x: number,
  y: number,
  tolerance = 0.022
): PdfAnnotation | null {
  for (let i = annotations.length - 1; i >= 0; i -= 1) {
    const ann = annotations[i];
    if (ann.pageNumber !== pageNumber) continue;

    if (ann.kind === 'note') {
      if (Math.hypot(x - ann.x, y - ann.y) <= tolerance * 1.35) {
        return ann;
      }
    } else if (ann.kind === 'text') {
      if (
        x >= ann.x - 0.01 &&
        x <= ann.x + 0.25 &&
        y >= ann.y - 0.015 &&
        y <= ann.y + 0.055
      ) {
        return ann;
      }
    } else if (ann.kind === 'highlight' || ann.kind === 'underline') {
      const hit = ann.rects.some(
        (r) =>
          x >= r.x - 0.006 &&
          x <= r.x + r.width + 0.006 &&
          y >= r.y - 0.006 &&
          y <= r.y + r.height + 0.006
      );
      if (hit) return ann;
    } else if (ann.kind === 'pen') {
      for (let j = 0; j < ann.points.length - 1; j += 1) {
        const a = ann.points[j];
        const b = ann.points[j + 1];
        if (pointToSegmentDist(x, y, a.x, a.y, b.x, b.y) <= tolerance) {
          return ann;
        }
      }
    } else if (ann.kind === 'line' || ann.kind === 'arrow') {
      if (
        pointToSegmentDist(x, y, ann.start.x, ann.start.y, ann.end.x, ann.end.y) <=
        tolerance
      ) {
        return ann;
      }
    } else if (ann.kind === 'filledRect') {
      const box = normalizeBoxFromPoints(ann.start, ann.end);
      if (
        x >= box.x - 0.006 &&
        x <= box.x + box.width + 0.006 &&
        y >= box.y - 0.006 &&
        y <= box.y + box.height + 0.006
      ) {
        return ann;
      }
    } else if (ann.kind === 'rect') {
      const box = normalizeBoxFromPoints(ann.start, ann.end);
      const nearTop = pointToSegmentDist(x, y, box.x, box.y, box.x + box.width, box.y);
      const nearBottom = pointToSegmentDist(
        x,
        y,
        box.x,
        box.y + box.height,
        box.x + box.width,
        box.y + box.height
      );
      const nearLeft = pointToSegmentDist(x, y, box.x, box.y, box.x, box.y + box.height);
      const nearRight = pointToSegmentDist(
        x,
        y,
        box.x + box.width,
        box.y,
        box.x + box.width,
        box.y + box.height
      );
      if (Math.min(nearTop, nearBottom, nearLeft, nearRight) <= tolerance) {
        return ann;
      }
    } else if (ann.kind === 'signature') {
      if (
        x >= ann.x - 0.008 &&
        x <= ann.x + ann.width + 0.008 &&
        y >= ann.y - 0.008 &&
        y <= ann.y + ann.height + 0.008
      ) {
        return ann;
      }
    } else if (ann.kind === 'ellipse') {
      const box = normalizeBoxFromPoints(ann.start, ann.end);
      const rx = box.width / 2;
      const ry = box.height / 2;
      if (rx > 0.002 && ry > 0.002) {
        const cx = box.x + rx;
        const cy = box.y + ry;
        const normDist = Math.hypot((x - cx) / rx, (y - cy) / ry);
        if (Math.abs(normDist - 1) <= 0.22) {
          return ann;
        }
      }
    }
  }
  return null;
}

export function hexToRgbNormalized(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return { r: 0.9, g: 0.63, b: 0.05 };
  const num = parseInt(clean, 16);
  if (Number.isNaN(num)) return { r: 0.9, g: 0.63, b: 0.05 };
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

export function formatFileSize(byteLength: number): string {
  if (byteLength <= 0) return '0 B';
  if (byteLength < 1024) return `${byteLength} B`;
  if (byteLength < 1024 * 1024) return `${(byteLength / 1024).toFixed(1)} KB`;
  return `${(byteLength / (1024 * 1024)).toFixed(1)} MB`;
}

export function detectPaperSizeLabel(widthPt: number, heightPt: number): string {
  const shortSide = Math.min(widthPt, heightPt);
  const longSide = Math.max(widthPt, heightPt);
  const presets: Array<{ label: string; w: number; h: number }> = [
    { label: 'A4', w: 595.28, h: 841.89 },
    { label: 'Letter', w: 612, h: 792 },
    { label: 'A3', w: 841.89, h: 1190.55 },
    { label: 'A5', w: 419.53, h: 595.28 },
    { label: 'B5', w: 498.9, h: 708.66 },
    { label: 'Legal', w: 612, h: 1008 },
  ];
  for (const p of presets) {
    if (Math.abs(shortSide - p.w) <= 14 && Math.abs(longSide - p.h) <= 14) {
      return p.label;
    }
  }
  const mmW = Math.round((widthPt / 72) * 25.4);
  const mmH = Math.round((heightPt / 72) * 25.4);
  return `${mmW}×${mmH}mm`;
}

/**
 * Generates a structured Markdown reading-notes digest from PDF highlights, threaded comments, shapes, signatures, and callouts.
 */
export function exportAnnotationsToMarkdown(
  pdfFileName: string,
  annotations: PdfAnnotation[]
): string {
  const title = pdfFileName.replace(/\.pdf$/i, '');
  const sorted = [...annotations].sort(
    (a, b) => a.pageNumber - b.pageNumber || a.createdAt - b.createdAt
  );

  const lines: string[] = [
    `# ${title} — 批注摘录`,
    '',
    `> 共整理 **${sorted.length}** 条 PDF 批注（自动按页码排序，可在右侧继续补充推导与总结）。`,
    '',
  ];

  let currentPage = -1;
  for (const ann of sorted) {
    if (ann.pageNumber !== currentPage) {
      currentPage = ann.pageNumber;
      lines.push(`## 第 ${currentPage} 页`, '');
    }

    if (ann.kind === 'highlight' || ann.kind === 'underline') {
      const label = ann.kind === 'highlight' ? '高亮摘录' : '下划线标注';
      const statusSuffix = ann.resolved ? '（已解决）' : '';
      if (ann.quotedText) {
        lines.push(`> ${ann.quotedText.replace(/\n+/g, ' ')}`);
        lines.push('');
      } else {
        lines.push(`- **${label}${statusSuffix}**（第 ${ann.pageNumber} 页区域标注）`);
      }
      if (ann.comment) {
        lines.push(`- 评注${statusSuffix}：${ann.comment}`);
      }
      if (ann.replies && ann.replies.length > 0) {
        for (const r of ann.replies) {
          lines.push(`  - 回复（${r.author}）：${r.text}`);
        }
      }
      lines.push('');
    } else if (ann.kind === 'note') {
      const statusSuffix = ann.resolved ? '（已解决）' : '';
      lines.push(`- **评论评注${statusSuffix}**：${ann.content || '（空评注）'}`);
      if (ann.replies && ann.replies.length > 0) {
        for (const r of ann.replies) {
          lines.push(`  - 回复（${r.author}）：${r.text}`);
        }
      }
      lines.push('');
    } else if (ann.kind === 'text') {
      lines.push(`- **文字标注**：${ann.content || '（空文本）'}`);
      lines.push('');
    } else if (ann.kind === 'signature') {
      lines.push(
        `- **手写签名**：${ann.typedText ? `“${ann.typedText}”` : `矢量手绘签名（${ann.strokes.length} 笔）`}`
      );
      lines.push('');
    } else if (ann.kind === 'pen') {
      lines.push(`- **手绘标记**（自由画笔轨迹，${ann.points.length} 个采样点）`);
      lines.push('');
    } else {
      const shapeNames: Record<typeof ann.kind, string> = {
        line: '直线标记',
        arrow: '箭头指示',
        rect: '矩形框选',
        filledRect: '色块遮罩',
        ellipse: '椭圆圈注',
      };
      lines.push(`- **${shapeNames[ann.kind]}**（第 ${ann.pageNumber} 页图形标注）`);
      lines.push('');
    }
  }

  return lines.join('\n').trim() + '\n';
}
