import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  ChevronDown,
  ChevronUp,
  Code2,
  Columns2,
  Download,
  Eye,
  FileCode,
  GitBranch,
  GitCompareArrows,
  Heading2,
  Map as MapIcon,
  Replace,
  Save,
  Search,
  Sigma,
  Table,
  Wand2,
  X,
} from 'lucide-react';
import type { MarkdownViewMode, TabViewSnapshot, WorkspaceFile } from '../types';
import {
  parseMarkdownBlocks,
  parseTableBlock,
  reconstructMarkdownFromBlocks,
  renderInlineMarkdownToHtml,
  renderLatexToHtml,
  type MarkdownBlock,
} from '../utils/markdownUtils';
import {
  buildSemanticMinimap,
  buildStandaloneHtmlExport,
  computeDocumentStats,
  getCursorLineCol,
  type CursorLineCol,
  type MinimapEntry,
} from '../utils/ferriteUtils';
import {
  findTextMatches,
  formatDocumentText,
  replaceTextMatches,
} from '../utils/wincUtils';
import { MermaidDiagramBlock } from './MermaidDiagramBlock';
import { SideBySideDiffView } from './SideBySideDiffView';

interface MarkdownEditorProps {
  file: WorkspaceFile;
  tabId: string;
  isActivePane: boolean;
  snapshot: TabViewSnapshot;
  externalScrollRatio?: { ratio: number; seq: number } | null;
  scrollToHeadingRequest?: { headingId: string; seq: number } | null;
  jumpToLineRequest?: { line: number; seq: number } | null;
  onChangeContent: (fileId: string, content: string) => void;
  onSaveFile: (fileId: string) => void;
  onUpdateSnapshot: (tabId: string, patch: Partial<TabViewSnapshot>) => void;
  onEmitSyncScroll: (sourceTabId: string, ratio: number) => void;
  onNotify?: (message: string) => void;
}

function resolveViewMode(snapshot: TabViewSnapshot): MarkdownViewMode {
  if (snapshot.markdownViewMode) return snapshot.markdownViewMode;
  return snapshot.isSourceMode ? 'raw' : 'live';
}

export const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  file,
  tabId,
  isActivePane,
  snapshot,
  externalScrollRatio,
  scrollToHeadingRequest,
  jumpToLineRequest,
  onChangeContent,
  onSaveFile,
  onUpdateSnapshot,
  onEmitSyncScroll,
  onNotify,
}) => {
  const content = file.markdownContent ?? '';
  const viewMode = resolveViewMode(snapshot);

  const [editingBlockIndex, setEditingBlockIndex] = useState<number | null>(null);
  const [draftBlockRaw, setDraftBlockRaw] = useState<string>('');
  const [isAppendingNew, setIsAppendingNew] = useState(false);
  const [appendDraft, setAppendDraft] = useState('');
  const [cursor, setCursor] = useState<CursorLineCol>({ line: 1, col: 1 });
  const [showMinimap, setShowMinimap] = useState<boolean>(true);
  const [scrollRatioState, setScrollRatioState] = useState<number>(snapshot.scrollRatio || 0);

  // Winc-inspired inline Find & Replace state
  const [findBarOpen, setFindBarOpen] = useState<boolean>(false);
  const [showReplaceRow, setShowReplaceRow] = useState<boolean>(false);
  const [findQuery, setFindQuery] = useState<string>('');
  const [replaceValue, setReplaceValue] = useState<string>('');
  const [findCaseSensitive, setFindCaseSensitive] = useState<boolean>(false);
  const [findUseRegex, setFindUseRegex] = useState<boolean>(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState<number>(0);

  const previewScrollRef = useRef<HTMLDivElement | null>(null);
  const sourceTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const activeBlockTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);

  const suppressSyncRef = useRef(false);
  const suppressSplitSyncRef = useRef(false);
  const restoredRef = useRef(false);
  const lastHandledSyncSeqRef = useRef<number>(0);
  const lastHandledHeadingSeqRef = useRef<number>(0);
  const lastHandledLineSeqRef = useRef<number>(0);

  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);
  const stats = useMemo(() => computeDocumentStats(content), [content]);
  const minimapEntries = useMemo(
    () => (viewMode === 'raw' || viewMode === 'split' ? (showMinimap ? buildSemanticMinimap(content) : []) : []),
    [content, showMinimap, viewMode]
  );

  const findResult = useMemo(
    () =>
      findBarOpen && findQuery
        ? findTextMatches(content, findQuery, {
            caseSensitive: findCaseSensitive,
            useRegex: findUseRegex,
          })
        : { matches: [], regexError: null },
    [content, findBarOpen, findCaseSensitive, findQuery, findUseRegex]
  );

  useEffect(() => {
    if (findResult.matches.length === 0) {
      setActiveMatchIdx(0);
    } else if (activeMatchIdx >= findResult.matches.length) {
      setActiveMatchIdx(0);
    }
  }, [activeMatchIdx, findResult.matches.length]);

  // Restore scroll snapshot once upon mount / wake from hibernation
  useEffect(() => {
    restoredRef.current = false;
  }, [tabId, file.id]);

  useEffect(() => {
    const el = viewMode === 'live' ? previewScrollRef.current : sourceTextareaRef.current;
    if (!el || restoredRef.current) return;
    restoredRef.current = true;
    if (snapshot.scrollTop > 0) {
      requestAnimationFrame(() => {
        el.scrollTop = snapshot.scrollTop;
        if (gutterRef.current && viewMode !== 'live') {
          gutterRef.current.scrollTop = snapshot.scrollTop;
        }
      });
    }
  }, [snapshot.scrollTop, tabId, viewMode]);

  // Sync scroll from sibling pane (once per seq)
  useEffect(() => {
    if (!externalScrollRatio) return;
    if (externalScrollRatio.seq === lastHandledSyncSeqRef.current) return;
    lastHandledSyncSeqRef.current = externalScrollRatio.seq;

    const primaryEl =
      viewMode === 'live' ? previewScrollRef.current : sourceTextareaRef.current;
    if (!primaryEl) return;
    const maxScroll = primaryEl.scrollHeight - primaryEl.clientHeight;
    if (maxScroll <= 0) return;
    suppressSyncRef.current = true;
    primaryEl.scrollTop = externalScrollRatio.ratio * maxScroll;
    if (gutterRef.current && viewMode !== 'live') {
      gutterRef.current.scrollTop = primaryEl.scrollTop;
    }
    if (viewMode === 'split' && previewScrollRef.current) {
      const pEl = previewScrollRef.current;
      const pMax = Math.max(0, pEl.scrollHeight - pEl.clientHeight);
      pEl.scrollTop = externalScrollRatio.ratio * pMax;
    }
    setScrollRatioState(externalScrollRatio.ratio);
    requestAnimationFrame(() => {
      suppressSyncRef.current = false;
    });
  }, [externalScrollRatio?.ratio, externalScrollRatio?.seq, viewMode]);

  // Scroll to heading from sidebar TOC (once per seq)
  useEffect(() => {
    if (!scrollToHeadingRequest) return;
    if (scrollToHeadingRequest.seq === lastHandledHeadingSeqRef.current) return;
    lastHandledHeadingSeqRef.current = scrollToHeadingRequest.seq;

    const container = previewScrollRef.current;
    if (container && viewMode !== 'raw') {
      const target = container.querySelector<HTMLElement>(
        `[data-heading-id="${CSS.escape(scrollToHeadingRequest.headingId)}"]`
      );
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    }

    // Fallback for raw mode: jump to heading line
    const matchingBlock = blocks.find((b) => b.headingId === scrollToHeadingRequest.headingId);
    if (matchingBlock && sourceTextareaRef.current) {
      const ratio = (matchingBlock.startLine - 1) / Math.max(1, stats.lines);
      const ta = sourceTextareaRef.current;
      const maxScroll = Math.max(0, ta.scrollHeight - ta.clientHeight);
      ta.scrollTop = ratio * maxScroll;
      if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
    }
  }, [
    blocks,
    scrollToHeadingRequest?.headingId,
    scrollToHeadingRequest?.seq,
    stats.lines,
    viewMode,
  ]);

  // Jump to specific line from Workspace-Wide Search
  useEffect(() => {
    if (!jumpToLineRequest) return;
    if (jumpToLineRequest.seq === lastHandledLineSeqRef.current) return;
    lastHandledLineSeqRef.current = jumpToLineRequest.seq;

    const targetLine = Math.max(1, jumpToLineRequest.line);
    const matchingBlock =
      blocks.find((b) => {
        const endLine = b.startLine + b.raw.split('\n').length - 1;
        return targetLine >= b.startLine && targetLine <= endLine;
      }) ??
      blocks.find((b) => b.startLine >= targetLine) ??
      blocks[blocks.length - 1];

    if (viewMode === 'live' && matchingBlock && previewScrollRef.current) {
      const el = previewScrollRef.current.querySelector<HTMLElement>(
        `[data-md-block="${matchingBlock.index}"]`
      );
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    const ta = sourceTextareaRef.current;
    if (ta) {
      const ratio = (targetLine - 1) / Math.max(1, stats.lines);
      const maxScroll = Math.max(0, ta.scrollHeight - ta.clientHeight);
      ta.scrollTop = ratio * maxScroll;
      if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
      setCursor({ line: targetLine, col: 1 });
    }
  }, [blocks, jumpToLineRequest?.line, jumpToLineRequest?.seq, stats.lines, viewMode]);

  const autoResizeTextarea = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.max(el.scrollHeight, 28)}px`;
  }, []);

  useEffect(() => {
    if (editingBlockIndex !== null && activeBlockTextareaRef.current) {
      autoResizeTextarea(activeBlockTextareaRef.current);
      activeBlockTextareaRef.current.focus();
    }
  }, [editingBlockIndex, autoResizeTextarea]);

  const commitBlockEdit = useCallback(
    (index: number, rawValue: string) => {
      const nextBlocks = blocks.map((b, idx) =>
        idx === index ? { ...b, raw: rawValue } : b
      );
      const nextContent = reconstructMarkdownFromBlocks(nextBlocks);
      if (nextContent !== content) {
        onChangeContent(file.id, nextContent);
      }
    },
    [blocks, content, file.id, onChangeContent]
  );

  const startEditingBlock = useCallback((block: MarkdownBlock) => {
    setIsAppendingNew(false);
    setEditingBlockIndex(block.index);
    setDraftBlockRaw(block.raw);
  }, []);

  const finishEditingBlock = useCallback(() => {
    if (editingBlockIndex !== null) {
      commitBlockEdit(editingBlockIndex, draftBlockRaw);
      setEditingBlockIndex(null);
    }
  }, [commitBlockEdit, draftBlockRaw, editingBlockIndex]);

  const commitAppendBlock = useCallback(() => {
    const trimmed = appendDraft.trim();
    if (trimmed) {
      const nextContent = content.trim()
        ? `${content.trimEnd()}\n\n${appendDraft}`
        : appendDraft;
      onChangeContent(file.id, nextContent);
    }
    setAppendDraft('');
    setIsAppendingNew(false);
  }, [appendDraft, content, file.id, onChangeContent]);

  const switchViewMode = useCallback(
    (nextMode: MarkdownViewMode) => {
      if (editingBlockIndex !== null) {
        commitBlockEdit(editingBlockIndex, draftBlockRaw);
        setEditingBlockIndex(null);
      }
      if (isAppendingNew && appendDraft.trim()) {
        commitAppendBlock();
      }
      onUpdateSnapshot(tabId, {
        markdownViewMode: nextMode,
        isSourceMode: nextMode === 'raw',
      });
    },
    [
      appendDraft,
      commitAppendBlock,
      commitBlockEdit,
      draftBlockRaw,
      editingBlockIndex,
      isAppendingNew,
      onUpdateSnapshot,
      tabId,
    ]
  );

  const cycleViewMode = useCallback(() => {
    const next: MarkdownViewMode =
      viewMode === 'live'
        ? 'split'
        : viewMode === 'split'
          ? 'raw'
          : viewMode === 'raw'
            ? 'diff'
            : 'live';
    switchViewMode(next);
  }, [switchViewMode, viewMode]);

  const focusMatchAtIndex = useCallback(
    (idx: number) => {
      const match = findResult.matches[idx];
      if (!match) return;
      setActiveMatchIdx(idx);

      if (viewMode === 'raw' || viewMode === 'split') {
        const ta = sourceTextareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(match.start, match.end);
          const ratio = (match.lineNumber - 1) / Math.max(1, stats.lines);
          const maxScroll = Math.max(0, ta.scrollHeight - ta.clientHeight);
          ta.scrollTop = Math.max(0, ratio * maxScroll - 80);
          if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
          setCursor(getCursorLineCol(content, match.start));
        }
        return;
      }

      if (viewMode === 'live' && previewScrollRef.current) {
        const block =
          blocks.find((b) => {
            const endLine = b.startLine + b.raw.split('\n').length - 1;
            return match.lineNumber >= b.startLine && match.lineNumber <= endLine;
          }) ?? blocks[0];
        if (block) {
          const el = previewScrollRef.current.querySelector<HTMLElement>(
            `[data-md-block="${block.index}"]`
          );
          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    },
    [blocks, content, findResult.matches, stats.lines, viewMode]
  );

  const handleStepMatch = useCallback(
    (delta: number) => {
      const total = findResult.matches.length;
      if (total === 0) return;
      const next = (activeMatchIdx + delta + total) % total;
      focusMatchAtIndex(next);
    },
    [activeMatchIdx, findResult.matches.length, focusMatchAtIndex]
  );

  const handleReplaceCurrent = useCallback(() => {
    if (!findQuery || findResult.matches.length === 0) return;
    const res = replaceTextMatches(
      content,
      findQuery,
      replaceValue,
      { caseSensitive: findCaseSensitive, useRegex: findUseRegex },
      activeMatchIdx
    );
    if (res.replacedCount > 0) {
      onChangeContent(file.id, res.nextText);
      onNotify?.('已替换当前匹配项');
    }
  }, [
    activeMatchIdx,
    content,
    file.id,
    findCaseSensitive,
    findQuery,
    findResult.matches.length,
    findUseRegex,
    onChangeContent,
    onNotify,
    replaceValue,
  ]);

  const handleReplaceAll = useCallback(() => {
    if (!findQuery || findResult.matches.length === 0) return;
    const res = replaceTextMatches(content, findQuery, replaceValue, {
      caseSensitive: findCaseSensitive,
      useRegex: findUseRegex,
    });
    if (res.replacedCount > 0) {
      onChangeContent(file.id, res.nextText);
      onNotify?.(`已全部替换 ${res.replacedCount} 处匹配项`);
    }
  }, [
    content,
    file.id,
    findCaseSensitive,
    findQuery,
    findResult.matches.length,
    findUseRegex,
    onChangeContent,
    onNotify,
    replaceValue,
  ]);

  const handleFormatDocument = useCallback(() => {
    if (editingBlockIndex !== null) {
      commitBlockEdit(editingBlockIndex, draftBlockRaw);
      setEditingBlockIndex(null);
    }
    const formatted = formatDocumentText(content, file.name);
    if (formatted !== content) {
      onChangeContent(file.id, formatted);
      onNotify?.('已整理并格式化 Markdown 文档');
    } else {
      onNotify?.('文档排版已规范，无需调整');
    }
  }, [
    commitBlockEdit,
    content,
    draftBlockRaw,
    editingBlockIndex,
    file.id,
    file.name,
    onChangeContent,
    onNotify,
  ]);

  // Global keyboard shortcuts when this pane is focused: Ctrl+/, Ctrl+S, Ctrl+F, Ctrl+H
  useEffect(() => {
    if (!isActivePane) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        cycleViewMode();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (editingBlockIndex !== null) {
          commitBlockEdit(editingBlockIndex, draftBlockRaw);
        }
        onSaveFile(file.id);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindBarOpen(true);
        requestAnimationFrame(() => findInputRef.current?.focus());
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setFindBarOpen(true);
        setShowReplaceRow(true);
        requestAnimationFrame(() => findInputRef.current?.focus());
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    commitBlockEdit,
    cycleViewMode,
    draftBlockRaw,
    editingBlockIndex,
    file.id,
    isActivePane,
    onSaveFile,
  ]);

  const handleSourceScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
    const maxScroll = Math.max(1, ta.scrollHeight - ta.clientHeight);
    const ratio = Math.min(1, Math.max(0, ta.scrollTop / maxScroll));
    setScrollRatioState(ratio);
    onUpdateSnapshot(tabId, { scrollTop: ta.scrollTop, scrollRatio: ratio });

    if (viewMode === 'split' && previewScrollRef.current && !suppressSplitSyncRef.current) {
      suppressSplitSyncRef.current = true;
      const pEl = previewScrollRef.current;
      const pMax = Math.max(0, pEl.scrollHeight - pEl.clientHeight);
      pEl.scrollTop = ratio * pMax;
      requestAnimationFrame(() => {
        suppressSplitSyncRef.current = false;
      });
    }

    if (!suppressSyncRef.current) {
      onEmitSyncScroll(tabId, ratio);
    }
  };

  const handlePreviewScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    const ratio = Math.min(1, Math.max(0, el.scrollTop / maxScroll));
    setScrollRatioState(ratio);
    onUpdateSnapshot(tabId, { scrollTop: el.scrollTop, scrollRatio: ratio });

    if (viewMode === 'split' && sourceTextareaRef.current && !suppressSplitSyncRef.current) {
      suppressSplitSyncRef.current = true;
      const ta = sourceTextareaRef.current;
      const sMax = Math.max(0, ta.scrollHeight - ta.clientHeight);
      ta.scrollTop = ratio * sMax;
      if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
      requestAnimationFrame(() => {
        suppressSplitSyncRef.current = false;
      });
    }

    if (!suppressSyncRef.current) {
      onEmitSyncScroll(tabId, ratio);
    }
  };

  const updateCursorFromTextarea = (ta: HTMLTextAreaElement) => {
    setCursor(getCursorLineCol(ta.value, ta.selectionStart ?? 0));
  };

  const jumpToRatioFromMinimap = (ratio: number) => {
    const clamped = Math.max(0, Math.min(1, ratio));
    setScrollRatioState(clamped);
    const ta = sourceTextareaRef.current;
    if (ta) {
      const sMax = Math.max(0, ta.scrollHeight - ta.clientHeight);
      ta.scrollTop = clamped * sMax;
      if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
    }
    const pEl = previewScrollRef.current;
    if (viewMode === 'split' && pEl) {
      const pMax = Math.max(0, pEl.scrollHeight - pEl.clientHeight);
      pEl.scrollTop = clamped * pMax;
    }
  };

  const insertSnippet = (snippet: string) => {
    if (viewMode !== 'live') {
      const ta = sourceTextareaRef.current;
      if (!ta) {
        onChangeContent(file.id, `${content}\n\n${snippet}`);
        return;
      }
      const start = ta.selectionStart ?? content.length;
      const end = ta.selectionEnd ?? content.length;
      const next = `${content.slice(0, start)}${snippet}${content.slice(end)}`;
      onChangeContent(file.id, next);
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(start + snippet.length, start + snippet.length);
        setCursor(getCursorLineCol(next, start + snippet.length));
      });
      return;
    }

    if (editingBlockIndex !== null) {
      const nextRaw = `${draftBlockRaw}${draftBlockRaw ? '\n' : ''}${snippet}`;
      setDraftBlockRaw(nextRaw);
      commitBlockEdit(editingBlockIndex, nextRaw);
      return;
    }
    const nextContent = content.trim()
      ? `${content.trimEnd()}\n\n${snippet}`
      : snippet;
    onChangeContent(file.id, nextContent);
    const nextBlocks = parseMarkdownBlocks(nextContent);
    if (nextBlocks.length > 0) {
      const last = nextBlocks[nextBlocks.length - 1];
      setEditingBlockIndex(last.index);
      setDraftBlockRaw(last.raw);
    }
  };

  const handleExportHtml = () => {
    const html = buildStandaloneHtmlExport(file.name.replace(/\.(md|markdown)$/i, ''), content);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${file.name.replace(/\.(md|markdown)$/i, '')}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify?.(`已导出独立排版 HTML：${a.download}`);
  };

  const renderSourceEditorWithGutter = () => (
    <div className="flex-1 min-w-0 min-h-0 flex relative bg-white dark:bg-[#14161B]">
      {/* Line-number gutter (Ferrite Raw/Split Editor style) */}
      <div
        ref={gutterRef}
        aria-hidden="true"
        className="w-11 shrink-0 overflow-hidden select-none py-5 pr-2.5 text-right font-mono text-[12px] leading-6 text-[#9A968D] dark:text-[#5B6274] bg-[#FAF9F6] dark:bg-[#121419] border-r border-[#ECEAE3] dark:border-[#212530]"
      >
        {Array.from({ length: stats.lines }, (_, i) => {
          const lineNum = i + 1;
          const isCurrent = lineNum === cursor.line;
          return (
            <div
              key={lineNum}
              className={`h-6 leading-6 ${
                isCurrent ? 'text-[#2B6E5C] dark:text-[#7DA8F0] font-semibold' : ''
              }`}
            >
              {lineNum}
            </div>
          );
        })}
      </div>

      {/* Monospace Markdown Source Textarea */}
      <textarea
        ref={sourceTextareaRef}
        aria-label="Markdown 源码编辑器"
        value={content}
        onChange={(e) => {
          onChangeContent(file.id, e.target.value);
          updateCursorFromTextarea(e.target);
        }}
        onClick={(e) => updateCursorFromTextarea(e.currentTarget)}
        onKeyUp={(e) => updateCursorFromTextarea(e.currentTarget)}
        onScroll={handleSourceScroll}
        spellCheck={false}
        className="flex-1 min-w-0 h-full resize-none px-4 py-5 bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-[#E5E8F0] font-mono text-[13px] leading-6 focus:outline-none whitespace-pre overflow-auto"
        placeholder="在此输入原始 Markdown（支持 ```mermaid 流程图与 $LaTeX$ 公式）..."
      />

      {/* Ferrite-inspired Interactive Semantic Minimap */}
      {showMinimap && (
        <SemanticMinimap
          entries={minimapEntries}
          scrollRatio={scrollRatioState}
          onJumpRatio={jumpToRatioFromMinimap}
        />
      )}
    </div>
  );

  return (
    <div
      className="flex flex-col h-full min-h-0 bg-white dark:bg-[#15171C]"
      data-testid="markdown-editor"
      data-view-mode={viewMode}
    >
      {/* Compact Markdown Sub-Toolbar (Insert tools on left; Raw / Split / Live + Save on right) */}
      <div className="flex items-center justify-between gap-2 px-3 h-9 border-b border-[#E7E5DE] dark:border-[#242731] bg-[#FAF9F6] dark:bg-[#181A20] shrink-0">
        <div className="flex items-center gap-0.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => insertSnippet('## 新小节标题')}
            className="inline-flex items-center justify-center w-7 h-7 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors shrink-0"
            title="插入二级标题"
            aria-label="插入标题"
          >
            <Heading2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet('**重点强调**')}
            className="inline-flex items-center justify-center w-7 h-7 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors shrink-0"
            title="插入粗体"
            aria-label="插入粗体"
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet('$$\nE = mc^2\n$$')}
            className="inline-flex items-center justify-center w-7 h-7 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors shrink-0"
            title="插入 LaTeX 公式块"
            aria-label="插入公式"
          >
            <Sigma className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              insertSnippet('| 列 1 | 列 2 |\n| --- | --- |\n| 内容 A | 内容 B |')
            }
            className="inline-flex items-center justify-center w-7 h-7 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors shrink-0"
            title="插入表格"
            aria-label="插入表格"
          >
            <Table className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet('```ts\n// code\n```')}
            className="inline-flex items-center justify-center w-7 h-7 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors shrink-0"
            title="插入代码块"
            aria-label="插入代码块"
          >
            <FileCode className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              insertSnippet(
                '```mermaid\ngraph TD\n  A[输入节点] --> B{条件判断}\n  B -->|是| C[执行动作]\n  B -->|否| D[备用路径]\n```'
              )
            }
            className="inline-flex items-center justify-center w-7 h-7 rounded text-[#2B6E5C] dark:text-[#7DA8F0] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] transition-colors shrink-0"
            title="插入 Mermaid 流程图"
            aria-label="插入 Mermaid 流程图"
          >
            <GitBranch className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Winc Quick Find & Replace + Format controls */}
          <button
            type="button"
            aria-pressed={findBarOpen}
            onClick={() => {
              setFindBarOpen((v) => {
                const next = !v;
                if (next) requestAnimationFrame(() => findInputRef.current?.focus());
                return next;
              });
            }}
            className={`inline-flex items-center justify-center w-7 h-7 rounded transition-colors shrink-0 ${
              findBarOpen
                ? 'bg-[#EAE7DF] dark:bg-[#252935] text-[#1C1B18] dark:text-white'
                : 'text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white'
            }`}
            title="查找与替换 (Ctrl+F / Ctrl+H)"
            aria-label="查找与替换"
          >
            <Search className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleFormatDocument}
            className="inline-flex items-center justify-center w-7 h-7 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors shrink-0"
            title="一键格式化 Markdown 文档"
            aria-label="格式化文档"
          >
            <Wand2 className="w-3.5 h-3.5" />
          </button>

          {/* Ferrite + Winc 4-Mode View Switcher: Live | Split | Raw | Diff */}
          <div
            role="group"
            aria-label="Markdown 视图模式"
            className="inline-flex items-center p-0.5 rounded-md bg-[#EAE7DF] dark:bg-[#20232D] shrink-0"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'live'}
              onClick={() => switchViewMode('live')}
              title="所见即所得实时编辑 (Ctrl+/ 切换)"
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'live'
                  ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-2xs'
                  : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
              }`}
            >
              <Eye className="w-3 h-3" />
              <span>实时</span>
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'split'}
              onClick={() => switchViewMode('split')}
              title="Ferrite 风格源码 + 渲染双栏分屏 (Ctrl+/ 切换)"
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'split'
                  ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-2xs'
                  : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
              }`}
            >
              <Columns2 className="w-3 h-3" />
              <span>分屏</span>
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'raw'}
              onClick={() => switchViewMode('raw')}
              title="纯文本行号源码编辑 (Ctrl+/ 切换)"
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'raw'
                  ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-2xs'
                  : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
              }`}
            >
              <Code2 className="w-3 h-3" />
              <span>源码</span>
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'diff'}
              onClick={() => switchViewMode('diff')}
              title="Winc 词级并排差异对比（对比上次保存版本）"
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'diff'
                  ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-2xs'
                  : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white'
              }`}
            >
              <GitCompareArrows className="w-3 h-3" />
              <span>对比</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              if (editingBlockIndex !== null) {
                commitBlockEdit(editingBlockIndex, draftBlockRaw);
              }
              onSaveFile(file.id);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              file.isDirty
                ? 'bg-[#1C1B18] text-white dark:bg-[#ECEEF2] dark:text-[#121316] hover:opacity-90'
                : 'text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631]'
            }`}
            title="保存 Markdown 文件 (Ctrl+S)"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{file.isDirty ? '保存修改' : '保存'}</span>
          </button>
        </div>
      </div>

      {/* Winc-Inspired Inline Find & Replace Bar */}
      {findBarOpen && (
        <div
          data-testid="markdown-find-replace-bar"
          className="px-3 py-1.5 border-b border-[#E5E3DC] dark:border-[#242731] bg-[#F7F6F1] dark:bg-[#171920] space-y-1.5 shrink-0"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowReplaceRow((v) => !v)}
              aria-label={showReplaceRow ? '收起替换栏' : '展开替换栏'}
              title={showReplaceRow ? '收起替换栏' : '展开替换栏'}
              className="p-1 rounded text-[#6E6B63] dark:text-[#8E95A5] hover:bg-[#EAE7DF] dark:hover:bg-[#232631]"
            >
              <Replace className="w-3.5 h-3.5" />
            </button>
            <input
              ref={findInputRef}
              type="text"
              value={findQuery}
              onChange={(e) => {
                setFindQuery(e.target.value);
                setActiveMatchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleStepMatch(e.shiftKey ? -1 : 1);
                } else if (e.key === 'Escape') {
                  setFindBarOpen(false);
                }
              }}
              placeholder="查找内容..."
              aria-label="文档内查找"
              className="flex-1 min-w-[140px] max-w-[260px] h-7 px-2 text-xs rounded border border-[#DCD9D0] dark:border-[#2D313F] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#3B5BDB]"
            />
            <button
              type="button"
              aria-pressed={findCaseSensitive}
              onClick={() => setFindCaseSensitive((v) => !v)}
              title="区分大小写"
              className={`px-1.5 h-7 rounded text-[11px] font-mono border transition-colors ${
                findCaseSensitive
                  ? 'border-[#3B5BDB] bg-[#3B5BDB]/12 text-[#3B5BDB] dark:text-[#8DA8FF]'
                  : 'border-[#DCD9D0] dark:border-[#2D313F] text-[#6E6B63] dark:text-[#8E95A5]'
              }`}
            >
              Aa
            </button>
            <button
              type="button"
              aria-pressed={findUseRegex}
              onClick={() => setFindUseRegex((v) => !v)}
              title="使用正则表达式"
              className={`px-1.5 h-7 rounded text-[11px] font-mono border transition-colors ${
                findUseRegex
                  ? 'border-[#3B5BDB] bg-[#3B5BDB]/12 text-[#3B5BDB] dark:text-[#8DA8FF]'
                  : 'border-[#DCD9D0] dark:border-[#2D313F] text-[#6E6B63] dark:text-[#8E95A5]'
              }`}
            >
              .*
            </button>

            <span
              data-testid="markdown-find-count"
              className="text-[11px] font-mono tabular-nums text-[#7A776F] dark:text-[#8E95A5] min-w-[44px] text-center"
            >
              {findResult.regexError
                ? '正则错'
                : findResult.matches.length > 0
                  ? `${activeMatchIdx + 1}/${findResult.matches.length}`
                  : findQuery
                    ? '0/0'
                    : ''}
            </span>

            <button
              type="button"
              disabled={findResult.matches.length === 0}
              onClick={() => handleStepMatch(-1)}
              aria-label="上一处匹配"
              className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#232631] disabled:opacity-35"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={findResult.matches.length === 0}
              onClick={() => handleStepMatch(1)}
              aria-label="下一处匹配"
              className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#232631] disabled:opacity-35"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setFindBarOpen(false)}
              aria-label="关闭查找栏"
              className="p-1 rounded text-[#6E6B63] dark:text-[#8E95A5] hover:bg-[#EAE7DF] dark:hover:bg-[#232631] ml-auto"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {showReplaceRow && (
            <div className="flex flex-wrap items-center gap-1.5 pl-6">
              <input
                type="text"
                value={replaceValue}
                onChange={(e) => setReplaceValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleReplaceCurrent();
                  }
                }}
                placeholder="替换为..."
                aria-label="替换为"
                className="flex-1 min-w-[140px] max-w-[260px] h-7 px-2 text-xs rounded border border-[#DCD9D0] dark:border-[#2D313F] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#3B5BDB]"
              />
              <button
                type="button"
                disabled={findResult.matches.length === 0}
                onClick={handleReplaceCurrent}
                className="px-2 h-7 text-[11px] font-medium rounded border border-[#DCD9D0] dark:border-[#2D313F] bg-white dark:bg-[#1E212B] text-[#3B3934] dark:text-[#D5DAE5] hover:bg-[#EFECE5] dark:hover:bg-[#252936] disabled:opacity-40 whitespace-nowrap"
              >
                替换
              </button>
              <button
                type="button"
                disabled={findResult.matches.length === 0}
                onClick={handleReplaceAll}
                className="px-2 h-7 text-[11px] font-medium rounded bg-[#1C1B18] text-white dark:bg-[#ECEEF2] dark:text-[#121316] hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
              >
                全部替换
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Editor Body: Raw | Split | Diff | Live */}
      {viewMode === 'diff' ? (
        <SideBySideDiffView
          leftLabel="基准版本"
          rightLabel="当前编辑"
          originalText={file.originalContent ?? content}
          modifiedText={content}
          onRevertToOriginal={() => {
            const baseline = file.originalContent ?? content;
            onChangeContent(file.id, baseline);
            onNotify?.('已还原至上次保存的基准版本');
          }}
        />
      ) : viewMode === 'raw' ? (
        <div className="flex-1 min-h-0 flex" data-testid="markdown-raw-editor">
          {renderSourceEditorWithGutter()}
        </div>
      ) : viewMode === 'split' ? (
        <div
          className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#E5E3DC] dark:divide-[#242731] overflow-hidden"
          data-testid="markdown-split-view"
        >
          {/* Left: Line-Numbered Raw Source + Semantic Minimap */}
          <div className="min-w-0 min-h-0 flex overflow-hidden">
            {renderSourceEditorWithGutter()}
          </div>

          {/* Right: Real-Time Rendered Preview (Mermaid + KaTeX + Markdown) */}
          <div
            ref={previewScrollRef}
            onScroll={handlePreviewScroll}
            className="min-w-0 min-h-0 overflow-y-auto px-6 py-6 bg-[#FCFBF8] dark:bg-[#15171C]"
            data-testid="markdown-split-preview"
          >
            <div className="max-w-[680px] mx-auto space-y-3.5 pb-16">
              {blocks.map((block) => (
                <div
                  key={`${block.index}-${block.type}`}
                  data-heading-id={block.headingId}
                  data-md-block={block.index}
                >
                  <RenderedMarkdownBlock block={block} />
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div
          ref={previewScrollRef}
          onScroll={handlePreviewScroll}
          className="flex-1 min-h-0 overflow-y-auto px-6 sm:px-10 py-8"
          data-testid="markdown-live-preview"
        >
          <div className="max-w-[740px] mx-auto space-y-3.5 pb-28">
            {blocks.map((block) => {
              const isEditing = editingBlockIndex === block.index;

              if (isEditing) {
                const isHeading = block.type === 'heading';
                const isMonoBlock =
                  block.type === 'code' || block.type === 'math' || block.type === 'table';

                const mathPreviewHtml =
                  block.type === 'math'
                    ? renderLatexToHtml(
                        draftBlockRaw.replace(/^\$\$\s*/, '').replace(/\s*\$\$$/, ''),
                        true
                      )
                    : null;

                const isMermaidDraft =
                  block.type === 'code' &&
                  draftBlockRaw.trimStart().toLowerCase().startsWith('```mermaid');
                const mermaidDraftSource = isMermaidDraft
                  ? extractFencedCodeBody(draftBlockRaw)
                  : null;

                return (
                  <div
                    key={`${block.index}-edit`}
                    className="rounded-md border border-[#3B5BDB]/45 dark:border-[#6C8CFF]/45 bg-[#FAF9F6]/80 dark:bg-[#1B1E26] px-3 py-2 transition-colors"
                  >
                    <textarea
                      ref={activeBlockTextareaRef}
                      aria-label={`编辑第 ${block.index + 1} 块 Markdown`}
                      value={draftBlockRaw}
                      onChange={(e) => {
                        setDraftBlockRaw(e.target.value);
                        autoResizeTextarea(e.target);
                        commitBlockEdit(block.index, e.target.value);
                      }}
                      onBlur={finishEditingBlock}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          finishEditingBlock();
                        } else if (
                          e.key === 'ArrowUp' &&
                          e.currentTarget.selectionStart === 0 &&
                          block.index > 0
                        ) {
                          e.preventDefault();
                          commitBlockEdit(block.index, draftBlockRaw);
                          startEditingBlock(blocks[block.index - 1]);
                        } else if (
                          e.key === 'ArrowDown' &&
                          e.currentTarget.selectionEnd === draftBlockRaw.length &&
                          block.index < blocks.length - 1
                        ) {
                          e.preventDefault();
                          commitBlockEdit(block.index, draftBlockRaw);
                          startEditingBlock(blocks[block.index + 1]);
                        } else if (
                          e.key === 'Enter' &&
                          !e.shiftKey &&
                          block.type === 'heading'
                        ) {
                          e.preventDefault();
                          commitBlockEdit(block.index, draftBlockRaw);
                          if (block.index + 1 < blocks.length) {
                            startEditingBlock(blocks[block.index + 1]);
                          } else {
                            setEditingBlockIndex(null);
                            setIsAppendingNew(true);
                          }
                        }
                      }}
                      rows={1}
                      spellCheck={false}
                      className={`w-full resize-none bg-transparent focus:outline-none text-[#1C1B18] dark:text-[#ECEEF2] ${
                        isMonoBlock
                          ? 'font-mono text-[13px] leading-6'
                          : isHeading
                            ? 'font-semibold text-lg leading-8'
                            : 'text-[15.5px] leading-7'
                      }`}
                    />
                    {mathPreviewHtml && (
                      <div
                        className="mt-2 pt-2 border-t border-[#E5E3DC] dark:border-[#2A2E39] text-center overflow-x-auto"
                        dangerouslySetInnerHTML={{ __html: mathPreviewHtml }}
                      />
                    )}
                    {mermaidDraftSource !== null && (
                      <div className="mt-2 pt-2 border-t border-[#E5E3DC] dark:border-[#2A2E39]">
                        <MermaidDiagramBlock source={mermaidDraftSource} />
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <div
                  key={`${block.index}-${block.type}`}
                  tabIndex={0}
                  data-heading-id={block.headingId}
                  data-md-block={block.index}
                  onClick={() => startEditingBlock(block)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      startEditingBlock(block);
                    }
                  }}
                  className="group relative rounded-md px-2 -mx-2 py-1 cursor-text hover:bg-[#F5F4EF]/80 dark:hover:bg-[#1D2028]/70 focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B5BDB] transition-colors"
                >
                  <RenderedMarkdownBlock block={block} />
                </div>
              );
            })}

            {/* Seamless Typora-style trailing click/type area */}
            {isAppendingNew ? (
              <div className="rounded-md border border-[#3B5BDB]/45 dark:border-[#6C8CFF]/45 bg-[#FAF9F6]/80 dark:bg-[#1B1E26] px-3 py-2">
                <textarea
                  autoFocus
                  aria-label="继续输入新段落"
                  value={appendDraft}
                  onChange={(e) => {
                    setAppendDraft(e.target.value);
                    autoResizeTextarea(e.target);
                  }}
                  onBlur={commitAppendBlock}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      commitAppendBlock();
                    }
                  }}
                  rows={2}
                  placeholder="输入 # 标题、**粗体**、```mermaid 流程图或 $公式$..."
                  className="w-full resize-none bg-transparent text-[15.5px] leading-7 text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setIsAppendingNew(true)}
                className="w-full text-left px-2 -mx-2 py-3 text-sm text-[#9A968D] dark:text-[#687082] hover:text-[#5C5952] dark:hover:text-[#9CA3B4] transition-colors"
              >
                点击此处继续书写（支持 # 标题、**粗体**、Mermaid 流程图与 $LaTeX$ 实时渲染）...
              </button>
            )}
          </div>
        </div>
      )}

      {/* Ferrite-inspired Quiet Bottom Metadata & Export Strip */}
      <div className="h-7 px-3 border-t border-[#E7E5DE] dark:border-[#242731] bg-[#FAF9F6] dark:bg-[#171920] text-[11px] font-mono tabular-nums text-[#7A776F] dark:text-[#868D9E] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0 truncate">
          <span>{stats.words} 词</span>
          <span aria-hidden="true">·</span>
          <span>{stats.chars} 字符</span>
          <span aria-hidden="true">·</span>
          <span>{stats.lines} 行</span>
          <span aria-hidden="true" className="hidden sm:inline">·</span>
          <span className="hidden sm:inline">约 {stats.readMinutes} 分钟阅读</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {(viewMode === 'raw' || viewMode === 'split') && (
            <>
              <span data-testid="markdown-cursor-pos">
                Ln {cursor.line}, Col {cursor.col}
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                aria-pressed={showMinimap}
                onClick={() => setShowMinimap((v) => !v)}
                title={showMinimap ? '隐藏语义缩略地图' : '显示语义缩略地图'}
                className={`inline-flex items-center gap-1 font-sans transition-colors ${
                  showMinimap
                    ? 'text-[#2B6E5C] dark:text-[#7DA8F0]'
                    : 'hover:text-[#1C1B18] dark:hover:text-white'
                }`}
              >
                <MapIcon className="w-3 h-3" />
                <span>缩略地图</span>
              </button>
              <span aria-hidden="true">·</span>
            </>
          )}
          <button
            type="button"
            onClick={handleExportHtml}
            title="导出带样式的独立 HTML 文档"
            className="inline-flex items-center gap-1 font-sans hover:text-[#1C1B18] dark:hover:text-white transition-colors"
          >
            <Download className="w-3 h-3" />
            <span>导出 HTML</span>
          </button>
        </div>
      </div>
    </div>
  );
};

interface SemanticMinimapProps {
  entries: MinimapEntry[];
  scrollRatio: number;
  onJumpRatio: (ratio: number) => void;
}

const SemanticMinimap: React.FC<SemanticMinimapProps> = ({
  entries,
  scrollRatio,
  onJumpRatio,
}) => {
  const mapRef = useRef<HTMLDivElement | null>(null);

  const handlePointerJump = (clientY: number) => {
    const el = mapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = (clientY - rect.top) / Math.max(1, rect.height);
    onJumpRatio(ratio);
  };

  return (
    <div
      ref={mapRef}
      role="navigation"
      aria-label="文档语义缩略地图"
      data-testid="markdown-minimap"
      onClick={(e) => handlePointerJump(e.clientY)}
      className="hidden sm:flex flex-col w-[78px] shrink-0 border-l border-[#ECEAE3] dark:border-[#212530] bg-[#FAF9F6] dark:bg-[#121419] px-1.5 py-3 overflow-hidden relative cursor-pointer select-none"
      title="点击语义缩略地图快速跳转位置"
    >
      {/* Active Viewport Band */}
      <div
        aria-hidden="true"
        style={{
          top: `${Math.min(78, Math.max(2, scrollRatio * 76))}%`,
        }}
        className="pointer-events-none absolute left-0 right-0 h-[22%] bg-[#2B6E5C]/12 dark:bg-[#6C8CFF]/16 border-y border-[#2B6E5C]/30 dark:border-[#6C8CFF]/35 transition-[top] duration-75"
      />

      <div className="flex flex-col gap-[2px] relative z-10">
        {entries.slice(0, 140).map((entry) => {
          if (entry.kind === 'heading' && entry.label) {
            return (
              <div
                key={entry.lineNumber}
                className="text-[7px] leading-[9px] font-medium truncate text-[#2B6E5C] dark:text-[#7DA8F0] mt-0.5"
              >
                {entry.label}
              </div>
            );
          }
          if (entry.kind === 'blank') {
            return <div key={entry.lineNumber} className="h-[2px]" />;
          }
          const colorClass =
            entry.kind === 'mermaid'
              ? 'bg-[#2B6E5C]/55 dark:bg-[#6EE7B7]/50'
              : entry.kind === 'code'
                ? 'bg-[#3B5BDB]/40 dark:bg-[#7C9BFF]/45'
                : entry.kind === 'math'
                  ? 'bg-amber-600/45 dark:bg-amber-400/45'
                  : 'bg-[#9A968D]/40 dark:bg-[#646C80]/45';
          return (
            <div
              key={entry.lineNumber}
              style={{ width: `${Math.round(entry.density * 100)}%` }}
              className={`h-[2px] rounded-full ${colorClass}`}
            />
          );
        })}
      </div>
    </div>
  );
};

function extractFencedCodeBody(raw: string): string {
  const lines = raw.split('\n');
  const hasClosingFence =
    lines.length > 1 && lines[lines.length - 1].trim().startsWith('```');
  return lines.slice(1, hasClosingFence ? -1 : undefined).join('\n');
}

const RenderedMarkdownBlock: React.FC<{ block: MarkdownBlock }> = ({ block }) => {
  if (block.type === 'heading') {
    const level = Math.min(6, Math.max(1, block.headingLevel ?? 2));
    const text = block.raw.replace(/^#{1,6}\s+/, '');
    const html = renderInlineMarkdownToHtml(text);
    const sizeMap: Record<number, string> = {
      1: 'text-[26px] font-bold tracking-tight leading-tight text-[#141311] dark:text-white mt-2 mb-1',
      2: 'text-[20px] font-semibold tracking-tight leading-snug text-[#181715] dark:text-[#F3F5F9] mt-4 mb-0.5 pb-1.5 border-b border-[#ECEAE3] dark:border-[#242833]',
      3: 'text-[17px] font-semibold leading-snug text-[#1F1E1B] dark:text-[#E8ECF4] mt-3',
      4: 'text-[15.5px] font-semibold text-[#2A2824] dark:text-[#DDE2EC] mt-2',
      5: 'text-[14.5px] font-semibold text-[#3C3934] dark:text-[#CBD2E0]',
      6: 'text-[13.5px] font-semibold text-[#5C5952] dark:text-[#9CA3B4]',
    };
    const HeadingTag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
    return (
      <HeadingTag
        className={sizeMap[level] || sizeMap[2]}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  if (block.type === 'hr') {
    return <hr className="my-3 border-t border-[#E5E3DC] dark:border-[#292D38]" />;
  }

  if (block.type === 'math') {
    const inner = block.raw.replace(/^\$\$\s*/, '').replace(/\s*\$\$$/, '');
    const html = renderLatexToHtml(inner, true);
    return (
      <div
        className="py-2 px-3 rounded bg-[#FAF9F6] dark:bg-[#1A1D24] border border-[#ECEAE3] dark:border-[#242833] overflow-x-auto text-center"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  if (block.type === 'code') {
    const lines = block.raw.split('\n');
    const lang = lines[0].replace(/^```+/, '').trim();
    const body = extractFencedCodeBody(block.raw);

    if (lang.toLowerCase() === 'mermaid') {
      return <MermaidDiagramBlock source={body} />;
    }

    return (
      <div className="rounded-md border border-[#E5E3DC] dark:border-[#262A35] bg-[#FAF9F6] dark:bg-[#191C23] overflow-hidden">
        {lang && (
          <div className="px-3 py-1 text-[11px] font-mono text-[#7A776F] dark:text-[#848B9B] border-b border-[#ECEAE3] dark:border-[#242833]">
            {lang}
          </div>
        )}
        <pre className="p-3.5 overflow-x-auto font-mono text-[13px] leading-6 text-[#23221F] dark:text-[#DDE2EE]">
          <code>{body}</code>
        </pre>
      </div>
    );
  }

  if (block.type === 'blockquote') {
    const stripped = block.raw
      .split('\n')
      .map((l) => l.replace(/^\s*>\s?/, ''))
      .join('\n');
    return (
      <blockquote className="rounded-md border border-[#E5E3DC] dark:border-[#262A35] bg-[#FAF9F6] dark:bg-[#191C23] px-4 py-3 text-[14.5px] leading-7 text-[#524F48] dark:text-[#A9B0C0]">
        <div
          className="space-y-1.5"
          dangerouslySetInnerHTML={{
            __html: stripped
              .split('\n')
              .map((line) => `<p>${renderInlineMarkdownToHtml(line)}</p>`)
              .join(''),
          }}
        />
      </blockquote>
    );
  }

  if (block.type === 'table') {
    const { headers, rows } = parseTableBlock(block.raw);
    return (
      <div className="overflow-x-auto rounded-md border border-[#E5E3DC] dark:border-[#262A35]">
        <table className="w-full text-left border-collapse text-[13.5px]">
          <thead>
            <tr className="bg-[#FAF9F6] dark:bg-[#1B1E26] border-b border-[#E5E3DC] dark:border-[#262A35]">
              {headers.map((h, i) => (
                <th
                  key={i}
                  className="px-3.5 py-2 font-semibold text-[#1C1B18] dark:text-[#ECEEF2]"
                  dangerouslySetInnerHTML={{ __html: renderInlineMarkdownToHtml(h) }}
                />
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFECE5] dark:divide-[#232732]">
            {rows.map((row, rIdx) => (
              <tr key={rIdx} className="hover:bg-[#FAF9F6]/60 dark:hover:bg-[#1B1E26]/40">
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    className="px-3.5 py-2 text-[#3B3934] dark:text-[#C8CFDE] tabular-nums"
                    dangerouslySetInnerHTML={{ __html: renderInlineMarkdownToHtml(cell) }}
                  />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (block.type === 'list') {
    const lines = block.raw.split('\n');
    const isOrdered = /^\s*\d+\.\s+/.test(lines[0]);
    const ListTag = isOrdered ? 'ol' : 'ul';
    return (
      <ListTag
        className={`pl-5 space-y-1.5 text-[15.5px] leading-7 text-[#252420] dark:text-[#DCE0EA] ${
          isOrdered ? 'list-decimal' : 'list-disc'
        }`}
      >
        {lines.map((line, i) => {
          const itemText = line.replace(/^\s*([-*+]|\d+\.)\s+/, '');
          return (
            <li
              key={i}
              dangerouslySetInnerHTML={{ __html: renderInlineMarkdownToHtml(itemText) }}
            />
          );
        })}
      </ListTag>
    );
  }

  return (
    <p
      className="text-[15.5px] leading-[1.75] text-[#252420] dark:text-[#DCE0EA] whitespace-pre-wrap"
      dangerouslySetInnerHTML={{ __html: renderInlineMarkdownToHtml(block.raw) }}
    />
  );
};
