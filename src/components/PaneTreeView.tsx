import React, { useRef, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Columns2,
  FileCode2,
  FileImage,
  FileText,
  FolderOpen,
  MoonStar,
  Plus,
  Presentation,
  Rows2,
  Shapes,
  Table2,
  X,
} from 'lucide-react';
import type {
  DocumentOutlineItem,
  FileKind,
  LeafPaneNode,
  PaneNode,
  PdfAnnotation,
  PdfRevisionCheckpoint,
  SplitDirection,
  TabViewSnapshot,
  WorkspaceFile,
} from '../types';
import { MarkdownEditor } from './MarkdownEditor';
import { PdfReader } from './PdfReader';
import { EbookReader } from './EbookReader';
import { DocxPreviewer } from './DocxPreviewer';
import { PptxPreviewer } from './PptxPreviewer';
import { CsvViewer } from './CsvViewer';
import { CodeSvgEditor } from './CodeSvgEditor';
import { ImagePreviewer } from './ImagePreviewer';

interface PaneTreeViewProps {
  node: PaneNode;
  activePaneId: string;
  lockPaneOrder: boolean;
  filesById: Record<string, WorkspaceFile>;
  syncScrollState: { sourceTabId: string; ratio: number; seq: number } | null;
  headingScrollRequest: { fileId: string; headingId: string; seq: number } | null;
  lineJumpRequest?: { fileId: string; line: number; seq: number } | null;
  pdfJumpRequest: { fileId: string; page: number; seq: number } | null;
  documentSectionRequest: { fileId: string; targetIndex: number; seq: number } | null;
  onFocusPane: (paneId: string) => void;
  onSelectTab: (paneId: string, tabId: string) => void;
  onCloseTab: (paneId: string, tabId: string) => void;
  onSplitPane: (paneId: string, direction: SplitDirection) => void;
  onMoveTab: (
    sourcePaneId: string,
    tabId: string,
    targetPaneId: string,
    targetIndex?: number
  ) => void;
  onResizeSplit: (splitId: string, ratio: number) => void;
  onUpdateSnapshot: (tabId: string, patch: Partial<TabViewSnapshot>) => void;
  onEmitSyncScroll: (sourceTabId: string, ratio: number) => void;
  onChangeMarkdown: (fileId: string, content: string) => void;
  onChangeTextContent?: (fileId: string, content: string) => void;
  onSaveFile: (fileId: string) => void;
  onPdfLoaded: (fileId: string, pageCount: number) => void;
  onApplyEditedPdf: (
    fileId: string,
    nextBytes: Uint8Array,
    pageCount: number,
    checkpointLabel?: string
  ) => void;
  onRestorePdfCheckpoint?: (fileId: string, checkpoint: PdfRevisionCheckpoint) => void;
  onUpdateAnnotations: (fileId: string, annotations: PdfAnnotation[]) => void;
  onExportAnnotationsNote: (title: string, markdown: string) => void;
  onOpenExtractedPdf: (name: string, bytes: Uint8Array) => void;
  onOutlineReady: (fileId: string, outline: DocumentOutlineItem[]) => void;
  onOpenLocalFilesInPane: (paneId: string) => void;
  onCreateNewMarkdownInPane: (paneId: string) => void;
  onNotify: (message: string) => void;
}

function renderTabKindIcon(kind: FileKind, isHibernated: boolean): React.ReactNode {
  const muted = isHibernated ? 'text-[#9A968D] dark:text-[#636B7C]' : '';
  switch (kind) {
    case 'pdf':
      return (
        <BookOpen
          className={`w-3.5 h-3.5 shrink-0 ${muted || 'text-[#3B5BDB] dark:text-[#7C9BFF]'}`}
        />
      );
    case 'epub':
    case 'fb2':
    case 'txt':
      return (
        <BookMarked
          className={`w-3.5 h-3.5 shrink-0 ${muted || 'text-[#2B6E5C] dark:text-[#6EE7B7]'}`}
        />
      );
    case 'docx':
      return (
        <FileText
          className={`w-3.5 h-3.5 shrink-0 ${muted || 'text-[#2563EB] dark:text-[#60A5FA]'}`}
        />
      );
    case 'pptx':
      return (
        <Presentation
          className={`w-3.5 h-3.5 shrink-0 ${muted || 'text-[#C2410C] dark:text-[#FB923C]'}`}
        />
      );
    case 'csv':
      return (
        <Table2
          className={`w-3.5 h-3.5 shrink-0 ${muted || 'text-[#0F766E] dark:text-[#2DD4BF]'}`}
        />
      );
    case 'code':
      return (
        <FileCode2
          className={`w-3.5 h-3.5 shrink-0 ${muted || 'text-[#7C3AED] dark:text-[#C084FC]'}`}
        />
      );
    case 'svg':
      return (
        <Shapes
          className={`w-3.5 h-3.5 shrink-0 ${muted || 'text-[#B45309] dark:text-[#FBBF24]'}`}
        />
      );
    case 'image':
      return (
        <FileImage
          className={`w-3.5 h-3.5 shrink-0 ${muted || 'text-[#0369A1] dark:text-[#38BDF8]'}`}
        />
      );
    default:
      return (
        <FileText
          className={`w-3.5 h-3.5 shrink-0 ${muted || 'text-[#7A776F] dark:text-[#8E95A5]'}`}
        />
      );
  }
}

export const PaneTreeView: React.FC<PaneTreeViewProps> = (props) => {
  const { node } = props;
  const containerRef = useRef<HTMLDivElement | null>(null);

  if (node.type === 'leaf') {
    return <LeafPaneView {...props} pane={node} />;
  }

  const isHorizontal = node.direction === 'horizontal';

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;

    const handleMove = (moveEvent: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (isHorizontal) {
        const nextRatio = (moveEvent.clientX - rect.left) / Math.max(rect.width, 1);
        props.onResizeSplit(node.id, nextRatio);
      } else {
        const nextRatio = (moveEvent.clientY - rect.top) / Math.max(rect.height, 1);
        props.onResizeSplit(node.id, nextRatio);
      }
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  return (
    <div
      ref={containerRef}
      className={`flex w-full h-full min-w-0 min-h-0 ${
        isHorizontal ? 'flex-row' : 'flex-col'
      }`}
    >
      <div
        className="min-w-0 min-h-0 overflow-hidden"
        style={{ flexBasis: `${node.ratio * 100}%`, flexGrow: 0, flexShrink: 0 }}
      >
        <PaneTreeView {...props} node={node.first} />
      </div>

      {/* Draggable Hairline Split Resizer */}
      <div
        role="separator"
        aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
        aria-label="调整分屏比例"
        onPointerDown={handleResizePointerDown}
        className={`relative shrink-0 bg-[#E5E3DC] dark:bg-[#242731] hover:bg-[#3B5BDB] dark:hover:bg-[#6C8CFF] transition-colors ${
          isHorizontal ? 'w-[3px] cursor-col-resize' : 'h-[3px] cursor-row-resize'
        }`}
      />

      <div className="flex-1 min-w-0 min-h-0 overflow-hidden">
        <PaneTreeView {...props} node={node.second} />
      </div>
    </div>
  );
};

interface LeafPaneViewProps extends Omit<PaneTreeViewProps, 'node'> {
  pane: LeafPaneNode;
}

const LeafPaneView: React.FC<LeafPaneViewProps> = ({
  pane,
  activePaneId,
  lockPaneOrder,
  filesById,
  syncScrollState,
  headingScrollRequest,
  lineJumpRequest,
  pdfJumpRequest,
  documentSectionRequest,
  onFocusPane,
  onSelectTab,
  onCloseTab,
  onSplitPane,
  onMoveTab,
  onUpdateSnapshot,
  onEmitSyncScroll,
  onChangeMarkdown,
  onChangeTextContent,
  onSaveFile,
  onPdfLoaded,
  onApplyEditedPdf,
  onRestorePdfCheckpoint,
  onUpdateAnnotations,
  onExportAnnotationsNote,
  onOpenExtractedPdf,
  onOutlineReady,
  onOpenLocalFilesInPane,
  onCreateNewMarkdownInPane,
  onNotify,
}) => {
  const isFocused = pane.id === activePaneId;
  const [isDragOverTabBar, setIsDragOverTabBar] = useState(false);

  const activeTab = pane.tabs.find((t) => t.id === pane.activeTabId) ?? null;
  const activeFile = activeTab ? filesById[activeTab.fileId] : null;

  const handleDropOnTabBar = (e: React.DragEvent, targetIndex?: number) => {
    e.preventDefault();
    setIsDragOverTabBar(false);
    const raw = e.dataTransfer.getData('application/x-folio-tab');
    if (!raw) return;
    try {
      const payload = JSON.parse(raw) as { sourcePaneId: string; tabId: string };
      onMoveTab(payload.sourcePaneId, payload.tabId, pane.id, targetIndex);
    } catch {
      // Ignore malformed drop
    }
  };

  const externalSyncForActiveTab =
    activeTab && syncScrollState && syncScrollState.sourceTabId !== activeTab.id
      ? syncScrollState
      : null;

  const headingReqForActive =
    activeFile &&
    headingScrollRequest &&
    headingScrollRequest.fileId === activeFile.id
      ? headingScrollRequest
      : null;

  const lineJumpForActive =
    activeFile && lineJumpRequest && lineJumpRequest.fileId === activeFile.id
      ? lineJumpRequest
      : null;

  const pdfJumpForActive =
    activeFile && pdfJumpRequest && pdfJumpRequest.fileId === activeFile.id
      ? pdfJumpRequest
      : null;

  const docSectionForActive =
    activeFile &&
    documentSectionRequest &&
    documentSectionRequest.fileId === activeFile.id
      ? documentSectionRequest
      : null;

  return (
    <section
      aria-label={`工作窗格 ${pane.id}`}
      data-testid={`pane-${pane.id}`}
      data-active-pane={isFocused ? 'true' : 'false'}
      onMouseDown={() => {
        if (!isFocused) onFocusPane(pane.id);
      }}
      className={`flex flex-col w-full h-full min-w-0 min-h-0 bg-white dark:bg-[#15171C] transition-colors ${
        isFocused ? 'ring-1 ring-inset ring-[#3B5BDB]/30 dark:ring-[#6C8CFF]/35' : ''
      }`}
    >
      {/* Independent Peer Pane Tab Bar */}
      <div
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-folio-tab')) {
            e.preventDefault();
            setIsDragOverTabBar(true);
          }
        }}
        onDragLeave={() => setIsDragOverTabBar(false)}
        onDrop={(e) => handleDropOnTabBar(e)}
        className={`flex items-center justify-between h-9 px-1.5 border-b shrink-0 transition-colors ${
          isDragOverTabBar
            ? 'bg-[#3B5BDB]/10 border-[#3B5BDB]'
            : isFocused
              ? 'bg-[#F3F2EC] dark:bg-[#1A1D24] border-[#E2DFD7] dark:border-[#262A35]'
              : 'bg-[#F8F7F3] dark:bg-[#15171C] border-[#EAE8E1] dark:border-[#21242E]'
        }`}
      >
        <div
          className="flex items-center gap-0.5 overflow-x-auto min-w-0 flex-1 h-full"
          role="tablist"
          aria-label="窗格标签页"
        >
          {pane.tabs.map((tab, idx) => {
            const tabFile = filesById[tab.fileId];
            const isTabActive = tab.id === pane.activeTabId;
            const isHibernated = tab.status === 'hibernated';

            return (
              <div
                key={tab.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    'application/x-folio-tab',
                    JSON.stringify({ sourcePaneId: pane.id, tabId: tab.id })
                  );
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('application/x-folio-tab')) {
                    e.preventDefault();
                    e.stopPropagation();
                  }
                }}
                onDrop={(e) => {
                  e.stopPropagation();
                  handleDropOnTabBar(e, idx);
                }}
                className={`group relative flex items-center gap-1.5 h-full max-w-[200px] px-2.5 text-xs select-none border-r border-[#E7E5DE]/80 dark:border-[#232631] transition-colors shrink-0 ${
                  isTabActive
                    ? isFocused
                      ? 'bg-white dark:bg-[#15171C] text-[#141311] dark:text-white font-medium'
                      : 'bg-white/80 dark:bg-[#181B22] text-[#5C5952] dark:text-[#A4ABB9]'
                    : 'text-[#6E6B63] dark:text-[#868D9E] hover:bg-[#ECEAE2]/70 dark:hover:bg-[#1E212B]'
                }`}
              >
                {/* Crisp top hairline accent strictly for active tab inside activePaneId */}
                {isTabActive && isFocused && (
                  <span
                    className="absolute top-0 left-0 right-0 h-[2px] bg-[#3B5BDB] dark:bg-[#6C8CFF]"
                    aria-hidden="true"
                  />
                )}

                <button
                  type="button"
                  role="tab"
                  aria-selected={isTabActive}
                  onClick={() => {
                    onFocusPane(pane.id);
                    onSelectTab(pane.id, tab.id);
                  }}
                  className="flex items-center gap-1.5 min-w-0 flex-1 text-left focus:outline-none"
                >
                  {renderTabKindIcon(tab.kind, isHibernated)}

                  <span className={`truncate ${isHibernated ? 'opacity-65 italic' : ''}`}>
                    {tab.title}
                  </span>

                  {isHibernated && (
                    <MoonStar
                      className="w-3 h-3 shrink-0 text-[#8A867D] dark:text-[#747B8C]"
                      aria-label="已休眠释放内存"
                    />
                  )}
                  {tabFile?.isDirty && (
                    <span
                      className="text-amber-600 dark:text-amber-400 font-mono shrink-0"
                      aria-label="未保存修改"
                    >
                      *
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  aria-label={`关闭标签 ${tab.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(pane.id, tab.id);
                  }}
                  className="p-0.5 rounded opacity-60 group-hover:opacity-100 hover:bg-[#E5E3DC] dark:hover:bg-[#2A2E3B] text-[#6E6B63] dark:text-[#8E95A5] shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>

        {/* Pane Split Controls */}
        <div className="flex items-center gap-0.5 pl-1.5 shrink-0">
          <button
            type="button"
            disabled={lockPaneOrder}
            onClick={() => {
              onFocusPane(pane.id);
              onSplitPane(pane.id, 'horizontal');
            }}
            title={lockPaneOrder ? '已锁定窗格顺序' : '左右拆分当前窗格'}
            aria-label="左右拆分窗格"
            className="p-1.5 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#E7E4DC] dark:hover:bg-[#242834] disabled:opacity-35 transition-colors"
          >
            <Columns2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={lockPaneOrder}
            onClick={() => {
              onFocusPane(pane.id);
              onSplitPane(pane.id, 'vertical');
            }}
            title={lockPaneOrder ? '已锁定窗格顺序' : '上下拆分当前窗格'}
            aria-label="上下拆分窗格"
            className="p-1.5 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#E7E4DC] dark:hover:bg-[#242834] disabled:opacity-35 transition-colors"
          >
            <Rows2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Pane Content Viewport — Only mounts active non-hibernated tab instance! */}
      <div className="flex-1 min-h-0 overflow-hidden relative">
        {!activeTab || !activeFile ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-[#FAF9F6] dark:bg-[#14161B]">
            <p className="text-sm font-medium text-[#3B3934] dark:text-[#D5DAE5]">
              此窗格暂无打开的文档
            </p>
            <p className="text-xs text-[#7A776F] dark:text-[#848B9B] mt-1.5 max-w-xs leading-relaxed">
              从左侧边栏选择文档，或拖入 PDF、Markdown、EPUB、DOCX、PPTX、CSV 等本地文件。
            </p>
            <div className="flex items-center gap-2.5 mt-5">
              <button
                type="button"
                onClick={() => {
                  onFocusPane(pane.id);
                  onOpenLocalFilesInPane(pane.id);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-[#1C1B18] text-white dark:bg-[#ECEEF2] dark:text-[#121316] hover:opacity-90 transition-opacity"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>打开本地文件</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onFocusPane(pane.id);
                  onCreateNewMarkdownInPane(pane.id);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-[#DCD9D0] dark:border-[#2E3240] text-[#3B3934] dark:text-[#D5DAE5] hover:bg-[#EFECE5] dark:hover:bg-[#1F222C] transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新建 Markdown</span>
              </button>
            </div>
          </div>
        ) : activeTab.status === 'hibernated' ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-[#FAF9F6] dark:bg-[#14161B]">
            <MoonStar className="w-6 h-6 text-[#8A867D] dark:text-[#747B8C] mb-2" />
            <p className="text-sm font-medium text-[#3B3934] dark:text-[#D5DAE5]">
              标签页已休眠以释放内存
            </p>
            <p className="text-xs text-[#7A776F] dark:text-[#848B9B] mt-1 font-mono tabular-nums">
              保留快照：第 {activeTab.viewSnapshot.page} 页 · 缩放{' '}
              {Math.round(activeTab.viewSnapshot.zoom * 100)}%
            </p>
            <button
              type="button"
              onClick={() => onSelectTab(pane.id, activeTab.id)}
              className="mt-4 px-3.5 py-1.5 text-xs font-medium rounded bg-[#3B5BDB] text-white hover:bg-[#324EC2]"
            >
              立即唤醒并恢复位置
            </button>
          </div>
        ) : activeFile.kind === 'markdown' ? (
          <MarkdownEditor
            key={activeTab.id}
            file={activeFile}
            tabId={activeTab.id}
            isActivePane={isFocused}
            snapshot={activeTab.viewSnapshot}
            externalScrollRatio={externalSyncForActiveTab}
            scrollToHeadingRequest={headingReqForActive}
            jumpToLineRequest={lineJumpForActive}
            onChangeContent={onChangeMarkdown}
            onSaveFile={onSaveFile}
            onUpdateSnapshot={onUpdateSnapshot}
            onEmitSyncScroll={onEmitSyncScroll}
            onNotify={onNotify}
          />
        ) : activeFile.kind === 'pdf' ? (
          <PdfReader
            key={activeTab.id}
            file={activeFile}
            tabId={activeTab.id}
            snapshot={activeTab.viewSnapshot}
            externalScrollRatio={externalSyncForActiveTab}
            jumpToPageRequest={pdfJumpForActive}
            onUpdateSnapshot={onUpdateSnapshot}
            onEmitSyncScroll={onEmitSyncScroll}
            onPdfLoaded={onPdfLoaded}
            onApplyEditedPdf={onApplyEditedPdf}
            onRestorePdfCheckpoint={onRestorePdfCheckpoint}
            onUpdateAnnotations={onUpdateAnnotations}
            onExportAnnotationsNote={onExportAnnotationsNote}
            onOpenExtractedPdf={onOpenExtractedPdf}
            onSavePdf={onSaveFile}
            onNotify={onNotify}
          />
        ) : activeFile.kind === 'epub' ||
          activeFile.kind === 'fb2' ||
          activeFile.kind === 'txt' ? (
          <EbookReader
            key={`${activeTab.id}-${activeFile.revision}`}
            file={activeFile}
            tabId={activeTab.id}
            snapshot={activeTab.viewSnapshot}
            externalScrollRatio={externalSyncForActiveTab}
            jumpToSectionRequest={docSectionForActive}
            onUpdateSnapshot={onUpdateSnapshot}
            onEmitSyncScroll={onEmitSyncScroll}
            onOutlineReady={onOutlineReady}
          />
        ) : activeFile.kind === 'docx' ? (
          <DocxPreviewer
            key={`${activeTab.id}-${activeFile.revision}`}
            file={activeFile}
            tabId={activeTab.id}
            snapshot={activeTab.viewSnapshot}
            externalScrollRatio={externalSyncForActiveTab}
            jumpToSectionRequest={docSectionForActive}
            onUpdateSnapshot={onUpdateSnapshot}
            onEmitSyncScroll={onEmitSyncScroll}
            onOutlineReady={onOutlineReady}
          />
        ) : activeFile.kind === 'pptx' ? (
          <PptxPreviewer
            key={`${activeTab.id}-${activeFile.revision}`}
            file={activeFile}
            tabId={activeTab.id}
            snapshot={activeTab.viewSnapshot}
            jumpToSectionRequest={docSectionForActive}
            onUpdateSnapshot={onUpdateSnapshot}
            onOutlineReady={onOutlineReady}
          />
        ) : activeFile.kind === 'code' || activeFile.kind === 'svg' ? (
          <CodeSvgEditor
            key={activeTab.id}
            file={activeFile}
            isActivePane={isFocused}
            jumpToLineRequest={lineJumpForActive}
            onChangeTextContent={(fid, txt) => onChangeTextContent?.(fid, txt)}
            onSaveFile={onSaveFile}
            onNotify={onNotify}
          />
        ) : activeFile.kind === 'image' ? (
          <ImagePreviewer key={`${activeTab.id}-${activeFile.revision}`} file={activeFile} />
        ) : (
          <CsvViewer
            key={`${activeTab.id}-${activeFile.revision}`}
            file={activeFile}
            onNotify={onNotify}
          />
        )}
      </div>
    </section>
  );
};
