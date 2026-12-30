import React, { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { DocumentOutlineItem, TabViewSnapshot, WorkspaceFile } from '../types';
import { documentEngine, type ParsedDocx } from '../services/documentEngine';
import { formatFileSize } from '../utils/pdfAnnotations';

interface DocxPreviewerProps {
  file: WorkspaceFile;
  tabId: string;
  snapshot: TabViewSnapshot;
  externalScrollRatio?: { ratio: number; seq: number } | null;
  jumpToSectionRequest?: { targetIndex: number; seq: number } | null;
  onUpdateSnapshot: (tabId: string, patch: Partial<TabViewSnapshot>) => void;
  onEmitSyncScroll: (sourceTabId: string, ratio: number) => void;
  onOutlineReady: (fileId: string, outline: DocumentOutlineItem[]) => void;
}

export const DocxPreviewer: React.FC<DocxPreviewerProps> = ({
  file,
  tabId,
  snapshot,
  externalScrollRatio,
  jumpToSectionRequest,
  onUpdateSnapshot,
  onEmitSyncScroll,
  onOutlineReady,
}) => {
  const [doc, setDoc] = useState<ParsedDocx | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(snapshot.zoom || 1);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const suppressSyncRef = useRef(false);
  const lastHandledJumpSeqRef = useRef(0);
  const lastHandledSyncSeqRef = useRef(0);

  useEffect(() => {
    if (!file.rawBytes) return;
    let cancelled = false;
    setError(null);

    documentEngine
      .parseDocx(file.rawBytes, file.name)
      .then((parsed) => {
        if (cancelled) return;
        setDoc(parsed);
        onOutlineReady(file.id, parsed.outline);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'DOCX 解析失败');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [file.id, file.name, file.rawBytes, onOutlineReady]);

  useEffect(() => {
    if (!jumpToSectionRequest || !doc) return;
    if (jumpToSectionRequest.seq === lastHandledJumpSeqRef.current) return;
    lastHandledJumpSeqRef.current = jumpToSectionRequest.seq;

    const targetEl = scrollRef.current?.querySelector(`#docx-h-${jumpToSectionRequest.targetIndex}`);
    targetEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [doc, jumpToSectionRequest?.seq, jumpToSectionRequest?.targetIndex]);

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

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    onUpdateSnapshot(tabId, { scrollTop: el.scrollTop });
    if (!suppressSyncRef.current) {
      onEmitSyncScroll(tabId, el.scrollTop / maxScroll);
    }
  };

  const updateZoom = (next: number) => {
    const clamped = Math.round(Math.max(0.7, Math.min(1.6, next)) * 100) / 100;
    setZoom(clamped);
    onUpdateSnapshot(tabId, { zoom: clamped });
  };

  return (
    <div
      className="flex flex-col h-full w-full min-h-0 bg-[#E6E3DA] dark:bg-[#101216]"
      data-testid="docx-previewer"
    >
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-auto p-6 sm:p-8"
      >
        {error ? (
          <div className="max-w-md mx-auto mt-10 p-5 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-[#181A20] text-sm text-rose-700 dark:text-rose-400">
            无法预览 Word 文档：{error}
          </div>
        ) : !doc ? (
          <div className="flex items-center justify-center h-48 text-xs font-mono text-[#7A776F]">
            正在转换 DOCX 文档...
          </div>
        ) : (
          <div
            style={{
              maxWidth: `${Math.round(740 * zoom)}px`,
              fontSize: `${Math.round(15 * zoom)}px`,
            }}
            className="mx-auto bg-white dark:bg-[#181B22] border border-[#DDD9CE] dark:border-[#2A2E3B] shadow-sm rounded-sm px-10 py-12 text-[#1F1E1A] dark:text-[#E2E6EF] leading-relaxed [&_h1]:text-[1.6em] [&_h1]:font-semibold [&_h1]:mb-4 [&_h2]:text-[1.3em] [&_h2]:font-semibold [&_h2]:mt-6 [&_h2]:mb-3 [&_h3]:text-[1.12em] [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-2 [&_p]:mb-3.5 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-3.5 [&_table]:w-full [&_table]:border-collapse [&_table]:my-4 [&_th]:border [&_th]:border-[#DDD9CE] [&_th]:dark:border-[#2E3342] [&_th]:bg-[#F5F3EC] [&_th]:dark:bg-[#202430] [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_td]:border [&_td]:border-[#DDD9CE] [&_td]:dark:border-[#2E3342] [&_td]:px-3 [&_td]:py-2 [&_img]:max-w-full [&_img]:my-4"
            dangerouslySetInnerHTML={{ __html: doc.sanitizedHtml }}
          />
        )}
      </div>

      {/* Subtle Bottom DOCX Info & Zoom Strip */}
      <div className="h-7 px-3 border-t border-[#DEDAD0] dark:border-[#242731] bg-[#F5F3EC] dark:bg-[#16181D] text-[11px] font-mono tabular-nums text-[#6E6B63] dark:text-[#8E95A5] flex items-center justify-between shrink-0">
        <span>
          DOCX · {formatFileSize(file.rawBytes?.byteLength ?? 0)}
          {doc ? ` · ${doc.wordCount} 字` : ''}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="缩小文档"
            onClick={() => updateZoom(zoom - 0.1)}
            className="p-0.5 rounded hover:bg-[#EAE7DE] dark:hover:bg-[#232631]"
          >
            <Minus className="w-3 h-3" />
          </button>
          <span className="w-10 text-center">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            aria-label="放大文档"
            onClick={() => updateZoom(zoom + 0.1)}
            className="p-0.5 rounded hover:bg-[#EAE7DE] dark:hover:bg-[#232631]"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  );
};
