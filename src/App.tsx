import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FilePlus,
  FolderOpen,
  Link2,
  Lock,
  Moon,
  PanelLeft,
  Settings,
  Sun,
  Unlock,
  Wind,
} from 'lucide-react';
import type {
  PaneNode,
  SidebarTab,
  SplitDirection,
  TabViewSnapshot,
  WorkbenchSettings,
  WorkspaceFile,
} from './types';
import { fileService, type OpenedFileResult } from './services/fileService';
import { pdfEngine } from './services/pdfEngine';
import {
  SAMPLE_MARKDOWN_CONTENT,
  SAMPLE_MARKDOWN_TITLE,
  SECONDARY_NOTE_CONTENT,
  SECONDARY_NOTE_TITLE,
} from './data/sampleDocs';
import {
  closeTabInPane,
  createLeafPane,
  createRuntimeId,
  createWorkspaceTab,
  findLeafPane,
  getAllLeafPanes,
  moveTabBetweenPanes,
  openFileInPane,
  setActiveTabInPane,
  splitPeerPane,
  updateSplitRatio,
  updateTabSnapshot,
  updateTabTitlesForFile,
} from './utils/paneTree';
import {
  countTabMemoryStats,
  forceHibernateBackgroundTabs,
  sweepHibernatableTabs,
} from './utils/hibernation';
import { extractToc } from './utils/markdownUtils';
import { Sidebar } from './components/Sidebar';
import { PaneTreeView } from './components/PaneTreeView';
import { SettingsModal } from './components/SettingsModal';

const SETTINGS_STORAGE_KEY = 'folio-workbench-settings-v1';

function loadInitialSettings(): WorkbenchSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<WorkbenchSettings>;
      return {
        theme: parsed.theme === 'dark' ? 'dark' : 'light',
        hibernationTimeoutMs:
          typeof parsed.hibernationTimeoutMs === 'number'
            ? parsed.hibernationTimeoutMs
            : 180_000,
        lockPaneOrder: Boolean(parsed.lockPaneOrder),
        syncScroll: Boolean(parsed.syncScroll),
      };
    }
  } catch {
    // Ignore storage errors
  }
  return {
    theme: 'light',
    hibernationTimeoutMs: 180_000,
    lockPaneOrder: false,
    syncScroll: false,
  };
}

function formatTimeoutLabel(ms: number): string {
  if (ms <= 0) return '休眠已关闭';
  if (ms < 60_000) return `${Math.round(ms / 1000)} 秒`;
  return `${Math.round(ms / 60_000)} 分钟`;
}

export default function App() {
  const [settings, setSettings] = useState<WorkbenchSettings>(loadInitialSettings);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('files');
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [isDraggingExternalFile, setIsDraggingExternalFile] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [filesById, setFilesById] = useState<Record<string, WorkspaceFile>>(() => {
    const now = Date.now();
    return {
      'sample-pdf': {
        id: 'sample-pdf',
        name: 'Folio_Architecture_Spec.pdf',
        kind: 'pdf',
        pdfPageCount: 6,
        isDirty: false,
        updatedAt: now,
        isSample: true,
        revision: 0,
      },
      'sample-md': {
        id: 'sample-md',
        name: SAMPLE_MARKDOWN_TITLE,
        kind: 'markdown',
        markdownContent: SAMPLE_MARKDOWN_CONTENT,
        isDirty: false,
        updatedAt: now,
        isSample: true,
        revision: 0,
      },
      'sample-md-2': {
        id: 'sample-md-2',
        name: SECONDARY_NOTE_TITLE,
        kind: 'markdown',
        markdownContent: SECONDARY_NOTE_CONTENT,
        isDirty: false,
        updatedAt: now - 5000,
        isSample: true,
        revision: 0,
      },
    };
  });

  const [paneTree, setPaneTree] = useState<PaneNode>(() => {
    const now = Date.now();
    const pdfTab = createWorkspaceTab(
      'sample-pdf',
      'Folio_Architecture_Spec.pdf',
      'pdf',
      now,
      'tab-init-pdf'
    );
    const mdTab = createWorkspaceTab(
      'sample-md',
      SAMPLE_MARKDOWN_TITLE,
      'markdown',
      now,
      'tab-init-md'
    );
    const mdTab2 = createWorkspaceTab(
      'sample-md-2',
      SECONDARY_NOTE_TITLE,
      'markdown',
      now - 5000,
      'tab-init-md-2'
    );

    return {
      type: 'split',
      id: 'split-root',
      direction: 'horizontal',
      ratio: 0.5,
      first: createLeafPane([pdfTab], pdfTab.id, 'pane-left'),
      second: createLeafPane([mdTab, mdTab2], mdTab.id, 'pane-right'),
    };
  });

  const [activePaneId, setActivePaneId] = useState<string>('pane-right');
  const [syncScrollState, setSyncScrollState] = useState<{
    sourceTabId: string;
    ratio: number;
    seq: number;
  } | null>(null);
  const [headingScrollRequest, setHeadingScrollRequest] = useState<{
    fileId: string;
    headingId: string;
    seq: number;
  } | null>(null);
  const [pdfJumpRequest, setPdfJumpRequest] = useState<{
    fileId: string;
    page: number;
    seq: number;
  } | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const seqRef = useRef(1);
  const filesByIdRef = useRef(filesById);
  filesByIdRef.current = filesById;

  const notify = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 3200);
  }, []);

  // Apply light/dark class on <html> and persist settings
  useEffect(() => {
    const rootEl = document.documentElement;
    if (settings.theme === 'dark') {
      rootEl.classList.add('dark');
    } else {
      rootEl.classList.remove('dark');
    }
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage error
    }
  }, [settings]);

  // Generate built-in 6-page sample PDF once via decoupled IPdfEngine
  useEffect(() => {
    let cancelled = false;
    pdfEngine
      .generateSamplePdf()
      .then((bytes) => {
        if (cancelled) return;
        setFilesById((prev) => {
          const sample = prev['sample-pdf'];
          if (!sample || sample.pdfBytes) return prev;
          return {
            ...prev,
            'sample-pdf': {
              ...sample,
              pdfBytes: bytes,
              pdfPageCount: 6,
            },
          };
        });
      })
      .catch(() => {
        // Ignore initialization error
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Background Tab Auto-Hibernation Timer (runs every 2 seconds)
  useEffect(() => {
    if (settings.hibernationTimeoutMs <= 0) return;
    const timer = window.setInterval(() => {
      setPaneTree((currentRoot) => {
        const res = sweepHibernatableTabs(
          currentRoot,
          filesByIdRef.current,
          Date.now(),
          settings.hibernationTimeoutMs
        );
        if (res.newlyHibernatedFileIds.length > 0) {
          for (const fid of res.newlyHibernatedFileIds) {
            const f = filesByIdRef.current[fid];
            if (f?.kind === 'pdf') {
              pdfEngine.releaseDocument(fid);
            }
          }
        }
        return res.newlyHibernatedTabIds.length > 0 ? res.root : currentRoot;
      });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [settings.hibernationTimeoutMs]);

  const updateSettings = useCallback((patch: Partial<WorkbenchSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  // Strictly opens files ONLY inside targetPaneId (defaults to activePaneId)
  const ingestOpenedFiles = useCallback(
    (opened: OpenedFileResult[], targetPaneId = activePaneId) => {
      if (opened.length === 0) return;
      const now = Date.now();
      const newFileEntries: WorkspaceFile[] = opened.map((item) => ({
        id: createRuntimeId('file'),
        name: item.name,
        kind: item.kind,
        markdownContent: item.markdownContent,
        pdfBytes: item.pdfBytes,
        fileHandle: item.fileHandle,
        nativePath: item.nativePath,
        isDirty: false,
        updatedAt: now,
        revision: 0,
      }));

      setFilesById((prev) => {
        const next = { ...prev };
        for (const entry of newFileEntries) {
          next[entry.id] = entry;
        }
        return next;
      });

      setPaneTree((prevTree) => {
        let nextTree = prevTree;
        let resolvedPane = targetPaneId;
        for (const entry of newFileEntries) {
          const res = openFileInPane(nextTree, resolvedPane, entry, now);
          nextTree = res.root;
          resolvedPane = res.resolvedPaneId;
        }
        return nextTree;
      });

      notify(`已在当前聚焦窗格打开 ${newFileEntries.map((f) => f.name).join('、')}`);
    },
    [activePaneId, notify]
  );

  const handleOpenLocalFiles = useCallback(
    async (targetPaneId = activePaneId) => {
      const opened = await fileService.openFiles(['pdf', 'markdown']);
      if (opened.length > 0) {
        ingestOpenedFiles(opened, targetPaneId);
      }
    },
    [activePaneId, ingestOpenedFiles]
  );

  const handleCreateNewMarkdown = useCallback(
    (targetPaneId = activePaneId) => {
      const count =
        Object.values(filesByIdRef.current).filter((f) => f.kind === 'markdown').length + 1;
      const name = `未命名笔记_${count}.md`;
      const newFile: WorkspaceFile = {
        id: createRuntimeId('file'),
        name,
        kind: 'markdown',
        markdownContent: `# 新建笔记 ${count}\n\n在此开始对照记录，支持 **粗体**、列表、表格与行内公式 $f(x)=x^2$。\n`,
        isDirty: true,
        updatedAt: Date.now(),
        revision: 0,
      };
      setFilesById((prev) => ({ ...prev, [newFile.id]: newFile }));
      setPaneTree((prev) => openFileInPane(prev, targetPaneId, newFile, Date.now()).root);
      setActivePaneId(targetPaneId);
    },
    [activePaneId]
  );

  const handleSelectSidebarFile = useCallback(
    (fileId: string) => {
      const file = filesById[fileId];
      if (!file) return;
      // Strict peer rule: ALWAYS open inside current activePaneId, never steal or reorder panes
      setPaneTree((prev) => openFileInPane(prev, activePaneId, file, Date.now()).root);
    },
    [activePaneId, filesById]
  );

  const handleSelectTab = useCallback((paneId: string, tabId: string) => {
    setPaneTree((prev) => setActiveTabInPane(prev, paneId, tabId, Date.now()));
  }, []);

  const handleCloseTab = useCallback((paneId: string, tabId: string) => {
    setPaneTree((prev) => {
      const res = closeTabInPane(prev, paneId, tabId, activePaneId);
      if (res.nextActivePaneId !== activePaneId) {
        setActivePaneId(res.nextActivePaneId);
      }
      return res.root;
    });
  }, [activePaneId]);

  const handleSplitPane = useCallback(
    (paneId: string, direction: SplitDirection) => {
      if (settings.lockPaneOrder) {
        notify('当前已锁定窗格顺序，请先解锁后再拆分');
        return;
      }
      setPaneTree((prev) => {
        const res = splitPeerPane(prev, paneId, direction, Date.now());
        if (res.createdPaneId) {
          setActivePaneId(res.createdPaneId);
        }
        return res.root;
      });
    },
    [notify, settings.lockPaneOrder]
  );

  const handleMoveTab = useCallback(
    (sourcePaneId: string, tabId: string, targetPaneId: string, targetIndex?: number) => {
      setPaneTree((prev) => {
        const res = moveTabBetweenPanes(prev, sourcePaneId, tabId, targetPaneId, targetIndex, {
          lockPaneOrder: settings.lockPaneOrder,
          now: Date.now(),
        });
        setActivePaneId(res.nextActivePaneId);
        return res.root;
      });
    },
    [settings.lockPaneOrder]
  );

  const handleResizeSplit = useCallback((splitId: string, ratio: number) => {
    setPaneTree((prev) => updateSplitRatio(prev, splitId, ratio));
  }, []);

  const handleUpdateSnapshot = useCallback((tabId: string, patch: Partial<TabViewSnapshot>) => {
    setPaneTree((prev) => updateTabSnapshot(prev, tabId, patch));
  }, []);

  const handleEmitSyncScroll = useCallback(
    (sourceTabId: string, ratio: number) => {
      if (!settings.syncScroll) return;
      seqRef.current += 1;
      setSyncScrollState({ sourceTabId, ratio, seq: seqRef.current });
    },
    [settings.syncScroll]
  );

  const handleChangeMarkdown = useCallback((fileId: string, content: string) => {
    setFilesById((prev) => {
      const existing = prev[fileId];
      if (!existing) return prev;
      return {
        ...prev,
        [fileId]: {
          ...existing,
          markdownContent: content,
          isDirty: true,
          updatedAt: Date.now(),
        },
      };
    });
  }, []);

  const handleSaveFile = useCallback(
    async (fileId: string) => {
      const file = filesByIdRef.current[fileId];
      if (!file) return;
      if (file.kind === 'markdown') {
        const res = await fileService.saveMarkdown(
          file.name,
          file.markdownContent ?? '',
          file.fileHandle
        );
        if (res.saved) {
          setFilesById((prev) => ({
            ...prev,
            [fileId]: {
              ...prev[fileId],
              name: res.fileName,
              fileHandle: res.fileHandle ?? prev[fileId].fileHandle,
              isDirty: false,
              updatedAt: Date.now(),
            },
          }));
          setPaneTree((prev) => updateTabTitlesForFile(prev, fileId, res.fileName));
          notify(
            res.method === 'fs-access'
              ? `已直接保存至本地文件 ${res.fileName}`
              : `已导出下载 ${res.fileName}`
          );
        }
      } else if (file.pdfBytes) {
        const res = await fileService.savePdf(file.name, file.pdfBytes, file.fileHandle);
        if (res.saved) {
          setFilesById((prev) => ({
            ...prev,
            [fileId]: {
              ...prev[fileId],
              name: res.fileName,
              fileHandle: res.fileHandle ?? prev[fileId].fileHandle,
              isDirty: false,
              updatedAt: Date.now(),
            },
          }));
          setPaneTree((prev) => updateTabTitlesForFile(prev, fileId, res.fileName));
          notify(
            res.method === 'fs-access'
              ? `已保存 PDF 至 ${res.fileName}`
              : `已导出 PDF：${res.fileName}`
          );
        }
      }
    },
    [notify]
  );

  const handlePdfLoaded = useCallback((fileId: string, pageCount: number) => {
    setFilesById((prev) => {
      const existing = prev[fileId];
      if (!existing || existing.pdfPageCount === pageCount) return prev;
      return {
        ...prev,
        [fileId]: { ...existing, pdfPageCount: pageCount },
      };
    });
  }, []);

  const handleApplyEditedPdf = useCallback(
    (fileId: string, nextBytes: Uint8Array, pageCount: number) => {
      setFilesById((prev) => {
        const existing = prev[fileId];
        if (!existing) return prev;
        return {
          ...prev,
          [fileId]: {
            ...existing,
            pdfBytes: nextBytes,
            pdfPageCount: pageCount,
            isDirty: true,
            revision: existing.revision + 1,
            updatedAt: Date.now(),
          },
        };
      });
    },
    []
  );

  const handleOpenExtractedPdf = useCallback(
    (name: string, bytes: Uint8Array) => {
      ingestOpenedFiles([{ name, kind: 'pdf', pdfBytes: bytes }], activePaneId);
    },
    [activePaneId, ingestOpenedFiles]
  );

  const handleForceReleaseMemory = useCallback(() => {
    setPaneTree((prev) => {
      const res = forceHibernateBackgroundTabs(prev, filesByIdRef.current, Date.now());
      if (res.newlyHibernatedFileIds.length > 0) {
        for (const fid of res.newlyHibernatedFileIds) {
          const f = filesByIdRef.current[fid];
          if (f?.kind === 'pdf') {
            pdfEngine.releaseDocument(fid);
          }
        }
      }
      if (res.newlyHibernatedTabIds.length > 0) {
        notify(`已释放 ${res.newlyHibernatedTabIds.length} 个后台标签页内存（保留阅读进度快照）`);
        return res.root;
      }
      notify('当前没有可释放的未修改后台标签页');
      return prev;
    });
  }, [notify]);

  // Derived active files for Left Sidebar (Files, TOC, Thumbnails)
  const allFiles = useMemo(() => Object.values(filesById), [filesById]);
  const focusedPane = useMemo(
    () => findLeafPane(paneTree, activePaneId) ?? getAllLeafPanes(paneTree)[0],
    [activePaneId, paneTree]
  );
  const focusedActiveTab = useMemo(
    () => focusedPane?.tabs.find((t) => t.id === focusedPane.activeTabId) ?? null,
    [focusedPane]
  );
  const focusedActiveFile = focusedActiveTab ? filesById[focusedActiveTab.fileId] ?? null : null;

  // Prefer focused pane's Markdown for Outline, fallback to any visible Markdown pane
  const activeMarkdownFile = useMemo(() => {
    if (focusedActiveFile?.kind === 'markdown') return focusedActiveFile;
    for (const leaf of getAllLeafPanes(paneTree)) {
      const tab = leaf.tabs.find((t) => t.id === leaf.activeTabId);
      if (tab && filesById[tab.fileId]?.kind === 'markdown') {
        return filesById[tab.fileId];
      }
    }
    return null;
  }, [filesById, focusedActiveFile, paneTree]);

  const activeMarkdownHeadings = useMemo(
    () => (activeMarkdownFile ? extractToc(activeMarkdownFile.markdownContent ?? '') : []),
    [activeMarkdownFile]
  );

  // Prefer focused pane's PDF for Sidebar Thumbnails, fallback to any visible PDF pane
  const activePdfContext = useMemo(() => {
    if (focusedActiveFile?.kind === 'pdf' && focusedActiveTab) {
      return { file: focusedActiveFile, page: focusedActiveTab.viewSnapshot.page || 1 };
    }
    for (const leaf of getAllLeafPanes(paneTree)) {
      const tab = leaf.tabs.find((t) => t.id === leaf.activeTabId);
      if (tab && filesById[tab.fileId]?.kind === 'pdf') {
        return { file: filesById[tab.fileId], page: tab.viewSnapshot.page || 1 };
      }
    }
    return { file: null, page: 1 };
  }, [filesById, focusedActiveFile, focusedActiveTab, paneTree]);

  const memoryStats = useMemo(() => countTabMemoryStats(paneTree), [paneTree]);

  // Window drag-and-drop for local .pdf / .md files
  const handleWindowDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      setIsDraggingExternalFile(true);
    }
  };

  const handleWindowDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setIsDraggingExternalFile(false);
    }
  };

  const handleWindowDrop = async (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    setIsDraggingExternalFile(false);
    const opened = await fileService.readDroppedFiles(e.dataTransfer.files);
    if (opened.length > 0) {
      ingestOpenedFiles(opened, activePaneId);
    } else {
      notify('仅支持打开本地 .pdf 或 .md / .markdown 文件');
    }
  };

  return (
    <div
      className="flex flex-col h-screen w-screen overflow-hidden bg-[#FAF9F6] dark:bg-[#121316] text-[#1C1B18] dark:text-[#ECEEF2]"
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={handleWindowDrop}
    >
      {/* Compact Top Workbench Header */}
      <header className="h-11 px-3 flex items-center justify-between gap-4 border-b border-[#E5E3DC] dark:border-[#242731] bg-[#FAF9F6] dark:bg-[#16181D] shrink-0">
        {/* Left: Sidebar toggle + Minimalist Brand */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            aria-label={sidebarOpen ? '折叠侧边栏' : '展开侧边栏'}
            title={sidebarOpen ? '折叠侧边栏' : '展开侧边栏'}
            className={`p-1.5 rounded transition-colors ${
              sidebarOpen
                ? 'bg-[#EAE7DF] dark:bg-[#232631] text-[#1C1B18] dark:text-white'
                : 'text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#232631]'
            }`}
          >
            <PanelLeft className="w-4 h-4" />
          </button>
          <span className="text-[15px] font-semibold tracking-tight text-[#141311] dark:text-white whitespace-nowrap shrink-0">
            Folio
          </span>
        </div>

        {/* Center: Core File & Peer Pane Controls */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => handleOpenLocalFiles(activePaneId)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md text-[#252420] dark:text-[#E5E8F0] hover:bg-[#ECEAE2] dark:hover:bg-[#232631] transition-colors whitespace-nowrap shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>打开文件</span>
          </button>

          <button
            type="button"
            onClick={() => handleCreateNewMarkdown(activePaneId)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md text-[#252420] dark:text-[#E5E8F0] hover:bg-[#ECEAE2] dark:hover:bg-[#232631] transition-colors whitespace-nowrap shrink-0"
          >
            <FilePlus className="w-3.5 h-3.5" />
            <span>新建笔记</span>
          </button>

          <span className="mx-1 h-4 w-px bg-[#E2DFD7] dark:bg-[#2A2D38] shrink-0" aria-hidden="true" />

          <button
            type="button"
            aria-pressed={settings.lockPaneOrder}
            onClick={() =>
              updateSettings({ lockPaneOrder: !settings.lockPaneOrder })
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              settings.lockPaneOrder
                ? 'bg-[#3B5BDB]/12 text-[#3B5BDB] dark:bg-[#6C8CFF]/18 dark:text-[#8DA8FF]'
                : 'text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE2] dark:hover:bg-[#232631]'
            }`}
            title="锁定当前窗格顺序，防止意外拆分或合并"
          >
            {settings.lockPaneOrder ? (
              <Lock className="w-3.5 h-3.5" />
            ) : (
              <Unlock className="w-3.5 h-3.5" />
            )}
            <span>锁定窗格顺序</span>
          </button>

          <button
            type="button"
            aria-pressed={settings.syncScroll}
            onClick={() => updateSettings({ syncScroll: !settings.syncScroll })}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              settings.syncScroll
                ? 'bg-[#3B5BDB]/12 text-[#3B5BDB] dark:bg-[#6C8CFF]/18 dark:text-[#8DA8FF]'
                : 'text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE2] dark:hover:bg-[#232631]'
            }`}
            title="开启/关闭双窗格按比例同步滚动"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>双窗格同步滚动</span>
          </button>
        </div>

        {/* Right: Settings & Light/Dark Theme Toggle */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="工作台设置"
            title="休眠时间与工作台设置"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE2] dark:hover:bg-[#232631] transition-colors whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">设置</span>
          </button>

          <button
            type="button"
            onClick={() =>
              updateSettings({
                theme: settings.theme === 'light' ? 'dark' : 'light',
              })
            }
            aria-label={settings.theme === 'light' ? '切换到深色主题' : '切换到浅色主题'}
            title={settings.theme === 'light' ? '切换深色主题' : '切换浅色主题'}
            className="p-1.5 rounded-md text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE2] dark:hover:bg-[#232631] transition-colors"
          >
            {settings.theme === 'light' ? (
              <Moon className="w-4 h-4" />
            ) : (
              <Sun className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Main Body: Collapsible Left Sidebar + Peer Split-Pane Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        <Sidebar
          isOpen={sidebarOpen}
          activeTab={sidebarTab}
          onChangeTab={setSidebarTab}
          files={allFiles}
          activeFileId={focusedActiveFile?.id ?? null}
          activeMarkdownHeadings={activeMarkdownHeadings}
          activePdfFile={activePdfContext.file}
          activePdfPage={activePdfContext.page}
          onSelectFile={handleSelectSidebarFile}
          onOpenLocalFiles={() => handleOpenLocalFiles(activePaneId)}
          onCreateNewMarkdown={() => handleCreateNewMarkdown(activePaneId)}
          onSelectHeading={(headingId) => {
            if (!activeMarkdownFile) return;
            seqRef.current += 1;
            setHeadingScrollRequest({
              fileId: activeMarkdownFile.id,
              headingId,
              seq: seqRef.current,
            });
          }}
          onSelectPdfPage={(page) => {
            if (!activePdfContext.file) return;
            seqRef.current += 1;
            setPdfJumpRequest({
              fileId: activePdfContext.file.id,
              page,
              seq: seqRef.current,
            });
          }}
        />

        <main className="flex-1 min-w-0 min-h-0 overflow-hidden">
          <PaneTreeView
            node={paneTree}
            activePaneId={activePaneId}
            lockPaneOrder={settings.lockPaneOrder}
            filesById={filesById}
            syncScrollState={syncScrollState}
            headingScrollRequest={headingScrollRequest}
            pdfJumpRequest={pdfJumpRequest}
            onFocusPane={setActivePaneId}
            onSelectTab={handleSelectTab}
            onCloseTab={handleCloseTab}
            onSplitPane={handleSplitPane}
            onMoveTab={handleMoveTab}
            onResizeSplit={handleResizeSplit}
            onUpdateSnapshot={handleUpdateSnapshot}
            onEmitSyncScroll={handleEmitSyncScroll}
            onChangeMarkdown={handleChangeMarkdown}
            onSaveFile={handleSaveFile}
            onPdfLoaded={handlePdfLoaded}
            onApplyEditedPdf={handleApplyEditedPdf}
            onOpenExtractedPdf={handleOpenExtractedPdf}
            onOpenLocalFilesInPane={handleOpenLocalFiles}
            onCreateNewMarkdownInPane={handleCreateNewMarkdown}
            onNotify={notify}
          />
        </main>

        {/* External File Drag & Drop Overlay */}
        {isDraggingExternalFile && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#FAF9F6]/85 dark:bg-[#121316]/85 backdrop-blur-[2px] border-2 border-dashed border-[#3B5BDB] dark:border-[#6C8CFF] m-2 rounded-lg pointer-events-none">
            <div className="text-center space-y-1.5">
              <FolderOpen className="w-6 h-6 mx-auto text-[#3B5BDB] dark:text-[#7C9BFF]" />
              <p className="text-sm font-semibold text-[#1C1B18] dark:text-white">
                松开鼠标打开本地 PDF / Markdown 文件
              </p>
              <p className="text-xs text-[#6E6B63] dark:text-[#8E95A5]">
                将严格在当前聚焦窗格中打开，不会改变现有左右分屏顺序
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Minimalist Bottom Status Bar (Open tabs, Hibernated tabs, Release Background Memory) */}
      <footer className="h-7 px-3 flex items-center justify-between gap-4 border-t border-[#E5E3DC] dark:border-[#242731] bg-[#F5F4EF] dark:bg-[#16181D] text-[11.5px] text-[#66635B] dark:text-[#8E95A5] shrink-0">
        <div className="flex items-center gap-2.5 font-mono tabular-nums min-w-0 truncate">
          <span data-testid="status-open-tabs">
            已打开标签 {memoryStats.totalTabs}
          </span>
          <span aria-hidden="true">·</span>
          <span data-testid="status-hibernated-tabs">
            已休眠标签 {memoryStats.hibernatedTabs}
          </span>
          <span aria-hidden="true" className="hidden sm:inline">·</span>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="hidden sm:inline hover:text-[#1C1B18] dark:hover:text-white transition-colors"
            title="点击修改后台休眠时间"
          >
            自动休眠：{formatTimeoutLabel(settings.hibernationTimeoutMs)}
          </button>
          {toastMessage && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-sans text-[#3B5BDB] dark:text-[#8DA8FF] truncate">
                {toastMessage}
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={handleForceReleaseMemory}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11.5px] font-medium text-[#4A4842] dark:text-[#B4BAC8] hover:bg-[#E7E4DC] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          <Wind className="w-3 h-3" />
          <span>立即释放后台内存</span>
        </button>
      </footer>

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onUpdateSettings={updateSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
