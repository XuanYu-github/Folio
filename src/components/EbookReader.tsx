import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Minus, Plus } from 'lucide-react';
import type { DocumentOutlineItem, TabViewSnapshot, WorkspaceFile } from '../types';
import { documentEngine, type ParsedEbook } from '../services/documentEngine';

interface EbookReaderProps {
  file: WorkspaceFile;
  tabId: string;
  snapshot: TabViewSnapshot;
  externalScrollRatio?: { ratio: number; seq: number } | null;
  jumpToSectionRequest?: { targetIndex: number; seq: number } | null;
  onUpdateSnapshot: (tabId: string, patch: Partial<TabViewSnapshot>) => void;
  onEmitSyncScroll: (sourceTabId: string, ratio: number) => void;
  onOutlineReady: (fileId: string, outline: DocumentOutlineItem[]) => void;
}

export const EbookReader: React.FC<EbookReaderProps> = ({
  file,
  tabId,
  snapshot,
  externalScrollRatio,
  jumpToSectionRequest,
  onUpdateSnapshot,
  onEmitSyncScroll,
  onOutlineReady,
}) => {
  const [book, setBook] = useState<ParsedEbook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chapterIndex, setChapterIndex] = useState<number>(Math.max(0, (snapshot.page || 1) - 1));
  const [fontSize, setFontSize] = useState<number>(17);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const suppressSyncRef = useRef(false);
  const lastHandledJumpSeqRef = useRef(0);
  const lastHandledSyncSeqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);

    const load = async () => {
      try {
        let parsed: ParsedEbook;
        if (file.kind === 'epub') {
          if (!file.rawBytes) return;
          parsed = await documentEngine.parseEpub(file.rawBytes, file.name);
        } else if (file.kind === 'fb2') {
          parsed = documentEngine.parseFb2(file.textContent ?? '', file.name);
        } else {
          parsed = documentEngine.parseTxt(file.textContent ?? '', file.name);
        }
        if (cancelled) return;
        setBook(parsed);
        onOutlineReady(file.id, parsed.outline);
        const safeIdx = Math.min(Math.max(0, (snapshot.page || 1) - 1), parsed.chapters.length - 1);
        setChapterIndex(safeIdx);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '电子书解析失败');
        }
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [file.id, file.kind, file.name, file.rawBytes, file.textContent, onOutlineReady]);

  // Handle chapter jump from Sidebar Outline
  useEffect(() => {
    if (!jumpToSectionRequest || !book) return;
    if (jumpToSectionRequest.seq === lastHandledJumpSeqRef.current) return;
    lastHandledJumpSeqRef.current = jumpToSectionRequest.seq;

    const nextIdx = Math.max(0, Math.min(book.chapters.length - 1, jumpToSectionRequest.targetIndex - 1));
    setChapterIndex(nextIdx);
    onUpdateSnapshot(tabId, { page: nextIdx + 1, scrollTop: 0 });
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [book, jumpToSectionRequest?.seq, jumpToSectionRequest?.targetIndex, onUpdateSnapshot, tabId]);

  // Sync scroll from sibling pane
  useEffect(() => {
    if (!externalScrollRatio) return;
    if (externalScrollRatio.seq === lastHandledSyncSeqRef.current) return;
    lastHandledSyncSeqRef.current = externalScrollRatio.seq;

    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 0) return;
    suppressSyncRef.current = true;
    el.scrollTop = externalScrollRatio.ratio * maxScroll;
    requestAnimationFrame(() => {
      suppressSyncRef.current = false;
    });
  }, [externalScrollRatio?.ratio, externalScrollRatio?.seq]);

  const goToChapter = (nextIdx: number) => {
    if (!book) return;
    const clamped = Math.max(0, Math.min(book.chapters.length - 1, nextIdx));
    setChapterIndex(clamped);
    onUpdateSnapshot(tabId, { page: clamped + 1, scrollTop: 0 });
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    onUpdateSnapshot(tabId, { scrollTop: el.scrollTop });
    if (!suppressSyncRef.current) {
      onEmitSyncScroll(tabId, el.scrollTop / maxScroll);
    }
  };

  const chapter = book?.chapters[chapterIndex] ?? null;
  const totalChapters = book?.chapters.length ?? 1;
  const progressPct =
    totalChapters <= 1 ? 100 : Math.round(((chapterIndex + 1) / totalChapters) * 100);

  return (
    <div
      className="flex flex-col h-full w-full min-h-0 bg-[#FBF9F4] dark:bg-[#14161B]"
      data-testid="ebook-reader"
    >
      {/* Clean Minimalist E-Book Reading Viewport */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto px-6 sm:px-12 py-10"
      >
        {error ? (
          <div className="max-w-md mx-auto mt-12 p-5 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-[#181A20] text-sm text-rose-700 dark:text-rose-400">
            无法打开电子书：{error}
          </div>
        ) : !book || !chapter ? (
          <div className="flex items-center justify-center h-48 text-xs font-mono text-[#8A867D]">
            正在解析电子书章节...
          </div>
        ) : (
          <article className="max-w-[660px] mx-auto pb-16">
            <div className="mb-8 pb-4 border-b border-[#EAE6DC] dark:border-[#242731]">
              <p className="text-[11px] font-mono uppercase tracking-wider text-[#8A867D] dark:text-[#7E8596]">
                {book.format.toUpperCase()} · {book.author}
              </p>
              <h1 className="text-xl font-semibold text-[#1A1916] dark:text-[#ECEEF2] mt-1">
                {book.title}
              </h1>
            </div>

            <div
              style={{ fontSize: `${fontSize}px`, lineHeight: 1.85 }}
              className="ebook-prose text-[#23211D] dark:text-[#D9DDE6] space-y-4 [&_h1]:text-[1.4em] [&_h1]:font-semibold [&_h1]:mb-4 [&_h2]:text-[1.22em] [&_h2]:font-semibold [&_h2]:mt-6 [&_h2]:mb-3 [&_h3]:text-[1.08em] [&_h3]:font-semibold [&_p]:mb-4 [&_blockquote]:border-l-2 [&_blockquote]:border-[#C9C3B4] [&_blockquote]:dark:border-[#3A3F50] [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-[#5C5952] [&_blockquote]:dark:text-[#9CA3B4] [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:space-y-1.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_img]:max-w-full [&_img]:rounded-md [&_img]:my-4"
              dangerouslySetInnerHTML={{ __html: chapter.sanitizedHtml }}
            />

            {/* End-of-chapter clean navigation */}
            {totalChapters > 1 && (
              <div className="mt-12 pt-6 border-t border-[#EAE6DC] dark:border-[#242731] flex items-center justify-between text-xs">
                <button
                  type="button"
                  disabled={chapterIndex <= 0}
                  onClick={() => goToChapter(chapterIndex - 1)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2DED4] dark:border-[#2C303D] text-[#3B3934] dark:text-[#D5DAE5] hover:bg-[#F2EFE8] dark:hover:bg-[#1E212B] disabled:opacity-35 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>上一章</span>
                </button>
                <span className="font-mono text-[#8A867D] dark:text-[#7E8596] tabular-nums">
                  {chapterIndex + 1} / {totalChapters}
                </span>
                <button
                  type="button"
                  disabled={chapterIndex >= totalChapters - 1}
                  onClick={() => goToChapter(chapterIndex + 1)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2DED4] dark:border-[#2C303D] text-[#3B3934] dark:text-[#D5DAE5] hover:bg-[#F2EFE8] dark:hover:bg-[#1E212B] disabled:opacity-35 transition-colors"
                >
                  <span>下一章</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </article>
        )}
      </div>

      {/* Minimalist Bottom Chapter & Typography Strip */}
      <div className="h-8 px-3 border-t border-[#E5E2D9] dark:border-[#242731] bg-[#F5F3EC] dark:bg-[#16181D] flex items-center justify-between gap-3 text-xs shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {book && book.chapters.length > 1 ? (
            <select
              aria-label="切换电子书章节"
              value={chapterIndex}
              onChange={(e) => goToChapter(Number(e.target.value))}
              className="max-w-[220px] truncate bg-transparent text-xs text-[#3B3934] dark:text-[#D5DAE5] focus:outline-none cursor-pointer"
            >
              {book.chapters.map((ch, idx) => (
                <option key={ch.id} value={idx} className="bg-white dark:bg-[#181A20]">
                  {idx + 1}. {ch.title}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-[11px] font-mono text-[#7A776F] dark:text-[#8E95A5]">
              {book?.format.toUpperCase() ?? 'EBOOK'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="减小字号"
              onClick={() => setFontSize((s) => Math.max(13, s - 1))}
              className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DE] dark:hover:bg-[#232631]"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="text-[11px] font-mono tabular-nums text-[#5C5952] dark:text-[#9CA3B4] w-9 text-center">
              {fontSize}px
            </span>
            <button
              type="button"
              aria-label="增大字号"
              onClick={() => setFontSize((s) => Math.min(24, s + 1))}
              className="p-1 rounded text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#EAE7DE] dark:hover:bg-[#232631]"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>

          <span className="text-[11px] font-mono tabular-nums text-[#7A776F] dark:text-[#8E95A5]">
            {progressPct}%
          </span>
        </div>
      </div>
    </div>
  );
};
