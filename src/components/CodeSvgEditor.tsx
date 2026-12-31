import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  ChevronDown,
  ChevronUp,
  Code2,
  Columns2,
  Eye,
  GitCompareArrows,
  Grid2x2,
  Minus,
  Plus,
  Replace,
  Save,
  Search,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import type { WorkspaceFile } from '../types';
import {
  detectCodeLanguageLabel,
  findTextMatches,
  formatDocumentText,
  replaceTextMatches,
  tokenizeCodeLine,
  type SyntaxToken,
} from '../utils/wincUtils';
import { getCursorLineCol, type CursorLineCol } from '../utils/ferriteUtils';
import { SideBySideDiffView } from './SideBySideDiffView';

interface CodeSvgEditorProps {
  file: WorkspaceFile;
  isActivePane: boolean;
  jumpToLineRequest?: { line: number; seq: number } | null;
  onChangeTextContent: (fileId: string, text: string) => void;
  onSaveFile: (fileId: string) => void;
  onNotify?: (message: string) => void;
}

type CodeViewMode = 'preview' | 'split' | 'code' | 'highlight' | 'diff';

function tokenClassName(type: SyntaxToken['type']): string {
  switch (type) {
    case 'keyword':
      return 'text-[#7C3AED] dark:text-[#C084FC] font-medium';
    case 'string':
      return 'text-[#2B6E5C] dark:text-[#6EE7B7]';
    case 'comment':
      return 'text-[#9A968D] dark:text-[#687082] italic';
    case 'number':
      return 'text-[#C2410C] dark:text-[#FDBA74]';
    case 'tag':
      return 'text-[#3B5BDB] dark:text-[#7C9BFF] font-medium';
    default:
      return 'text-[#1C1B18] dark:text-[#E5E8F0]';
  }
}

export const CodeSvgEditor: React.FC<CodeSvgEditorProps> = ({
  file,
  isActivePane,
  jumpToLineRequest,
  onChangeTextContent,
  onSaveFile,
  onNotify,
}) => {
  const isSvg = file.kind === 'svg';
  const content = file.textContent ?? '';
  const langLabel = useMemo(() => detectCodeLanguageLabel(file.name), [file.name]);

  const [viewMode, setViewMode] = useState<CodeViewMode>(isSvg ? 'split' : 'code');
  const [svgZoom, setSvgZoom] = useState<number>(1);
  const [checkerboard, setCheckerboard] = useState<boolean>(true);
  const [cursor, setCursor] = useState<CursorLineCol>({ line: 1, col: 1 });

  // Inline Find & Replace
  const [findBarOpen, setFindBarOpen] = useState(false);
  const [showReplaceRow, setShowReplaceRow] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceValue, setReplaceValue] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findUseRegex, setFindUseRegex] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const lastHandledLineSeqRef = useRef<number>(0);

  const lines = useMemo(() => content.split('\n'), [content]);

  const sanitizedSvgHtml = useMemo(() => {
    if (!isSvg) return '';
    return DOMPurify.sanitize(content, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'foreignObject'],
      FORBID_ATTR: ['onload', 'onerror', 'onclick', 'onmouseover', 'onfocus'],
    });
  }, [content, isSvg]);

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
    if (findResult.matches.length === 0 || activeMatchIdx >= findResult.matches.length) {
      setActiveMatchIdx(0);
    }
  }, [activeMatchIdx, findResult.matches.length]);

  // Jump to line from Workspace-Wide Search
  useEffect(() => {
    if (!jumpToLineRequest) return;
    if (jumpToLineRequest.seq === lastHandledLineSeqRef.current) return;
    lastHandledLineSeqRef.current = jumpToLineRequest.seq;

    const targetLine = Math.max(1, jumpToLineRequest.line);
    if (viewMode === 'preview' || viewMode === 'diff') {
      setViewMode(isSvg ? 'split' : 'code');
    }
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (ta) {
        const ratio = (targetLine - 1) / Math.max(1, lines.length);
        const maxScroll = Math.max(0, ta.scrollHeight - ta.clientHeight);
        ta.scrollTop = ratio * maxScroll;
        if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
        setCursor({ line: targetLine, col: 1 });
      }
    });
  }, [isSvg, jumpToLineRequest?.line, jumpToLineRequest?.seq, lines.length, viewMode]);

  const focusMatchAtIndex = useCallback(
    (idx: number) => {
      const match = findResult.matches[idx];
      if (!match) return;
      setActiveMatchIdx(idx);
      const ta = textareaRef.current;
      if (ta) {
        ta.focus();
        ta.setSelectionRange(match.start, match.end);
        const ratio = (match.lineNumber - 1) / Math.max(1, lines.length);
        const maxScroll = Math.max(0, ta.scrollHeight - ta.clientHeight);
        ta.scrollTop = Math.max(0, ratio * maxScroll - 80);
        if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
        setCursor(getCursorLineCol(content, match.start));
      }
    },
    [content, findResult.matches, lines.length]
  );

  const handleStepMatch = useCallback(
    (delta: number) => {
      const total = findResult.matches.length;
      if (total === 0) return;
      focusMatchAtIndex((activeMatchIdx + delta + total) % total);
    },
    [activeMatchIdx, findResult.matches.length, focusMatchAtIndex]
  );

  const handleReplaceCurrent = () => {
    if (!findQuery || findResult.matches.length === 0) return;
    const res = replaceTextMatches(
      content,
      findQuery,
      replaceValue,
      { caseSensitive: findCaseSensitive, useRegex: findUseRegex },
      activeMatchIdx
    );
    if (res.replacedCount > 0) {
      onChangeTextContent(file.id, res.nextText);
      onNotify?.('已替换当前匹配项');
    }
  };

  const handleReplaceAll = () => {
    if (!findQuery || findResult.matches.length === 0) return;
    const res = replaceTextMatches(content, findQuery, replaceValue, {
      caseSensitive: findCaseSensitive,
      useRegex: findUseRegex,
    });
    if (res.replacedCount > 0) {
      onChangeTextContent(file.id, res.nextText);
      onNotify?.(`已全部替换 ${res.replacedCount} 处匹配项`);
    }
  };

  const handleFormat = () => {
    const formatted = formatDocumentText(content, file.name);
    if (formatted !== content) {
      onChangeTextContent(file.id, formatted);
      onNotify?.(`已格式化 ${langLabel} 文件`);
    } else {
      onNotify?.('代码格式已规范，无需调整');
    }
  };

  useEffect(() => {
    if (!isActivePane) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindBarOpen(true);
        requestAnimationFrame(() => findInputRef.current?.focus());
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setFindBarOpen(true);
        setShowReplaceRow(true);
        requestAnimationFrame(() => findInputRef.current?.focus());
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        onSaveFile(file.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [file.id, isActivePane, onSaveFile]);

  const renderEditableSource = () => (
    <div className="flex-1 min-w-0 min-h-0 flex bg-white dark:bg-[#14161B]">
      <div
        ref={gutterRef}
        aria-hidden="true"
        className="w-11 shrink-0 overflow-hidden select-none py-4 pr-2.5 text-right font-mono text-[12px] leading-6 text-[#9A968D] dark:text-[#5B6274] bg-[#FAF9F6] dark:bg-[#121419] border-r border-[#ECEAE3] dark:border-[#212530]"
      >
        {lines.map((_, idx) => {
          const lineNum = idx + 1;
          return (
            <div
              key={lineNum}
              className={`h-6 leading-6 ${
                lineNum === cursor.line ? 'text-[#2B6E5C] dark:text-[#7DA8F0] font-semibold' : ''
              }`}
            >
              {lineNum}
            </div>
          );
        })}
      </div>
      <textarea
        ref={textareaRef}
        aria-label={`${file.name} 源码编辑器`}
        value={content}
        onChange={(e) => {
          onChangeTextContent(file.id, e.target.value);
          setCursor(getCursorLineCol(e.target.value, e.target.selectionStart ?? 0));
        }}
        onClick={(e) =>
          setCursor(getCursorLineCol(e.currentTarget.value, e.currentTarget.selectionStart ?? 0))
        }
        onKeyUp={(e) =>
          setCursor(getCursorLineCol(e.currentTarget.value, e.currentTarget.selectionStart ?? 0))
        }
        onScroll={(e) => {
          if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
        }}
        spellCheck={false}
        className="flex-1 min-w-0 h-full resize-none px-4 py-4 bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-[#E5E8F0] font-mono text-[12.5px] leading-6 focus:outline-none whitespace-pre overflow-auto"
      />
    </div>
  );

  const renderHighlightedCode = () => (
    <div
      className="flex-1 min-h-0 overflow-auto bg-white dark:bg-[#14161B] font-mono text-[12.5px] leading-6"
      data-testid="winc-code-highlighted"
    >
      <div className="min-w-max py-4">
        {lines.map((line, idx) => {
          const tokens = tokenizeCodeLine(line, file.name);
          return (
            <div
              key={idx}
              className="flex hover:bg-[#FAF9F6] dark:hover:bg-[#1A1D25] px-0"
            >
              <span className="w-11 shrink-0 select-none text-right pr-2.5 text-[#9A968D] dark:text-[#5B6274] border-r border-[#ECEAE3] dark:border-[#212530]">
                {idx + 1}
              </span>
              <span className="px-4 whitespace-pre">
                {tokens.length === 0 ? (
                  ' '
                ) : (
                  tokens.map((tk, tIdx) => (
                    <span key={tIdx} className={tokenClassName(tk.type)}>
                      {tk.text}
                    </span>
                  ))
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );

  const renderSvgPreviewCanvas = () => (
    <div
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#F5F4EF] dark:bg-[#111318]"
      data-testid="winc-svg-preview"
    >
      <div className="h-8 px-3 border-b border-[#E5E3DC] dark:border-[#232631] flex items-center justify-between gap-2 text-[11px] text-[#6E6B63] dark:text-[#8E95A5] shrink-0">
        <span className="truncate whitespace-nowrap">SVG 实时预览</span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-pressed={checkerboard}
            onClick={() => setCheckerboard((v) => !v)}
            title="切换透明棋盘格背景"
            className={`p-1 rounded transition-colors ${
              checkerboard
                ? 'bg-[#E7E4DC] dark:bg-[#232631] text-[#1C1B18] dark:text-white'
                : 'hover:bg-[#EAE7DF] dark:hover:bg-[#232631]'
            }`}
          >
            <Grid2x2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setSvgZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
            aria-label="缩小 SVG"
            className="p-1 rounded hover:bg-[#EAE7DF] dark:hover:bg-[#232631]"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setSvgZoom(1)}
            className="px-1.5 font-mono tabular-nums hover:text-[#1C1B18] dark:hover:text-white"
          >
            {Math.round(svgZoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setSvgZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
            aria-label="放大 SVG"
            className="p-1 rounded hover:bg-[#EAE7DF] dark:hover:bg-[#232631]"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div
        className={`flex-1 min-h-0 overflow-auto flex items-center justify-center p-4 ${
          checkerboard
            ? 'bg-[radial-gradient(#D8D4C9_1px,transparent_1px)] dark:bg-[radial-gradient(#262A36_1px,transparent_1px)] [background-size:14px_14px]'
            : ''
        }`}
      >
        <div
          style={{ transform: `scale(${svgZoom})`, transformOrigin: 'center center' }}
          className="transition-transform w-full max-w-[680px] rounded-lg bg-white/95 dark:bg-[#181B22]/95 p-3 shadow-sm border border-[#E5E3DC] dark:border-[#262A35] [&_svg]:w-full [&_svg]:h-auto [&_svg]:block"
          dangerouslySetInnerHTML={{ __html: sanitizedSvgHtml }}
        />
      </div>
    </div>
  );

  return (
    <div
      className="flex flex-col h-full min-h-0 bg-white dark:bg-[#15171C]"
      data-testid="winc-code-svg-editor"
    >
      {/* Compact Header Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 h-9 border-b border-[#E7E5DE] dark:border-[#242731] bg-[#FAF9F6] dark:bg-[#181A20] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#EAE7DF] dark:bg-[#232631] text-[#4E4B44] dark:text-[#C8CFDE] shrink-0">
            {langLabel}
          </span>
          <span className="text-xs text-[#6E6B63] dark:text-[#8E95A5] truncate">{file.name}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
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
            title="查找与替换 (Ctrl+F / Ctrl+H)"
            aria-label="查找与替换"
            className={`inline-flex items-center justify-center w-7 h-7 rounded transition-colors ${
              findBarOpen
                ? 'bg-[#EAE7DF] dark:bg-[#252935] text-[#1C1B18] dark:text-white'
                : 'text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631]'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleFormat}
            title="一键格式化代码"
            aria-label="格式化代码"
            className="inline-flex items-center justify-center w-7 h-7 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] transition-colors"
          >
            <Wand2 className="w-3.5 h-3.5" />
          </button>

          <div
            role="group"
            aria-label="代码视图切换"
            className="inline-flex items-center p-0.5 rounded-md bg-[#EAE7DF] dark:bg-[#20232D]"
          >
            {isSvg && (
              <>
                <button
                  type="button"
                  aria-pressed={viewMode === 'preview'}
                  onClick={() => setViewMode('preview')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                    viewMode === 'preview'
                      ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-2xs'
                      : 'text-[#66635B] dark:text-[#8E95A5]'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>预览</span>
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === 'split'}
                  onClick={() => setViewMode('split')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                    viewMode === 'split'
                      ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-2xs'
                      : 'text-[#66635B] dark:text-[#8E95A5]'
                  }`}
                >
                  <Columns2 className="w-3 h-3" />
                  <span>分屏</span>
                </button>
              </>
            )}

            <button
              type="button"
              aria-pressed={viewMode === 'code'}
              onClick={() => setViewMode('code')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'code'
                  ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-2xs'
                  : 'text-[#66635B] dark:text-[#8E95A5]'
              }`}
            >
              <Code2 className="w-3 h-3" />
              <span>编辑</span>
            </button>

            <button
              type="button"
              aria-pressed={viewMode === 'highlight'}
              onClick={() => setViewMode('highlight')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'highlight'
                  ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-2xs'
                  : 'text-[#66635B] dark:text-[#8E95A5]'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              <span>高亮</span>
            </button>

            <button
              type="button"
              aria-pressed={viewMode === 'diff'}
              onClick={() => setViewMode('diff')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'diff'
                  ? 'bg-white dark:bg-[#14161B] text-[#1C1B18] dark:text-white shadow-2xs'
                  : 'text-[#66635B] dark:text-[#8E95A5]'
              }`}
            >
              <GitCompareArrows className="w-3 h-3" />
              <span>对比</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onSaveFile(file.id)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              file.isDirty
                ? 'bg-[#1C1B18] text-white dark:bg-[#ECEEF2] dark:text-[#121316]'
                : 'text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631]'
            }`}
          >
            <Save className="w-3.5 h-3.5" />
            <span>{file.isDirty ? '保存修改' : '保存'}</span>
          </button>
        </div>
      </div>

      {/* Inline Find & Replace Bar */}
      {findBarOpen && (
        <div className="px-3 py-1.5 border-b border-[#E5E3DC] dark:border-[#242731] bg-[#F7F6F1] dark:bg-[#171920] space-y-1.5 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowReplaceRow((v) => !v)}
              aria-label="切换替换栏"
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
              placeholder="查找代码..."
              className="flex-1 min-w-[140px] max-w-[260px] h-7 px-2 text-xs rounded border border-[#DCD9D0] dark:border-[#2D313F] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#3B5BDB]"
            />
            <button
              type="button"
              aria-pressed={findCaseSensitive}
              onClick={() => setFindCaseSensitive((v) => !v)}
              className={`px-1.5 h-7 rounded text-[11px] font-mono border ${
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
              className={`px-1.5 h-7 rounded text-[11px] font-mono border ${
                findUseRegex
                  ? 'border-[#3B5BDB] bg-[#3B5BDB]/12 text-[#3B5BDB] dark:text-[#8DA8FF]'
                  : 'border-[#DCD9D0] dark:border-[#2D313F] text-[#6E6B63] dark:text-[#8E95A5]'
              }`}
            >
              .*
            </button>
            <span className="text-[11px] font-mono tabular-nums text-[#7A776F] dark:text-[#8E95A5] min-w-[44px] text-center">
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
              className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#232631] disabled:opacity-35"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={findResult.matches.length === 0}
              onClick={() => handleStepMatch(1)}
              className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DF] dark:hover:bg-[#232631] disabled:opacity-35"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setFindBarOpen(false)}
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
                placeholder="替换为..."
                className="flex-1 min-w-[140px] max-w-[260px] h-7 px-2 text-xs rounded border border-[#DCD9D0] dark:border-[#2D313F] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#3B5BDB]"
              />
              <button
                type="button"
                disabled={findResult.matches.length === 0}
                onClick={handleReplaceCurrent}
                className="px-2 h-7 text-[11px] font-medium rounded border border-[#DCD9D0] dark:border-[#2D313F] bg-white dark:bg-[#1E212B] text-[#3B3934] dark:text-[#D5DAE5] disabled:opacity-40"
              >
                替换
              </button>
              <button
                type="button"
                disabled={findResult.matches.length === 0}
                onClick={handleReplaceAll}
                className="px-2 h-7 text-[11px] font-medium rounded bg-[#1C1B18] text-white dark:bg-[#ECEEF2] dark:text-[#121316] disabled:opacity-40"
              >
                全部替换
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Body */}
      {viewMode === 'diff' ? (
        <SideBySideDiffView
          leftLabel="基准版本"
          rightLabel="当前编辑"
          originalText={file.originalContent ?? content}
          modifiedText={content}
          onRevertToOriginal={() => {
            onChangeTextContent(file.id, file.originalContent ?? content);
            onNotify?.('已还原基准代码');
          }}
        />
      ) : isSvg && viewMode === 'preview' ? (
        renderSvgPreviewCanvas()
      ) : isSvg && viewMode === 'split' ? (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#E5E3DC] dark:divide-[#242731] overflow-hidden">
          <div className="min-w-0 min-h-0 flex overflow-hidden">{renderEditableSource()}</div>
          <div className="min-w-0 min-h-0 flex overflow-hidden">{renderSvgPreviewCanvas()}</div>
        </div>
      ) : viewMode === 'highlight' ? (
        renderHighlightedCode()
      ) : (
        renderEditableSource()
      )}

      {/* Bottom Quiet Status Strip */}
      <div className="h-7 px-3 border-t border-[#E7E5DE] dark:border-[#242731] bg-[#FAF9F6] dark:bg-[#171920] text-[11px] font-mono tabular-nums text-[#7A776F] dark:text-[#868D9E] flex items-center justify-between shrink-0">
        <span>
          {langLabel} · {lines.length} 行 · {content.length} 字符
        </span>
        <span>
          Ln {cursor.line}, Col {cursor.col}
        </span>
      </div>
    </div>
  );
};
