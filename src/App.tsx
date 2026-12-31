import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FilePlus,
  FolderOpen,
  Link2,
  Maximize2,
  Minimize2,
  PanelLeft,
  Settings,
  Wind,
} from 'lucide-react';
import type {
  DocumentOutlineItem,
  PaneNode,
  PdfAnnotation,
  PdfRevisionCheckpoint,
  SidebarTab,
  SplitDirection,
  TabViewSnapshot,
  WorkbenchSettings,
  WorkspaceFile,
} from './types';
import { fileService, type OpenedFileResult } from './services/fileService';
import { pdfEngine } from './services/pdfEngine';
import { documentEngine } from './services/documentEngine';
import {
  SAMPLE_MARKDOWN_CONTENT,
  SAMPLE_MARKDOWN_TITLE,
  SAMPLE_SVG_CONTENT,
  SAMPLE_SVG_TITLE,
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
import { Sidebar, type WorkspaceSearchJumpTarget } from './components/Sidebar';
import { PaneTreeView } from './components/PaneTreeView';
import { SettingsModal } from './components/SettingsModal';
import { QuickSwitcherModal } from './components/QuickSwitcherModal';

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

const SAMPLE_CSV_CONTENT = [
  '文档格式,解析引擎,渲染模式,平均首屏耗时(ms),典型内存占用(MB)',
  'PDF,pdfjs-dist / MuPDF,视口 ±2 页虚拟化 Canvas,48,32',
  'Markdown,Live Preview,单栏实时排版 + KaTeX,12,8',
  'EPUB,JSZip + OPF/NCX,章节分节流式排版,26,14',
  'FB2 / TXT,XML / 章节分割器,流式阅读视图,9,5',
  'DOCX,Mammoth.js,安全净化文档流,34,18',
  'PPTX,OpenXML 幻灯片解析,16:9 卡片与演讲备注,29,15',
  'CSV / TSV,PapaParse,实时筛选与多列排序,7,4',
].join('\n');

export default function App() {
  const [settings, setSettings] = useState<WorkbenchSettings>(loadInitialSettings);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('files');
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [zenMode, setZenMode] = useState<boolean>(false);
  const [quickSwitcherOpen, setQuickSwitcherOpen] = useState<boolean>(false);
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
        annotations: [
          {
            id: 'ann-init-hl-1',
            kind: 'highlight',
            pageNumber: 1,
            color: '#E5A00D',
            rects: [{ x: 0.08, y: 0.145, width: 0.61, height: 0.036 }],
            quotedText: 'Folio Architecture Specification',
            createdAt: now - 12000,
          },
          {
            id: 'ann-init-note-1',
            kind: 'note',
            pageNumber: 1,
            color: '#E5A00D',
            x: 0.86,
            y: 0.17,
            content:
              '支持画笔、高亮、直线、箭头、矩形、椭圆、文字与评注；批注可一键导出为 Markdown 笔记，导出 PDF 时自动写入。',
            createdAt: now - 10000,
          },
        ],
      },
      'sample-md': {
        id: 'sample-md',
        name: SAMPLE_MARKDOWN_TITLE,
        kind: 'markdown',
        markdownContent: SAMPLE_MARKDOWN_CONTENT,
        originalContent: SAMPLE_MARKDOWN_CONTENT,
        isDirty: false,
        updatedAt: now,
        isSample: true,
        revision: 0,
      },
      'sample-csv': {
        id: 'sample-csv',
        name: '渲染性能基准.csv',
        kind: 'csv',
        textContent: SAMPLE_CSV_CONTENT,
        originalContent: SAMPLE_CSV_CONTENT,
        isDirty: false,
        updatedAt: now - 5000,
        isSample: true,
        revision: 0,
      },
      'sample-svg': {
        id: 'sample-svg',
        name: SAMPLE_SVG_TITLE,
        kind: 'svg',
        textContent: SAMPLE_SVG_CONTENT,
        originalContent: SAMPLE_SVG_CONTENT,
        isDirty: false,
        updatedAt: now - 6500,
        isSample: true,
        revision: 0,
      },
      'sample-epub': {
        id: 'sample-epub',
        name: '极简数字阅读指南.epub',
        kind: 'epub',
        isDirty: false,
        updatedAt: now - 8000,
        isSample: true,
        revision: 0,
      },
      'sample-pptx': {
        id: 'sample-pptx',
        name: 'Folio_架构演示.pptx',
        kind: 'pptx',
        isDirty: false,
        updatedAt: now - 10000,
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
    const csvTab = createWorkspaceTab(
      'sample-csv',
      '渲染性能基准.csv',
      'csv',
      now - 5000,
      'tab-init-csv'
    );

    return {
      type: 'split',
      id: 'split-root',
      direction: 'horizontal',
      ratio: 0.5,
      first: createLeafPane([pdfTab], pdfTab.id, 'pane-left'),
      second: createLeafPane([mdTab, csvTab], mdTab.id, 'pane-right'),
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
  const [lineJumpRequest, setLineJumpRequest] = useState<{
    fileId: string;
    line: number;
    seq: number;
  } | null>(null);
  const [pdfJumpRequest, setPdfJumpRequest] = useState<{
    fileId: string;
    page: number;
    seq: number;
  } | null>(null);
  const [documentSectionRequest, setDocumentSectionRequest] = useState<{
    fileId: string;
    targetIndex: number;
    seq: number;
  } | null>(null);
  const [docOutlinesByFileId, setDocOutlinesByFileId] = useState<
    Record<string, DocumentOutlineItem[]>
  >({});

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

  // Global shortcuts: Ctrl+P Quick Switcher, Ctrl+Shift+F Workspace Search, Ctrl+Shift+Z Zen Mode, Esc exits Zen Mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setQuickSwitcherOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setZenMode(false);
        setSidebarOpen(true);
        setSidebarTab('search');
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setZenMode((v) => !v);
      } else if (e.key === 'Escape' && zenMode && !quickSwitcherOpen && !settingsOpen) {
        setZenMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickSwitcherOpen, settingsOpen, zenMode]);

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

  // Generate built-in sample PDF, EPUB, and PPTX archives via decoupled engines
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      pdfEngine.generateSamplePdf().catch(() => null),
      documentEngine.generateSampleEpub().catch(() => null),
      documentEngine.generateSamplePptx().catch(() => null),
    ]).then(([pdfBytes, epubBytes, pptxBytes]) => {
      if (cancelled) return;
      setFilesById((prev) => {
        const next = { ...prev };
        if (pdfBytes && next['sample-pdf'] && !next['sample-pdf'].pdfBytes) {
          next['sample-pdf'] = { ...next['sample-pdf'], pdfBytes, pdfPageCount: 6 };
        }
        if (epubBytes && next['sample-epub'] && !next['sample-epub'].rawBytes) {
          next['sample-epub'] = { ...next['sample-epub'], rawBytes: epubBytes };
        }
        if (pptxBytes && next['sample-pptx'] && !next['sample-pptx'].rawBytes) {
          next['sample-pptx'] = { ...next['sample-pptx'], rawBytes: pptxBytes };
        }
        return next;
      });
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
        rawBytes: item.rawBytes,
        mimeType: item.mimeType,
        textContent: item.textContent,
        originalContent: item.markdownContent ?? item.textContent,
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
      const opened = await fileService.openFiles();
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
      const initialMd = `# 新建笔记 ${count}\n\n在此开始对照记录，支持 **粗体**、列表、表格与行内公式 $f(x)=x^2$。\n`;
      const newFile: WorkspaceFile = {
        id: createRuntimeId('file'),
        name,
        kind: 'markdown',
        markdownContent: initialMd,
        originalContent: initialMd,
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

  const handleChangeTextContent = useCallback((fileId: string, content: string) => {
    setFilesById((prev) => {
      const existing = prev[fileId];
      if (!existing) return prev;
      return {
        ...prev,
        [fileId]: {
          ...existing,
          textContent: content,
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
        const currentMd = file.markdownContent ?? '';
        const res = await fileService.saveMarkdown(file.name, currentMd, file.fileHandle);
        if (res.saved) {
          setFilesById((prev) => ({
            ...prev,
            [fileId]: {
              ...prev[fileId],
              name: res.fileName,
              originalContent: currentMd,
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
      } else if (file.kind === 'code' || file.kind === 'svg') {
        const currentText = file.textContent ?? '';
        const mime =
          file.kind === 'svg' ? 'image/svg+xml;charset=utf-8' : 'text/plain;charset=utf-8';
        fileService.exportBlob(file.name, currentText, mime);
        setFilesById((prev) => ({
          ...prev,
          [fileId]: {
            ...prev[fileId],
            originalContent: currentText,
            isDirty: false,
            updatedAt: Date.now(),
          },
        }));
        notify(`已导出保存 ${file.name}`);
      } else if (file.pdfBytes) {
        const bytesToSave =
          file.annotations && file.annotations.length > 0
            ? await pdfEngine.bakeAnnotationsIntoPdf(file.pdfBytes, file.annotations)
            : file.pdfBytes;
        const res = await fileService.savePdf(file.name, bytesToSave, file.fileHandle);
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
              ? `已保存 PDF（含批注）至 ${res.fileName}`
              : `已导出 PDF（含批注）：${res.fileName}`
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
    (fileId: string, nextBytes: Uint8Array, pageCount: number, checkpointLabel?: string) => {
      setFilesById((prev) => {
        const existing = prev[fileId];
        if (!existing) return prev;

        const existingCheckpoints = existing.pdfCheckpoints ?? [];
        const nextCheckpoints: PdfRevisionCheckpoint[] = existing.pdfBytes
          ? [
              ...existingCheckpoints,
              {
                id: createRuntimeId('chk'),
                label: checkpointLabel ? `${checkpointLabel}前快照` : `修订 v${existing.revision} 快照`,
                timestamp: Date.now(),
                bytes: existing.pdfBytes,
                pageCount: existing.pdfPageCount ?? pageCount,
              },
            ].slice(-8)
          : existingCheckpoints;

        return {
          ...prev,
          [fileId]: {
            ...existing,
            pdfBytes: nextBytes,
            pdfPageCount: pageCount,
            pdfCheckpoints: nextCheckpoints,
            isDirty: true,
            revision: existing.revision + 1,
            updatedAt: Date.now(),
          },
        };
      });
    },
    []
  );

  const handleRestorePdfCheckpoint = useCallback(
    (fileId: string, checkpoint: PdfRevisionCheckpoint) => {
      setFilesById((prev) => {
        const existing = prev[fileId];
        if (!existing) return prev;
        return {
          ...prev,
          [fileId]: {
            ...existing,
            pdfBytes: checkpoint.bytes,
            pdfPageCount: checkpoint.pageCount,
            isDirty: true,
            revision: existing.revision + 1,
            updatedAt: Date.now(),
          },
        };
      });
      notify(`已回滚 PDF 至版本快照：${checkpoint.label}`);
    },
    [notify]
  );

  const handleUpdateAnnotations = useCallback(
    (fileId: string, annotations: PdfAnnotation[]) => {
      setFilesById((prev) => {
        const existing = prev[fileId];
        if (!existing) return prev;
        return {
          ...prev,
          [fileId]: {
            ...existing,
            annotations,
            isDirty: true,
            updatedAt: Date.now(),
          },
        };
      });
    },
    []
  );

  const handleExportAnnotationsNote = useCallback(
    (title: string, markdown: string) => {
      const newFile: WorkspaceFile = {
        id: createRuntimeId('file'),
        name: title,
        kind: 'markdown',
        markdownContent: markdown,
        originalContent: markdown,
        isDirty: true,
        updatedAt: Date.now(),
        revision: 0,
      };
      setFilesById((prev) => ({ ...prev, [newFile.id]: newFile }));
      setPaneTree((prev) => openFileInPane(prev, activePaneId, newFile, Date.now()).root);
      notify(`已在当前聚焦窗格导出批注笔记：${title}`);
    },
    [activePaneId, notify]
  );

  const handleSelectSearchResult = useCallback(
    (fileId: string, target: WorkspaceSearchJumpTarget) => {
      const file = filesByIdRef.current[fileId];
      if (!file) return;
      // Peer rule: strictly open in current activePaneId
      setPaneTree((prev) => openFileInPane(prev, activePaneId, file, Date.now()).root);
      seqRef.current += 1;
      const nextSeq = seqRef.current;
      if (target.kind === 'page') {
        setPdfJumpRequest({ fileId, page: target.page, seq: nextSeq });
      } else {
        setLineJumpRequest({ fileId, line: target.line, seq: nextSeq });
      }
    },
    [activePaneId]
  );

  const handleOpenExtractedPdf = useCallback(
    (name: string, bytes: Uint8Array) => {
      ingestOpenedFiles([{ name, kind: 'pdf', pdfBytes: bytes }], activePaneId);
    },
    [activePaneId, ingestOpenedFiles]
  );

  const handleOutlineReady = useCallback(
    (fileId: string, outline: DocumentOutlineItem[]) => {
      setDocOutlinesByFileId((prev) => {
        const existing = prev[fileId];
        if (
          existing &&
          existing.length === outline.length &&
          existing.every(
            (item, i) =>
              item.id === outline[i].id &&
              item.title === outline[i].title &&
              item.targetIndex === outline[i].targetIndex
          )
        ) {
          return prev;
        }
        return { ...prev, [fileId]: outline };
      });
    },
    []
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
      notify(
        '支持打开 PDF、Markdown、EPUB、DOCX、PPTX、CSV、SVG、代码与常见图片文件'
      );
    }
  };

  return (
    <div
      className="flex flex-col h-screen w-screen overflow-hidden bg-[#FAF9F6] dark:bg-[#121316] text-[#1C1B18] dark:text-[#ECEEF2] relative"
      data-zen-mode={zenMode ? 'true' : 'false'}
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={handleWindowDrop}
    >
      {/* Unobtrusive Floating Exit Button when in Ferrite-style Zen Mode */}
      {zenMode && (
        <button
          type="button"
          onClick={() => setZenMode(false)}
          aria-label="退出禅模式"
          title="退出禅模式 (Esc / Ctrl+Shift+Z)"
          className="fixed bottom-10 right-4 z-40 inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full border border-[#DCD8CD] dark:border-[#2E3240] bg-[#FAF9F5]/90 dark:bg-[#1B1E26]/90 backdrop-blur-sm text-[#4E4B44] dark:text-[#C8CFDE] hover:text-[#1C1B18] dark:hover:text-white shadow-sm transition-colors"
        >
          <Minimize2 className="w-3.5 h-3.5" />
          <span>退出专注</span>
        </button>
      )}

      {/* Compact Top Workbench Header (hidden in Zen Mode) */}
      {!zenMode && (
        <header className="h-11 px-3 flex items-center justify-between gap-4 border-b border-[#E5E3DC] dark:border-[#242731] bg-[#FAF9F6] dark:bg-[#16181D] shrink-0">
          {/* Top-Left: Sidebar toggle + Brand + Open File + New Note */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen ? '折叠侧边栏' : '展开侧边栏'}
              title={sidebarOpen ? '折叠侧边栏' : '展开侧边栏'}
              className={`p-1.5 rounded transition-colors shrink-0 ${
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

            <span
              className="mx-1 h-4 w-px bg-[#E2DFD7] dark:bg-[#2A2D38] shrink-0"
              aria-hidden="true"
            />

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
          </div>

          {/* Top-Right: Zen Mode + Settings */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setZenMode(true)}
              aria-label="进入禅模式"
              title="专注禅模式 (Ctrl+Shift+Z · 按 Ctrl+P 可快速切换文档)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE2] dark:hover:bg-[#232631] transition-colors whitespace-nowrap"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">专注</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="工作台设置"
              title="外观主题、休眠时间与窗格设置"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE2] dark:hover:bg-[#232631] transition-colors whitespace-nowrap"
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">设置</span>
            </button>
          </div>
        </header>
      )}

      {/* Main Body: Collapsible Left Sidebar + Peer Split-Pane Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        <Sidebar
          isOpen={sidebarOpen && !zenMode}
          activeTab={sidebarTab}
          onChangeTab={setSidebarTab}
          files={allFiles}
          activeFileId={focusedActiveFile?.id ?? null}
          focusedFile={focusedActiveFile}
          focusedDocOutline={
            focusedActiveFile ? docOutlinesByFileId[focusedActiveFile.id] ?? [] : []
          }
          activeMarkdownFile={activeMarkdownFile}
          activeMarkdownHeadings={activeMarkdownHeadings}
          activePdfFile={activePdfContext.file}
          activePdfPage={activePdfContext.page}
          onSelectFile={handleSelectSidebarFile}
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
          onSelectDocumentSection={(fileId, targetIndex) => {
            seqRef.current += 1;
            setDocumentSectionRequest({
              fileId,
              targetIndex,
              seq: seqRef.current,
            });
          }}
          onSelectSearchResult={handleSelectSearchResult}
        />

        <main className="flex-1 min-w-0 min-h-0 overflow-hidden">
          <PaneTreeView
            node={paneTree}
            activePaneId={activePaneId}
            lockPaneOrder={settings.lockPaneOrder}
            filesById={filesById}
            syncScrollState={syncScrollState}
            headingScrollRequest={headingScrollRequest}
            lineJumpRequest={lineJumpRequest}
            pdfJumpRequest={pdfJumpRequest}
            documentSectionRequest={documentSectionRequest}
            onFocusPane={setActivePaneId}
            onSelectTab={handleSelectTab}
            onCloseTab={handleCloseTab}
            onSplitPane={handleSplitPane}
            onMoveTab={handleMoveTab}
            onResizeSplit={handleResizeSplit}
            onUpdateSnapshot={handleUpdateSnapshot}
            onEmitSyncScroll={handleEmitSyncScroll}
            onChangeMarkdown={handleChangeMarkdown}
            onChangeTextContent={handleChangeTextContent}
            onSaveFile={handleSaveFile}
            onPdfLoaded={handlePdfLoaded}
            onApplyEditedPdf={handleApplyEditedPdf}
            onRestorePdfCheckpoint={handleRestorePdfCheckpoint}
            onUpdateAnnotations={handleUpdateAnnotations}
            onExportAnnotationsNote={handleExportAnnotationsNote}
            onOpenExtractedPdf={handleOpenExtractedPdf}
            onOutlineReady={handleOutlineReady}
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
                松开鼠标打开本地文档
              </p>
              <p className="text-xs text-[#6E6B63] dark:text-[#8E95A5]">
                支持 PDF、Markdown、EPUB、DOCX、PPTX、CSV、SVG、代码与图片，并在当前聚焦窗格打开
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Minimalist Bottom Status Bar (hidden in Zen Mode) */}
      {!zenMode && (
        <footer className="h-7 px-3 flex items-center justify-between gap-4 border-t border-[#E5E3DC] dark:border-[#242731] bg-[#F5F4EF] dark:bg-[#16181D] text-[11.5px] text-[#66635B] dark:text-[#8E95A5] shrink-0">
          <div className="flex items-center gap-2.5 font-mono tabular-nums min-w-0 truncate">
            <span data-testid="status-open-tabs">
              已打开标签 {memoryStats.totalTabs}
            </span>
            <span aria-hidden="true">·</span>
            <span data-testid="status-hibernated-tabs">
              已休眠标签 {memoryStats.hibernatedTabs}
            </span>
            {toastMessage && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-sans text-[#3B5BDB] dark:text-[#8DA8FF] truncate">
                  {toastMessage}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-pressed={settings.syncScroll}
              onClick={() => updateSettings({ syncScroll: !settings.syncScroll })}
              title="开启/关闭双窗格按比例同步滚动"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                settings.syncScroll
                  ? 'bg-[#3B5BDB]/14 text-[#3B5BDB] dark:bg-[#6C8CFF]/20 dark:text-[#8DA8FF]'
                  : 'text-[#4A4842] dark:text-[#B4BAC8] hover:bg-[#E7E4DC] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white'
              }`}
            >
              <Link2 className="w-3 h-3" />
              <span>双窗格同步滚动</span>
            </button>

            <span
              className="h-3.5 w-px bg-[#DFDDD5] dark:bg-[#292D3A] shrink-0"
              aria-hidden="true"
            />

            <button
              type="button"
              onClick={handleForceReleaseMemory}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11.5px] font-medium text-[#4A4842] dark:text-[#B4BAC8] hover:bg-[#E7E4DC] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Wind className="w-3 h-3" />
              <span>立即释放后台内存</span>
            </button>
          </div>
        </footer>
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onUpdateSettings={updateSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {quickSwitcherOpen && (
        <QuickSwitcherModal
          files={allFiles}
          zenMode={zenMode}
          theme={settings.theme}
          onSelectFile={handleSelectSidebarFile}
          onToggleZenMode={() => setZenMode((v) => !v)}
          onToggleTheme={() =>
            updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
          }
          onOpenLocalFiles={() => handleOpenLocalFiles(activePaneId)}
          onCreateNewMarkdown={() => handleCreateNewMarkdown(activePaneId)}
          onClose={() => setQuickSwitcherOpen(false)}
        />
      )}
    </div>
  );
}
