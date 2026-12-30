import React, { useEffect, useMemo, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileText,
  FolderOpen,
  Images,
  ListTree,
  Presentation,
  Table2,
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
}) => {
  const [sidebarThumbs, setSidebarThumbs] = useState<Record<number, string>>({});
  const [pdfOutline, setPdfOutline] = useState<PdfOutlineResult>({
    source: 'none',
    items: [],
  });
  const [pdfOutlineLoading, setPdfOutlineLoading] = useState(false);
  const [collapsedOutlineIds, setCollapsedOutlineIds] = useState<Set<string>>(() => new Set());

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
      className="w-[248px] shrink-0 h-full flex flex-col border-r border-[#E5E3DC] dark:border-[#242731] bg-[#F5F4EF] dark:bg-[#16181D]"
    >
      {/* Segmented Sidebar Tab Switcher */}
      <div className="px-2.5 pt-2.5 pb-2 border-b border-[#E7E5DE] dark:border-[#232631]">
        <div
          className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-[#EAE7DF] dark:bg-[#1F222B]"
          role="tablist"
          aria-label="侧边栏视图切换"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'files'}
            onClick={() => onChangeTab('files')}
            className={`inline-flex items-center justify-center gap-1 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              activeTab === 'files'
                ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-xs'
                : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>文件</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'outline'}
            onClick={() => onChangeTab('outline')}
            className={`inline-flex items-center justify-center gap-1 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              activeTab === 'outline'
                ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-xs'
                : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
            }`}
          >
            <ListTree className="w-3.5 h-3.5" />
            <span>大纲</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'thumbnails'}
            onClick={() => onChangeTab('thumbnails')}
            className={`inline-flex items-center justify-center gap-1 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              activeTab === 'thumbnails'
                ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-xs'
                : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
            }`}
          >
            <Images className="w-3.5 h-3.5" />
            <span>缩略图</span>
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
                <div className="px-1 text-xs font-medium text-[#6E6B63] dark:text-[#8E95A5] truncate">
                  {activeMarkdownFile ? activeMarkdownFile.name : 'Markdown 目录大纲'}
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
