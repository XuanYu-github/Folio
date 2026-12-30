import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Code2,
  Eye,
  Save,
  Bold,
  Heading2,
  Sigma,
  Table,
  FileCode,
} from 'lucide-react';
import type { TabViewSnapshot, WorkspaceFile } from '../types';
import {
  parseMarkdownBlocks,
  parseTableBlock,
  reconstructMarkdownFromBlocks,
  renderInlineMarkdownToHtml,
  renderLatexToHtml,
  type MarkdownBlock,
} from '../utils/markdownUtils';

interface MarkdownEditorProps {
  file: WorkspaceFile;
  tabId: string;
  isActivePane: boolean;
  snapshot: TabViewSnapshot;
  externalScrollRatio?: { ratio: number; seq: number } | null;
  scrollToHeadingRequest?: { headingId: string; seq: number } | null;
  onChangeContent: (fileId: string, content: string) => void;
  onSaveFile: (fileId: string) => void;
  onUpdateSnapshot: (tabId: string, patch: Partial<TabViewSnapshot>) => void;
  onEmitSyncScroll: (sourceTabId: string, ratio: number) => void;
}

export const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  file,
  tabId,
  isActivePane,
  snapshot,
  externalScrollRatio,
  scrollToHeadingRequest,
  onChangeContent,
  onSaveFile,
  onUpdateSnapshot,
  onEmitSyncScroll,
}) => {
  const content = file.markdownContent ?? '';
  const isSourceMode = Boolean(snapshot.isSourceMode);
  const [editingBlockIndex, setEditingBlockIndex] = useState<number | null>(null);
  const [draftBlockRaw, setDraftBlockRaw] = useState<string>('');
  const [isAppendingNew, setIsAppendingNew] = useState(false);
  const [appendDraft, setAppendDraft] = useState('');

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const sourceTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const activeBlockTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const suppressSyncRef = useRef(false);
  const restoredRef = useRef(false);
  const lastHandledSyncSeqRef = useRef<number>(0);
  const lastHandledHeadingSeqRef = useRef<number>(0);

  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);

  // Restore scroll snapshot once upon mount / wake from hibernation
  useEffect(() => {
    restoredRef.current = false;
  }, [tabId, file.id]);

  useEffect(() => {
    const el = isSourceMode ? sourceTextareaRef.current : scrollContainerRef.current;
    if (!el || restoredRef.current) return;
    restoredRef.current = true;
    if (snapshot.scrollTop > 0) {
      requestAnimationFrame(() => {
        el.scrollTop = snapshot.scrollTop;
      });
    }
  }, [isSourceMode, snapshot.scrollTop, tabId]);

  // Sync scroll from sibling pane (once per seq)
  useEffect(() => {
    if (!externalScrollRatio) return;
    if (externalScrollRatio.seq === lastHandledSyncSeqRef.current) return;
    lastHandledSyncSeqRef.current = externalScrollRatio.seq;

    const el = isSourceMode ? sourceTextareaRef.current : scrollContainerRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 0) return;
    suppressSyncRef.current = true;
    el.scrollTop = externalScrollRatio.ratio * maxScroll;
    requestAnimationFrame(() => {
      suppressSyncRef.current = false;
    });
  }, [externalScrollRatio?.ratio, externalScrollRatio?.seq, isSourceMode]);

  // Scroll to heading from sidebar TOC (once per seq)
  useEffect(() => {
    if (!scrollToHeadingRequest) return;
    if (scrollToHeadingRequest.seq === lastHandledHeadingSeqRef.current) return;
    lastHandledHeadingSeqRef.current = scrollToHeadingRequest.seq;

    const container = scrollContainerRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(
      `[data-heading-id="${CSS.escape(scrollToHeadingRequest.headingId)}"]`
    );
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [scrollToHeadingRequest?.headingId, scrollToHeadingRequest?.seq]);

  // Auto-size inline block textarea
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

  const toggleSourceMode = useCallback(() => {
    if (editingBlockIndex !== null) {
      commitBlockEdit(editingBlockIndex, draftBlockRaw);
      setEditingBlockIndex(null);
    }
    if (isAppendingNew && appendDraft.trim()) {
      commitAppendBlock();
    }
    onUpdateSnapshot(tabId, { isSourceMode: !isSourceMode });
  }, [
    appendDraft,
    commitAppendBlock,
    commitBlockEdit,
    draftBlockRaw,
    editingBlockIndex,
    isAppendingNew,
    isSourceMode,
    onUpdateSnapshot,
    tabId,
  ]);

  // Global keyboard shortcuts when this pane is focused: Ctrl+/ for source toggle, Ctrl+S for save
  useEffect(() => {
    if (!isActivePane) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        toggleSourceMode();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (editingBlockIndex !== null) {
          commitBlockEdit(editingBlockIndex, draftBlockRaw);
        }
        onSaveFile(file.id);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    commitBlockEdit,
    draftBlockRaw,
    editingBlockIndex,
    file.id,
    isActivePane,
    onSaveFile,
    toggleSourceMode,
  ]);

  const handleScroll = (e: React.UIEvent<HTMLElement>) => {
    const el = e.currentTarget;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    const ratio = Math.min(1, Math.max(0, el.scrollTop / maxScroll));
    onUpdateSnapshot(tabId, { scrollTop: el.scrollTop, scrollRatio: ratio });
    if (!suppressSyncRef.current) {
      onEmitSyncScroll(tabId, ratio);
    }
  };

  const insertSnippet = (snippet: string) => {
    if (isSourceMode) {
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
      });
      return;
    }

    // In Live Preview mode, append or insert into active block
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

  const wordCount = useMemo(() => {
    const trimmed = content.trim();
    if (!trimmed) return 0;
    const cjk = (trimmed.match(/[\u4e00-\u9fa5]/g) || []).length;
    const latin = (trimmed.replace(/[\u4e00-\u9fa5]/g, ' ').match(/\b\w+\b/g) || []).length;
    return cjk + latin;
  }, [content]);

  return (
    <div className="flex flex-col h-full min-h-0 bg-white dark:bg-[#15171C]">
      {/* Compact Markdown Sub-Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 h-9 border-b border-[#E7E5DE] dark:border-[#242731] bg-[#FAF9F6] dark:bg-[#181A20] shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => insertSnippet('## 新小节标题')}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            title="插入二级标题"
            aria-label="插入标题"
          >
            <Heading2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet('**重点强调**')}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            title="插入粗体"
            aria-label="插入粗体"
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet('$$\nE = mc^2\n$$')}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            title="插入 LaTeX 公式块"
            aria-label="插入公式"
          >
            <Sigma className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet('| 列 1 | 列 2 |\n| --- | --- |\n| 内容 A | 内容 B |')}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            title="插入表格"
            aria-label="插入表格"
          >
            <Table className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet('```ts\n// code\n```')}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631] hover:text-[#1C1B18] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            title="插入代码块"
            aria-label="插入代码块"
          >
            <FileCode className="w-3.5 h-3.5" />
          </button>
          <span className="mx-1.5 h-3.5 w-px bg-[#E3E0D8] dark:bg-[#2A2D38]" aria-hidden="true" />
          <span className="text-[11px] text-[#7A776F] dark:text-[#848B9B] font-mono tabular-nums whitespace-nowrap">
            {wordCount} 字 · {blocks.length} 块
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={toggleSourceMode}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              isSourceMode
                ? 'bg-[#3B5BDB]/12 text-[#3B5BDB] dark:bg-[#6C8CFF]/18 dark:text-[#8DA8FF]'
                : 'text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#ECEAE3] dark:hover:bg-[#232631]'
            }`}
            title="切换源码 / 实时渲染模式 (Ctrl+/)"
          >
            {isSourceMode ? <Eye className="w-3.5 h-3.5" /> : <Code2 className="w-3.5 h-3.5" />}
            <span>{isSourceMode ? '实时预览' : '源码模式'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (editingBlockIndex !== null) {
                commitBlockEdit(editingBlockIndex, draftBlockRaw);
              }
              onSaveFile(file.id);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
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

      {/* Editor Body */}
      {isSourceMode ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <textarea
            ref={sourceTextareaRef}
            aria-label="Markdown 源码编辑器"
            value={content}
            onChange={(e) => onChangeContent(file.id, e.target.value)}
            onScroll={handleScroll}
            spellCheck={false}
            className="flex-1 w-full h-full resize-none px-8 py-6 bg-white dark:bg-[#15171C] text-[#1C1B18] dark:text-[#E5E8F0] font-mono text-[13.5px] leading-7 focus:outline-none"
            placeholder="在此输入原始 Markdown..."
          />
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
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

                // Live KaTeX preview under math block while editing
                const mathPreviewHtml =
                  block.type === 'math'
                    ? renderLatexToHtml(
                        draftBlockRaw.replace(/^\$\$\s*/, '').replace(/\s*\$\$$/, ''),
                        true
                      )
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
                  placeholder="输入 # 标题、**粗体**、列表或 $公式$..."
                  className="w-full resize-none bg-transparent text-[15.5px] leading-7 text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setIsAppendingNew(true)}
                className="w-full text-left px-2 -mx-2 py-3 text-sm text-[#9A968D] dark:text-[#687082] hover:text-[#5C5952] dark:hover:text-[#9CA3B4] transition-colors"
              >
                点击此处继续书写（支持 # 标题、**粗体**、表格与 $LaTeX$ 实时渲染）...
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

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
    const body = lines.slice(1, lines[lines.length - 1].trim().startsWith('```') ? -1 : undefined).join('\n');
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

  // Paragraph
  return (
    <p
      className="text-[15.5px] leading-[1.75] text-[#252420] dark:text-[#DCE0EA] whitespace-pre-wrap"
      dangerouslySetInnerHTML={{ __html: renderInlineMarkdownToHtml(block.raw) }}
    />
  );
};
