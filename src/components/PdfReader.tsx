import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  LayoutGrid,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { TabViewSnapshot, WorkspaceFile } from '../types';
import {
  pdfEngine,
  type PdfDocumentMeta,
  type PdfPageDimensions,
  type PdfTextSpan,
} from '../services/pdfEngine';
import { PdfPageEditor } from './PdfPageEditor';

interface PdfReaderProps {
  file: WorkspaceFile;
  tabId: string;
  snapshot: TabViewSnapshot;
  externalScrollRatio?: { ratio: number; seq: number } | null;
  jumpToPageRequest?: { page: number; seq: number } | null;
  onUpdateSnapshot: (tabId: string, patch: Partial<TabViewSnapshot>) => void;
  onEmitSyncScroll: (sourceTabId: string, ratio: number) => void;
  onPdfLoaded: (fileId: string, pageCount: number) => void;
  onApplyEditedPdf: (fileId: string, nextBytes: Uint8Array, pageCount: number) => void;
  onOpenExtractedPdf: (name: string, bytes: Uint8Array) => void;
  onSavePdf: (fileId: string) => void;
  onNotify: (message: string) => void;
}

const VIRTUAL_BUFFER = 2; // Strictly render current page +/- 2 pages

export const PdfReader: React.FC<PdfReaderProps> = ({
  file,
  tabId,
  snapshot,
  externalScrollRatio,
  jumpToPageRequest,
  onUpdateSnapshot,
  onEmitSyncScroll,
  onPdfLoaded,
  onApplyEditedPdf,
  onOpenExtractedPdf,
  onSavePdf,
  onNotify,
}) => {
  const [meta, setMeta] = useState<PdfDocumentMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(snapshot.page || 1);
  const [pageInput, setPageInput] = useState<string>(String(snapshot.page || 1));
  const [zoom, setZoom] = useState<number>(snapshot.zoom || 1);
  const [containerWidth, setContainerWidth] = useState<number>(680);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const suppressSyncRef = useRef(false);
  const restoredScrollRef = useRef(false);

  const isPageEditorOpen = Boolean(snapshot.isPageEditorOpen);

  // Sync local state when switching tabId or waking from hibernation
  useEffect(() => {
    setCurrentPage(snapshot.page || 1);
    setPageInput(String(snapshot.page || 1));
    setZoom(snapshot.zoom || 1);
    restoredScrollRef.current = false;
  }, [tabId, file.id, file.revision]);

  // Load PDF through decoupled IPdfEngine
  useEffect(() => {
    if (!file.pdfBytes) return;
    let cancelled = false;
    setError(null);

    pdfEngine
      .loadDocument(file.id, file.pdfBytes, file.revision)
      .then((loaded) => {
        if (cancelled) return;
        setMeta(loaded);
        onPdfLoaded(file.id, loaded.pageCount);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'PDF 加载失败');
      });

    return () => {
      cancelled = true;
    };
  }, [file.id, file.pdfBytes, file.revision, onPdfLoaded]);

  // Measure viewport width for Fit-Width calculation
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 120) {
          setContainerWidth(entry.contentRect.width);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [isPageEditorOpen]);

  // Restore scrollTop or target page once metadata is ready after mount/wake
  useEffect(() => {
    if (!meta || isPageEditorOpen || restoredScrollRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    restoredScrollRef.current = true;

    requestAnimationFrame(() => {
      if (snapshot.scrollTop > 0) {
        el.scrollTop = snapshot.scrollTop;
      } else if (snapshot.page > 1) {
        const target = pageRefs.current[snapshot.page];
        target?.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
    });
  }, [isPageEditorOpen, meta, snapshot.page, snapshot.scrollTop]);

  // Handle jump requests from left sidebar PDF Thumbnails
  useEffect(() => {
    if (!jumpToPageRequest || !meta || isPageEditorOpen) return;
    const targetPage = Math.max(1, Math.min(meta.pageCount, jumpToPageRequest.page));
    const el = pageRefs.current[targetPage];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setCurrentPage(targetPage);
      setPageInput(String(targetPage));
      onUpdateSnapshot(tabId, { page: targetPage });
    }
  }, [isPageEditorOpen, jumpToPageRequest, meta, onUpdateSnapshot, tabId]);

  // Handle synchronized scrolling from sibling pane
  useEffect(() => {
    if (!externalScrollRatio || isPageEditorOpen) return;
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 0) return;
    suppressSyncRef.current = true;
    el.scrollTop = externalScrollRatio.ratio * maxScroll;
    requestAnimationFrame(() => {
      suppressSyncRef.current = false;
    });
  }, [externalScrollRatio, isPageEditorOpen]);

  // Compute base fit scale so 100% zoom fits pane cleanly with breathing room
  const baseFitScale = useMemo(() => {
    if (!meta || meta.pages.length === 0) return 1;
    const firstWidth = meta.pages[0].width || 595;
    const targetWidth = Math.max(280, Math.min(containerWidth - 56, 860));
    return targetWidth / firstWidth;
  }, [containerWidth, meta]);

  const effectiveScale = baseFitScale * zoom;

  const updateZoom = useCallback(
    (nextZoom: number) => {
      const clamped = Math.round(Math.max(0.5, Math.min(2.5, nextZoom)) * 100) / 100;
      setZoom(clamped);
      onUpdateSnapshot(tabId, { zoom: clamped });
    },
    [onUpdateSnapshot, tabId]
  );

  const jumpToPage = useCallback(
    (target: number) => {
      if (!meta) return;
      const clamped = Math.max(1, Math.min(meta.pageCount, target));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      onUpdateSnapshot(tabId, { page: clamped });
      const node = pageRefs.current[clamped];
      node?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [meta, onUpdateSnapshot, tabId]
  );

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
      const ratio = Math.min(1, Math.max(0, el.scrollTop / maxScroll));

      // Determine page nearest to top-third of viewport
      if (meta) {
        const viewportMid = el.scrollTop + el.clientHeight * 0.32;
        let closestPage = currentPage;
        let minDist = Infinity;
        for (let p = 1; p <= meta.pageCount; p += 1) {
          const node = pageRefs.current[p];
          if (!node) continue;
          const center = node.offsetTop + node.offsetHeight * 0.5;
          const dist = Math.abs(center - viewportMid);
          if (dist < minDist) {
            minDist = dist;
            closestPage = p;
          }
        }
        if (closestPage !== currentPage) {
          setCurrentPage(closestPage);
          setPageInput(String(closestPage));
          onUpdateSnapshot(tabId, {
            page: closestPage,
            scrollTop: el.scrollTop,
            scrollRatio: ratio,
          });
        } else {
          onUpdateSnapshot(tabId, {
            scrollTop: el.scrollTop,
            scrollRatio: ratio,
          });
        }
      }

      if (!suppressSyncRef.current) {
        onEmitSyncScroll(tabId, ratio);
      }
    },
    [currentPage, meta, onEmitSyncScroll, onUpdateSnapshot, tabId]
  );

  if (isPageEditorOpen) {
    return (
      <PdfPageEditor
        file={file}
        onExitEditor={() => onUpdateSnapshot(tabId, { isPageEditorOpen: false })}
        onApplyEditedPdf={onApplyEditedPdf}
        onOpenExtractedPdf={onOpenExtractedPdf}
        onNotify={onNotify}
      />
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#EFECE5] dark:bg-[#111317]">
      {/* Compact PDF Reader Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 h-9 border-b border-[#E5E3DC] dark:border-[#242731] bg-[#FAF9F6] dark:bg-[#181A20] shrink-0">
        {/* Page navigation */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => jumpToPage(currentPage - 1)}
            disabled={currentPage <= 1}
            aria-label="上一页"
            className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] disabled:opacity-35"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseInt(pageInput, 10);
              if (!Number.isNaN(parsed)) jumpToPage(parsed);
            }}
            className="inline-flex items-center gap-1 text-xs font-mono tabular-nums"
          >
            <input
              type="text"
              aria-label="跳转页码"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={() => {
                const parsed = parseInt(pageInput, 10);
                if (!Number.isNaN(parsed) && meta && parsed >= 1 && parsed <= meta.pageCount) {
                  jumpToPage(parsed);
                } else {
                  setPageInput(String(currentPage));
                }
              }}
              className="w-10 text-center py-0.5 rounded border border-[#DDDAD0] dark:border-[#2D313E] bg-white dark:bg-[#13151A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#3B5BDB]"
            />
            <span className="text-[#7A776F] dark:text-[#848B9B]">
              / {meta?.pageCount ?? file.pdfPageCount ?? '—'}
            </span>
          </form>

          <button
            type="button"
            onClick={() => jumpToPage(currentPage + 1)}
            disabled={!meta || currentPage >= meta.pageCount}
            aria-label="下一页"
            className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] disabled:opacity-35"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => updateZoom(zoom - 0.15)}
            aria-label="缩小"
            className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#242834]"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="w-12 text-center text-xs font-mono tabular-nums text-[#4F4D46] dark:text-[#B4BAC8]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => updateZoom(zoom + 0.15)}
            aria-label="放大"
            className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#242834]"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => updateZoom(1)}
            aria-label="适合宽度"
            title="适合窗格宽度 (100%)"
            className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#242834]"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Page Editor & Save Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onUpdateSnapshot(tabId, { isPageEditorOpen: true })}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded text-[#3B3934] dark:text-[#DCE0EA] bg-white dark:bg-[#222530] border border-[#DDDAD0] dark:border-[#2F3342] hover:border-[#3B5BDB] dark:hover:border-[#6C8CFF] transition-colors whitespace-nowrap"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>页面编辑</span>
          </button>
          <button
            type="button"
            onClick={() => onSavePdf(file.id)}
            aria-label="保存或导出 PDF"
            title="保存 / 导出 PDF"
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Virtualized PDF Page Viewport */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-auto px-4 py-6"
        data-testid="pdf-viewport"
        data-current-page={currentPage}
      >
        {error ? (
          <div className="max-w-md mx-auto mt-12 p-5 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-[#181A20] text-sm text-rose-700 dark:text-rose-400">
            无法解析 PDF 文档：{error}
          </div>
        ) : !meta ? (
          <div className="flex items-center justify-center h-64 text-xs font-mono text-[#7A776F] dark:text-[#8E95A5]">
            正在加载 PDF 页面元数据...
          </div>
        ) : (
          <div className="flex flex-col items-center gap-5 pb-12">
            {meta.pages.map((pageDim, idx) => {
              const pageNumber = idx + 1;
              const isInBuffer = Math.abs(pageNumber - currentPage) <= VIRTUAL_BUFFER;
              return (
                <VirtualizedPdfPage
                  key={`${file.id}-r${file.revision}-p${pageNumber}`}
                  refCallback={(el) => {
                    pageRefs.current[pageNumber] = el;
                  }}
                  docKey={file.id}
                  revision={file.revision}
                  pageNumber={pageNumber}
                  dimensions={pageDim}
                  scale={effectiveScale}
                  shouldRender={isInBuffer}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

interface VirtualizedPdfPageProps {
  docKey: string;
  revision: number;
  pageNumber: number;
  dimensions: PdfPageDimensions;
  scale: number;
  shouldRender: boolean;
  refCallback: (el: HTMLDivElement | null) => void;
}

const VirtualizedPdfPage: React.FC<VirtualizedPdfPageProps> = React.memo(
  ({ docKey, revision, pageNumber, dimensions, scale, shouldRender, refCallback }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [textSpans, setTextSpans] = useState<PdfTextSpan[]>([]);

    const cssWidth = Math.max(100, Math.floor(dimensions.width * scale));
    const cssHeight = Math.max(120, Math.floor(dimensions.height * scale));

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!shouldRender) {
        // Immediately release Canvas backing RAM when page leaves +/-2 viewport buffer
        pdfEngine.clearCanvasMemory(canvas);
        setTextSpans([]);
        return;
      }

      if (!canvas) return;
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const renderHandle = pdfEngine.renderPageToCanvas(docKey, pageNumber, canvas, scale, dpr);

      let textCancelled = false;
      pdfEngine
        .getPageTextSpans(docKey, pageNumber, scale)
        .then((spans) => {
          if (!textCancelled) setTextSpans(spans);
        })
        .catch(() => {
          // Ignore text extraction cancellation
        });

      renderHandle.promise.catch(() => {
        // Ignore cancellation
      });

      return () => {
        textCancelled = true;
        renderHandle.cancel();
        pdfEngine.clearCanvasMemory(canvas);
      };
    }, [docKey, revision, pageNumber, scale, shouldRender]);

    return (
      <div
        ref={refCallback}
        data-pdf-page={pageNumber}
        data-rendered={shouldRender ? 'true' : 'false'}
        className="relative bg-white shadow-sm border border-[#DDDAD0] dark:border-[#2A2D38] shrink-0 overflow-hidden"
        style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
      >
        <canvas
          ref={canvasRef}
          className="block"
          aria-label={`PDF 第 ${pageNumber} 页`}
        />

        {shouldRender && textSpans.length > 0 && (
          <div className="pdf-text-layer" aria-hidden="false">
            {textSpans.map((span, i) => (
              <span
                key={i}
                style={{
                  left: `${span.left}px`,
                  top: `${span.top}px`,
                  fontSize: `${span.fontSize}px`,
                  fontFamily: span.fontFamily,
                  transform: `rotate(${span.angleRad}rad) scaleX(${span.scaleX})`,
                }}
              >
                {span.str}
              </span>
            ))}
          </div>
        )}

        {!shouldRender && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#FAF9F6] dark:bg-[#191C22] text-xs font-mono text-[#9A968D]">
            第 {pageNumber} 页 · 已卸载 Canvas 内存
          </div>
        )}
      </div>
    );
  }
);
