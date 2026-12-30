import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Crop,
  Download,
  FilePlus2,
  Files,
  Redo2,
  RotateCcw,
  RotateCw,
  Scissors,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import type { CropBoxRect, PdfPageDescriptor, WorkspaceFile } from '../types';
import { pdfEngine } from '../services/pdfEngine';
import { fileService } from '../services/fileService';
import {
  applyCropToPages,
  commitPdfEdit,
  createInitialDescriptors,
  createPdfEditHistory,
  insertBlankPageAfter,
  insertImportedPages,
  redoPdfEdit,
  reorderSelectedPages,
  rotatePages,
  toggleSoftDeletePages,
  undoPdfEdit,
  type PdfEditHistoryState,
} from '../utils/pdfEditHistory';
import { PdfCropModal } from './PdfCropModal';

interface PdfPageEditorProps {
  file: WorkspaceFile;
  onExitEditor: () => void;
  onApplyEditedPdf: (fileId: string, nextBytes: Uint8Array, pageCount: number) => void;
  onOpenExtractedPdf: (name: string, bytes: Uint8Array) => void;
  onNotify: (message: string) => void;
}

export const PdfPageEditor: React.FC<PdfPageEditorProps> = ({
  file,
  onExitEditor,
  onApplyEditedPdf,
  onOpenExtractedPdf,
  onNotify,
}) => {
  const [sources, setSources] = useState<Record<string, Uint8Array>>(() => {
    const initial: Record<string, Uint8Array> = {};
    if (file.pdfBytes) initial.main = file.pdfBytes;
    return initial;
  });
  const [history, setHistory] = useState<PdfEditHistoryState>(() =>
    createPdfEditHistory(createInitialDescriptors(file.pdfPageCount ?? 1, 'main'))
  );
  const [selectedUids, setSelectedUids] = useState<Set<string>>(() => new Set());
  const [lastClickedIdx, setLastClickedIdx] = useState<number | null>(null);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [dragOverUid, setDragOverUid] = useState<string | null>(null);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);

  // Crop modal state
  const [cropTargetUid, setCropTargetUid] = useState<string | null>(null);
  const [cropPreviewUrl, setCropPreviewUrl] = useState<string>('');

  // Import specific pages modal state
  const [pendingImport, setPendingImport] = useState<{
    sourceId: string;
    fileName: string;
    pageCount: number;
    rangeInput: string;
  } | null>(null);

  const pages = history.present;
  const activeCount = useMemo(() => pages.filter((p) => !p.deleted).length, [pages]);
  const deletedCount = pages.length - activeCount;

  // Ensure main PDF is loaded in pdfEngine & initialize descriptors accurately
  useEffect(() => {
    let cancelled = false;
    if (!file.pdfBytes) return;
    const mainBytes = file.pdfBytes;
    setSources((prev) => ({ ...prev, main: mainBytes }));

    pdfEngine.loadDocument(file.id, mainBytes, file.revision).then((meta) => {
      if (cancelled) return;
      setHistory((prev) => {
        if (prev.past.length === 0 && prev.present.length !== meta.pageCount) {
          return createPdfEditHistory(createInitialDescriptors(meta.pageCount, 'main'));
        }
        return prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [file.id, file.pdfBytes, file.revision]);

  // Render thumbnails lazily for visible descriptors
  useEffect(() => {
    let cancelled = false;
    const renderMissing = async () => {
      for (const desc of pages) {
        if (cancelled) return;
        if (desc.sourcePageIndex < 0) continue;

        const cacheKey = `${desc.sourceId}:${desc.sourcePageIndex}:${desc.rotation}:${
          desc.cropBox
            ? `${desc.cropBox.x.toFixed(2)},${desc.cropBox.y.toFixed(2)},${desc.cropBox.width.toFixed(2)},${desc.cropBox.height.toFixed(2)}`
            : 'none'
        }`;
        if (thumbnails[cacheKey]) continue;

        const docKey = desc.sourceId === 'main' ? file.id : `import-${desc.sourceId}`;
        const url = await pdfEngine.renderThumbnailDataUrl(
          docKey,
          desc.sourcePageIndex + 1,
          220,
          desc.rotation,
          desc.cropBox
        );
        if (!cancelled && url) {
          setThumbnails((prev) => ({ ...prev, [cacheKey]: url }));
        }
      }
    };
    renderMissing();
    return () => {
      cancelled = true;
    };
  }, [file.id, pages, thumbnails]);

  const getThumbKey = (desc: PdfPageDescriptor) =>
    `${desc.sourceId}:${desc.sourcePageIndex}:${desc.rotation}:${
      desc.cropBox
        ? `${desc.cropBox.x.toFixed(2)},${desc.cropBox.y.toFixed(2)},${desc.cropBox.width.toFixed(2)},${desc.cropBox.height.toFixed(2)}`
        : 'none'
    }`;

  // Keyboard Undo / Redo inside Page Editor
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        setHistory((h) => undoPdfEdit(h));
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
      ) {
        e.preventDefault();
        setHistory((h) => redoPdfEdit(h));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSelectCard = (uid: string, idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.shiftKey && lastClickedIdx !== null) {
      const start = Math.min(lastClickedIdx, idx);
      const end = Math.max(lastClickedIdx, idx);
      const next = new Set(selectedUids);
      for (let i = start; i <= end; i += 1) {
        next.add(pages[i].uid);
      }
      setSelectedUids(next);
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selectedUids);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      setSelectedUids(next);
      setLastClickedIdx(idx);
      return;
    }
    setSelectedUids(new Set([uid]));
    setLastClickedIdx(idx);
  };

  const handleRotate = (delta: 90 | -90) => {
    if (selectedUids.size === 0) {
      onNotify('请先点击选择至少一个页面');
      return;
    }
    setHistory((h) => commitPdfEdit(h, rotatePages(h.present, selectedUids, delta)));
  };

  const handleSoftDelete = () => {
    if (selectedUids.size === 0) {
      onNotify('请先选择需要删除的页面');
      return;
    }
    setHistory((h) => commitPdfEdit(h, toggleSoftDeletePages(h.present, selectedUids, true)));
  };

  const handleRestoreSelected = (targetSet?: Set<string>) => {
    const uids = targetSet ?? selectedUids;
    if (uids.size === 0) return;
    setHistory((h) => commitPdfEdit(h, toggleSoftDeletePages(h.present, uids, false)));
  };

  const handleInsertBlank = () => {
    let afterIdx = pages.length - 1;
    if (selectedUids.size > 0) {
      const indices = pages
        .map((p, idx) => (selectedUids.has(p.uid) ? idx : -1))
        .filter((i) => i >= 0);
      if (indices.length > 0) afterIdx = Math.max(...indices);
    }
    setHistory((h) => commitPdfEdit(h, insertBlankPageAfter(h.present, afterIdx)));
  };

  const handleImportFromLocalPdf = async (mode: 'pick-pages' | 'merge-all') => {
    const opened = await fileService.openFiles(['pdf']);
    if (opened.length === 0) return;

    if (mode === 'merge-all') {
      setBusyMessage('正在导入并合并 PDF 页面...');
      try {
        let nextPages = [...pages];
        const nextSources = { ...sources };
        for (const item of opened) {
          if (!item.pdfBytes) continue;
          const sid = `ext-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          nextSources[sid] = item.pdfBytes;
          const meta = await pdfEngine.loadDocument(`import-${sid}`, item.pdfBytes, 0);
          const allIndices = Array.from({ length: meta.pageCount }, (_, i) => i);
          nextPages = insertImportedPages(
            nextPages,
            sid,
            allIndices,
            item.name,
            nextPages.length - 1
          );
        }
        setSources(nextSources);
        setHistory((h) => commitPdfEdit(h, nextPages));
        onNotify(`已合入 ${opened.length} 份 PDF，共 ${nextPages.length} 页`);
      } finally {
        setBusyMessage(null);
      }
      return;
    }

    // Pick specific pages from the first chosen PDF
    const first = opened[0];
    if (!first.pdfBytes) return;
    const sid = `ext-${Date.now().toString(36)}`;
    setSources((prev) => ({ ...prev, [sid]: first.pdfBytes! }));
    const meta = await pdfEngine.loadDocument(`import-${sid}`, first.pdfBytes, 0);
    setPendingImport({
      sourceId: sid,
      fileName: first.name,
      pageCount: meta.pageCount,
      rangeInput: `1-${meta.pageCount}`,
    });
  };

  const confirmImportRange = () => {
    if (!pendingImport) return;
    const parsedIndices = parsePageRangeInput(pendingImport.rangeInput, pendingImport.pageCount);
    if (parsedIndices.length === 0) {
      onNotify('请输入有效的页码范围，例如 1-3, 5');
      return;
    }
    let afterIdx = pages.length - 1;
    if (selectedUids.size > 0) {
      const indices = pages
        .map((p, idx) => (selectedUids.has(p.uid) ? idx : -1))
        .filter((i) => i >= 0);
      if (indices.length > 0) afterIdx = Math.max(...indices);
    }
    setHistory((h) =>
      commitPdfEdit(
        h,
        insertImportedPages(
          h.present,
          pendingImport.sourceId,
          parsedIndices,
          pendingImport.fileName,
          afterIdx
        )
      )
    );
    onNotify(`已插入来自 ${pendingImport.fileName} 的 ${parsedIndices.length} 页`);
    setPendingImport(null);
  };

  const handleOpenCropModal = async () => {
    const targetUid =
      selectedUids.size > 0 ? [...selectedUids][0] : pages[0]?.uid ?? null;
    if (!targetUid) return;
    const desc = pages.find((p) => p.uid === targetUid);
    if (!desc) return;

    setCropTargetUid(targetUid);
    if (desc.sourcePageIndex < 0) {
      setCropPreviewUrl('');
      return;
    }
    const docKey = desc.sourceId === 'main' ? file.id : `import-${desc.sourceId}`;
    const hiResUrl = await pdfEngine.renderThumbnailDataUrl(
      docKey,
      desc.sourcePageIndex + 1,
      540,
      desc.rotation
    );
    setCropPreviewUrl(hiResUrl);
  };

  const handleApplyCrop = (crop: CropBoxRect | undefined, scope: 'selected' | 'all') => {
    const targets = selectedUids.size > 0 ? selectedUids : cropTargetUid ? new Set([cropTargetUid]) : new Set<string>();
    setHistory((h) => commitPdfEdit(h, applyCropToPages(h.present, crop, scope, targets)));
    setCropTargetUid(null);
    onNotify(
      crop
        ? scope === 'all'
          ? '已将 CropBox 应用到全部页面'
          : `已将 CropBox 应用到 ${targets.size} 个页面`
        : '已清除页面裁剪区域'
    );
  };

  const handleExtractSelected = async () => {
    const selectedDescriptors = pages.filter((p) => selectedUids.has(p.uid) && !p.deleted);
    if (selectedDescriptors.length === 0) {
      onNotify('请先勾选至少 1 个未删除的页面进行拆分提取');
      return;
    }
    setBusyMessage('正在拆分并生成新 PDF...');
    try {
      const bytes = await pdfEngine.extractPages(sources, selectedDescriptors);
      const baseName = file.name.replace(/\.pdf$/i, '');
      const extractName = `${baseName}_提取_${selectedDescriptors.length}页.pdf`;
      await fileService.savePdf(extractName, bytes);
      onOpenExtractedPdf(extractName, bytes);
      onNotify(`已拆分提取 ${selectedDescriptors.length} 页并在当前窗格打开`);
    } finally {
      setBusyMessage(null);
    }
  };

  const handleCommitToDocument = useCallback(
    async (alsoExport: boolean) => {
      if (activeCount === 0) {
        onNotify('至少需要保留 1 个有效页面');
        return;
      }
      setBusyMessage(alsoExport ? '正在导出编辑后的 PDF...' : '正在应用页面更改...');
      try {
        const nextBytes = await pdfEngine.buildEditedPdf(sources, pages);
        onApplyEditedPdf(file.id, nextBytes, activeCount);
        if (alsoExport) {
          await fileService.savePdf(file.name, nextBytes, file.fileHandle);
          onNotify(`已导出 ${file.name}（共 ${activeCount} 页）`);
        } else {
          onNotify(`已应用更改（共 ${activeCount} 页）`);
          onExitEditor();
        }
      } finally {
        setBusyMessage(null);
      }
    },
    [activeCount, file.fileHandle, file.id, file.name, onApplyEditedPdf, onExitEditor, onNotify, pages, sources]
  );

  const cropTargetDesc = cropTargetUid ? pages.find((p) => p.uid === cropTargetUid) : null;

  return (
    <div
      className="flex flex-col h-full min-h-0 bg-[#F6F5F0] dark:bg-[#13151A]"
      onClick={() => setSelectedUids(new Set())}
      data-testid="pdf-page-editor"
    >
      {/* Row 1: Navigation, History & Commit Actions */}
      <div
        className="flex items-center justify-between gap-2 px-3 h-9 border-b border-[#E5E3DC] dark:border-[#242731] bg-[#FAF9F6] dark:bg-[#181A20] shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onExitEditor}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded text-[#3B3934] dark:text-[#D5DAE5] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>返回阅读</span>
          </button>

          <span className="mx-1 h-4 w-px bg-[#DFDDD5] dark:bg-[#2B2F3B]" aria-hidden="true" />

          <button
            type="button"
            onClick={() => setHistory((h) => undoPdfEdit(h))}
            disabled={history.past.length === 0}
            aria-label="撤销"
            title="撤销 (Ctrl+Z)"
            className="p-1.5 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] disabled:opacity-35 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setHistory((h) => redoPdfEdit(h))}
            disabled={history.future.length === 0}
            aria-label="重做"
            title="重做 (Ctrl+Y)"
            className="p-1.5 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] disabled:opacity-35 transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => handleCommitToDocument(false)}
            disabled={Boolean(busyMessage)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-[#1C1B18] text-white dark:bg-[#ECEEF2] dark:text-[#121316] hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
          >
            <Check className="w-3.5 h-3.5" />
            <span>应用更改</span>
          </button>
          <button
            type="button"
            onClick={() => handleCommitToDocument(true)}
            disabled={Boolean(busyMessage)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-[#3B5BDB] hover:bg-[#324EC2] text-white disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>导出 PDF</span>
          </button>
        </div>
      </div>

      {/* Row 2: Compact Page Operations Strip */}
      <div
        className="flex items-center gap-1 px-3 py-1.5 overflow-x-auto border-b border-[#EAE8E1] dark:border-[#21242D] bg-[#F5F4EF] dark:bg-[#16181E] shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => handleRotate(-90)}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#4F4D46] dark:text-[#B4BAC8] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] whitespace-nowrap shrink-0"
          title="逆时针旋转 90°"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>左旋</span>
        </button>
        <button
          type="button"
          onClick={() => handleRotate(90)}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#4F4D46] dark:text-[#B4BAC8] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] whitespace-nowrap shrink-0"
          title="顺时针旋转 90°"
        >
          <RotateCw className="w-3.5 h-3.5" />
          <span>右旋</span>
        </button>
        <button
          type="button"
          onClick={handleInsertBlank}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#4F4D46] dark:text-[#B4BAC8] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] whitespace-nowrap shrink-0"
          title="在选中页后插入空白页"
        >
          <FilePlus2 className="w-3.5 h-3.5" />
          <span>插空白页</span>
        </button>
        <button
          type="button"
          onClick={() => handleImportFromLocalPdf('pick-pages')}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#4F4D46] dark:text-[#B4BAC8] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] whitespace-nowrap shrink-0"
          title="从本地其他 PDF 导入指定页"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>导入页</span>
        </button>
        <button
          type="button"
          onClick={() => handleImportFromLocalPdf('merge-all')}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#4F4D46] dark:text-[#B4BAC8] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] whitespace-nowrap shrink-0"
          title="合并多个本地 PDF"
        >
          <Files className="w-3.5 h-3.5" />
          <span>合并PDF</span>
        </button>
        <button
          type="button"
          onClick={handleOpenCropModal}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#4F4D46] dark:text-[#B4BAC8] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] whitespace-nowrap shrink-0"
          title="可视化设置 CropBox 裁剪区域"
        >
          <Crop className="w-3.5 h-3.5" />
          <span>裁剪</span>
        </button>
        <button
          type="button"
          onClick={handleExtractSelected}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#4F4D46] dark:text-[#B4BAC8] hover:bg-[#EAE7DF] dark:hover:bg-[#242834] whitespace-nowrap shrink-0"
          title="将勾选页面拆分另存为新 PDF"
        >
          <Scissors className="w-3.5 h-3.5" />
          <span>拆分提取</span>
        </button>
        <button
          type="button"
          onClick={handleSoftDelete}
          className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 whitespace-nowrap shrink-0"
          title="软删除选中页面（可随时恢复）"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>删除</span>
        </button>
      </div>

      {/* Sub-info Strip */}
      <div
        className="flex items-center justify-between px-4 py-1.5 text-xs text-[#6E6B63] dark:text-[#8E95A5] border-b border-[#EAE8E1] dark:border-[#21242D] shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 font-mono tabular-nums min-w-0 truncate">
          <span>有效 {activeCount} 页</span>
          {deletedCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-rose-600 dark:text-rose-400">已标记删除 {deletedCount} 页</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span>已选 {selectedUids.size} 页</span>
          <span className="hidden md:inline font-sans text-[#8E8A80] dark:text-[#747B8C]">
            （支持 Ctrl/Shift 多选与拖拽排序）
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setSelectedUids(new Set(pages.map((p) => p.uid)))}
            className="hover:text-[#1C1B18] dark:hover:text-white transition-colors whitespace-nowrap"
          >
            全选
          </button>
          {selectedUids.size > 0 && (
            <button
              type="button"
              onClick={() => setSelectedUids(new Set())}
              className="hover:text-[#1C1B18] dark:hover:text-white transition-colors whitespace-nowrap"
            >
              取消选择
            </button>
          )}
        </div>
      </div>

      {busyMessage && (
        <div className="px-4 py-2 text-xs text-[#3B5BDB] dark:text-[#8DA8FF] bg-[#3B5BDB]/8 border-b border-[#3B5BDB]/20">
          {busyMessage}
        </div>
      )}

      {/* Thumbnail Grid */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(136px,1fr))] gap-3.5">
          {pages.map((desc, index) => {
            const isSelected = selectedUids.has(desc.uid);
            const thumbUrl = thumbnails[getThumbKey(desc)];
            const isDragTarget = dragOverUid === desc.uid;

            return (
              <div
                key={desc.uid}
                draggable
                onClick={(e) => handleSelectCard(desc.uid, index, e)}
                onDragStart={(e) => {
                  const dragSet = selectedUids.has(desc.uid)
                    ? selectedUids
                    : new Set([desc.uid]);
                  if (!selectedUids.has(desc.uid)) {
                    setSelectedUids(dragSet);
                  }
                  e.dataTransfer.setData(
                    'application/x-folio-pages',
                    JSON.stringify([...dragSet])
                  );
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverUid(desc.uid);
                }}
                onDragLeave={() => {
                  if (dragOverUid === desc.uid) setDragOverUid(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverUid(null);
                  const raw = e.dataTransfer.getData('application/x-folio-pages');
                  if (!raw) return;
                  try {
                    const draggedIds = new Set<string>(JSON.parse(raw));
                    setHistory((h) =>
                      commitPdfEdit(h, reorderSelectedPages(h.present, draggedIds, desc.uid))
                    );
                  } catch {
                    // Ignore malformed drag payload
                  }
                }}
                className={`group relative rounded-lg border p-2.5 flex flex-col gap-2 cursor-grab active:cursor-grabbing transition-all select-none ${
                  isDragTarget
                    ? 'border-[#3B5BDB] ring-2 ring-[#3B5BDB]/35 bg-[#3B5BDB]/5'
                    : isSelected
                      ? 'border-[#3B5BDB] dark:border-[#6C8CFF] bg-white dark:bg-[#1C1F28] shadow-sm'
                      : 'border-[#E2DFD7] dark:border-[#262A35] bg-white/90 dark:bg-[#181B22] hover:border-[#C5C1B5] dark:hover:border-[#3A4050]'
                } ${desc.deleted ? 'opacity-50' : ''}`}
              >
                {/* Page Thumbnail Preview */}
                <div className="relative aspect-[1/1.38] w-full rounded bg-[#EFECE5] dark:bg-[#111318] border border-[#E7E5DE] dark:border-[#232732] overflow-hidden flex items-center justify-center">
                  {desc.sourcePageIndex < 0 ? (
                    <span className="text-xs text-[#8A867D] dark:text-[#788092]">空白页 (A4)</span>
                  ) : thumbUrl ? (
                    <img
                      src={thumbUrl}
                      alt={`第 ${index + 1} 页缩略图`}
                      draggable={false}
                      className="max-w-full max-h-full object-contain"
                    />
                  ) : (
                    <span className="text-[11px] font-mono text-[#9A968D]">渲染中...</span>
                  )}

                  {desc.deleted && (
                    <div className="absolute inset-0 bg-black/45 flex flex-col items-center justify-center gap-2 p-2">
                      <span className="text-xs font-medium text-white">已标记删除</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRestoreSelected(new Set([desc.uid]));
                        }}
                        className="px-2.5 py-1 text-[11px] font-medium rounded bg-white text-[#1C1B18] hover:bg-[#F2F0EA]"
                      >
                        恢复此页
                      </button>
                    </div>
                  )}
                </div>

                {/* Metadata Footer (Clean unboxed text) */}
                <div className="flex items-center justify-between text-[11px] text-[#5C5952] dark:text-[#9CA3B4] font-mono tabular-nums">
                  <span className="font-medium text-[#1C1B18] dark:text-[#ECEEF2]">
                    P{index + 1}
                  </span>
                  <span className="truncate max-w-[115px] text-right">
                    {[
                      desc.rotation !== 0 ? `${desc.rotation}°` : null,
                      desc.cropBox ? '已裁剪' : null,
                      desc.sourceLabel ? desc.sourceLabel : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || `原第 ${desc.sourcePageIndex + 1} 页`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Import Specific Pages Range Modal */}
      {pendingImport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="选择要导入的 PDF 页码"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="w-full max-w-md rounded-lg border border-[#E2DFD7] dark:border-[#2C303C] bg-white dark:bg-[#181A20] p-5 shadow-xl space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-[#1C1B18] dark:text-white">
                从外部 PDF 导入指定页面
              </h3>
              <p className="text-xs text-[#6E6B63] dark:text-[#8E95A5] mt-1">
                文件：{pendingImport.fileName}（共 {pendingImport.pageCount} 页）
              </p>
            </div>
            <div>
              <label
                htmlFor="import-page-range"
                className="block text-xs font-medium text-[#4F4D46] dark:text-[#B4BAC8] mb-1.5"
              >
                输入页码范围（例如 1-3, 5）
              </label>
              <input
                id="import-page-range"
                type="text"
                value={pendingImport.rangeInput}
                onChange={(e) =>
                  setPendingImport({ ...pendingImport, rangeInput: e.target.value })
                }
                className="w-full px-3 py-2 text-sm font-mono rounded border border-[#D8D5CC] dark:border-[#2E3240] bg-[#FAF9F6] dark:bg-[#13151A] text-[#1C1B18] dark:text-white focus:outline-none focus:border-[#3B5BDB]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingImport(null)}
                className="px-3 py-1.5 text-xs rounded border border-[#D8D5CC] dark:border-[#2E3240] text-[#5C5952] dark:text-[#9CA3B4]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={confirmImportRange}
                className="px-3.5 py-1.5 text-xs font-medium rounded bg-[#3B5BDB] text-white hover:bg-[#324EC2]"
              >
                确认导入
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Visual CropBox Modal */}
      {cropTargetUid && cropTargetDesc && (
        <PdfCropModal
          previewDataUrl={cropPreviewUrl}
          pageLabel={`当前第 ${pages.findIndex((p) => p.uid === cropTargetUid) + 1} 页`}
          initialCrop={cropTargetDesc.cropBox}
          onClose={() => setCropTargetUid(null)}
          onApply={handleApplyCrop}
        />
      )}
    </div>
  );
};

function parsePageRangeInput(input: string, maxPages: number): number[] {
  const result: number[] = [];
  const parts = input.split(',').map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    if (part.includes('-')) {
      const [aStr, bStr] = part.split('-');
      const a = Math.max(1, parseInt(aStr, 10));
      const b = Math.min(maxPages, parseInt(bStr, 10));
      if (!Number.isNaN(a) && !Number.isNaN(b) && a <= b) {
        for (let p = a; p <= b; p += 1) result.push(p - 1);
      }
    } else {
      const p = parseInt(part, 10);
      if (!Number.isNaN(p) && p >= 1 && p <= maxPages) {
        result.push(p - 1);
      }
    }
  }
  return result;
}
