import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import type { CropBoxRect, PdfPageDescriptor } from '../types';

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
    dpr: number
  ): { promise: Promise<void>; cancel: () => void };
  getPageTextSpans(docKey: string, pageNumber: number, scale: number): Promise<PdfTextSpan[]>;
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
    dpr: number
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
      const viewport = page.getViewport({ scale });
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
    scale: number
  ): Promise<PdfTextSpan[]> {
    const entry = this.docCache.get(docKey);
    if (!entry) return [];

    const page = await entry.proxy.getPage(pageNumber);
    try {
      const viewport = page.getViewport({ scale });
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

    return doc.save();
  }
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
