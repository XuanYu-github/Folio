import React, { useEffect, useState } from 'react';
import {
  FileText,
  BookOpen,
  ListTree,
  Images,
  FolderOpen,
  Plus,
} from 'lucide-react';
import type { MarkdownHeading, SidebarTab, WorkspaceFile } from '../types';
import { pdfEngine } from '../services/pdfEngine';

interface SidebarProps {
  isOpen: boolean;
  activeTab: SidebarTab;
  onChangeTab: (tab: SidebarTab) => void;
  files: WorkspaceFile[];
  activeFileId: string | null;
  activeMarkdownHeadings: MarkdownHeading[];
  activePdfFile: WorkspaceFile | null;
  activePdfPage: number;
  onSelectFile: (fileId: string) => void;
  onOpenLocalFiles: () => void;
  onCreateNewMarkdown: () => void;
  onSelectHeading: (headingId: string) => void;
  onSelectPdfPage: (pageNumber: number) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  activeTab,
  onChangeTab,
  files,
  activeFileId,
  activeMarkdownHeadings,
  activePdfFile,
  activePdfPage,
  onSelectFile,
  onOpenLocalFiles,
  onCreateNewMarkdown,
  onSelectHeading,
  onSelectPdfPage,
}) => {
  const [sidebarThumbs, setSidebarThumbs] = useState<Record<number, string>>({});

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

  if (!isOpen) return null;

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
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-medium text-[#6E6B63] dark:text-[#8E95A5]">
                已打开文档 ({files.length})
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onCreateNewMarkdown}
                  title="在当前聚焦窗格新建 Markdown"
                  aria-label="新建 Markdown"
                  className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#E7E4DC] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onOpenLocalFiles}
                  title="打开本地 PDF 或 Markdown"
                  aria-label="打开本地文件"
                  className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#E7E4DC] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              </div>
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
                      {file.kind === 'pdf' ? (
                        <BookOpen className="w-3.5 h-3.5 shrink-0 text-[#3B5BDB] dark:text-[#7C9BFF]" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 shrink-0 text-[#7A776F] dark:text-[#8E95A5]" />
                      )}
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

            <p className="px-1.5 pt-2 text-[11px] leading-relaxed text-[#8A867D] dark:text-[#747B8C]">
              点击文件始终在当前聚焦的窗格中打开，不改变现有分屏顺序。也可直接拖入本地 .pdf / .md 文件。
            </p>
          </div>
        )}

        {activeTab === 'outline' && (
          <div className="space-y-2">
            <div className="px-1 text-xs font-medium text-[#6E6B63] dark:text-[#8E95A5]">
              Markdown 目录大纲
            </div>
            {activeMarkdownHeadings.length === 0 ? (
              <p className="px-1 py-4 text-xs text-[#8A867D] dark:text-[#747B8C] leading-relaxed">
                当前聚焦窗格未打开 Markdown 文档，或文档中尚未包含标题。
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
