import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileImage,
  FileText,
  FolderOpen,
  Images,
  ListTree,
  Presentation,
  Search,
  Shapes,
  Table2,
  X,
} from 'lucide-react';
import type {
  DocumentOutlineItem,
  FileKind,
  MarkdownHeading,
  PdfOutlineItem,
  PdfOutlineResult,
  SidebarTab,
  WorkspaceFile,
} from '../types';
import { pdfEngine } from '../services/pdfEngine';
import { findActivePdfOutlineId } from '../utils/pdfOutlineUtils';
import { computeDocumentStats } from '../utils/ferriteUtils';
import { findTextMatches } from '../utils/wincUtils';

export type WorkspaceSearchJumpTarget =
  | { kind: 'line'; line: number }
  | { kind: 'page'; page: number };

interface SidebarProps {
  isOpen: boolean;
  activeTab: SidebarTab;
  onChangeTab: (tab: SidebarTab) => void;
  files: WorkspaceFile[];
  activeFileId: string | null;
  focusedFile: WorkspaceFile | null;
  focusedDocOutline: DocumentOutlineItem[];
  activeMarkdownFile: WorkspaceFile | null;
  activeMarkdownHeadings: MarkdownHeading[];
  activePdfFile: WorkspaceFile | null;
  activePdfPage: number;
  onSelectFile: (fileId: string) => void;
  onSelectHeading: (headingId: string) => void;
  onSelectPdfPage: (pageNumber: number) => void;
  onSelectDocumentSection: (fileId: string, targetIndex: number) => void;
  onSelectSearchResult?: (fileId: string, target: WorkspaceSearchJumpTarget) => void;
}

function renderFileKindIcon(kind: FileKind): React.ReactNode {
  switch (kind) {
    case 'pdf':
      return <BookOpen className="w-3.5 h-3.5 shrink-0 text-[#3B5BDB] dark:text-[#7C9BFF]" />;
    case 'epub':
    case 'fb2':
    case 'txt':
      return <BookMarked className="w-3.5 h-3.5 shrink-0 text-[#2B6E5C] dark:text-[#6EE7B7]" />;
    case 'docx':
      return <FileText className="w-3.5 h-3.5 shrink-0 text-[#2563EB] dark:text-[#60A5FA]" />;
    case 'pptx':
      return <Presentation className="w-3.5 h-3.5 shrink-0 text-[#C2410C] dark:text-[#FB923C]" />;
    case 'csv':
      return <Table2 className="w-3.5 h-3.5 shrink-0 text-[#0F766E] dark:text-[#2DD4BF]" />;
    case 'code':
      return <FileCode2 className="w-3.5 h-3.5 shrink-0 text-[#7C3AED] dark:text-[#C084FC]" />;
    case 'svg':
      return <Shapes className="w-3.5 h-3.5 shrink-0 text-[#B45309] dark:text-[#FBBF24]" />;
    case 'image':
      return <FileImage className="w-3.5 h-3.5 shrink-0 text-[#0369A1] dark:text-[#38BDF8]" />;
    default:
      return <FileText className="w-3.5 h-3.5 shrink-0 text-[#7A776F] dark:text-[#8E95A5]" />;
  }
}

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  activeTab,
  onChangeTab,
  files,
  activeFileId,
  focusedFile,
  focusedDocOutline,
  activeMarkdownFile,
  activeMarkdownHeadings,
  activePdfFile,
  activePdfPage,
  onSelectFile,
  onSelectHeading,
  onSelectPdfPage,
  onSelectDocumentSection,
  onSelectSearchResult,
}) => {
  const [sidebarThumbs, setSidebarThumbs] = useState<Record<number, string>>({});
  const [pdfOutline, setPdfOutline] = useState<PdfOutlineResult>({
    source: 'none',
    items: [],
  });
  const [pdfOutlineLoading, setPdfOutlineLoading] = useState(false);
  const [collapsedOutlineIds, setCollapsedOutlineIds] = useState<Set<string>>(() => new Set());

  // Winc Workspace-Wide Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchUseRegex, setSearchUseRegex] = useState(false);
  const [pdfSearchGroups, setPdfSearchGroups] = useState<
    Array<{
      fileId: string;
      fileName: string;
      matches: Array<{ pageNumber: number; preview: string }>;
    }>
  >([]);
  const [pdfSearching, setPdfSearching] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen && activeTab === 'search') {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [activeTab, isOpen]);

  // Synchronous full-text search across Markdown, TXT, CSV, Code, SVG files
  const textSearchResult = useMemo(() => {
    const q = searchQuery.trim();
    if (!q || activeTab !== 'search') {
      return { groups: [], regexError: null as string | null };
    }

    const groups: Array<{
      file: WorkspaceFile;
      matches: Array<{ lineNumber: number; preview: string }>;
      totalCount: number;
    }> = [];
    let regexError: string | null = null;

    for (const file of files) {
      const sourceText =
        file.kind === 'markdown'
          ? file.markdownContent ?? ''
          : file.kind === 'code' || file.kind === 'svg' || file.kind === 'csv' || file.kind === 'txt'
            ? file.textContent ?? ''
            : '';
      if (!sourceText) continue;

      const res = findTextMatches(sourceText, q, {
        caseSensitive: searchCaseSensitive,
        useRegex: searchUseRegex,
      });
      if (res.regexError) {
        regexError = res.regexError;
        break;
      }
      if (res.matches.length > 0) {
        // Deduplicate by line number for crisp list display
        const seenLines = new Set<number>();
        const uniqueMatches: Array<{ lineNumber: number; preview: string }> = [];
        for (const m of res.matches) {
          if (seenLines.has(m.lineNumber)) continue;
          seenLines.add(m.lineNumber);
          uniqueMatches.push({ lineNumber: m.lineNumber, preview: m.linePreview });
          if (uniqueMatches.length >= 12) break;
        }
        groups.push({ file, matches: uniqueMatches, totalCount: res.matches.length });
      }
    }

    return { groups, regexError };
  }, [activeTab, files, searchCaseSensitive, searchQuery, searchUseRegex]);

  // Async full-text search across open PDF files via decoupled IPdfEngine
  useEffect(() => {
    const q = searchQuery.trim();
    if (!isOpen || activeTab !== 'search' || q.length < 2 || searchUseRegex) {
      setPdfSearchGroups([]);
      setPdfSearching(false);
      return;
    }

    let cancelled = false;
    setPdfSearching(true);

    const timer = window.setTimeout(async () => {
      const pdfFiles = files.filter((f) => f.kind === 'pdf' && f.pdfBytes);
      const nextGroups: Array<{
        fileId: string;
        fileName: string;
        matches: Array<{ pageNumber: number; preview: string }>;
      }> = [];

      for (const pdf of pdfFiles) {
        if (cancelled) return;
        try {
          await pdfEngine.loadDocument(pdf.id, pdf.pdfBytes!, pdf.revision);
          const hits = await pdfEngine.searchDocumentText(pdf.id, q);
          if (hits.length > 0) {
            nextGroups.push({
              fileId: pdf.id,
              fileName: pdf.name,
              matches: hits.slice(0, 12).map((h) => ({
                pageNumber: h.pageNumber,
                preview: h.snippet,
              })),
            });
          }
        } catch {
          // Skip unreadable PDF
        }
      }

      if (!cancelled) {
        setPdfSearchGroups(nextGroups);
        setPdfSearching(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab, files, isOpen, searchQuery, searchUseRegex]);

  const focusedFileKind = focusedFile?.kind ?? null;
  const isFocusedRichDoc =
    focusedFileKind === 'epub' ||
    focusedFileKind === 'fb2' ||
    focusedFileKind === 'txt' ||
    focusedFileKind === 'docx' ||
    focusedFileKind === 'pptx';

  // Outline panel automatically tracks the focused pane's document kind,
  // while allowing 1-click switching when both PDF and Markdown are open side-by-side.
  const [outlineViewKind, setOutlineViewKind] = useState<'pdf' | 'markdown'>(() =>
    focusedFileKind === 'pdf' ? 'pdf' : activePdfFile ? 'pdf' : 'markdown'
  );

  useEffect(() => {
    if (focusedFileKind === 'pdf' || focusedFileKind === 'markdown') {
      setOutlineViewKind(focusedFileKind);
    }
  }, [focusedFileKind]);

  // If the selected outline kind no longer has an open file, fall back gracefully
  const resolvedOutlineKind: 'pdf' | 'markdown' = useMemo(() => {
    if (outlineViewKind === 'pdf' && activePdfFile) return 'pdf';
    if (outlineViewKind === 'markdown' && activeMarkdownFile) return 'markdown';
    if (activePdfFile) return 'pdf';
    return 'markdown';
  }, [activeMarkdownFile, activePdfFile, outlineViewKind]);

  // Load PDF outline via decoupled IPdfEngine when Outline tab is open
  useEffect(() => {
    if (!isOpen || activeTab !== 'outline' || !activePdfFile?.pdfBytes) {
      if (!activePdfFile) {
        setPdfOutline({ source: 'none', items: [] });
      }
      return;
    }
    let cancelled = false;
    setPdfOutlineLoading(true);

    const loadOutline = async () => {
      try {
        await pdfEngine.loadDocument(
          activePdfFile.id,
          activePdfFile.pdfBytes!,
          activePdfFile.revision
        );
        const result = await pdfEngine.getDocumentOutline(activePdfFile.id);
        if (!cancelled) {
          setPdfOutline(result);
        }
      } catch {
        if (!cancelled) {
          setPdfOutline({ source: 'none', items: [] });
        }
      } finally {
        if (!cancelled) {
          setPdfOutlineLoading(false);
        }
      }
    };

    loadOutline();
    return () => {
      cancelled = true;
    };
  }, [activePdfFile?.id, activePdfFile?.pdfBytes, activePdfFile?.revision, activeTab, isOpen]);

  // Lazily render sidebar thumbnails only when thumbnail panel is open
  useEffect(() => {
    if (!isOpen || activeTab !== 'thumbnails' || !activePdfFile?.pdfBytes) return;
    let cancelled = false;
    setSidebarThumbs({});

    const loadThumbs = async () => {
      const meta = await pdfEngine.loadDocument(
        activePdfFile.id,
        activePdfFile.pdfBytes!,
        activePdfFile.revision
      );
      for (let p = 1; p <= meta.pageCount; p += 1) {
        if (cancelled) return;
        const url = await pdfEngine.renderThumbnailDataUrl(activePdfFile.id, p, 170);
        if (!cancelled && url) {
          setSidebarThumbs((prev) => ({ ...prev, [p]: url }));
        }
      }
    };
    loadThumbs();
    return () => {
      cancelled = true;
    };
  }, [activePdfFile?.id, activePdfFile?.pdfBytes, activePdfFile?.revision, activeTab, isOpen]);

  const activePdfOutlineId = useMemo(
    () => findActivePdfOutlineId(pdfOutline.items, activePdfPage),
    [activePdfPage, pdfOutline.items]
  );

  const toggleOutlineCollapse = (id: string) => {
    setCollapsedOutlineIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!isOpen) return null;

  const hasBothKinds = Boolean(activePdfFile && activeMarkdownFile);

  return (
    <aside
      aria-label="工作台侧边栏"
      className="w-[264px] shrink-0 h-full flex flex-col border-r border-[#E5E3DC] dark:border-[#242731] bg-[#F5F4EF] dark:bg-[#16181D]"
    >
      {/* Segmented Sidebar Tab Switcher (Files / Outline / Thumbnails / Workspace Search) */}
      <div className="px-2 pt-2.5 pb-2 border-b border-[#E7E5DE] dark:border-[#232631]">
        <div
          className="grid grid-cols-4 gap-0.5 p-0.5 rounded-md bg-[#EAE7DF] dark:bg-[#1F222B]"
          role="tablist"
          aria-label="侧边栏视图切换"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'files'}
            onClick={() => onChangeTab('files')}
            className={`inline-flex items-center justify-center gap-1 py-1.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
              activeTab === 'files'
                ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-xs'
                : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
            }`}
          >
            <FolderOpen className="w-3 h-3 shrink-0" />
            <span>文件</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'outline'}
            onClick={() => onChangeTab('outline')}
            className={`inline-flex items-center justify-center gap-1 py-1.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
              activeTab === 'outline'
                ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-xs'
                : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
            }`}
          >
            <ListTree className="w-3 h-3 shrink-0" />
            <span>大纲</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'thumbnails'}
            onClick={() => onChangeTab('thumbnails')}
            className={`inline-flex items-center justify-center gap-1 py-1.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
              activeTab === 'thumbnails'
                ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-xs'
                : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
            }`}
          >
            <Images className="w-3 h-3 shrink-0" />
            <span>缩略图</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'search'}
            onClick={() => onChangeTab('search')}
            title="工作区全局搜索 (Ctrl+Shift+F)"
            className={`inline-flex items-center justify-center gap-1 py-1.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
              activeTab === 'search'
                ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-xs'
                : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
            }`}
          >
            <Search className="w-3 h-3 shrink-0" />
            <span>搜索</span>
          </button>
        </div>
      </div>

      {/* Panel Body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-3">
        {activeTab === 'files' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-medium text-[#6E6B63] dark:text-[#8E95A5]">
                文档列表 ({files.length})
              </span>
            </div>

            <ul className="space-y-0.5" aria-label="已打开文件列表">
              {files.map((file) => {
                const isCurrent = file.id === activeFileId;
                return (
                  <li key={file.id}>
                    <button
                      type="button"
                      onClick={() => onSelectFile(file.id)}
                      className={`w-full flex items-center gap-2 px-2 py-2 rounded-md text-left text-[13px] transition-colors ${
                        isCurrent
                          ? 'bg-white dark:bg-[#21242E] text-[#1C1B18] dark:text-white font-medium border border-[#E2DFD7] dark:border-[#2E3240]'
                          : 'text-[#4F4D46] dark:text-[#A4ABB9] hover:bg-[#ECEAE2] dark:hover:bg-[#1E212A] border border-transparent'
                      }`}
                    >
                      {renderFileKindIcon(file.kind)}
                      <span className="truncate flex-1">{file.name}</span>
                      {file.isDirty && (
                        <span
                          className="text-[11px] font-mono text-amber-600 dark:text-amber-400 shrink-0"
                          title="有未保存修改"
                        >
                          *
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {activeTab === 'outline' && (
          <div className="space-y-2.5">
            {isFocusedRichDoc && focusedFile ? (
              <div className="space-y-2">
                <div className="px-1 text-xs font-medium text-[#6E6B63] dark:text-[#8E95A5] truncate">
                  {focusedFile.name}
                </div>
                {focusedDocOutline.length === 0 ? (
                  <p className="px-1 py-4 text-xs text-[#8A867D] dark:text-[#747B8C] leading-relaxed">
                    当前文档未检测到目录章节。
                  </p>
                ) : (
                  <nav aria-label="文档目录大纲" className="space-y-0.5">
                    {focusedDocOutline.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          onSelectDocumentSection(focusedFile.id, item.targetIndex)
                        }
                        style={{ paddingLeft: `${Math.min(Math.max(item.level - 1, 0), 3) * 12 + 8}px` }}
                        className="w-full text-left pr-2 py-1.5 rounded text-[12.5px] text-[#4A4842] dark:text-[#AEB5C4] hover:bg-[#ECEAE2] dark:hover:bg-[#1F222C] hover:text-[#1C1B18] dark:hover:text-white transition-colors truncate"
                      >
                        {item.title}
                      </button>
                    ))}
                  </nav>
                )}
              </div>
            ) : (
              <>
                {/* Switch seamlessly between PDF outline and Markdown outline when both are visible */}
                {hasBothKinds && (
                  <div
                    className="grid grid-cols-2 gap-1 p-0.5 rounded-md bg-[#EAE7DF] dark:bg-[#1F222B]"
                    role="tablist"
                    aria-label="大纲文档类型切换"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={resolvedOutlineKind === 'pdf'}
                      onClick={() => setOutlineViewKind('pdf')}
                      className={`inline-flex items-center justify-center gap-1 py-1 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                        resolvedOutlineKind === 'pdf'
                          ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-xs'
                          : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
                      }`}
                    >
                      <BookOpen className="w-3 h-3" />
                      <span>PDF 大纲</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={resolvedOutlineKind === 'markdown'}
                      onClick={() => setOutlineViewKind('markdown')}
                      className={`inline-flex items-center justify-center gap-1 py-1 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                        resolvedOutlineKind === 'markdown'
                          ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-xs'
                          : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
                      }`}
                    >
                      <FileText className="w-3 h-3" />
                      <span>Markdown</span>
                    </button>
                  </div>
                )}

                {resolvedOutlineKind === 'pdf' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-xs font-medium text-[#6E6B63] dark:text-[#8E95A5] truncate">
                    {activePdfFile ? activePdfFile.name : 'PDF 目录大纲'}
                  </span>
                  {pdfOutline.source === 'extracted' && (
                    <span className="text-[10.5px] text-[#8A867D] dark:text-[#747B8C] shrink-0">
                      智能提取
                    </span>
                  )}
                </div>

                {!activePdfFile ? (
                  <p className="px-1 py-4 text-xs text-[#8A867D] dark:text-[#747B8C] leading-relaxed">
                    请打开任意 PDF 文档以查看书签目录大纲。
                  </p>
                ) : pdfOutlineLoading ? (
                  <p className="px-1 py-4 text-xs font-mono text-[#8A867D] dark:text-[#747B8C]">
                    正在解析 PDF 目录...
                  </p>
                ) : pdfOutline.items.length === 0 ? (
                  <p className="px-1 py-4 text-xs text-[#8A867D] dark:text-[#747B8C] leading-relaxed">
                    当前 PDF 未嵌入书签目录，也未检测到明显标题，可切换至「缩略图」按页浏览。
                  </p>
                ) : (
                  <nav aria-label="PDF 目录大纲" className="space-y-0.5">
                    <PdfOutlineTree
                      items={pdfOutline.items}
                      depth={0}
                      activeItemId={activePdfOutlineId}
                      collapsedIds={collapsedOutlineIds}
                      onToggleCollapse={toggleOutlineCollapse}
                      onJumpToPage={onSelectPdfPage}
                    />
                  </nav>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="px-1 space-y-0.5">
                  <div className="text-xs font-medium text-[#6E6B63] dark:text-[#8E95A5] truncate">
                    {activeMarkdownFile ? activeMarkdownFile.name : 'Markdown 目录大纲'}
                  </div>
                  {activeMarkdownFile && (
                    <div className="text-[11px] font-mono tabular-nums text-[#8A867D] dark:text-[#747B8C]">
                      {activeMarkdownHeadings.length} 个标题 · 约{' '}
                      {computeDocumentStats(activeMarkdownFile.markdownContent ?? '').readMinutes}{' '}
                      分钟阅读
                    </div>
                  )}
                </div>
                {activeMarkdownHeadings.length === 0 ? (
                  <p className="px-1 py-4 text-xs text-[#8A867D] dark:text-[#747B8C] leading-relaxed">
                    当前 Markdown 文档尚未包含标题。
                  </p>
                ) : (
                  <nav aria-label="Markdown 大纲目录" className="space-y-0.5">
                    {activeMarkdownHeadings.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => onSelectHeading(h.id)}
                        style={{ paddingLeft: `${Math.min(h.level - 1, 4) * 12 + 8}px` }}
                        className="w-full text-left pr-2 py-1.5 rounded text-[12.5px] text-[#4A4842] dark:text-[#AEB5C4] hover:bg-[#ECEAE2] dark:hover:bg-[#1F222C] hover:text-[#1C1B18] dark:hover:text-white transition-colors truncate"
                      >
                        {h.text}
                      </button>
                    ))}
                  </nav>
                )}
              </div>
            )}
              </>
            )}
          </div>
        )}

        {activeTab === 'thumbnails' && (
          <div className="space-y-3">
            <div className="px-1 text-xs font-medium text-[#6E6B63] dark:text-[#8E95A5]">
              {activePdfFile
                ? `${activePdfFile.name} · ${activePdfFile.pdfPageCount ?? '—'} 页`
                : 'PDF 页面缩略图'}
            </div>
            {!activePdfFile ? (
              <p className="px-1 py-4 text-xs text-[#8A867D] dark:text-[#747B8C] leading-relaxed">
                请聚焦或打开任意 PDF 标签页以浏览缩略图。
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 px-1">
                {Array.from(
                  { length: activePdfFile.pdfPageCount ?? 0 },
                  (_, idx) => idx + 1
                ).map((pageNum) => {
                  const isCurrent = pageNum === activePdfPage;
                  const url = sidebarThumbs[pageNum];
                  return (
                    <button
                      key={pageNum}
                      type="button"
                      onClick={() => onSelectPdfPage(pageNum)}
                      className={`group flex flex-col items-center gap-1.5 p-2 rounded-md border transition-colors ${
                        isCurrent
                          ? 'border-[#3B5BDB] dark:border-[#6C8CFF] bg-white dark:bg-[#20232D]'
                          : 'border-[#E2DFD7] dark:border-[#262A35] bg-white/80 dark:bg-[#191B22] hover:border-[#C5C1B5]'
                      }`}
                    >
                      <div className="w-full aspect-[1/1.35] rounded bg-[#EFECE5] dark:bg-[#12141A] overflow-hidden flex items-center justify-center">
                        {url ? (
                          <img
                            src={url}
                            alt={`第 ${pageNum} 页`}
                            className="max-w-full max-h-full object-contain"
                          />
                        ) : (
                          <span className="text-[11px] font-mono text-[#9A968D]">
                            P{pageNum}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-[#5C5952] dark:text-[#9CA3B4]">
                        第 {pageNum} 页
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'search' && (
          <div className="space-y-3" data-testid="workspace-search-panel">
            <div className="space-y-1.5">
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-[#8A867D] dark:text-[#747B8C] absolute left-2.5 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索全部文档与 PDF..."
                  aria-label="工作区全局搜索"
                  className="w-full h-8 pl-8 pr-7 text-xs rounded-md border border-[#DCD9D0] dark:border-[#2C303D] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#3B5BDB]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="清空搜索词"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-1.5 p-0.5 rounded text-[#8A867D] hover:text-[#1C1B18] dark:hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-1.5 px-0.5">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-pressed={searchCaseSensitive}
                    onClick={() => setSearchCaseSensitive((v) => !v)}
                    title="区分大小写"
                    className={`px-1.5 py-0.5 rounded text-[11px] font-mono border transition-colors ${
                      searchCaseSensitive
                        ? 'border-[#3B5BDB] bg-[#3B5BDB]/12 text-[#3B5BDB] dark:text-[#8DA8FF]'
                        : 'border-[#DCD9D0] dark:border-[#2C303D] text-[#6E6B63] dark:text-[#8E95A5]'
                    }`}
                  >
                    Aa
                  </button>
                  <button
                    type="button"
                    aria-pressed={searchUseRegex}
                    onClick={() => setSearchUseRegex((v) => !v)}
                    title="正则表达式匹配（仅文本类文件）"
                    className={`px-1.5 py-0.5 rounded text-[11px] font-mono border transition-colors ${
                      searchUseRegex
                        ? 'border-[#3B5BDB] bg-[#3B5BDB]/12 text-[#3B5BDB] dark:text-[#8DA8FF]'
                        : 'border-[#DCD9D0] dark:border-[#2C303D] text-[#6E6B63] dark:text-[#8E95A5]'
                    }`}
                  >
                    .*
                  </button>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-[#8A867D] dark:text-[#747B8C]">
                  {searchQuery.trim()
                    ? `${
                        textSearchResult.groups.reduce((sum, g) => sum + g.totalCount, 0) +
                        pdfSearchGroups.reduce((sum, g) => sum + g.matches.length, 0)
                      } 处命中`
                    : 'Ctrl+Shift+F'}
                </span>
              </div>
            </div>

            {textSearchResult.regexError ? (
              <p className="px-1 text-xs text-rose-600 dark:text-rose-400">
                正则语法错误：{textSearchResult.regexError}
              </p>
            ) : !searchQuery.trim() ? (
              <p className="px-1 py-4 text-xs text-[#8A867D] dark:text-[#747B8C] leading-relaxed">
                跨工作区实时检索已打开的 Markdown、PDF、CSV、SVG 与代码文件，点击命中项直接在当前聚焦窗格打开并跳转。
              </p>
            ) : textSearchResult.groups.length === 0 &&
              pdfSearchGroups.length === 0 &&
              !pdfSearching ? (
              <p className="px-1 py-4 text-xs text-[#8A867D] dark:text-[#747B8C]">
                未找到包含「{searchQuery.trim()}」的文档片段。
              </p>
            ) : (
              <div className="space-y-3">
                {textSearchResult.groups.map((group) => (
                  <div
                    key={group.file.id}
                    className="rounded-md border border-[#E5E3DC] dark:border-[#252935] bg-white/80 dark:bg-[#1A1D24] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectFile(group.file.id)}
                      className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left bg-[#FAF9F6] dark:bg-[#1E212B] border-b border-[#ECEAE3] dark:border-[#252935]"
                    >
                      <span className="flex items-center gap-1.5 min-w-0 text-xs font-medium text-[#1C1B18] dark:text-white">
                        {renderFileKindIcon(group.file.kind)}
                        <span className="truncate">{group.file.name}</span>
                      </span>
                      <span className="text-[10.5px] font-mono tabular-nums text-[#7A776F] dark:text-[#8E95A5] shrink-0">
                        {group.totalCount}
                      </span>
                    </button>
                    <div className="divide-y divide-[#F0EFEA] dark:divide-[#232733]">
                      {group.matches.map((m) => (
                        <button
                          key={`${group.file.id}-L${m.lineNumber}`}
                          type="button"
                          onClick={() => {
                            if (onSelectSearchResult) {
                              onSelectSearchResult(group.file.id, {
                                kind: 'line',
                                line: m.lineNumber,
                              });
                            } else {
                              onSelectFile(group.file.id);
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-left hover:bg-[#F3F2EC] dark:hover:bg-[#232734] transition-colors flex items-start gap-2"
                        >
                          <span className="text-[10.5px] font-mono tabular-nums text-[#3B5BDB] dark:text-[#8DA8FF] shrink-0 mt-0.5">
                            L{m.lineNumber}
                          </span>
                          <span className="text-[11.5px] text-[#4E4B44] dark:text-[#C4CBD8] line-clamp-2 break-all">
                            {m.preview}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}

                {pdfSearchGroups.map((group) => (
                  <div
                    key={group.fileId}
                    className="rounded-md border border-[#E5E3DC] dark:border-[#252935] bg-white/80 dark:bg-[#1A1D24] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectFile(group.fileId)}
                      className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left bg-[#FAF9F6] dark:bg-[#1E212B] border-b border-[#ECEAE3] dark:border-[#252935]"
                    >
                      <span className="flex items-center gap-1.5 min-w-0 text-xs font-medium text-[#1C1B18] dark:text-white">
                        {renderFileKindIcon('pdf')}
                        <span className="truncate">{group.fileName}</span>
                      </span>
                      <span className="text-[10.5px] font-mono tabular-nums text-[#7A776F] dark:text-[#8E95A5] shrink-0">
                        {group.matches.length} 页
                      </span>
                    </button>
                    <div className="divide-y divide-[#F0EFEA] dark:divide-[#232733]">
                      {group.matches.map((m) => (
                        <button
                          key={`${group.fileId}-P${m.pageNumber}`}
                          type="button"
                          onClick={() => {
                            if (onSelectSearchResult) {
                              onSelectSearchResult(group.fileId, {
                                kind: 'page',
                                page: m.pageNumber,
                              });
                            } else {
                              onSelectFile(group.fileId);
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-left hover:bg-[#F3F2EC] dark:hover:bg-[#232734] transition-colors flex items-start gap-2"
                        >
                          <span className="text-[10.5px] font-mono tabular-nums text-[#2B6E5C] dark:text-[#6EE7B7] shrink-0 mt-0.5">
                            P{m.pageNumber}
                          </span>
                          <span className="text-[11.5px] text-[#4E4B44] dark:text-[#C4CBD8] line-clamp-2 break-all">
                            {m.preview}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}

                {pdfSearching && (
                  <p className="px-1 text-[11px] font-mono text-[#8A867D] dark:text-[#747B8C]">
                    正在检索 PDF 正文...
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};

interface PdfOutlineTreeProps {
  items: PdfOutlineItem[];
  depth: number;
  activeItemId: string | null;
  collapsedIds: Set<string>;
  onToggleCollapse: (id: string) => void;
  onJumpToPage: (pageNumber: number) => void;
}

const PdfOutlineTree: React.FC<PdfOutlineTreeProps> = ({
  items,
  depth,
  activeItemId,
  collapsedIds,
  onToggleCollapse,
  onJumpToPage,
}) => {
  return (
    <>
      {items.map((item) => {
        const hasChildren = item.items.length > 0;
        const isCollapsed = collapsedIds.has(item.id);
        const isActive = item.id === activeItemId;

        return (
          <div key={item.id}>
            <div
              style={{ paddingLeft: `${Math.min(depth, 4) * 12 + 4}px` }}
              className={`group flex items-center gap-1 pr-1.5 py-1 rounded text-[12.5px] transition-colors ${
                isActive
                  ? 'bg-white dark:bg-[#21242E] text-[#1C1B18] dark:text-white font-medium'
                  : 'text-[#4A4842] dark:text-[#AEB5C4] hover:bg-[#ECEAE2] dark:hover:bg-[#1F222C] hover:text-[#1C1B18] dark:hover:text-white'
              }`}
            >
              {hasChildren ? (
                <button
                  type="button"
                  aria-label={isCollapsed ? `展开 ${item.title}` : `折叠 ${item.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleCollapse(item.id);
                  }}
                  className="p-0.5 rounded text-[#7A776F] dark:text-[#848B9B] hover:text-[#1C1B18] dark:hover:text-white shrink-0"
                >
                  {isCollapsed ? (
                    <ChevronRight className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              ) : (
                <span className="w-4 shrink-0" aria-hidden="true" />
              )}

              <button
                type="button"
                disabled={item.pageNumber === null}
                onClick={() => {
                  if (item.pageNumber !== null) {
                    onJumpToPage(item.pageNumber);
                  }
                }}
                className="flex items-center justify-between gap-2 min-w-0 flex-1 text-left py-0.5 focus:outline-none disabled:opacity-60"
                title={item.title}
              >
                <span className="truncate">{item.title}</span>
                {item.pageNumber !== null && (
                  <span className="text-[11px] font-mono tabular-nums text-[#8A867D] dark:text-[#747B8C] shrink-0">
                    P{item.pageNumber}
                  </span>
                )}
              </button>
            </div>

            {hasChildren && !isCollapsed && (
              <PdfOutlineTree
                items={item.items}
                depth={depth + 1}
                activeItemId={activeItemId}
                collapsedIds={collapsedIds}
                onToggleCollapse={onToggleCollapse}
                onJumpToPage={onJumpToPage}
              />
            )}
          </div>
        );
      })}
    </>
  );
};
