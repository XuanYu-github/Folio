import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  PDFArray,
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRadioGroup,
  PDFTextField,
  StandardFonts,
  degrees,
  rgb,
} from 'pdf-lib';
import type {
  CropBoxRect,
  PdfAnnotation,
  PdfDocumentProperties,
  PdfFormFieldInfo,
  PdfMetadataEditable,
  PdfOutlineItem,
  PdfOutlineResult,
  PdfPageDescriptor,
  PdfSanitizeOptions,
  PdfWatermarkOptions,
} from '../types';
import { buildFallbackOutlineFromPageLines } from '../utils/pdfOutlineUtils';
import {
  computeArrowHeadPoints,
  detectPaperSizeLabel,
  hexToRgbNormalized,
  normalizeBoxFromPoints,
} from '../utils/pdfAnnotations';
import { formatHeaderFooterTemplate, parseKeywordsCsv } from '../utils/pdfCraftUtils';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfPageDimensions {
  width: number;
  height: number;
  rotation: number;
}

export interface PdfDocumentMeta {
  docKey: string;
  pageCount: number;
  pages: PdfPageDimensions[];
}

export interface PdfTextSpan {
  str: string;
  left: number;
  top: number;
  fontSize: number;
  scaleX: number;
  angleRad: number;
  fontFamily: string;
}

export interface RenderCancelHandle {
  cancel: () => void;
}

/**
 * Decoupled PDF Engine contract.
 * Web implementation uses pdfjs-dist (on-demand Canvas + text layer) and pdf-lib (page mutations).
 * To migrate to Tauri v2 + Rust MuPDF (`mupdf-rs`), implement IPdfEngine via `invoke(...)`
 * commands returning RGBA pixel buffers / page geometry and mutating PDFs natively in Rust.
 */
export interface IPdfEngine {
  loadDocument(docKey: string, bytes: Uint8Array, revision?: number): Promise<PdfDocumentMeta>;
  releaseDocument(docKey: string): Promise<void>;
  renderPageToCanvas(
    docKey: string,
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale: number,
    dpr: number,
    extraRotation?: number
  ): { promise: Promise<void>; cancel: () => void };
  getPageTextSpans(
    docKey: string,
    pageNumber: number,
    scale: number,
    extraRotation?: number
  ): Promise<PdfTextSpan[]>;
  searchDocumentText(
    docKey: string,
    query: string
  ): Promise<Array<{ pageNumber: number; matchCount: number; snippet: string }>>;
  getDocumentOutline(docKey: string): Promise<PdfOutlineResult>;
  renderThumbnailDataUrl(
    docKey: string,
    pageNumber: number,
    maxWidth?: number,
    extraRotation?: number,
    cropBox?: CropBoxRect
  ): Promise<string>;
  clearCanvasMemory(canvas: HTMLCanvasElement | null): void;
  buildEditedPdf(
    sources: Record<string, Uint8Array>,
    descriptors: PdfPageDescriptor[]
  ): Promise<Uint8Array>;
  extractPages(
    sources: Record<string, Uint8Array>,
    descriptors: PdfPageDescriptor[]
  ): Promise<Uint8Array>;
  mergePdfs(pdfBytesList: Uint8Array[]): Promise<Uint8Array>;
  bakeAnnotationsIntoPdf(bytes: Uint8Array, annotations: PdfAnnotation[]): Promise<Uint8Array>;
  inspectDocumentInfo(bytes: Uint8Array): Promise<PdfDocumentProperties>;
  updateDocumentMetadata(
    bytes: Uint8Array,
    patch: Partial<PdfMetadataEditable>
  ): Promise<Uint8Array>;
  inspectFormFields(bytes: Uint8Array): Promise<PdfFormFieldInfo[]>;
  applyFormFieldValues(
    bytes: Uint8Array,
    values: Record<string, string | boolean>,
    flatten?: boolean
  ): Promise<Uint8Array>;
  applyWatermarkAndHeaderFooter(
    bytes: Uint8Array,
    options: PdfWatermarkOptions
  ): Promise<Uint8Array>;
  sanitizePdf(
    bytes: Uint8Array,
    options: PdfSanitizeOptions
  ): Promise<{ bytes: Uint8Array; removedSummary: string[] }>;
  generateSamplePdf(): Promise<Uint8Array>;
}

interface CachedDocEntry {
  revision: number;
  loadingTask: pdfjsLib.PDFDocumentLoadingTask;
  proxy: pdfjsLib.PDFDocumentProxy;
  meta: PdfDocumentMeta;
}

class WebPdfEngine implements IPdfEngine {
  private docCache = new Map<string, CachedDocEntry>();
  private loadingPromises = new Map<string, Promise<PdfDocumentMeta>>();

  async loadDocument(docKey: string, bytes: Uint8Array, revision = 0): Promise<PdfDocumentMeta> {
    const existing = this.docCache.get(docKey);
    if (existing && existing.revision === revision) {
      return existing.meta;
    }

    const loadId = `${docKey}::${revision}`;
    const inFlight = this.loadingPromises.get(loadId);
    if (inFlight) return inFlight;

    const promise = (async () => {
      if (existing) {
        try {
          await existing.loadingTask.destroy();
        } catch {
          // Ignore destroy errors on stale proxies
        }
        this.docCache.delete(docKey);
      }

      // Always copy bytes so pdf.js worker transfer never detaches caller's Uint8Array
      const loadingTask = pdfjsLib.getDocument({
        data: bytes.slice(),
        useSystemFonts: true,
      });
      const proxy = await loadingTask.promise;
      const pages: PdfPageDimensions[] = [];

      for (let i = 1; i <= proxy.numPages; i += 1) {
        const page = await proxy.getPage(i);
        const vp = page.getViewport({ scale: 1 });
        pages.push({
          width: vp.width,
          height: vp.height,
          rotation: page.rotate || 0,
        });
        page.cleanup();
      }

      const meta: PdfDocumentMeta = {
        docKey,
        pageCount: proxy.numPages,
        pages,
      };
      this.docCache.set(docKey, { revision, loadingTask, proxy, meta });
      return meta;
    })();

    this.loadingPromises.set(loadId, promise);
    try {
      return await promise;
    } finally {
      this.loadingPromises.delete(loadId);
    }
  }

  async releaseDocument(docKey: string): Promise<void> {
    const entry = this.docCache.get(docKey);
    if (!entry) return;
    this.docCache.delete(docKey);
    try {
      await entry.loadingTask.destroy();
    } catch {
      // Ignore cleanup error
    }
  }

  clearCanvasMemory(canvas: HTMLCanvasElement | null): void {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    // Releasing backing GPU/RAM buffer strictly as required
    canvas.width = 0;
    canvas.height = 0;
  }

  renderPageToCanvas(
    docKey: string,
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale: number,
    dpr: number,
    extraRotation = 0
  ): { promise: Promise<void>; cancel: () => void } {
    let cancelled = false;
    let activeRenderTask: pdfjsLib.RenderTask | null = null;

    const promise = (async () => {
      const entry = this.docCache.get(docKey);
      if (!entry || cancelled) return;

      const page = await entry.proxy.getPage(pageNumber);
      if (cancelled) {
        page.cleanup();
        return;
      }

      const safeDpr = Math.min(Math.max(dpr || 1, 1), 2.5);
      const totalRotation = (page.rotate + extraRotation + 360) % 360;
      const viewport = page.getViewport({ scale, rotation: totalRotation });
      const outputWidth = Math.max(1, Math.floor(viewport.width * safeDpr));
      const outputHeight = Math.max(1, Math.floor(viewport.height * safeDpr));

      canvas.width = outputWidth;
      canvas.height = outputHeight;
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx || cancelled) {
        page.cleanup();
        return;
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, outputWidth, outputHeight);

      activeRenderTask = page.render({
        canvasContext: ctx,
        canvas,
        viewport,
        transform: safeDpr !== 1 ? [safeDpr, 0, 0, safeDpr, 0, 0] : undefined,
      });

      try {
        await activeRenderTask.promise;
      } catch (err) {
        if (!(err instanceof Error && err.name === 'RenderingCancelledException')) {
          throw err;
        }
      } finally {
        page.cleanup();
      }
    })();

    return {
      promise,
      cancel: () => {
        cancelled = true;
        if (activeRenderTask) {
          try {
            activeRenderTask.cancel();
          } catch {
            // Ignore cancel race
          }
        }
      },
    };
  }

  async getPageTextSpans(
    docKey: string,
    pageNumber: number,
    scale: number,
    extraRotation = 0
  ): Promise<PdfTextSpan[]> {
    const entry = this.docCache.get(docKey);
    if (!entry) return [];

    const page = await entry.proxy.getPage(pageNumber);
    try {
      const totalRotation = (page.rotate + extraRotation + 360) % 360;
      const viewport = page.getViewport({ scale, rotation: totalRotation });
      const textContent = await page.getTextContent();
      const spans: PdfTextSpan[] = [];

      for (const item of textContent.items) {
        if (!('str' in item) || !item.str) continue;
        const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
        const fontHeight = Math.hypot(tx[2], tx[3]);
        const fontWidth = Math.hypot(tx[0], tx[1]);
        const angleRad = Math.atan2(tx[1], tx[0]);
        const style = textContent.styles?.[item.fontName];

        spans.push({
          str: item.str,
          left: tx[4],
          top: tx[5] - fontHeight,
          fontSize: Math.max(fontHeight, 6),
          scaleX: fontHeight > 0 ? fontWidth / fontHeight : 1,
          angleRad,
          fontFamily: style?.fontFamily || 'sans-serif',
        });
      }
      return spans;
    } finally {
      page.cleanup();
    }
  }

  async searchDocumentText(
    docKey: string,
    query: string
  ): Promise<Array<{ pageNumber: number; matchCount: number; snippet: string }>> {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return [];
    const entry = this.docCache.get(docKey);
    if (!entry) return [];

    const results: Array<{ pageNumber: number; matchCount: number; snippet: string }> = [];
    for (let p = 1; p <= entry.proxy.numPages; p += 1) {
      const page = await entry.proxy.getPage(p);
      try {
        const tc = await page.getTextContent();
        const fullText = tc.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        const lower = fullText.toLowerCase();
        let idx = lower.indexOf(trimmed);
        if (idx === -1) continue;

        let matchCount = 0;
        let searchFrom = 0;
        while ((searchFrom = lower.indexOf(trimmed, searchFrom)) !== -1) {
          matchCount += 1;
          searchFrom += trimmed.length;
        }
        const start = Math.max(0, idx - 24);
        const end = Math.min(fullText.length, idx + trimmed.length + 36);
        const snippet =
          (start > 0 ? '…' : '') +
          fullText.slice(start, end) +
          (end < fullText.length ? '…' : '');
        results.push({ pageNumber: p, matchCount, snippet });
      } finally {
        page.cleanup();
      }
    }
    return results;
  }

  async getDocumentOutline(docKey: string): Promise<PdfOutlineResult> {
    const entry = this.docCache.get(docKey);
    if (!entry) return { source: 'none', items: [] };

    const { proxy } = entry;
    let idSeq = 1;

    const resolveDestToPage = async (dest: unknown): Promise<number | null> => {
      try {
        let destArray: unknown = dest;
        if (typeof dest === 'string') {
          destArray = await proxy.getDestination(dest);
        }
        if (Array.isArray(destArray) && destArray.length > 0) {
          const ref = destArray[0];
          if (typeof ref === 'number') {
            return ref + 1;
          }
          if (ref && typeof ref === 'object') {
            const pageIdx = await proxy.getPageIndex(ref as Parameters<typeof proxy.getPageIndex>[0]);
            return pageIdx + 1;
          }
        }
      } catch {
        // Ignore unresolvable bookmark destination
      }
      return null;
    };

    const rawOutline = await proxy.getOutline();
    if (rawOutline && rawOutline.length > 0) {
      const convertItems = async (
        list: NonNullable<typeof rawOutline>
      ): Promise<PdfOutlineItem[]> => {
        const mapped: PdfOutlineItem[] = [];
        for (const node of list) {
          const pageNumber = node.dest ? await resolveDestToPage(node.dest) : null;
          const children =
            node.items && node.items.length > 0 ? await convertItems(node.items) : [];
          mapped.push({
            id: `pdf-bm-${idSeq++}`,
            title: (node.title || '未命名书签').trim(),
            pageNumber,
            items: children,
          });
        }
        return mapped;
      };

      const items = await convertItems(rawOutline);
      if (items.length > 0) {
        return { source: 'embedded', items };
      }
    }

    // Fallback: extract prominent headings by font size for PDFs without embedded bookmarks
    const maxScanPages = Math.min(proxy.numPages, 60);
    const pageCandidates: Array<{
      pageNumber: number;
      lines: Array<{ text: string; fontSize: number }>;
    }> = [];

    for (let p = 1; p <= maxScanPages; p += 1) {
      const page = await proxy.getPage(p);
      try {
        const tc = await page.getTextContent();
        const lineBuckets = new Map<number, { parts: string[]; maxFont: number }>();
        for (const item of tc.items) {
          if (!('str' in item) || !item.str.trim()) continue;
          const yKey = Math.round(item.transform[5] / 4) * 4;
          const fontSize = Math.hypot(item.transform[0], item.transform[1]) || 10;
          const existing = lineBuckets.get(yKey);
          if (existing) {
            existing.parts.push(item.str);
            existing.maxFont = Math.max(existing.maxFont, fontSize);
          } else {
            lineBuckets.set(yKey, { parts: [item.str], maxFont: fontSize });
          }
        }
        const sortedLines = [...lineBuckets.entries()]
          .sort((a, b) => b[0] - a[0])
          .map(([, val]) => ({
            text: val.parts.join(' ').replace(/\s+/g, ' ').trim(),
            fontSize: val.maxFont,
          }));
        pageCandidates.push({ pageNumber: p, lines: sortedLines });
      } finally {
        page.cleanup();
      }
    }

    const fallbackItems = buildFallbackOutlineFromPageLines(pageCandidates);
    return {
      source: fallbackItems.length > 0 ? 'extracted' : 'none',
      items: fallbackItems,
    };
  }

  async renderThumbnailDataUrl(
    docKey: string,
    pageNumber: number,
    maxWidth = 220,
    extraRotation = 0,
    cropBox?: CropBoxRect
  ): Promise<string> {
    const entry = this.docCache.get(docKey);
    if (!entry) return '';

    const page = await entry.proxy.getPage(pageNumber);
    try {
      const baseRotation = (page.rotate + extraRotation) % 360;
      const baseViewport = page.getViewport({ scale: 1, rotation: baseRotation });
      const scale = Math.min(maxWidth / baseViewport.width, 1.2);
      const viewport = page.getViewport({ scale, rotation: baseRotation });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return '';

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, canvas, viewport }).promise;

      let dataUrl: string;
      if (
        cropBox &&
        (cropBox.x > 0.005 ||
          cropBox.y > 0.005 ||
          cropBox.width < 0.995 ||
          cropBox.height < 0.995)
      ) {
        const cropCanvas = document.createElement('canvas');
        const sx = Math.floor(cropBox.x * canvas.width);
        const sy = Math.floor(cropBox.y * canvas.height);
        const sw = Math.max(1, Math.floor(cropBox.width * canvas.width));
        const sh = Math.max(1, Math.floor(cropBox.height * canvas.height));
        cropCanvas.width = sw;
        cropCanvas.height = sh;
        const cctx = cropCanvas.getContext('2d');
        if (cctx) {
          cctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
        }
        dataUrl = cropCanvas.toDataURL('image/jpeg', 0.82);
        this.clearCanvasMemory(cropCanvas);
      } else {
        dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      }

      this.clearCanvasMemory(canvas);
      return dataUrl;
    } finally {
      page.cleanup();
    }
  }

  async buildEditedPdf(
    sources: Record<string, Uint8Array>,
    descriptors: PdfPageDescriptor[]
  ): Promise<Uint8Array> {
    const outDoc = await PDFDocument.create();
    const loadedSources = new Map<string, PDFDocument>();

    const activePages = descriptors.filter((d) => !d.deleted);
    if (activePages.length === 0) {
      // Prevent empty invalid PDF by inserting one blank page
      outDoc.addPage([595.28, 841.89]);
      return outDoc.save();
    }

    for (const desc of activePages) {
      if (desc.sourcePageIndex < 0) {
        const blank = outDoc.addPage([595.28, 841.89]);
        if (desc.rotation % 360 !== 0) {
          blank.setRotation(degrees(desc.rotation % 360));
        }
        if (desc.cropBox) {
          applyNormalizedCropBox(blank, desc.cropBox);
        }
        continue;
      }

      let srcDoc = loadedSources.get(desc.sourceId);
      if (!srcDoc) {
        const bytes = sources[desc.sourceId];
        if (!bytes) continue;
        srcDoc = await PDFDocument.load(bytes);
        loadedSources.set(desc.sourceId, srcDoc);
      }

      const [copied] = await outDoc.copyPages(srcDoc, [desc.sourcePageIndex]);
      const existingAngle = copied.getRotation().angle;
      const nextAngle = (existingAngle + desc.rotation + 360) % 360;
      if (desc.rotation !== 0) {
        copied.setRotation(degrees(nextAngle));
      }
      if (desc.cropBox) {
        applyNormalizedCropBox(copied, desc.cropBox);
      }
      outDoc.addPage(copied);
    }

    return outDoc.save();
  }

  async extractPages(
    sources: Record<string, Uint8Array>,
    descriptors: PdfPageDescriptor[]
  ): Promise<Uint8Array> {
    return this.buildEditedPdf(sources, descriptors);
  }

  async mergePdfs(pdfBytesList: Uint8Array[]): Promise<Uint8Array> {
    const outDoc = await PDFDocument.create();
    for (const bytes of pdfBytesList) {
      const src = await PDFDocument.load(bytes);
      const indices = src.getPageIndices();
      const copied = await outDoc.copyPages(src, indices);
      for (const p of copied) {
        outDoc.addPage(p);
      }
    }
    return outDoc.save();
  }

  async bakeAnnotationsIntoPdf(
    bytes: Uint8Array,
    annotations: PdfAnnotation[]
  ): Promise<Uint8Array> {
    if (annotations.length === 0) return bytes;
    const doc = await PDFDocument.load(bytes);
    const pages = doc.getPages();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    for (const ann of annotations) {
      const page = pages[ann.pageNumber - 1];
      if (!page) continue;
      const { width: pw, height: ph } = page.getSize();
      const { r, g, b } = hexToRgbNormalized(ann.color);
      const color = rgb(r, g, b);

      if (ann.kind === 'highlight') {
        for (const rect of ann.rects) {
          page.drawRectangle({
            x: rect.x * pw,
            y: (1 - rect.y - rect.height) * ph,
            width: rect.width * pw,
            height: rect.height * ph,
            color,
            opacity: 0.34,
          });
        }
      } else if (ann.kind === 'underline') {
        for (const rect of ann.rects) {
          const lineY = (1 - rect.y - rect.height) * ph;
          page.drawLine({
            start: { x: rect.x * pw, y: lineY },
            end: { x: (rect.x + rect.width) * pw, y: lineY },
            thickness: 1.6,
            color,
            opacity: 0.9,
          });
        }
      } else if (ann.kind === 'pen') {
        const opacity = ann.opacity ?? 0.9;
        for (let i = 0; i < ann.points.length - 1; i += 1) {
          const a = ann.points[i];
          const bPt = ann.points[i + 1];
          page.drawLine({
            start: { x: a.x * pw, y: (1 - a.y) * ph },
            end: { x: bPt.x * pw, y: (1 - bPt.y) * ph },
            thickness: Math.max(1, ann.strokeWidth * 0.75),
            color,
            opacity,
          });
        }
      } else if (ann.kind === 'line' || ann.kind === 'arrow') {
        const opacity = ann.opacity ?? 0.92;
        const thickness = Math.max(1, ann.strokeWidth * 0.75);
        const startPt = { x: ann.start.x * pw, y: (1 - ann.start.y) * ph };
        const endPt = { x: ann.end.x * pw, y: (1 - ann.end.y) * ph };
        page.drawLine({ start: startPt, end: endPt, thickness, color, opacity });
        if (ann.kind === 'arrow') {
          const [leftWing, rightWing] = computeArrowHeadPoints(
            startPt,
            endPt,
            Math.max(8, thickness * 4.5)
          );
          page.drawLine({ start: endPt, end: leftWing, thickness, color, opacity });
          page.drawLine({ start: endPt, end: rightWing, thickness, color, opacity });
        }
      } else if (ann.kind === 'rect') {
        const box = normalizeBoxFromPoints(ann.start, ann.end);
        page.drawRectangle({
          x: box.x * pw,
          y: (1 - box.y - box.height) * ph,
          width: box.width * pw,
          height: box.height * ph,
          borderColor: color,
          borderWidth: Math.max(1, ann.strokeWidth * 0.75),
          borderOpacity: ann.opacity ?? 0.92,
        });
      } else if (ann.kind === 'filledRect') {
        const box = normalizeBoxFromPoints(ann.start, ann.end);
        page.drawRectangle({
          x: box.x * pw,
          y: (1 - box.y - box.height) * ph,
          width: box.width * pw,
          height: box.height * ph,
          color,
          opacity: ann.opacity ?? 0.85,
        });
      } else if (ann.kind === 'ellipse') {
        const box = normalizeBoxFromPoints(ann.start, ann.end);
        page.drawEllipse({
          x: (box.x + box.width / 2) * pw,
          y: (1 - box.y - box.height / 2) * ph,
          xScale: (box.width * pw) / 2,
          yScale: (box.height * ph) / 2,
          borderColor: color,
          borderWidth: Math.max(1, ann.strokeWidth * 0.75),
          borderOpacity: ann.opacity ?? 0.92,
        });
      } else if (ann.kind === 'note') {
        const cx = ann.x * pw;
        const cy = (1 - ann.y) * ph;
        page.drawCircle({ x: cx, y: cy, size: 7, color, opacity: 0.92 });
      } else if (ann.kind === 'signature') {
        const boxX = ann.x * pw;
        const boxW = ann.width * pw;
        const boxH = ann.height * ph;
        const boxTopY = (1 - ann.y) * ph;
        const boxBottomY = boxTopY - boxH;

        if (ann.typedText && ann.typedText.trim()) {
          const italicFont = await doc.embedFont(StandardFonts.TimesRomanBoldItalic);
          const ascii = ann.typedText.replace(/[^\x20-\x7E]/g, '').trim() || 'Signed';
          const size = Math.max(12, Math.min(28, boxH * 0.52));
          page.drawText(ascii, {
            x: boxX + 6,
            y: boxBottomY + boxH * 0.34,
            size,
            font: italicFont,
            color,
          });
        } else {
          for (const stroke of ann.strokes) {
            for (let i = 0; i < stroke.length - 1; i += 1) {
              const a = stroke[i];
              const bPt = stroke[i + 1];
              page.drawLine({
                start: { x: boxX + a.x * boxW, y: boxTopY - a.y * boxH },
                end: { x: boxX + bPt.x * boxW, y: boxTopY - bPt.y * boxH },
                thickness: Math.max(1.2, ann.strokeWidth * 0.75),
                color,
                opacity: 0.95,
              });
            }
          }
        }
      } else if (ann.kind === 'text' && ann.content.trim()) {
        // Embed ASCII-safe text callout cleanly (non-ASCII preserved in app metadata & Markdown export)
        const asciiText = ann.content.replace(/[^\x20-\x7E]/g, '').trim();
        if (asciiText) {
          page.drawText(asciiText, {
            x: ann.x * pw,
            y: Math.max(12, (1 - ann.y) * ph - ann.fontSize),
            size: Math.max(9, Math.min(20, ann.fontSize * 0.8)),
            font,
            color,
          });
        }
      }
    }

    return doc.save();
  }

  async inspectDocumentInfo(bytes: Uint8Array): Promise<PdfDocumentProperties> {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const pages = doc.getPages();
    const firstSize = pages[0]?.getSize() ?? { width: 595.28, height: 841.89 };

    let formFieldCount = 0;
    try {
      formFieldCount = doc.getForm().getFields().length;
    } catch {
      formFieldCount = 0;
    }

    let embeddedAnnotationCount = 0;
    for (const p of pages) {
      const annots = p.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
      if (annots) embeddedAnnotationCount += annots.size();
    }

    const hasOutlines = Boolean(doc.catalog.get(PDFName.of('Outlines')));
    const created = doc.getCreationDate();
    const modified = doc.getModificationDate();

    return {
      title: doc.getTitle() ?? '',
      author: doc.getAuthor() ?? '',
      subject: doc.getSubject() ?? '',
      keywords: doc.getKeywords() ?? '',
      creator: doc.getCreator() ?? '',
      producer: doc.getProducer() ?? '',
      pageCount: pages.length,
      pageSizeLabel: detectPaperSizeLabel(firstSize.width, firstSize.height),
      fileSizeBytes: bytes.byteLength,
      formFieldCount,
      hasOutlines,
      embeddedAnnotationCount,
      creationDate: created ? created.toISOString().slice(0, 10) : undefined,
      modificationDate: modified ? modified.toISOString().slice(0, 10) : undefined,
    };
  }

  async updateDocumentMetadata(
    bytes: Uint8Array,
    patch: Partial<PdfMetadataEditable>
  ): Promise<Uint8Array> {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    if (patch.title !== undefined) doc.setTitle(patch.title);
    if (patch.author !== undefined) doc.setAuthor(patch.author);
    if (patch.subject !== undefined) doc.setSubject(patch.subject);
    if (patch.keywords !== undefined) doc.setKeywords(parseKeywordsCsv(patch.keywords));
    if (patch.creator !== undefined) doc.setCreator(patch.creator);
    doc.setModificationDate(new Date());
    return doc.save();
  }

  async inspectFormFields(bytes: Uint8Array): Promise<PdfFormFieldInfo[]> {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    try {
      const form = doc.getForm();
      const fields = form.getFields();
      return fields.map((field) => {
        const name = field.getName();
        const readOnly = field.isReadOnly();
        if (field instanceof PDFTextField) {
          return {
            name,
            kind: 'text' as const,
            value: field.getText() ?? '',
            readOnly,
          };
        }
        if (field instanceof PDFCheckBox) {
          return {
            name,
            kind: 'checkbox' as const,
            value: field.isChecked(),
            readOnly,
          };
        }
        if (field instanceof PDFDropdown) {
          const selected = field.getSelected();
          return {
            name,
            kind: 'dropdown' as const,
            value: selected[0] ?? '',
            options: field.getOptions(),
            readOnly,
          };
        }
        if (field instanceof PDFRadioGroup) {
          return {
            name,
            kind: 'radio' as const,
            value: field.getSelected() ?? '',
            options: field.getOptions(),
            readOnly,
          };
        }
        return {
          name,
          kind: 'unknown' as const,
          value: '',
          readOnly,
        };
      });
    } catch {
      return [];
    }
  }

  async applyFormFieldValues(
    bytes: Uint8Array,
    values: Record<string, string | boolean>,
    flatten = false
  ): Promise<Uint8Array> {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const form = doc.getForm();
    const fields = form.getFields();

    for (const field of fields) {
      const name = field.getName();
      if (!(name in values) || field.isReadOnly()) continue;
      const val = values[name];
      try {
        if (field instanceof PDFTextField && typeof val === 'string') {
          const safeAscii = val.replace(/[^\x20-\x7E]/g, '').trim() || val.replace(/[^\x20-\x7E]/g, '');
          field.setText(safeAscii);
        } else if (field instanceof PDFCheckBox && typeof val === 'boolean') {
          if (val) field.check();
          else field.uncheck();
        } else if (field instanceof PDFDropdown && typeof val === 'string' && val) {
          field.select(val);
        } else if (field instanceof PDFRadioGroup && typeof val === 'string' && val) {
          field.select(val);
        }
      } catch {
        // Ignore incompatible individual field assignment
      }
    }

    if (flatten) {
      try {
        form.flatten();
      } catch {
        // Ignore flatten errors on exotic fields
      }
    }
    doc.setModificationDate(new Date());
    return doc.save();
  }

  async applyWatermarkAndHeaderFooter(
    bytes: Uint8Array,
    options: PdfWatermarkOptions
  ): Promise<Uint8Array> {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const pages = doc.getPages();
    const total = pages.length;
    const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);
    const regularFont = await doc.embedFont(StandardFonts.Helvetica);

    const { r, g, b } = hexToRgbNormalized(options.watermarkColor || '#3B5BDB');
    const wmColor = rgb(r, g, b);
    const hfColor = rgb(0.38, 0.37, 0.35);

    const wmAscii = options.watermarkText.replace(/[^\x20-\x7E]/g, '').trim();
    const rawHeader = options.headerText.replace(/[^\x20-\x7E]/g, '').trim();
    const rawFooter = options.footerText.replace(/[^\x20-\x7E]/g, '').trim();

    pages.forEach((page, idx) => {
      const pageNumber = idx + 1;
      const { width: pw, height: ph } = page.getSize();

      if (wmAscii) {
        const fontSize = Math.max(14, Math.min(96, options.watermarkFontSize || 44));
        const textWidth = boldFont.widthOfTextAtSize(wmAscii, fontSize);
        const angleRad = ((options.watermarkAngle ?? -38) * Math.PI) / 180;
        const cx = pw / 2;
        const cy = ph / 2;
        const startX = cx - (textWidth / 2) * Math.cos(angleRad);
        const startY = cy - (textWidth / 2) * Math.sin(angleRad);
        page.drawText(wmAscii, {
          x: startX,
          y: startY,
          size: fontSize,
          font: boldFont,
          color: wmColor,
          opacity: Math.max(0.05, Math.min(0.85, options.watermarkOpacity || 0.18)),
          rotate: degrees(options.watermarkAngle ?? -38),
        });
      }

      if (rawHeader) {
        const headerStr = formatHeaderFooterTemplate(rawHeader, pageNumber, total);
        const hw = regularFont.widthOfTextAtSize(headerStr, 9);
        page.drawText(headerStr, {
          x: (pw - hw) / 2,
          y: ph - 24,
          size: 9,
          font: regularFont,
          color: hfColor,
        });
      }

      const footerParts: string[] = [];
      if (rawFooter) {
        footerParts.push(formatHeaderFooterTemplate(rawFooter, pageNumber, total));
      }
      if (options.includePageNumbers && !rawFooter.toLowerCase().includes('{page}')) {
        footerParts.push(`${pageNumber} / ${total}`);
      }
      if (footerParts.length > 0) {
        const footerStr = footerParts.join('  |  ');
        const fw = regularFont.widthOfTextAtSize(footerStr, 9);
        page.drawText(footerStr, {
          x: (pw - fw) / 2,
          y: 16,
          size: 9,
          font: regularFont,
          color: hfColor,
        });
      }
    });

    doc.setModificationDate(new Date());
    return doc.save();
  }

  async sanitizePdf(
    bytes: Uint8Array,
    options: PdfSanitizeOptions
  ): Promise<{ bytes: Uint8Array; removedSummary: string[] }> {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const removedSummary: string[] = [];

    if (options.stripMetadata) {
      doc.setTitle('');
      doc.setAuthor('');
      doc.setSubject('');
      doc.setKeywords([]);
      doc.setCreator('');
      doc.setProducer('Folio Sanitized Export');
      removedSummary.push('已清空文档元数据（标题、作者、主题、关键词与创建工具）');
    }

    if (options.flattenForms) {
      try {
        const form = doc.getForm();
        const count = form.getFields().length;
        if (count > 0) {
          form.flatten();
          removedSummary.push(`已压平 ${count} 个交互式表单字段`);
        }
      } catch {
        // Ignore if no AcroForm
      }
    }

    if (options.stripEmbeddedAnnotations) {
      let stripped = 0;
      for (const page of doc.getPages()) {
        const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
        if (annots && annots.size() > 0) {
          stripped += annots.size();
          page.node.delete(PDFName.of('Annots'));
        }
      }
      if (stripped > 0) {
        removedSummary.push(`已移除 ${stripped} 个底层嵌入批注/控件对象`);
      }
    }

    const outBytes = await doc.save();
    return { bytes: outBytes, removedSummary };
  }

  async generateSamplePdf(): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    doc.setTitle('Folio Architecture & MuPDF Integration Spec');
    doc.setAuthor('Folio Workbench');

    const sans = await doc.embedFont(StandardFonts.Helvetica);
    const sansBold = await doc.embedFont(StandardFonts.HelveticaBold);
    const mono = await doc.embedFont(StandardFonts.Courier);

    const W = 595.28;
    const H = 841.89;
    const margin = 56;
    const ink = rgb(0.11, 0.11, 0.1);
    const muted = rgb(0.43, 0.42, 0.39);
    const accent = rgb(0.23, 0.36, 0.86);
    const rule = rgb(0.88, 0.87, 0.84);
    const tint = rgb(0.96, 0.96, 0.94);

    const drawHeaderFooter = (page: ReturnType<typeof doc.addPage>, pageNum: number, section: string) => {
      page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(1, 1, 1) });
      page.drawText('FOLIO TECHNICAL MONOGRAPH', {
        x: margin,
        y: H - 38,
        size: 8.5,
        font: sansBold,
        color: muted,
      });
      page.drawText(section, {
        x: W - margin - sans.widthOfTextAtSize(section, 8.5),
        y: H - 38,
        size: 8.5,
        font: sans,
        color: muted,
      });
      page.drawLine({
        start: { x: margin, y: H - 48 },
        end: { x: W - margin, y: H - 48 },
        thickness: 0.75,
        color: rule,
      });

      page.drawLine({
        start: { x: margin, y: 48 },
        end: { x: W - margin, y: 48 },
        thickness: 0.75,
        color: rule,
      });
      page.drawText('Local-First PDF & Markdown Workbench  |  Tauri v2 + MuPDF Ready', {
        x: margin,
        y: 32,
        size: 8,
        font: sans,
        color: muted,
      });
      const label = `Page ${pageNum} of 6`;
      page.drawText(label, {
        x: W - margin - mono.widthOfTextAtSize(label, 8.5),
        y: 32,
        size: 8.5,
        font: mono,
        color: muted,
      });
    };

    const drawWrappedText = (
      page: ReturnType<typeof doc.addPage>,
      text: string,
      x: number,
      startY: number,
      maxWidth: number,
      size: number,
      lineHeight: number,
      font = sans,
      color = ink
    ): number => {
      const words = text.split(' ');
      let line = '';
      let y = startY;
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(test, size) > maxWidth && line) {
          page.drawText(line, { x, y, size, font, color });
          y -= lineHeight;
          line = word;
        } else {
          line = test;
        }
      }
      if (line) {
        page.drawText(line, { x, y, size, font, color });
        y -= lineHeight;
      }
      return y;
    };

    // --- Page 1: Cover & Architectural Abstract ---
    const p1 = doc.addPage([W, H]);
    drawHeaderFooter(p1, 1, '01 / Overview');
    p1.drawText('ARCHITECTURE SPECIFICATION', {
      x: margin,
      y: H - 110,
      size: 9.5,
      font: mono,
      color: accent,
    });
    p1.drawText('Peer Split-Pane Document', {
      x: margin,
      y: H - 148,
      size: 28,
      font: sansBold,
      color: ink,
    });
    p1.drawText('Workbench & MuPDF Engine', {
      x: margin,
      y: H - 184,
      size: 28,
      font: sansBold,
      color: ink,
    });

    let y = H - 230;
    y = drawWrappedText(
      p1,
      'This sample 6-page PDF demonstrates virtualized high-DPI page rendering, selectable text layers, background tab hibernation, and full structural page editing (reordering, rotation, soft deletion, merging, splitting, and CropBox adjustment).',
      margin,
      y,
      W - margin * 2,
      11.5,
      18,
      sans,
      muted
    );

    // Architectural block diagram
    const boxY = y - 165;
    p1.drawRectangle({
      x: margin,
      y: boxY,
      width: W - margin * 2,
      height: 145,
      color: tint,
      borderColor: rule,
      borderWidth: 1,
    });
    p1.drawText('Decoupled Service Layer Boundary', {
      x: margin + 18,
      y: boxY + 118,
      size: 10.5,
      font: sansBold,
      color: ink,
    });

    const layers = [
      { title: 'React Workbench UI', sub: 'Peer Pane Tree, Typora Live Editor, PDF Viewport' },
      { title: 'IPdfEngine & IFileService', sub: 'Strict TypeScript Boundary (Zero Direct Library Calls)' },
      { title: 'Web Sandbox / Tauri v2', sub: 'pdfjs-dist + pdf-lib  <->  Rust MuPDF + plugin-fs' },
    ];
    layers.forEach((layer, idx) => {
      const ly = boxY + 82 - idx * 34;
      p1.drawRectangle({
        x: margin + 18,
        y: ly,
        width: W - margin * 2 - 36,
        height: 26,
        color: rgb(1, 1, 1),
        borderColor: idx === 1 ? accent : rule,
        borderWidth: idx === 1 ? 1.2 : 0.8,
      });
      p1.drawText(layer.title, { x: margin + 28, y: ly + 9, size: 9, font: sansBold, color: idx === 1 ? accent : ink });
      p1.drawText(layer.sub, { x: margin + 188, y: ly + 9, size: 8.5, font: mono, color: muted });
    });

    y = boxY - 34;
    p1.drawText('1.1 Design Principles', { x: margin, y, size: 14, font: sansBold, color: ink });
    y -= 24;
    const bullets1 = [
      'Symmetric Peer Panes: No primary or secondary bias; activePaneId strictly owns all open/drop actions.',
      'Viewport Virtualization: Render only visible pages plus a +/-2 page buffer; reclaim off-screen Canvas RAM.',
      'Background Hibernation: Unmodified idle tabs release Canvas and editor instances while preserving scroll snapshots.',
      'Non-Destructive Editing: Soft delete, CropBox preview, and multi-step Undo/Redo before writing final bytes.',
    ];
    for (const item of bullets1) {
      p1.drawCircle({ x: margin + 5, y: y + 3.5, size: 2, color: accent });
      y = drawWrappedText(p1, item, margin + 16, y, W - margin * 2 - 16, 10.5, 16);
      y -= 6;
    }

    // --- Page 2: Peer Pane Tree Formalism ---
    const p2 = doc.addPage([W, H]);
    drawHeaderFooter(p2, 2, '02 / Peer Layout Tree');
    p2.drawText('2. Symmetric Binary Pane Layout Tree', { x: margin, y: H - 96, size: 18, font: sansBold, color: ink });
    y = drawWrappedText(
      p2,
      'Traditional split-view readers hardcode a left PDF pane and a right Markdown pane. Folio models the workspace as an arbitrary recursive binary tree where every leaf node is an independent peer pane with its own tab strip.',
      margin,
      H - 128,
      W - margin * 2,
      11,
      17
    );

    // Code block
    const codeY = y - 135;
    p2.drawRectangle({
      x: margin,
      y: codeY,
      width: W - margin * 2,
      height: 120,
      color: tint,
      borderColor: rule,
      borderWidth: 0.8,
    });
    const codeLines = [
      'type PaneNode =',
      '  | { type: "leaf"; id: string; tabs: WorkspaceTab[]; activeTabId: string | null }',
      '  | { type: "split"; id: string; direction: "horizontal" | "vertical";',
      '      ratio: number; first: PaneNode; second: PaneNode };',
      '',
      '// Opening any file strictly targets activePaneId — never hijacks sibling panes.',
    ];
    codeLines.forEach((cl, idx) => {
      p2.drawText(cl, {
        x: margin + 14,
        y: codeY + 98 - idx * 16,
        size: 8.5,
        font: mono,
        color: idx === 5 ? accent : ink,
      });
    });

    y = codeY - 34;
    p2.drawText('2.1 Focus & Invariant Guarantees', { x: margin, y, size: 13.5, font: sansBold, color: ink });
    y -= 22;
    y = drawWrappedText(
      p2,
      'Invariant A (Active Focus Routing): Clicking a sidebar item, creating a new note, or dropping local files always inserts or activates the tab strictly inside the currently focused activePaneId. Existing pane order is never mutated.',
      margin,
      y,
      W - margin * 2,
      10.5,
      16.5
    );
    y -= 10;
    y = drawWrappedText(
      p2,
      'Invariant B (Automatic Collapse): Closing the final tab in a split leaf node automatically collapses its parent SplitPaneNode, promoting the sibling subtree cleanly without orphaned empty frames.',
      margin,
      y,
      W - margin * 2,
      10.5,
      16.5
    );
    y -= 10;
    y = drawWrappedText(
      p2,
      'Invariant C (Synchronized Scroll Ratio): When Sync Scroll is enabled, vertical scroll position is normalized into r in [0, 1] and mirrored across visible sibling panes without feedback loops.',
      margin,
      y,
      W - margin * 2,
      10.5,
      16.5
    );

    // --- Page 3: Virtualized PDF Memory Budget ---
    const p3 = doc.addPage([W, H]);
    drawHeaderFooter(p3, 3, '03 / Memory & Virtualization');
    p3.drawText('3. Viewport Virtualization & Canvas Reclaim', { x: margin, y: H - 96, size: 18, font: sansBold, color: ink });
    y = drawWrappedText(
      p3,
      'High-DPI Retina rendering (devicePixelRatio = 2) of a 500-page academic PDF can allocate over 2.4 GB of uncompressed RGBA canvas textures if rendered eagerly. Folio constrains active textures to a strict sliding window.',
      margin,
      H - 128,
      W - margin * 2,
      11,
      17
    );

    // Table
    const tableY = y - 160;
    const rows = [
      ['Metric', 'Eager Rendering', 'Folio +/-2 Buffer', 'With Hibernation'],
      ['Active Canvases (500p)', '500 pages', '5 pages max', '0 pages (idle tab)'],
      ['Est. Bitmap RAM (2x)', '~2,400 MB', '~24 MB', '< 0.2 MB snapshot'],
      ['Restore Latency', 'Instant', '< 35 ms / page', '< 45 ms on wake'],
      ['Dirty Tab Safety', 'N/A', 'Always resident', 'Never hibernated'],
    ];
    const colXs = [margin, margin + 150, margin + 265, margin + 375];
    rows.forEach((r, rIdx) => {
      const ry = tableY + 130 - rIdx * 28;
      p3.drawRectangle({
        x: margin,
        y: ry,
        width: W - margin * 2,
        height: 28,
        color: rIdx === 0 ? tint : rgb(1, 1, 1),
        borderColor: rule,
        borderWidth: 0.7,
      });
      r.forEach((cell, cIdx) => {
        p3.drawText(cell, {
          x: colXs[cIdx] + 8,
          y: ry + 10,
          size: rIdx === 0 ? 8.5 : 8.5,
          font: rIdx === 0 ? sansBold : cIdx === 0 ? sans : mono,
          color: rIdx === 0 ? ink : cIdx === 3 ? accent : ink,
        });
      });
    });

    y = tableY - 24;
    p3.drawText('3.1 Canvas Zeroing Contract', { x: margin, y, size: 13.5, font: sansBold, color: ink });
    y -= 22;
    y = drawWrappedText(
      p3,
      'Whenever a page index p satisfies |p - currentPage| > 2, its active pdf.js RenderTask is cancelled immediately and the backing bitmap is reclaimed by setting canvas.width = 0 and canvas.height = 0 while preserving the outer page placeholder box geometry to eliminate scroll jump.',
      margin,
      y,
      W - margin * 2,
      10.5,
      16.5
    );

    // --- Page 4: Hibernation State Machine ---
    const p4 = doc.addPage([W, H]);
    drawHeaderFooter(p4, 4, '04 / Hibernation State Machine');
    p4.drawText('4. Background Tab Hibernation Lifecycle', { x: margin, y: H - 96, size: 18, font: sansBold, color: ink });
    y = drawWrappedText(
      p4,
      'Multi-document literature review frequently leaves 10-20 PDFs open in background tabs. Folio runs a deterministic idle timer that suspends inactive, unmodified tabs into lightweight JSON snapshots.',
      margin,
      H - 128,
      W - margin * 2,
      11,
      17
    );

    // State diagram boxes
    const sY = y - 105;
    const states = ['ACTIVE TAB', 'BACKGROUND IDLE', 'HIBERNATED', 'RESTORED'];
    states.forEach((st, idx) => {
      const sx = margin + idx * 124;
      p4.drawRectangle({
        x: sx,
        y: sY + 25,
        width: 108,
        height: 44,
        color: idx === 2 ? tint : rgb(1, 1, 1),
        borderColor: idx === 2 ? accent : rule,
        borderWidth: idx === 2 ? 1.4 : 0.9,
      });
      p4.drawText(st, {
        x: sx + 10,
        y: sY + 43,
        size: 8.5,
        font: sansBold,
        color: idx === 2 ? accent : ink,
      });
      if (idx < 3) {
        p4.drawLine({
          start: { x: sx + 108, y: sY + 47 },
          end: { x: sx + 124, y: sY + 47 },
          thickness: 1,
          color: muted,
        });
      }
    });

    y = sY - 22;
    p4.drawText('4.1 Preserved Snapshot Fields', { x: margin, y, size: 13.5, font: sansBold, color: ink });
    y -= 22;
    const snapFields = [
      'fileId & handle reference  -> keeps FileSystemFileHandle or Tauri native path intact',
      'page & scrollTop           -> restores exact vertical scroll offset upon re-activation',
      'zoom & layout mode         -> preserves 125% zoom or source-code editor toggle',
      'isDirty guard              -> tabs with unsaved Markdown or PDF changes are never unloaded',
    ];
    for (const sf of snapFields) {
      p4.drawText(sf, { x: margin + 8, y, size: 9, font: mono, color: ink });
      y -= 20;
    }

    // --- Page 5: PDF Page Manipulation & CropBox Geometry ---
    const p5 = doc.addPage([W, H]);
    drawHeaderFooter(p5, 5, '05 / Page Editor & CropBox');
    p5.drawText('5. Structural PDF Manipulation & CropBox', { x: margin, y: H - 96, size: 18, font: sansBold, color: ink });
    y = drawWrappedText(
      p5,
      'PDF coordinates place the origin (0, 0) at the bottom-left corner of the MediaBox, whereas DOM viewport interactions measure (x, y) from the top-left corner. Folio converts normalized UI crop rectangles cleanly before serializing with pdf-lib.',
      margin,
      H - 128,
      W - margin * 2,
      11,
      17
    );

    const eqBoxY = y - 100;
    p5.drawRectangle({
      x: margin,
      y: eqBoxY,
      width: W - margin * 2,
      height: 82,
      color: tint,
      borderColor: rule,
      borderWidth: 0.9,
    });
    p5.drawText('CropBox Coordinate Transform (MediaBox W x H):', {
      x: margin + 16,
      y: eqBoxY + 58,
      size: 9.5,
      font: sansBold,
      color: ink,
    });
    p5.drawText('pdfX = mediaX + rect.x * W          pdfWidth  = rect.width * W', {
      x: margin + 16,
      y: eqBoxY + 36,
      size: 9,
      font: mono,
      color: accent,
    });
    p5.drawText('pdfY = mediaY + (1 - rect.y - rect.height) * H    pdfHeight = rect.height * H', {
      x: margin + 16,
      y: eqBoxY + 18,
      size: 9,
      font: mono,
      color: accent,
    });

    y = eqBoxY - 34;
    p5.drawText('Try Testing CropBox on This Page', { x: margin, y, size: 13.5, font: sansBold, color: ink });
    y -= 22;
    y = drawWrappedText(
      p5,
      'Open the Page Editor from the PDF toolbar above to test multi-page drag reordering, 90-degree rotation, soft delete and restore, blank page insertion, merging another PDF, extracting selected pages, and visual CropBox trimming.',
      margin,
      y,
      W - margin * 2,
      10.5,
      16.5
    );

    // Draw sample crop target frame on page 5 so cropping is visibly rewarding
    p5.drawRectangle({
      x: margin + 30,
      y: y - 150,
      width: W - margin * 2 - 60,
      height: 120,
      color: rgb(0.98, 0.98, 0.99),
      borderColor: accent,
      borderWidth: 1,
    });
    p5.drawText('Sample Figure 5.1 — Target Region for CropBox Verification', {
      x: margin + 48,
      y: y - 62,
      size: 10.5,
      font: sansBold,
      color: accent,
    });
    p5.drawText('Drag the crop handles in the Page Editor to isolate this diagram cleanly.', {
      x: margin + 48,
      y: y - 84,
      size: 9.5,
      font: sans,
      color: muted,
    });

    // --- Page 6: Tauri v2 + Rust MuPDF Migration Guide ---
    const p6 = doc.addPage([W, H]);
    drawHeaderFooter(p6, 6, '06 / Tauri v2 Migration');
    p6.drawText('6. Migrating to Tauri v2 + Rust MuPDF', { x: margin, y: H - 96, size: 18, font: sansBold, color: ink });
    y = drawWrappedText(
      p6,
      'Because every React component communicates exclusively with IFileService and IPdfEngine, moving this codebase into a native Tauri v2 desktop bundle requires zero UI rewrites—only swapping two adapter modules.',
      margin,
      H - 128,
      W - margin * 2,
      11,
      17
    );

    const steps = [
      ['Step 1: File Adapter', 'Replace WebFileService with TauriFileService calling @tauri-apps/plugin-dialog & plugin-fs.'],
      ['Step 2: MuPDF Backend', 'Expose Rust commands render_pdf_page(path, page, dpi) via mupdf-rs returning raw RGBA buffers.'],
      ['Step 3: Native Mutation', 'Route buildEditedPdf & CropBox operations to lopdf or MuPDF mutool commands in Rust.'],
      ['Step 4: Zero UI Diff', 'PaneTree, Live Markdown Editor, Virtualized Viewport, and Hibernation FSM remain untouched.'],
    ];
    y -= 16;
    for (const [title, desc] of steps) {
      p6.drawRectangle({
        x: margin,
        y: y - 48,
        width: W - margin * 2,
        height: 54,
        color: tint,
        borderColor: rule,
        borderWidth: 0.8,
      });
      p6.drawText(title, { x: margin + 14, y: y - 16, size: 10, font: sansBold, color: accent });
      drawWrappedText(p6, desc, margin + 14, y - 32, W - margin * 2 - 28, 9.5, 13, sans, ink);
      y -= 68;
    }

    // Real Interactive AcroForm Sign-Off Block on Page 6 (for PdfCraft Fill & Sign / Sanitize testing)
    const formBoxY = Math.max(76, y - 110);
    p6.drawRectangle({
      x: margin,
      y: formBoxY,
      width: W - margin * 2,
      height: 104,
      color: rgb(0.985, 0.985, 0.975),
      borderColor: accent,
      borderWidth: 0.9,
    });
    p6.drawText('Document Sign-Off (Interactive AcroForm Demo)', {
      x: margin + 14,
      y: formBoxY + 84,
      size: 10,
      font: sansBold,
      color: accent,
    });
    p6.drawText('Reviewer Name:', {
      x: margin + 14,
      y: formBoxY + 54,
      size: 9,
      font: sans,
      color: ink,
    });
    p6.drawText('Architecture Approved:', {
      x: margin + 14,
      y: formBoxY + 22,
      size: 9,
      font: sans,
      color: ink,
    });

    const acroForm = doc.getForm();
    const reviewerField = acroForm.createTextField('ReviewerName');
    reviewerField.setText('Folio Reviewer');
    reviewerField.addToPage(p6, {
      x: margin + 110,
      y: formBoxY + 46,
      width: 220,
      height: 22,
      borderColor: rule,
      backgroundColor: rgb(1, 1, 1),
    });

    const approvedBox = acroForm.createCheckBox('ArchitectureApproved');
    approvedBox.check();
    approvedBox.addToPage(p6, {
      x: margin + 135,
      y: formBoxY + 18,
      width: 15,
      height: 15,
      borderColor: accent,
      backgroundColor: rgb(1, 1, 1),
    });

    doc.setSubject('Decoupled Local-First PDF + Markdown Workbench');
    doc.setKeywords(['Folio', 'PdfCraft', 'Winc', 'MuPDF', 'Tauri']);
    doc.setCreator('Folio Workbench');

    // Embed real spec-compliant PDF /Outlines bookmark hierarchy for native TOC inspection
    embedSamplePdfOutlines(doc, [
      {
        title: '1. Peer Split-Pane & MuPDF Overview',
        pageIndex: 0,
        children: [{ title: '1.1 Design Principles', pageIndex: 0 }],
      },
      {
        title: '2. Symmetric Binary Pane Layout Tree',
        pageIndex: 1,
        children: [{ title: '2.1 Focus & Invariant Guarantees', pageIndex: 1 }],
      },
      {
        title: '3. Viewport Virtualization & Canvas Reclaim',
        pageIndex: 2,
        children: [{ title: '3.1 Canvas Zeroing Contract', pageIndex: 2 }],
      },
      {
        title: '4. Background Tab Hibernation Lifecycle',
        pageIndex: 3,
        children: [{ title: '4.1 Preserved Snapshot Fields', pageIndex: 3 }],
      },
      {
        title: '5. Structural PDF Manipulation & CropBox',
        pageIndex: 4,
      },
      {
        title: '6. Migrating to Tauri v2 + Rust MuPDF',
        pageIndex: 5,
      },
    ]);

    return doc.save();
  }
}

interface SampleBookmarkSpec {
  title: string;
  pageIndex: number;
  children?: SampleBookmarkSpec[];
}

function embedSamplePdfOutlines(doc: PDFDocument, specs: SampleBookmarkSpec[]): void {
  const ctx = doc.context;
  const pages = doc.getPages();
  const outlinesRef = ctx.nextRef();

  const buildLevel = (
    items: SampleBookmarkSpec[],
    parentRef: ReturnType<typeof ctx.nextRef>
  ): { firstRef: ReturnType<typeof ctx.nextRef>; lastRef: ReturnType<typeof ctx.nextRef>; totalCount: number } | null => {
    if (items.length === 0) return null;
    const refs = items.map(() => ctx.nextRef());
    let totalCount = items.length;

    items.forEach((spec, idx) => {
      const ref = refs[idx];
      const pageRef = pages[Math.min(spec.pageIndex, pages.length - 1)].ref;
      const dest = PDFArray.withContext(ctx);
      dest.push(pageRef);
      dest.push(PDFName.of('Fit'));

      const dict = ctx.obj({
        Title: PDFHexString.fromText(spec.title),
        Parent: parentRef,
        Dest: dest,
      });

      if (idx > 0) dict.set(PDFName.of('Prev'), refs[idx - 1]);
      if (idx < items.length - 1) dict.set(PDFName.of('Next'), refs[idx + 1]);

      if (spec.children && spec.children.length > 0) {
        const sub = buildLevel(spec.children, ref);
        if (sub) {
          dict.set(PDFName.of('First'), sub.firstRef);
          dict.set(PDFName.of('Last'), sub.lastRef);
          dict.set(PDFName.of('Count'), PDFNumber.of(sub.totalCount));
          totalCount += sub.totalCount;
        }
      }

      ctx.assign(ref, dict);
    });

    return { firstRef: refs[0], lastRef: refs[refs.length - 1], totalCount };
  };

  const rootLevel = buildLevel(specs, outlinesRef);
  if (!rootLevel) return;

  const outlinesDict = ctx.obj({
    Type: 'Outlines',
    First: rootLevel.firstRef,
    Last: rootLevel.lastRef,
    Count: PDFNumber.of(rootLevel.totalCount),
  });
  ctx.assign(outlinesRef, outlinesDict);
  doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
}

function applyNormalizedCropBox(
  page: ReturnType<PDFDocument['addPage']>,
  rect: CropBoxRect
): void {
  const media = page.getMediaBox();
  const clampedX = Math.max(0, Math.min(0.95, rect.x));
  const clampedY = Math.max(0, Math.min(0.95, rect.y));
  const clampedW = Math.max(0.05, Math.min(1 - clampedX, rect.width));
  const clampedH = Math.max(0.05, Math.min(1 - clampedY, rect.height));

  const pdfX = media.x + clampedX * media.width;
  const pdfW = clampedW * media.width;
  const pdfH = clampedH * media.height;
  // Flip Y axis from top-left UI coordinates to bottom-left PDF coordinates
  const pdfY = media.y + (1 - clampedY - clampedH) * media.height;

  page.setCropBox(pdfX, pdfY, pdfW, pdfH);
}

export const pdfEngine: IPdfEngine = new WebPdfEngine();
