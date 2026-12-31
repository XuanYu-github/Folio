import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpenText,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Columns2,
  Contrast,
  Download,
  Eraser,
  FileOutput,
  FileText,
  GripHorizontal,
  GripVertical,
  Hand,
  Highlighter,
  LayoutGrid,
  Maximize2,
  MessageSquarePlus,
  MessageSquareText,
  Minus,
  MousePointer2,
  MoveHorizontal,
  PenLine,
  Plus,
  Redo2,
  RotateCw,
  ScrollText,
  Search,
  Send,
  SlidersHorizontal,
  Square,
  StickyNote,
  Trash2,
  Underline,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AnnotationDockPosition,
  PdfAnnotation,
  PdfAnnotationTool,
  PdfPaperTone,
  PdfReadingMode,
  PdfRevisionCheckpoint,
  PdfSignatureAnnotation,
  TabViewSnapshot,
  WorkspaceFile,
} from '../types';
import {
  pdfEngine,
  type PdfDocumentMeta,
  type PdfPageDimensions,
  type PdfTextSpan,
} from '../services/pdfEngine';
import {
  ANNOTATION_COLORS,
  STROKE_WIDTH_PRESETS,
  detectPaperSizeLabel,
  exportAnnotationsToMarkdown,
  formatFileSize,
  normalizeClientRects,
} from '../utils/pdfAnnotations';
import {
  addReplyToAnnotation,
  filterAnnotationsByReviewStatus,
  getPaperToneFilterCss,
  groupTextSpansIntoReflowBlocks,
  toggleAnnotationResolved,
  type AnnotationReviewFilter,
  type PdfReflowBlock,
} from '../utils/pdfCraftUtils';
import { createRuntimeId } from '../utils/paneTree';
import { PdfPageEditor } from './PdfPageEditor';
import { PdfAnnotationLayer } from './PdfAnnotationLayer';
import { PdfToolsModal } from './PdfToolsModal';

interface PdfReaderProps {
  file: WorkspaceFile;
  tabId: string;
  snapshot: TabViewSnapshot;
  externalScrollRatio?: { ratio: number; seq: number } | null;
  jumpToPageRequest?: { page: number; seq: number } | null;
  onUpdateSnapshot: (tabId: string, patch: Partial<TabViewSnapshot>) => void;
  onEmitSyncScroll: (sourceTabId: string, ratio: number) => void;
  onPdfLoaded: (fileId: string, pageCount: number) => void;
  onApplyEditedPdf: (
    fileId: string,
    nextBytes: Uint8Array,
    pageCount: number,
    checkpointLabel?: string
  ) => void;
  onRestorePdfCheckpoint?: (fileId: string, checkpoint: PdfRevisionCheckpoint) => void;
  onOpenExtractedPdf: (name: string, bytes: Uint8Array) => void;
  onUpdateAnnotations: (fileId: string, annotations: PdfAnnotation[]) => void;
  onExportAnnotationsNote: (title: string, markdown: string) => void;
  onSavePdf: (fileId: string) => void;
  onNotify: (message: string) => void;
}

const VIRTUAL_BUFFER = 2; // Strictly render current page +/- 2 pages
const DOCK_POS_STORAGE_KEY = 'folio-pdf-dock-pos';

function loadInitialDockPosition(): AnnotationDockPosition {
  try {
    const raw = localStorage.getItem(DOCK_POS_STORAGE_KEY);
    if (raw === 'top' || raw === 'bottom' || raw === 'left' || raw === 'right') {
      return raw;
    }
  } catch {
    // Ignore storage read errors
  }
  return 'top';
}

interface TextSelectionBubble {
  pageNumber: number;
  left: number;
  top: number;
  quotedText: string;
  rects: Array<{ x: number; y: number; width: number; height: number }>;
}

interface SearchHit {
  pageNumber: number;
  matchCount: number;
  snippet: string;
}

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
  onRestorePdfCheckpoint,
  onOpenExtractedPdf,
  onUpdateAnnotations,
  onExportAnnotationsNote,
  onSavePdf,
  onNotify,
}) => {
  const [meta, setMeta] = useState<PdfDocumentMeta | null>(null);
  const [loadedVersionKey, setLoadedVersionKey] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState<number>(snapshot.page || 1);
  const [zoom, setZoom] = useState<number>(snapshot.zoom || 1);
  const [containerWidth, setContainerWidth] = useState<number>(680);
  const [containerHeight, setContainerHeight] = useState<number>(720);

  // Floating 4-Edge Dockable Annotation Bar state
  const [showAnnotationDock, setShowAnnotationDock] = useState<boolean>(true);
  const [dockPosition, setDockPosition] = useState<AnnotationDockPosition>(loadInitialDockPosition);
  const [draggingDockTarget, setDraggingDockTarget] = useState<AnnotationDockPosition | null>(null);
  const [dockMenuOpen, setDockMenuOpen] = useState<boolean>(false);
  const [tool, setTool] = useState<PdfAnnotationTool>('select');
  const [activeColor, setActiveColor] = useState<string>(ANNOTATION_COLORS[0].hex);
  const [strokeWidth, setStrokeWidth] = useState<number>(STROKE_WIDTH_PRESETS[1].value);
  const [opacity, setOpacity] = useState<number>(1);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [showAnnotationsList, setShowAnnotationsList] = useState<boolean>(false);
  const [reviewFilter, setReviewFilter] = useState<AnnotationReviewFilter>('all');
  const [replyTargetId, setReplyTargetId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState<string>('');
  const [selectionBubble, setSelectionBubble] = useState<TextSelectionBubble | null>(null);

  // PdfCraft Tools Studio modal state
  const [toolsModalOpen, setToolsModalOpen] = useState<boolean>(false);

  // Undo / Redo stacks for PDF annotations
  const [undoStack, setUndoStack] = useState<PdfAnnotation[][]>([]);
  const [redoStack, setRedoStack] = useState<PdfAnnotation[][]>([]);

  // Floating Bottom Control Dock & PdfCraft Reading Mode / Paper Tone state
  const [bottomDockExpanded, setBottomDockExpanded] = useState<boolean>(true);
  const [readingMode, setReadingMode] = useState<PdfReadingMode>(
    snapshot.pdfReadingMode ?? 'continuous'
  );
  const [layoutMenuOpen, setLayoutMenuOpen] = useState<boolean>(false);
  const [paperTone, setPaperTone] = useState<PdfPaperTone>(
    snapshot.pdfPaperTone ?? 'original'
  );
  const [reflowFontSize, setReflowFontSize] = useState<number>(16);
  const [reflowBlocks, setReflowBlocks] = useState<PdfReflowBlock[]>([]);
  const [reflowLoading, setReflowLoading] = useState<boolean>(false);
  const [viewRotation, setViewRotation] = useState<number>(0);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);

  const twoPageSpread = readingMode === 'two-page';

  // In-PDF Full-Text Search state
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [activeHitIdx, setActiveHitIdx] = useState<number>(0);

  // Hand-pan drag state
  const panStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  }>({ active: false, startX: 0, startY: 0, scrollLeft: 0, scrollTop: 0 });
  const [isPanning, setIsPanning] = useState<boolean>(false);

  const annotations = file.annotations ?? [];

  const stageRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const suppressSyncRef = useRef(false);
  const restoredScrollRef = useRef(false);
  const lastHandledJumpSeqRef = useRef<number>(0);
  const lastHandledSyncSeqRef = useRef<number>(0);

  const updateDockPosition = useCallback((nextPos: AnnotationDockPosition) => {
    setDockPosition(nextPos);
    setDockMenuOpen(false);
    try {
      localStorage.setItem(DOCK_POS_STORAGE_KEY, nextPos);
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const handleDockGripPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    let latestTarget: AnnotationDockPosition = dockPosition;

    const computeNearestEdge = (clientX: number, clientY: number): AnnotationDockPosition => {
      const stage = stageRef.current;
      if (!stage) return dockPosition;
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return dockPosition;
      const dTop = Math.max(0, clientY - rect.top) / rect.height;
      const dBottom = Math.max(0, rect.bottom - clientY) / rect.height;
      const dLeft = Math.max(0, clientX - rect.left) / rect.width;
      const dRight = Math.max(0, rect.right - clientX) / rect.width;
      const min = Math.min(dTop, dBottom, dLeft, dRight);
      if (min === dLeft) return 'left';
      if (min === dRight) return 'right';
      if (min === dBottom) return 'bottom';
      return 'top';
    };

    const onMove = (moveEvent: PointerEvent) => {
      const dist = Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY);
      if (!moved && dist > 6) {
        moved = true;
        setDockMenuOpen(false);
      }
      if (moved) {
        latestTarget = computeNearestEdge(moveEvent.clientX, moveEvent.clientY);
        setDraggingDockTarget(latestTarget);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) {
        setDraggingDockTarget(null);
        updateDockPosition(latestTarget);
      } else {
        setDockMenuOpen((v) => !v);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const isPageEditorOpen = Boolean(snapshot.isPageEditorOpen);

  // Sync local state when switching tabId or file (do not reset on in-place revision edits)
  useEffect(() => {
    setCurrentPage(snapshot.page || 1);
    setZoom(snapshot.zoom || 1);
    setReadingMode(snapshot.pdfReadingMode ?? 'continuous');
    setPaperTone(snapshot.pdfPaperTone ?? 'original');
    setUndoStack([]);
    setRedoStack([]);
    restoredScrollRef.current = false;
  }, [tabId, file.id]);

  const expectedVersionKey = `${file.id}::${file.revision}`;
  const isDocReady = loadedVersionKey === expectedVersionKey && meta !== null;

  // Extract reading-order Reflow blocks whenever in PdfCraft Reflow mode
  useEffect(() => {
    if (readingMode !== 'reflow' || !isDocReady) return;
    let cancelled = false;
    setReflowLoading(true);
    pdfEngine
      .getPageTextSpans(file.id, currentPage, 1, viewRotation)
      .then((spans) => {
        if (cancelled) return;
        setReflowBlocks(groupTextSpansIntoReflowBlocks(spans));
      })
      .catch(() => {
        if (!cancelled) setReflowBlocks([]);
      })
      .finally(() => {
        if (!cancelled) setReflowLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentPage, file.id, isDocReady, loadedVersionKey, readingMode, viewRotation]);

  // Cancel TTS if unmounted
  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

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
        setLoadedVersionKey(`${file.id}::${file.revision}`);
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

  // Measure viewport dimensions for Fit-Width / Fit-Page calculation
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 120) {
          setContainerWidth(entry.contentRect.width);
        }
        if (entry.contentRect.height > 120) {
          setContainerHeight(entry.contentRect.height);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [isPageEditorOpen, showAnnotationsList]);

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

  // Handle jump requests from left sidebar PDF Outline / Thumbnails (once per seq)
  useEffect(() => {
    if (!jumpToPageRequest || !meta || isPageEditorOpen) return;
    if (jumpToPageRequest.seq === lastHandledJumpSeqRef.current) return;
    lastHandledJumpSeqRef.current = jumpToPageRequest.seq;

    const targetPage = Math.max(1, Math.min(meta.pageCount, jumpToPageRequest.page));
    const el = pageRefs.current[targetPage];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setCurrentPage(targetPage);
      onUpdateSnapshot(tabId, { page: targetPage });
    }
  }, [
    isPageEditorOpen,
    jumpToPageRequest?.page,
    jumpToPageRequest?.seq,
    meta,
    onUpdateSnapshot,
    tabId,
  ]);

  // Handle synchronized scrolling from sibling pane (once per seq)
  useEffect(() => {
    if (!externalScrollRatio || isPageEditorOpen) return;
    if (externalScrollRatio.seq === lastHandledSyncSeqRef.current) return;
    lastHandledSyncSeqRef.current = externalScrollRatio.seq;

    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 0) return;
    suppressSyncRef.current = true;
    el.scrollTop = externalScrollRatio.ratio * maxScroll;
    requestAnimationFrame(() => {
      suppressSyncRef.current = false;
    });
  }, [externalScrollRatio?.ratio, externalScrollRatio?.seq, isPageEditorOpen]);

  // Run full-text search through decoupled IPdfEngine when query changes
  useEffect(() => {
    if (!searchOpen || !meta) return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchHits([]);
      setActiveHitIdx(0);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      pdfEngine
        .searchDocumentText(file.id, q)
        .then((hits) => {
          if (cancelled) return;
          setSearchHits(hits);
          setActiveHitIdx(0);
          if (hits.length > 0) {
            const target = pageRefs.current[hits[0].pageNumber];
            target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            setCurrentPage(hits[0].pageNumber);
            onUpdateSnapshot(tabId, { page: hits[0].pageNumber });
          }
        })
        .catch(() => {
          // Ignore search cancel
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [file.id, meta, onUpdateSnapshot, searchOpen, searchQuery, tabId]);

  const isQuarterTurn = viewRotation % 180 !== 0;

  // Compute base fit scale so 100% zoom fits pane cleanly (adapting to spread & rotation)
  const baseFitScale = useMemo(() => {
    if (!meta || meta.pages.length === 0) return 1;
    const first = meta.pages[0];
    const effectivePageW = isQuarterTurn ? first.height || 842 : first.width || 595;
    const availableW = twoPageSpread
      ? Math.max(240, (containerWidth - 72) / 2)
      : Math.max(280, Math.min(containerWidth - 56, 860));
    return availableW / effectivePageW;
  }, [containerWidth, isQuarterTurn, meta, twoPageSpread]);

  const effectiveScale = baseFitScale * zoom;

  const updateZoom = useCallback(
    (nextZoom: number) => {
      const clamped = Math.round(Math.max(0.45, Math.min(2.5, nextZoom)) * 100) / 100;
      setZoom(clamped);
      onUpdateSnapshot(tabId, { zoom: clamped });
    },
    [onUpdateSnapshot, tabId]
  );

  const handleFitPage = useCallback(() => {
    if (!meta || meta.pages.length === 0) return;
    const first = meta.pages[0];
    const effectivePageH = isQuarterTurn ? first.width || 595 : first.height || 842;
    const targetHeight = Math.max(260, containerHeight - 130);
    const idealScale = targetHeight / effectivePageH;
    const nextZoom = baseFitScale > 0 ? idealScale / baseFitScale : 1;
    updateZoom(nextZoom);
  }, [baseFitScale, containerHeight, isQuarterTurn, meta, updateZoom]);

  const jumpToPage = useCallback(
    (target: number) => {
      if (!meta) return;
      const clamped = Math.max(1, Math.min(meta.pageCount, target));
      setCurrentPage(clamped);
      onUpdateSnapshot(tabId, { page: clamped });
      const node = pageRefs.current[clamped];
      node?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [meta, onUpdateSnapshot, tabId]
  );

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      setSelectionBubble(null);
      const el = e.currentTarget;
      const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
      const ratio = Math.min(1, Math.max(0, el.scrollTop / maxScroll));

      if (meta) {
        const viewportMid = el.scrollTop + el.clientHeight * 0.35;
        let closestPage = currentPage;
        let minDist = Infinity;
        for (let p = 1; p <= meta.pageCount; p += 1) {
          const node = pageRefs.current[p];
          if (!node) continue;
          const dist = Math.abs(node.offsetTop - viewportMid);
          if (dist < minDist) {
            minDist = dist;
            closestPage = p;
          }
        }
        if (closestPage !== currentPage) {
          setCurrentPage(closestPage);
          onUpdateSnapshot(tabId, { page: closestPage, scrollTop: el.scrollTop });
        } else {
          onUpdateSnapshot(tabId, { scrollTop: el.scrollTop });
        }
      }

      if (!suppressSyncRef.current) {
        onEmitSyncScroll(tabId, ratio);
      }
    },
    [currentPage, meta, onEmitSyncScroll, onUpdateSnapshot, tabId]
  );

  // Annotation mutations with full Undo / Redo stack
  const commitAnnotations = useCallback(
    (next: PdfAnnotation[], pushHistory = true) => {
      if (pushHistory) {
        setUndoStack((prev) => [...prev.slice(-39), annotations]);
        setRedoStack([]);
      }
      onUpdateAnnotations(file.id, next);
    },
    [annotations, file.id, onUpdateAnnotations]
  );

  const handleAddAnnotation = useCallback(
    (ann: PdfAnnotation) => {
      commitAnnotations([...annotations, ann], true);
    },
    [annotations, commitAnnotations]
  );

  const handleUpdateAnnotation = useCallback(
    (id: string, patch: Partial<PdfAnnotation>) => {
      onUpdateAnnotations(
        file.id,
        annotations.map((item) =>
          item.id === id ? ({ ...item, ...patch } as PdfAnnotation) : item
        )
      );
    },
    [annotations, file.id, onUpdateAnnotations]
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      commitAnnotations(
        annotations.filter((item) => item.id !== id),
        true
      );
    },
    [annotations, commitAnnotations]
  );

  const handleAddCommentReply = useCallback(
    (id: string, text: string) => {
      const next = addReplyToAnnotation(annotations, id, text, '我');
      if (next !== annotations) {
        commitAnnotations(next, true);
      }
    },
    [annotations, commitAnnotations]
  );

  const handleToggleCommentResolved = useCallback(
    (id: string) => {
      commitAnnotations(toggleAnnotationResolved(annotations, id), true);
    },
    [annotations, commitAnnotations]
  );

  const handleSelectReadingMode = useCallback(
    (nextMode: PdfReadingMode) => {
      setReadingMode(nextMode);
      setLayoutMenuOpen(false);
      onUpdateSnapshot(tabId, { pdfReadingMode: nextMode });
    },
    [onUpdateSnapshot, tabId]
  );

  const handleCyclePaperTone = useCallback(() => {
    const order: PdfPaperTone[] = ['original', 'sepia', 'dark'];
    const nextTone = order[(order.indexOf(paperTone) + 1) % order.length];
    setPaperTone(nextTone);
    onUpdateSnapshot(tabId, { pdfPaperTone: nextTone });
  }, [onUpdateSnapshot, paperTone, tabId]);

  const handlePlaceSignature = useCallback(
    (sig: PdfSignatureAnnotation) => {
      handleAddAnnotation(sig);
    },
    [handleAddAnnotation]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prevSnapshot = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, annotations]);
    onUpdateAnnotations(file.id, prevSnapshot);
    onNotify('已撤销上一步批注操作');
  }, [annotations, file.id, onNotify, onUpdateAnnotations, undoStack]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const nextSnapshot = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, annotations]);
    onUpdateAnnotations(file.id, nextSnapshot);
    onNotify('已重做批注操作');
  }, [annotations, file.id, onNotify, onUpdateAnnotations, redoStack]);

  const handleToggleReadAloud = useCallback(async () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      onNotify('当前浏览器环境不支持语音朗读');
      return;
    }
    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }
    try {
      const spans = await pdfEngine.getPageTextSpans(file.id, currentPage, 1, viewRotation);
      const text = spans
        .map((s) => s.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text) {
        onNotify(`第 ${currentPage} 页未检测到可朗读文本`);
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text.slice(0, 2200));
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);
      setIsSpeaking(true);
      window.speechSynthesis.speak(utterance);
      onNotify(`正在朗读第 ${currentPage} 页内容`);
    } catch {
      setIsSpeaking(false);
    }
  }, [currentPage, file.id, isSpeaking, onNotify, viewRotation]);

  // Text selection -> Floating Quick Highlight / Underline / Comment Bubble
  const handleViewportMouseUp = useCallback(() => {
    if (tool !== 'select') {
      setSelectionBubble(null);
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim() || sel.rangeCount === 0) {
      setSelectionBubble(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const commonEl =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as HTMLElement)
        : range.commonAncestorContainer.parentElement;
    const pageEl = commonEl?.closest('[data-pdf-page]') as HTMLElement | null;
    const viewportEl = scrollRef.current;
    if (!pageEl || !viewportEl) {
      setSelectionBubble(null);
      return;
    }

    const pageNum = Number(pageEl.getAttribute('data-pdf-page'));
    if (!Number.isFinite(pageNum) || pageNum < 1) return;

    const pageRect = pageEl.getBoundingClientRect();
    const rawRects = Array.from(range.getClientRects()).map((r) => ({
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
    }));
    const normalized = normalizeClientRects(pageRect, rawRects);
    if (normalized.length === 0) {
      setSelectionBubble(null);
      return;
    }

    const rangeBox = range.getBoundingClientRect();
    const vpBox = viewportEl.getBoundingClientRect();
    const left = Math.max(
      12,
      Math.min(
        viewportEl.clientWidth - 200,
        rangeBox.left - vpBox.left + rangeBox.width / 2 - 92
      )
    );
    const top = Math.max(56, rangeBox.top - vpBox.top + viewportEl.scrollTop - 42);

    setSelectionBubble({
      pageNumber: pageNum,
      left,
      top,
      quotedText: sel.toString().trim().slice(0, 320),
      rects: normalized,
    });
  }, [tool]);

  const applySelectionAction = (mode: 'highlight' | 'underline' | 'comment') => {
    if (!selectionBubble) return;
    const id = createRuntimeId('ann-sel');
    const chosenColor = activeColor === '#1C1B18' ? '#E5A00D' : activeColor;
    handleAddAnnotation({
      id,
      kind: mode === 'underline' ? 'underline' : 'highlight',
      pageNumber: selectionBubble.pageNumber,
      rects: selectionBubble.rects,
      color: chosenColor,
      opacity: mode === 'underline' ? 0.92 : 0.36,
      quotedText: selectionBubble.quotedText,
      comment: mode === 'comment' ? '' : undefined,
      createdAt: Date.now(),
    });
    if (mode === 'comment') {
      setActiveNoteId(id);
    }
    window.getSelection()?.removeAllRanges();
    setSelectionBubble(null);
  };

  // Hand-pan drag handlers on viewport
  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool !== 'hand' || e.button !== 0) return;
    const el = scrollRef.current;
    if (!el) return;
    e.preventDefault();
    panStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    };
    setIsPanning(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panStateRef.current.active) return;
    const el = scrollRef.current;
    if (!el) return;
    const dx = e.clientX - panStateRef.current.startX;
    const dy = e.clientY - panStateRef.current.startY;
    el.scrollLeft = panStateRef.current.scrollLeft - dx;
    el.scrollTop = panStateRef.current.scrollTop - dy;
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panStateRef.current.active) return;
    panStateRef.current.active = false;
    setIsPanning(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleExportDigestMarkdown = () => {
    if (annotations.length === 0) {
      onNotify('当前 PDF 暂无批注可导出');
      return;
    }
    const md = exportAnnotationsToMarkdown(file.name, annotations);
    const baseName = file.name.replace(/\.pdf$/i, '');
    onExportAnnotationsNote(`${baseName}_批注摘录.md`, md);
  };

  const handleSelectTool = (nextTool: PdfAnnotationTool) => {
    setTool(nextTool);
    setSelectionBubble(null);
    // Friendly default: when switching from ink black to highlighter, auto-pick warm amber
    if (nextTool === 'highlight' && activeColor === '#1C1B18') {
      setActiveColor('#E5A00D');
    }
  };

  // Page Editor View (Thumbnail grid manipulation)
  if (isPageEditorOpen && file.pdfBytes) {
    return (
      <PdfPageEditor
        file={file}
        onExitEditor={() => onUpdateSnapshot(tabId, { isPageEditorOpen: false })}
        onApplyEditedPdf={(fileId, nextBytes, pageCount) => {
          onApplyEditedPdf(fileId, nextBytes, pageCount);
          onUpdateSnapshot(tabId, { isPageEditorOpen: false, page: 1, scrollTop: 0 });
        }}
        onOpenExtractedPdf={onOpenExtractedPdf}
        onNotify={onNotify}
      />
    );
  }

  const totalPages = meta?.pageCount ?? file.pdfPageCount ?? 1;
  const fileSizeLabel = formatFileSize(file.pdfBytes?.byteLength ?? 0);
  const paperSizeLabel =
    meta && meta.pages[0]
      ? detectPaperSizeLabel(meta.pages[0].width, meta.pages[0].height)
      : 'A4';
  const readPercent =
    totalPages <= 1
      ? 100
      : Math.round(((Math.min(currentPage, totalPages) - 1) / (totalPages - 1)) * 100);

  const navigateSearchHit = (delta: number) => {
    if (searchHits.length === 0) return;
    const nextIdx = (activeHitIdx + delta + searchHits.length) % searchHits.length;
    setActiveHitIdx(nextIdx);
    jumpToPage(searchHits[nextIdx].pageNumber);
  };

  return (
    <div className="flex flex-col h-full w-full min-h-0 bg-[#E6E3DA] dark:bg-[#101216] relative">
      {/* Compact Minimalist PDF Header Bar (Search + Annotate Toggle + Digest + Page Editor + Export) */}
      <div className="h-9 px-3 flex items-center justify-between gap-2 border-b border-[#DEDAD0] dark:border-[#242731] bg-[#F7F5EE] dark:bg-[#181A20] shrink-0">
        {/* Left: Search input when active, else calm subtle status */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {searchOpen ? (
            <div className="flex items-center gap-1.5 max-w-xs w-full bg-white dark:bg-[#12141A] border border-[#D8D4C9] dark:border-[#2E3240] rounded-lg px-2 py-0.5">
              <Search className="w-3.5 h-3.5 text-[#7A776F] shrink-0" />
              <input
                autoFocus
                type="text"
                aria-label="在 PDF 中搜索文本"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') navigateSearchHit(1);
                  if (e.key === 'Escape') {
                    setSearchOpen(false);
                    setSearchQuery('');
                    setSearchHits([]);
                  }
                }}
                placeholder="检索 PDF 全文..."
                className="flex-1 min-w-0 bg-transparent text-xs text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none"
              />
              {searchQuery.trim() && (
                <span className="text-[11px] font-mono tabular-nums text-[#7A776F] dark:text-[#8E95A5] shrink-0">
                  {searchHits.length > 0 ? `${activeHitIdx + 1}/${searchHits.length} 页` : '0 匹配'}
                </span>
              )}
              {searchHits.length > 1 && (
                <div className="flex items-center shrink-0">
                  <button
                    type="button"
                    onClick={() => navigateSearchHit(-1)}
                    aria-label="上一处匹配"
                    className="p-0.5 text-[#5C5952] dark:text-[#9CA3B4] hover:text-[#1C1B18]"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateSearchHit(1)}
                    aria-label="下一处匹配"
                    className="p-0.5 text-[#5C5952] dark:text-[#9CA3B4] hover:text-[#1C1B18]"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setSearchOpen(false);
                  setSearchQuery('');
                  setSearchHits([]);
                }}
                aria-label="关闭搜索"
                className="p-0.5 text-[#7A776F] hover:text-[#1C1B18] dark:hover:text-white shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : viewRotation !== 0 ? (
            <span className="text-xs text-[#7A776F] dark:text-[#8A91A2] truncate">
              视图旋转 {viewRotation}°
            </span>
          ) : null}
        </div>

        {/* Right: Clean icon actions echoing Screenshot 1 */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-pressed={searchOpen}
            aria-label="全文搜索"
            title="检索 PDF 全文"
            onClick={() => setSearchOpen((v) => !v)}
            className={`p-1.5 rounded-lg transition-colors ${
              searchOpen
                ? 'bg-[#EAE7DE] dark:bg-[#252936] text-[#1C1B18] dark:text-white'
                : 'text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECE9E0] dark:hover:bg-[#232631]'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            aria-pressed={showAnnotationDock}
            aria-label="切换 PDF 批注浮动工具栏"
            title={showAnnotationDock ? '收起批注工具栏' : '展开批注工具栏'}
            onClick={() => setShowAnnotationDock((v) => !v)}
            className={`p-1.5 rounded-lg border transition-colors ${
              showAnnotationDock
                ? 'bg-[#FAF9F5] dark:bg-[#232832] border-[#DCD7CA] dark:border-[#343A4A] text-[#2B6E5C] dark:text-[#6EE7B7] shadow-2xs'
                : 'border-transparent text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECE9E0] dark:hover:bg-[#232631]'
            }`}
          >
            <PenLine className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            aria-pressed={showAnnotationsList}
            onClick={() => setShowAnnotationsList((v) => !v)}
            title="查看全部批注并导出 Markdown 笔记"
            className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              showAnnotationsList
                ? 'bg-[#2B6E5C]/12 text-[#2B6E5C] dark:bg-[#6EE7B7]/16 dark:text-[#6EE7B7] font-medium'
                : 'text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECE9E0] dark:hover:bg-[#232631]'
            }`}
          >
            <MessageSquareText className="w-3.5 h-3.5" />
            <span className="font-mono tabular-nums">批注 ({annotations.length})</span>
          </button>

          <span className="mx-0.5 h-3.5 w-px bg-[#DFDBD1] dark:bg-[#2B2F3C]" aria-hidden="true" />

          <button
            type="button"
            disabled={!file.pdfBytes}
            onClick={() => setToolsModalOpen(true)}
            aria-label="打开 PDF 工具箱"
            title="PdfCraft 工具箱（属性、表单填写、手写签名、水印页码、隐私清理与版本快照）"
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-lg text-[#4E4B44] dark:text-[#C5CBD8] hover:bg-[#ECE9E0] dark:hover:bg-[#232631] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>工具</span>
          </button>

          <button
            type="button"
            disabled={!file.pdfBytes}
            onClick={() => onUpdateSnapshot(tabId, { isPageEditorOpen: true })}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-lg text-[#2B6E5C] dark:text-[#7CEAC0] hover:bg-[#2B6E5C]/10 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>页面编辑</span>
          </button>

          <button
            type="button"
            disabled={!file.pdfBytes}
            onClick={() => onSavePdf(file.id)}
            aria-label="保存或导出 PDF"
            title="导出/保存 PDF（自动写入全部批注与签名）"
            className="p-1.5 rounded-lg text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECE9E0] dark:hover:bg-[#232631] disabled:opacity-40 transition-colors shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Stage: PDF Canvas + 4-Edge Dockable Annotation Bar + Floating Bottom Reader Dock + Optional Annotations Drawer */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        <div ref={stageRef} className="flex-1 min-w-0 min-h-0 relative flex flex-col">
          {/* Magnetic Edge Snap Preview while dragging the annotation bar */}
          {draggingDockTarget && (
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute z-30 rounded-2xl border-2 border-dashed border-[#2B6E5C]/65 dark:border-[#6EE7B7]/65 bg-[#2B6E5C]/10 dark:bg-[#6EE7B7]/10 transition-all ${
                draggingDockTarget === 'top'
                  ? 'top-2.5 left-12 right-12 h-11'
                  : draggingDockTarget === 'bottom'
                    ? 'bottom-20 left-12 right-12 h-11'
                    : draggingDockTarget === 'left'
                      ? 'left-2.5 top-12 bottom-16 w-12'
                      : 'right-2.5 top-12 bottom-16 w-12'
              }`}
            />
          )}

          {/* 4-EDGE DOCKABLE FLOATING ANNOTATION BAR (hidden in Reflow reading mode) */}
          {showAnnotationDock && readingMode !== 'reflow' && (() => {
            const isVerticalDock = dockPosition === 'left' || dockPosition === 'right';
            const dockWrapperPosClass =
              dockPosition === 'top'
                ? 'top-3 left-1/2 -translate-x-1/2 max-w-[calc(100%-20px)] w-max'
                : dockPosition === 'bottom'
                  ? `${bottomDockExpanded ? 'bottom-22' : 'bottom-16'} left-1/2 -translate-x-1/2 max-w-[calc(100%-20px)] w-max`
                  : dockPosition === 'left'
                    ? 'left-2.5 top-1/2 -translate-y-1/2 max-h-[calc(100%-92px)]'
                    : 'right-2.5 top-1/2 -translate-y-1/2 max-h-[calc(100%-92px)]';

            const dividerClass = isVerticalDock
              ? 'my-0.5 w-5 h-px bg-[#E2DED4] dark:bg-[#2E3240] shrink-0'
              : 'mx-1 h-4 w-px bg-[#E2DED4] dark:bg-[#2E3240] shrink-0';

            const dockPopoverPosClass =
              dockPosition === 'top'
                ? 'top-full left-0 mt-1.5'
                : dockPosition === 'bottom'
                  ? 'bottom-full left-0 mb-1.5'
                  : dockPosition === 'left'
                    ? 'left-full top-0 ml-1.5'
                    : 'right-full top-0 mr-1.5';

            return (
              <div
                role="toolbar"
                aria-label="PDF 批注工具栏"
                aria-orientation={isVerticalDock ? 'vertical' : 'horizontal'}
                data-testid="pdf-floating-annotation-dock"
                data-dock-position={dockPosition}
                className={`absolute z-20 ${dockWrapperPosClass}`}
              >
                <div
                  className={`relative rounded-2xl border border-[#DDD9CE] dark:border-[#2E3240] bg-[#FAF9F4]/95 dark:bg-[#1B1E26]/95 backdrop-blur-sm shadow-[0_6px_22px_rgba(28,27,24,0.09)] ${
                    isVerticalDock
                      ? 'flex flex-col items-center gap-1 px-1.5 py-2 max-h-[calc(100vh-200px)] overflow-y-auto'
                      : 'flex flex-wrap items-center justify-center gap-x-0.5 gap-y-1 px-2 py-1'
                  }`}
                >
                  {/* Drag-to-dock Grip + Click for 4-Edge Quick Switch */}
                  <button
                    type="button"
                    onPointerDown={handleDockGripPointerDown}
                    aria-label="拖拽停靠批注栏位置或点击切换停靠边"
                    aria-expanded={dockMenuOpen}
                    title="拖拽到页面上/下/左/右边缘停靠，或点击快速切换"
                    className={`rounded-lg flex items-center justify-center text-[#8A867D] dark:text-[#7D8496] hover:text-[#1C1B18] dark:hover:text-white hover:bg-[#EFECE4] dark:hover:bg-[#272B38] cursor-grab active:cursor-grabbing transition-colors shrink-0 ${
                      isVerticalDock ? 'w-7 h-5' : 'w-5 h-7'
                    }`}
                  >
                    {isVerticalDock ? (
                      <GripHorizontal className="w-3.5 h-3.5" />
                    ) : (
                      <GripVertical className="w-3.5 h-3.5" />
                    )}
                  </button>

                  <span className={dividerClass} aria-hidden="true" />

                  {/* Tool Icons Group */}
                  <div
                    className={
                      isVerticalDock
                        ? 'grid grid-cols-2 gap-0.5 shrink-0'
                        : 'flex items-center gap-0.5 shrink-0'
                    }
                  >
                    <DockIconBtn
                      active={tool === 'select'}
                      label="选择文本"
                      onClick={() => handleSelectTool('select')}
                    >
                      <MousePointer2 className="w-3.5 h-3.5" />
                    </DockIconBtn>

                    <DockIconBtn
                      active={tool === 'pen'}
                      label="画笔"
                      onClick={() => handleSelectTool('pen')}
                    >
                      <PenLine className="w-3.5 h-3.5" />
                    </DockIconBtn>

                    <DockIconBtn
                      active={tool === 'highlight'}
                      label="高亮"
                      onClick={() => handleSelectTool('highlight')}
                    >
                      <Highlighter className="w-3.5 h-3.5" />
                    </DockIconBtn>

                    <DockIconBtn
                      active={tool === 'line'}
                      label="直线"
                      onClick={() => handleSelectTool('line')}
                    >
                      <svg
                        viewBox="0 0 16 16"
                        className="w-3.5 h-3.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                      >
                        <line x1="3" y1="13" x2="13" y2="3" />
                      </svg>
                    </DockIconBtn>

                    <DockIconBtn
                      active={tool === 'arrow'}
                      label="箭头"
                      onClick={() => handleSelectTool('arrow')}
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </DockIconBtn>

                    <DockIconBtn
                      active={tool === 'rect'}
                      label="矩形框"
                      onClick={() => handleSelectTool('rect')}
                    >
                      <Square className="w-3.5 h-3.5" />
                    </DockIconBtn>

                    <DockIconBtn
                      active={tool === 'filledRect'}
                      label="实心色块"
                      onClick={() => handleSelectTool('filledRect')}
                    >
                      <span className="w-3 h-2.5 rounded-[2.5px] bg-current block" />
                    </DockIconBtn>

                    <DockIconBtn
                      active={tool === 'ellipse'}
                      label="椭圆"
                      onClick={() => handleSelectTool('ellipse')}
                    >
                      <Circle className="w-3.5 h-3.5" />
                    </DockIconBtn>

                    <DockIconBtn
                      active={tool === 'text'}
                      label="文字标注"
                      onClick={() => handleSelectTool('text')}
                    >
                      <AlignLeft className="w-3.5 h-3.5" />
                    </DockIconBtn>

                    <DockIconBtn
                      active={tool === 'note'}
                      label="评论评注"
                      onClick={() => handleSelectTool('note')}
                    >
                      <StickyNote className="w-3.5 h-3.5" />
                    </DockIconBtn>

                    <DockIconBtn
                      active={tool === 'eraser'}
                      label="橡皮擦"
                      onClick={() => handleSelectTool('eraser')}
                    >
                      <Eraser className="w-3.5 h-3.5" />
                    </DockIconBtn>
                  </div>

                  <span className={dividerClass} aria-hidden="true" />

                  {/* Color Swatch Circles + Custom Color Picker */}
                  <div
                    className={
                      isVerticalDock
                        ? 'grid grid-cols-2 place-items-center gap-1.5 py-0.5 shrink-0'
                        : 'flex items-center gap-1 px-0.5 shrink-0'
                    }
                    role="group"
                    aria-label="批注颜色"
                  >
                    {ANNOTATION_COLORS.map((c) => {
                      const selected = activeColor.toLowerCase() === c.hex.toLowerCase();
                      return (
                        <button
                          key={c.hex}
                          type="button"
                          aria-label={`颜色：${c.name}`}
                          aria-pressed={selected}
                          title={c.name}
                          onClick={() => setActiveColor(c.hex)}
                          style={{ backgroundColor: c.hex }}
                          className={`w-3.5 h-3.5 rounded-full transition-transform shrink-0 ${
                            selected
                              ? 'ring-2 ring-offset-1 ring-[#2B6E5C] dark:ring-[#6EE7B7] dark:ring-offset-[#1B1E26] scale-105'
                              : 'hover:scale-110'
                          }`}
                        />
                      );
                    })}

                    <label
                      title="自定义颜色"
                      className="w-5 h-5 rounded-md flex items-center justify-center text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EFECE4] dark:hover:bg-[#272B38] cursor-pointer transition-colors shrink-0 relative"
                    >
                      <Plus className="w-3 h-3" />
                      <input
                        type="color"
                        aria-label="自定义批注颜色"
                        value={activeColor}
                        onChange={(e) => setActiveColor(e.target.value)}
                        className="sr-only"
                      />
                    </label>
                  </div>

                  <span className={dividerClass} aria-hidden="true" />

                  {/* 5 Ascending Stroke-Width Dots + Opacity Square + Undo/Redo */}
                  <div
                    className={
                      isVerticalDock
                        ? 'flex flex-col items-center gap-1 shrink-0'
                        : 'flex items-center gap-0.5 shrink-0'
                    }
                  >
                    <div
                      className={
                        isVerticalDock
                          ? 'grid grid-cols-2 place-items-center gap-0.5 shrink-0'
                          : 'flex items-center gap-0.5 shrink-0'
                      }
                      role="group"
                      aria-label="线条粗细"
                    >
                      {STROKE_WIDTH_PRESETS.map((sw) => {
                        const selected = strokeWidth === sw.value;
                        return (
                          <button
                            key={sw.value}
                            type="button"
                            aria-label={`粗细：${sw.label}`}
                            aria-pressed={selected}
                            title={`粗细：${sw.label}`}
                            onClick={() => setStrokeWidth(sw.value)}
                            className={`w-6 h-6 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
                              selected
                                ? 'bg-[#EAE6DC] dark:bg-[#2A2E3B]'
                                : 'hover:bg-[#F1EEE7] dark:hover:bg-[#232631]'
                            }`}
                          >
                            <span
                              className="rounded-full bg-[#1C1B18] dark:bg-[#ECEEF2] block"
                              style={{ width: `${sw.dotPx}px`, height: `${sw.dotPx}px` }}
                            />
                          </button>
                        );
                      })}

                      {!isVerticalDock && (
                        <span
                          className="mx-1 h-3.5 w-px bg-[#E2DED4] dark:bg-[#2E3240] shrink-0"
                          aria-hidden="true"
                        />
                      )}

                      <button
                        type="button"
                        aria-label={opacity >= 0.9 ? '切换半透明不透明度' : '切换实色不透明度'}
                        aria-pressed={opacity < 0.9}
                        title={
                          opacity >= 0.9
                            ? '当前：实色 (100%)，点击切换半透明'
                            : '当前：半透明 (45%)，点击切换实色'
                        }
                        onClick={() => setOpacity((v) => (v >= 0.9 ? 0.45 : 1))}
                        className="w-6 h-6 rounded-lg flex items-center justify-center hover:bg-[#F1EEE7] dark:hover:bg-[#232631] transition-colors shrink-0"
                      >
                        <span
                          className="w-3 h-3 rounded-[2.5px] block border border-black/20 dark:border-white/25 transition-opacity"
                          style={{ backgroundColor: activeColor, opacity }}
                        />
                      </button>
                    </div>

                    <span className={dividerClass} aria-hidden="true" />

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={handleUndo}
                        disabled={undoStack.length === 0}
                        aria-label="撤销"
                        title="撤销上一步批注"
                        className="w-6 h-6 rounded-lg flex items-center justify-center text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EFECE4] dark:hover:bg-[#272B38] disabled:opacity-30 transition-colors shrink-0"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={handleRedo}
                        disabled={redoStack.length === 0}
                        aria-label="重做"
                        title="重做批注"
                        className="w-6 h-6 rounded-lg flex items-center justify-center text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EFECE4] dark:hover:bg-[#272B38] disabled:opacity-30 transition-colors shrink-0"
                      >
                        <Redo2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* 4-Edge Quick Dock Switcher Popover (outside scrollable rail so never clipped) */}
                {dockMenuOpen && (
                  <div
                    role="group"
                    aria-label="切换批注栏停靠位置"
                    className={`absolute z-30 flex items-center gap-1 p-1 rounded-xl border border-[#DDD9CE] dark:border-[#2E3240] bg-[#FAF9F4] dark:bg-[#1B1E26] shadow-lg whitespace-nowrap ${dockPopoverPosClass}`}
                  >
                    {(
                      [
                        { pos: 'top', label: '上', aria: '停靠顶部' },
                        { pos: 'bottom', label: '下', aria: '停靠底部' },
                        { pos: 'left', label: '左', aria: '停靠左侧' },
                        { pos: 'right', label: '右', aria: '停靠右侧' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.pos}
                        type="button"
                        aria-label={opt.aria}
                        aria-pressed={dockPosition === opt.pos}
                        onClick={() => updateDockPosition(opt.pos)}
                        className={`px-2 py-1 text-xs rounded-lg transition-colors ${
                          dockPosition === opt.pos
                            ? 'bg-[#2B6E5C] text-white dark:bg-[#6EE7B7] dark:text-[#12141A] font-medium'
                            : 'text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EFECE4] dark:hover:bg-[#252834]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Virtualized PDF Scrollable Canvas */}
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            onMouseUp={handleViewportMouseUp}
            onPointerDown={handleViewportPointerDown}
            onPointerMove={handleViewportPointerMove}
            onPointerUp={handleViewportPointerUp}
            onClick={() => {
              if (activeNoteId) setActiveNoteId(null);
              if (dockMenuOpen) setDockMenuOpen(false);
              if (layoutMenuOpen) setLayoutMenuOpen(false);
            }}
            className={`flex-1 min-w-0 min-h-0 overflow-auto relative ${
              readingMode !== 'reflow' && showAnnotationDock && dockPosition === 'top' ? 'pt-22' : 'pt-6'
            } ${
              readingMode !== 'reflow' && showAnnotationDock && dockPosition === 'bottom' ? 'pb-38' : 'pb-24'
            } ${
              readingMode !== 'reflow' && showAnnotationDock && dockPosition === 'left'
                ? 'pl-20 pr-5'
                : readingMode !== 'reflow' && showAnnotationDock && dockPosition === 'right'
                  ? 'pl-5 pr-20'
                  : 'px-5'
            } ${
              tool === 'hand'
                ? isPanning
                  ? 'cursor-grabbing select-none'
                  : 'cursor-grab select-none'
                : ''
            }`}
            data-testid="pdf-viewport"
            data-current-page={currentPage}
            data-reading-mode={readingMode}
            data-paper-tone={paperTone}
          >
            {/* Floating Quick-Highlight Bubble when selecting text in Select mode */}
            {selectionBubble && (
              <div
                onMouseDown={(e) => e.preventDefault()}
                style={{ left: `${selectionBubble.left}px`, top: `${selectionBubble.top}px` }}
                className="absolute z-30 flex items-center gap-1 px-1.5 py-1 rounded-xl border border-[#DCD8CD] dark:border-[#2E3240] bg-[#FAF9F5] dark:bg-[#1A1D24] shadow-lg"
              >
                <button
                  type="button"
                  onClick={() => applySelectionAction('highlight')}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-lg text-[#1C1B18] dark:text-[#ECEEF2] hover:bg-[#EFECE4] dark:hover:bg-[#252834] whitespace-nowrap"
                >
                  <Highlighter className="w-3 h-3" />
                  <span>高亮</span>
                </button>
                <button
                  type="button"
                  onClick={() => applySelectionAction('underline')}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-lg text-[#1C1B18] dark:text-[#ECEEF2] hover:bg-[#EFECE4] dark:hover:bg-[#252834] whitespace-nowrap"
                >
                  <Underline className="w-3 h-3" />
                  <span>下划线</span>
                </button>
                <button
                  type="button"
                  onClick={() => applySelectionAction('comment')}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-lg text-[#2B6E5C] dark:text-[#6EE7B7] hover:bg-[#EFECE4] dark:hover:bg-[#252834] whitespace-nowrap"
                >
                  <MessageSquarePlus className="w-3 h-3" />
                  <span>评注</span>
                </button>
              </div>
            )}

            {error ? (
              <div className="max-w-md mx-auto mt-12 p-5 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-[#181A20] text-sm text-rose-700 dark:text-rose-400">
                无法解析 PDF 文档：{error}
              </div>
            ) : !meta ? (
              <div className="flex items-center justify-center h-64 text-xs font-mono text-[#7A776F] dark:text-[#8E95A5]">
                正在加载 PDF 页面元数据...
              </div>
            ) : readingMode === 'reflow' ? (
              <article
                data-testid="pdf-reflow-view"
                className={`max-w-[68ch] mx-auto rounded-xl border px-7 py-7 shadow-sm transition-colors ${
                  paperTone === 'dark'
                    ? 'bg-[#171920] border-[#282C3A] text-[#E2E6F0]'
                    : paperTone === 'sepia'
                      ? 'bg-[#F6EFE0] border-[#E4D9C2] text-[#2F281E]'
                      : 'bg-white dark:bg-[#181B22] border-[#E2DFD7] dark:border-[#262A35] text-[#1C1B18] dark:text-[#E5E8F0]'
                }`}
                style={{ fontSize: `${reflowFontSize}px`, lineHeight: 1.78 }}
              >
                <div className="flex items-center justify-between gap-2 pb-4 mb-5 border-b border-current/10 text-xs font-mono tabular-nums opacity-75">
                  <span>
                    重排阅读视图 · 第 {currentPage} / {totalPages} 页
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="减小重排字号"
                      onClick={() => setReflowFontSize((s) => Math.max(13, s - 1))}
                      className="px-1.5 py-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      A-
                    </button>
                    <span>{reflowFontSize}px</span>
                    <button
                      type="button"
                      aria-label="增大重排字号"
                      onClick={() => setReflowFontSize((s) => Math.min(24, s + 1))}
                      className="px-1.5 py-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      A+
                    </button>
                  </div>
                </div>

                {reflowLoading ? (
                  <p className="text-xs font-mono opacity-60 py-10 text-center">
                    正在按阅读顺序重排第 {currentPage} 页文本...
                  </p>
                ) : reflowBlocks.length === 0 ? (
                  <p className="text-sm opacity-70 py-10 text-center">
                    第 {currentPage} 页未提取到可重排文本（可能是纯图片扫描页），请切回原版页面视图查看。
                  </p>
                ) : (
                  <div className="space-y-4">
                    {reflowBlocks.map((block, bIdx) => {
                      if (block.kind === 'heading') {
                        const cls =
                          block.level === 1
                            ? 'text-[1.45em] font-semibold tracking-tight leading-snug pt-2'
                            : block.level === 2
                              ? 'text-[1.2em] font-semibold leading-snug pt-1.5'
                              : 'text-[1.06em] font-semibold leading-snug pt-1';
                        return (
                          <h3 key={bIdx} className={cls}>
                            {block.text}
                          </h3>
                        );
                      }
                      if (block.kind === 'list') {
                        return (
                          <div key={bIdx} className="flex items-start gap-2.5 pl-1">
                            <span className="mt-2.5 w-1.5 h-1.5 rounded-full bg-current opacity-55 shrink-0" />
                            <p className="flex-1">{block.text}</p>
                          </div>
                        );
                      }
                      return (
                        <p key={bIdx} className="text-pretty">
                          {block.text}
                        </p>
                      );
                    })}
                  </div>
                )}
              </article>
            ) : (
              <div
                className={
                  twoPageSpread
                    ? 'grid grid-cols-1 lg:grid-cols-2 justify-items-center gap-5 max-w-max mx-auto'
                    : 'flex flex-col items-center gap-5'
                }
              >
                {meta.pages.map((pageDim, idx) => {
                  const pageNumber = idx + 1;
                  if (readingMode === 'single' && pageNumber !== currentPage) {
                    return null;
                  }
                  const isInBuffer =
                    readingMode === 'single'
                      ? pageNumber === currentPage
                      : Math.abs(pageNumber - currentPage) <= VIRTUAL_BUFFER;
                  return (
                    <VirtualizedPdfPage
                      key={`${file.id}-p${pageNumber}`}
                      refCallback={(el) => {
                        pageRefs.current[pageNumber] = el;
                      }}
                      docKey={file.id}
                      versionKey={loadedVersionKey}
                      pageNumber={pageNumber}
                      dimensions={pageDim}
                      scale={effectiveScale}
                      extraRotation={viewRotation}
                      paperTone={paperTone}
                      shouldRender={isInBuffer && isDocReady}
                      tool={tool}
                      color={activeColor}
                      strokeWidth={strokeWidth}
                      opacity={opacity}
                      annotations={annotations}
                      activeNoteId={activeNoteId}
                      onSelectNoteId={setActiveNoteId}
                      onAddAnnotation={handleAddAnnotation}
                      onUpdateAnnotation={handleUpdateAnnotation}
                      onDeleteAnnotation={handleDeleteAnnotation}
                      onAddReply={handleAddCommentReply}
                      onToggleResolved={handleToggleCommentResolved}
                    />
                  );
                })}
              </div>
            )}
          </div>

          {/* FLOATING BOTTOM READER CONTROL DOCK (Screenshot 2 Style) */}
          <div
            data-testid="pdf-floating-bottom-dock"
            className="absolute bottom-8 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-20px)]"
          >
            {bottomDockExpanded ? (
              <div className="flex items-center gap-1 px-2 py-1.5 rounded-2xl border border-[#DDD9CE] dark:border-[#2E3240] bg-[#FAF9F4]/95 dark:bg-[#1B1E26]/95 backdrop-blur-sm shadow-[0_6px_24px_rgba(28,27,24,0.10)] overflow-x-auto">
                {/* Page Slider */}
                <div className="flex items-center gap-1 shrink-0">
                  <span className="text-xs font-mono tabular-nums text-[#3B3934] dark:text-[#D5DAE5] min-w-[12px] text-right">
                    {currentPage}
                  </span>
                  <input
                    type="range"
                    aria-label="页面进度滑块"
                    min={1}
                    max={Math.max(1, totalPages)}
                    value={Math.min(currentPage, totalPages)}
                    onChange={(e) => jumpToPage(Number(e.target.value))}
                    className="w-12 xl:w-20 h-1.5 rounded-full appearance-none bg-[#E3DFD5] dark:bg-[#2F3444] accent-[#1C1B18] dark:accent-[#ECEEF2] cursor-pointer"
                  />
                  <span className="text-xs font-mono tabular-nums text-[#6E6B63] dark:text-[#8E95A5] min-w-[12px]">
                    {totalPages}
                  </span>
                </div>

                <span className="h-4 w-px bg-[#E2DED4] dark:bg-[#2E3240] shrink-0" aria-hidden="true" />

                {/* PdfCraft 4-Mode Reading Layout Selector (Continuous / Single / Two-Page / Reflow) + Paper Tone */}
                <div className="relative flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-expanded={layoutMenuOpen}
                    aria-label="切换阅读排版模式"
                    title="切换阅读模式：连续 / 单页 / 双页 / 重排"
                    onClick={() => setLayoutMenuOpen((v) => !v)}
                    className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-lg border text-[11px] font-medium transition-colors shrink-0 whitespace-nowrap ${
                      readingMode !== 'continuous'
                        ? 'bg-[#FAF9F5] dark:bg-[#242936] border-[#2B6E5C] dark:border-[#6EE7B7] text-[#2B6E5C] dark:text-[#6EE7B7]'
                        : 'border-[#DFDBD0] dark:border-[#2E3240] text-[#4E4B44] dark:text-[#AEB5C4] hover:bg-[#EFECE4] dark:hover:bg-[#252936]'
                    }`}
                  >
                    {readingMode === 'two-page' ? (
                      <Columns2 className="w-3.5 h-3.5" />
                    ) : readingMode === 'reflow' ? (
                      <BookOpenText className="w-3.5 h-3.5" />
                    ) : readingMode === 'single' ? (
                      <FileText className="w-3.5 h-3.5" />
                    ) : (
                      <ScrollText className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {readingMode === 'continuous'
                        ? '连续'
                        : readingMode === 'single'
                          ? '单页'
                          : readingMode === 'two-page'
                            ? '双页'
                            : '重排'}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-label="切换纸张色调"
                    title={`纸张模式：${
                      paperTone === 'original'
                        ? '原色'
                        : paperTone === 'sepia'
                          ? '护眼暖黄'
                          : '深色护眼'
                    }（点击循环切换）`}
                    onClick={handleCyclePaperTone}
                    className={`p-1 rounded-lg border transition-colors shrink-0 ${
                      paperTone !== 'original'
                        ? 'bg-[#FAF9F5] dark:bg-[#242936] border-[#2B6E5C] dark:border-[#6EE7B7] text-[#2B6E5C] dark:text-[#6EE7B7]'
                        : 'border-[#DFDBD0] dark:border-[#2E3240] text-[#4E4B44] dark:text-[#AEB5C4] hover:bg-[#EFECE4] dark:hover:bg-[#252936]'
                    }`}
                  >
                    <Contrast className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Prev / Next Page Group */}
                <div className="flex items-center gap-0.5 px-1 py-0.5 rounded-xl bg-[#EFECE4] dark:bg-[#242834] shrink-0">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => jumpToPage(currentPage - 1)}
                    aria-label="上一页"
                    title="上一页"
                    className="p-1 rounded-lg text-[#4E4B44] dark:text-[#B4BAC8] hover:bg-white/70 dark:hover:bg-[#2E3342] disabled:opacity-35 transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => jumpToPage(currentPage + 1)}
                    aria-label="下一页"
                    title="下一页"
                    className="p-1 rounded-lg text-[#4E4B44] dark:text-[#B4BAC8] hover:bg-white/70 dark:hover:bg-[#2E3342] disabled:opacity-35 transition-colors"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Zoom Group */}
                <div className="flex items-center gap-0.5 px-1 py-0.5 rounded-xl bg-[#EFECE4] dark:bg-[#242834] shrink-0">
                  <button
                    type="button"
                    onClick={() => updateZoom(zoom - 0.15)}
                    aria-label="缩小"
                    title="缩小"
                    className="p-1 rounded-lg text-[#4E4B44] dark:text-[#B4BAC8] hover:bg-white/70 dark:hover:bg-[#2E3342] transition-colors"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span
                    data-testid="pdf-zoom-label"
                    className="text-[11.5px] font-mono tabular-nums text-[#252420] dark:text-[#ECEEF2] w-10 text-center select-none"
                  >
                    {Math.round(zoom * 100)} %
                  </span>
                  <button
                    type="button"
                    onClick={() => updateZoom(zoom + 0.15)}
                    aria-label="放大"
                    title="放大"
                    className="p-1 rounded-lg text-[#4E4B44] dark:text-[#B4BAC8] hover:bg-white/70 dark:hover:bg-[#2E3342] transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Fit Width / Fit Page Group */}
                <div className="flex items-center gap-0.5 px-1 py-0.5 rounded-xl bg-[#EFECE4] dark:bg-[#242834] shrink-0">
                  <button
                    type="button"
                    onClick={() => updateZoom(1)}
                    aria-label="适合宽度"
                    title="适合窗口宽度 (100%)"
                    className="p-1 rounded-lg text-[#4E4B44] dark:text-[#B4BAC8] hover:bg-white/70 dark:hover:bg-[#2E3342] transition-colors"
                  >
                    <MoveHorizontal className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleFitPage}
                    aria-label="适合整页"
                    title="适合整页高度"
                    className="p-1 rounded-lg text-[#4E4B44] dark:text-[#B4BAC8] hover:bg-white/70 dark:hover:bg-[#2E3342] transition-colors"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Hand Pan / Read Aloud TTS / Rotate View Group */}
                <div className="flex items-center gap-0.5 px-1 py-0.5 rounded-xl bg-[#EFECE4] dark:bg-[#242834] shrink-0">
                  <button
                    type="button"
                    aria-pressed={tool === 'hand'}
                    aria-label="抓手拖动页面"
                    title={tool === 'hand' ? '退出抓手拖动' : '抓手拖动浏览'}
                    onClick={() =>
                      setTool((prev) => (prev === 'hand' ? 'select' : 'hand'))
                    }
                    className={`p-1 rounded-lg transition-colors ${
                      tool === 'hand'
                        ? 'bg-white dark:bg-[#1B1E26] text-[#2B6E5C] dark:text-[#6EE7B7] shadow-2xs'
                        : 'text-[#4E4B44] dark:text-[#B4BAC8] hover:bg-white/70 dark:hover:bg-[#2E3342]'
                    }`}
                  >
                    <Hand className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-pressed={isSpeaking}
                    aria-label={isSpeaking ? '停止语音朗读' : '朗读当前页'}
                    title={isSpeaking ? '停止朗读' : '语音朗读当前页'}
                    onClick={handleToggleReadAloud}
                    className={`p-1 rounded-lg transition-colors ${
                      isSpeaking
                        ? 'bg-white dark:bg-[#1B1E26] text-[#2B6E5C] dark:text-[#6EE7B7] shadow-2xs'
                        : 'text-[#4E4B44] dark:text-[#B4BAC8] hover:bg-white/70 dark:hover:bg-[#2E3342]'
                    }`}
                  >
                    {isSpeaking ? (
                      <VolumeX className="w-3.5 h-3.5" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewRotation((r) => (r + 90) % 360)}
                    aria-label="顺时针旋转视图 90°"
                    title="顺时针旋转阅读视图 90°"
                    className="p-1 rounded-lg text-[#4E4B44] dark:text-[#B4BAC8] hover:bg-white/70 dark:hover:bg-[#2E3342] transition-colors"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Collapse Bottom Control Dock */}
                <button
                  type="button"
                  onClick={() => setBottomDockExpanded(false)}
                  aria-label="收起底部控制栏"
                  title="收起底部控制栏"
                  className="p-1 rounded-lg text-[#6E6B63] dark:text-[#8E95A5] hover:bg-[#EFECE4] dark:hover:bg-[#252936] transition-colors shrink-0"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setBottomDockExpanded(true)}
                aria-label="展开底部控制栏"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[#DDD9CE] dark:border-[#2E3240] bg-[#FAF9F4]/95 dark:bg-[#1B1E26]/95 shadow-md text-xs font-mono tabular-nums text-[#4E4B44] dark:text-[#C5CBD8] hover:text-[#1C1B18] dark:hover:text-white transition-colors"
              >
                <ChevronUp className="w-3.5 h-3.5" />
                <span>
                  {currentPage} / {totalPages} · {Math.round(zoom * 100)}%
                </span>
              </button>
            )}

            {/* Reading Mode Popover (rendered above dock so never clipped by overflow-x-auto) */}
            {layoutMenuOpen && bottomDockExpanded && (
              <div
                role="group"
                aria-label="选择 PDF 阅读模式"
                className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 flex items-center gap-1 p-1 rounded-xl border border-[#DDD9CE] dark:border-[#2E3240] bg-[#FAF9F4] dark:bg-[#1B1E26] shadow-lg whitespace-nowrap"
              >
                {(
                  [
                    { id: 'continuous', label: '连续滚动' },
                    { id: 'single', label: '单页翻页' },
                    { id: 'two-page', label: '双页对开' },
                    { id: 'reflow', label: '重排阅读' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={readingMode === opt.id}
                    onClick={() => handleSelectReadingMode(opt.id)}
                    className={`px-2.5 py-1 text-xs rounded-lg transition-colors ${
                      readingMode === opt.id
                        ? 'bg-[#2B6E5C] text-white dark:bg-[#6EE7B7] dark:text-[#12141A] font-medium'
                        : 'text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EFECE4] dark:hover:bg-[#252834]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Subtle Bottom PDF Info Strip (Screenshot 2 Style: PDF · Size · Pages · Paper | Page X of Y · Read %) */}
          <div
            data-testid="pdf-info-strip"
            className="h-6 px-3 border-t border-[#DEDAD0] dark:border-[#242731] bg-[#F5F3EC] dark:bg-[#16181D] text-[11px] font-mono tabular-nums text-[#6E6B63] dark:text-[#8E95A5] flex items-center justify-between gap-3 shrink-0"
          >
            <span className="truncate">
              PDF · {fileSizeLabel} · {totalPages} 页 · {paperSizeLabel}
            </span>
            <span className="whitespace-nowrap shrink-0">
              第 {currentPage} 页，共 {totalPages} 页 · 已读 {readPercent} %
            </span>
          </div>
        </div>

        {/* Collapsible PdfCraft Threaded Comments & Annotations Drawer */}
        {showAnnotationsList && (
          <aside
            aria-label="PDF 批注列表"
            className="w-[264px] shrink-0 h-full border-l border-[#DFDCD2] dark:border-[#242731] bg-[#FAF9F5] dark:bg-[#16181D] flex flex-col"
          >
            <div className="px-3 py-2 border-b border-[#E5E2D9] dark:border-[#242731] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1C1B18] dark:text-[#ECEEF2]">
                  全部批注 ({annotations.length})
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleExportDigestMarkdown}
                    title="将全部高亮与串式评注导出为 Markdown 笔记"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded text-[#2B6E5C] dark:text-[#6EE7B7] hover:bg-[#2B6E5C]/10 whitespace-nowrap"
                  >
                    <FileOutput className="w-3 h-3" />
                    <span>导出笔记</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAnnotationsList(false)}
                    aria-label="关闭批注列表"
                    className="p-1 rounded text-[#6E6B63] dark:text-[#8E95A5] hover:bg-[#ECEAE2] dark:hover:bg-[#232631]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* PdfCraft Threaded Review Status Filter */}
              <div
                className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-[#EAE7DF] dark:bg-[#1F222C]"
                role="tablist"
                aria-label="按解决状态筛选批注"
              >
                {(
                  [
                    { id: 'all', label: '全部' },
                    { id: 'open', label: '未解决' },
                    { id: 'resolved', label: '已解决' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={reviewFilter === f.id}
                    onClick={() => setReviewFilter(f.id)}
                    className={`py-0.5 text-[11px] font-medium rounded transition-colors ${
                      reviewFilter === f.id
                        ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-2xs'
                        : 'text-[#66635B] dark:text-[#8E95A5]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2">
              {(() => {
                const filtered = filterAnnotationsByReviewStatus(annotations, reviewFilter);
                if (filtered.length === 0) {
                  return (
                    <p className="px-1 py-6 text-xs text-[#8A867D] dark:text-[#747B8C] leading-relaxed">
                      {annotations.length === 0
                        ? '尚未添加批注。可使用悬浮工具栏绘制高亮、评注、手写签名，或在「选择」模式下划词高亮。'
                        : '当前筛选条件下暂无批注。'}
                    </p>
                  );
                }

                return [...filtered]
                  .sort((a, b) => a.pageNumber - b.pageNumber || a.createdAt - b.createdAt)
                  .map((ann) => {
                    const kindLabelMap: Record<PdfAnnotation['kind'], string> = {
                      highlight: '高亮',
                      underline: '下划线',
                      pen: '画笔',
                      line: '直线',
                      arrow: '箭头',
                      rect: '矩形',
                      filledRect: '色块',
                      ellipse: '椭圆',
                      note: '评注',
                      text: '文字',
                      signature: '签名',
                    };
                    const isThreadable =
                      ann.kind === 'note' ||
                      ann.kind === 'highlight' ||
                      ann.kind === 'underline';
                    const isResolved = isThreadable && Boolean(ann.resolved);
                    const replies = isThreadable ? ann.replies ?? [] : [];
                    const isReplyingHere = replyTargetId === ann.id;

                    return (
                      <div
                        key={ann.id}
                        className={`rounded-lg border p-2.5 space-y-1.5 transition-colors ${
                          isResolved
                            ? 'border-[#E5E2D9]/80 dark:border-[#242834] bg-[#F7F6F1] dark:bg-[#171920] opacity-80'
                            : 'border-[#E5E2D9] dark:border-[#262A35] bg-white dark:bg-[#1B1E26]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              jumpToPage(ann.pageNumber);
                              if (
                                ann.kind === 'note' ||
                                ann.kind === 'text' ||
                                ann.kind === 'highlight' ||
                                ann.kind === 'underline'
                              ) {
                                setActiveNoteId(ann.id);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 text-[#5C5952] dark:text-[#9CA3B4] hover:text-[#2B6E5C] dark:hover:text-[#6EE7B7] font-mono tabular-nums"
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: ann.color }}
                            />
                            <span>
                              P{ann.pageNumber} · {kindLabelMap[ann.kind]}
                              {isResolved ? ' · 已解决' : ''}
                            </span>
                          </button>
                          <div className="flex items-center gap-1">
                            {isThreadable && (
                              <button
                                type="button"
                                onClick={() => handleToggleCommentResolved(ann.id)}
                                aria-label={isResolved ? '重新打开此批注' : '标记此批注为已解决'}
                                title={isResolved ? '重新打开' : '标记已解决'}
                                className={`p-0.5 rounded ${
                                  isResolved
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-[#8A867D] hover:text-emerald-600'
                                }`}
                              >
                                {isResolved ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : (
                                  <Circle className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteAnnotation(ann.id)}
                              aria-label="删除此条批注"
                              className="p-0.5 text-[#8A867D] hover:text-rose-600"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        {(ann.kind === 'highlight' || ann.kind === 'underline') &&
                          ann.quotedText && (
                            <p className="text-[11.5px] text-[#5C5952] dark:text-[#AEB5C4] line-clamp-2 italic">
                              “{ann.quotedText}”
                            </p>
                          )}

                        {ann.kind === 'note' || ann.kind === 'text' ? (
                          <p className="text-xs text-[#1C1B18] dark:text-[#ECEEF2] leading-relaxed break-words">
                            {ann.content || '（点击前往页面填写内容）'}
                          </p>
                        ) : (ann.kind === 'highlight' || ann.kind === 'underline') &&
                          ann.comment ? (
                          <p className="text-xs text-[#1C1B18] dark:text-[#ECEEF2] leading-relaxed break-words">
                            {ann.comment}
                          </p>
                        ) : ann.kind === 'signature' ? (
                          <p className="text-[11px] text-[#5C5952] dark:text-[#AEB5C4]">
                            {ann.typedText
                              ? `文字签名：${ann.typedText}`
                              : `矢量手写签名（${ann.strokes.length} 笔）`}
                          </p>
                        ) : ann.kind === 'pen' ? (
                          <p className="text-[11px] text-[#8A867D] dark:text-[#747B8C]">
                            自由手绘轨迹（{ann.points.length} 点）
                          </p>
                        ) : null}

                        {/* Threaded Replies List */}
                        {replies.length > 0 && (
                          <div className="pt-1.5 mt-1 border-t border-[#ECE9E0] dark:border-[#262A35] space-y-1">
                            {replies.map((rep) => (
                              <div
                                key={rep.id}
                                className="text-[11px] leading-snug text-[#4E4B44] dark:text-[#C2C8D6]"
                              >
                                <span className="font-medium text-[#1C1B18] dark:text-white">
                                  {rep.author}：
                                </span>
                                <span>{rep.text}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {isThreadable && (
                          <div className="pt-1">
                            {isReplyingHere ? (
                              <form
                                className="flex items-center gap-1"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  if (!replyDraft.trim()) return;
                                  handleAddCommentReply(ann.id, replyDraft);
                                  setReplyDraft('');
                                  setReplyTargetId(null);
                                }}
                              >
                                <input
                                  autoFocus
                                  type="text"
                                  aria-label="输入串式回复内容"
                                  value={replyDraft}
                                  onChange={(e) => setReplyDraft(e.target.value)}
                                  placeholder="输入回复并回车..."
                                  className="flex-1 min-w-0 px-2 py-1 text-[11px] rounded border border-[#DCD8CD] dark:border-[#2E3240] bg-[#FAF9F6] dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#2B6E5C]"
                                />
                                <button
                                  type="submit"
                                  aria-label="提交回复"
                                  className="p-1 rounded bg-[#2B6E5C] text-white hover:opacity-90 shrink-0"
                                >
                                  <Send className="w-3 h-3" />
                                </button>
                              </form>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyTargetId(ann.id);
                                  setReplyDraft('');
                                }}
                                className="text-[11px] text-[#6E6B63] dark:text-[#8E95A5] hover:text-[#2B6E5C] dark:hover:text-[#6EE7B7]"
                              >
                                回复 ({replies.length})
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  });
              })()}
            </div>
          </aside>
        )}
      </div>

      {/* PdfCraft Unified Tools Studio Modal */}
      {toolsModalOpen && file.pdfBytes && (
        <PdfToolsModal
          file={file}
          currentPage={currentPage}
          onClose={() => setToolsModalOpen(false)}
          onApplyPdfBytes={(fileId, nextBytes, pageCount, label) => {
            onApplyEditedPdf(fileId, nextBytes, pageCount, label);
          }}
          onRestoreCheckpoint={(fileId, cp) => {
            onRestorePdfCheckpoint?.(fileId, cp);
          }}
          onPlaceSignature={handlePlaceSignature}
          onClearWorkspaceAnnotations={() => commitAnnotations([], true)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};

interface DockIconBtnProps {
  active: boolean;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}

const DockIconBtn: React.FC<DockIconBtnProps> = ({ active, label, onClick, children }) => (
  <button
    type="button"
    aria-label={label}
    aria-pressed={active}
    title={label}
    onClick={onClick}
    className={`w-6 h-6 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
      active
        ? 'bg-[#EFECE4] dark:bg-[#272B38] text-[#2B6E5C] dark:text-[#6EE7B7] shadow-2xs'
        : 'text-[#4E4B44] dark:text-[#A4ABB9] hover:bg-[#F1EEE7] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white'
    }`}
  >
    {children}
  </button>
);

interface VirtualizedPdfPageProps {
  docKey: string;
  versionKey: string;
  pageNumber: number;
  dimensions: PdfPageDimensions;
  scale: number;
  extraRotation: number;
  paperTone: PdfPaperTone;
  shouldRender: boolean;
  tool: PdfAnnotationTool;
  color: string;
  strokeWidth: number;
  opacity: number;
  annotations: PdfAnnotation[];
  activeNoteId: string | null;
  onSelectNoteId: (id: string | null) => void;
  onAddAnnotation: (ann: PdfAnnotation) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfAnnotation>) => void;
  onDeleteAnnotation: (id: string) => void;
  onAddReply: (id: string, text: string) => void;
  onToggleResolved: (id: string) => void;
  refCallback: (el: HTMLDivElement | null) => void;
}

const VirtualizedPdfPage: React.FC<VirtualizedPdfPageProps> = React.memo(
  ({
    docKey,
    versionKey,
    pageNumber,
    dimensions,
    scale,
    extraRotation,
    paperTone,
    shouldRender,
    tool,
    color,
    strokeWidth,
    opacity,
    annotations,
    activeNoteId,
    onSelectNoteId,
    onAddAnnotation,
    onUpdateAnnotation,
    onDeleteAnnotation,
    onAddReply,
    onToggleResolved,
    refCallback,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [textSpans, setTextSpans] = useState<PdfTextSpan[]>([]);

    const isQuarter = extraRotation % 180 !== 0;
    const displayW = isQuarter ? dimensions.height : dimensions.width;
    const displayH = isQuarter ? dimensions.width : dimensions.height;
    const cssWidth = Math.max(100, Math.floor(displayW * scale));
    const cssHeight = Math.max(120, Math.floor(displayH * scale));
    const paperFilter = getPaperToneFilterCss(paperTone);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!shouldRender) {
        pdfEngine.clearCanvasMemory(canvas);
        setTextSpans([]);
        return;
      }

      if (!canvas) return;
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const renderHandle = pdfEngine.renderPageToCanvas(
        docKey,
        pageNumber,
        canvas,
        scale,
        dpr,
        extraRotation
      );

      let textCancelled = false;
      pdfEngine
        .getPageTextSpans(docKey, pageNumber, scale, extraRotation)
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
    }, [docKey, versionKey, pageNumber, scale, extraRotation, shouldRender]);

    return (
      <div
        ref={refCallback}
        data-testid={`pdf-page-${pageNumber}`}
        data-pdf-page={pageNumber}
        data-rendered={shouldRender ? 'true' : 'false'}
        className="relative bg-white shadow-[0_2px_12px_rgba(28,27,24,0.08)] border border-[#DDD9CE] dark:border-[#2A2D38] shrink-0 overflow-visible"
        style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
      >
        <canvas
          ref={canvasRef}
          className="block transition-[filter] duration-150"
          style={{ filter: paperFilter }}
          aria-label={`PDF 第 ${pageNumber} 页`}
        />

        {shouldRender && textSpans.length > 0 && (
          <div
            className={`pdf-text-layer ${tool === 'select' ? 'pointer-events-auto' : 'pointer-events-none'}`}
            aria-hidden="false"
          >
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

        {shouldRender && (
          <PdfAnnotationLayer
            pageNumber={pageNumber}
            tool={tool}
            color={color}
            strokeWidth={strokeWidth}
            opacity={opacity}
            annotations={annotations}
            activeNoteId={activeNoteId}
            onSelectNoteId={onSelectNoteId}
            onAddAnnotation={handleAddAnnotationSafe(onAddAnnotation)}
            onUpdateAnnotation={onUpdateAnnotation}
            onDeleteAnnotation={onDeleteAnnotation}
            onAddReply={onAddReply}
            onToggleResolved={onToggleResolved}
          />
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

function handleAddAnnotationSafe(fn: (ann: PdfAnnotation) => void) {
  return fn;
}
