import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, StickyNote } from 'lucide-react';
import type { DocumentOutlineItem, TabViewSnapshot, WorkspaceFile } from '../types';
import { documentEngine, type ParsedPptx } from '../services/documentEngine';
import { formatFileSize } from '../utils/pdfAnnotations';

interface PptxPreviewerProps {
  file: WorkspaceFile;
  tabId: string;
  snapshot: TabViewSnapshot;
  jumpToSectionRequest?: { targetIndex: number; seq: number } | null;
  onUpdateSnapshot: (tabId: string, patch: Partial<TabViewSnapshot>) => void;
  onOutlineReady: (fileId: string, outline: DocumentOutlineItem[]) => void;
}

export const PptxPreviewer: React.FC<PptxPreviewerProps> = ({
  file,
  tabId,
  snapshot,
  jumpToSectionRequest,
  onUpdateSnapshot,
  onOutlineReady,
}) => {
  const [deck, setDeck] = useState<ParsedPptx | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [slideIdx, setSlideIdx] = useState<number>(Math.max(0, (snapshot.page || 1) - 1));
  const [showNotes, setShowNotes] = useState<boolean>(true);
  const lastHandledJumpSeqRef = useRef(0);

  useEffect(() => {
    if (!file.rawBytes) return;
    let cancelled = false;
    setError(null);

    documentEngine
      .parsePptx(file.rawBytes, file.name)
      .then((parsed) => {
        if (cancelled) return;
        setDeck(parsed);
        onOutlineReady(file.id, parsed.outline);
        setSlideIdx((prev) => Math.min(prev, Math.max(0, parsed.slides.length - 1)));
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'PPTX 解析失败');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [file.id, file.name, file.rawBytes, onOutlineReady]);

  useEffect(() => {
    if (!jumpToSectionRequest || !deck) return;
    if (jumpToSectionRequest.seq === lastHandledJumpSeqRef.current) return;
    lastHandledJumpSeqRef.current = jumpToSectionRequest.seq;

    const clamped = Math.max(0, Math.min(deck.slides.length - 1, jumpToSectionRequest.targetIndex - 1));
    setSlideIdx(clamped);
    onUpdateSnapshot(tabId, { page: clamped + 1 });
  }, [deck, jumpToSectionRequest?.seq, jumpToSectionRequest?.targetIndex, onUpdateSnapshot, tabId]);

  const goToSlide = (next: number) => {
    if (!deck) return;
    const clamped = Math.max(0, Math.min(deck.slides.length - 1, next));
    setSlideIdx(clamped);
    onUpdateSnapshot(tabId, { page: clamped + 1 });
  };

  const currentSlide = deck?.slides[slideIdx] ?? null;
  const totalSlides = deck?.slides.length ?? 0;

  return (
    <div
      className="flex flex-col h-full w-full min-h-0 bg-[#E6E3DA] dark:bg-[#101216]"
      data-testid="pptx-previewer"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'PageDown') goToSlide(slideIdx + 1);
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') goToSlide(slideIdx - 1);
      }}
    >
      {/* Main 16:9 Slide Stage */}
      <div className="flex-1 min-h-0 overflow-auto p-6 flex flex-col items-center justify-center gap-4">
        {error ? (
          <div className="max-w-md mx-auto p-5 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-[#181A20] text-sm text-rose-700 dark:text-rose-400">
            无法预览 PPTX 演示文稿：{error}
          </div>
        ) : !deck || !currentSlide ? (
          <div className="text-xs font-mono text-[#7A776F]">正在解析 PPTX 幻灯片...</div>
        ) : (
          <>
            {/* 16:9 Slide Card — 100% pure React text nodes, zero raw HTML injection */}
            <div className="w-full max-w-[780px] min-h-fit aspect-[16/9] bg-white dark:bg-[#181B22] border border-[#DCD8CD] dark:border-[#2C3140] shadow-[0_6px_26px_rgba(28,27,24,0.09)] rounded-md p-6 sm:p-7 flex flex-col relative">
              <div className="flex items-start justify-between gap-4 pb-3 mb-4 border-b border-[#ECE8DF] dark:border-[#262B38]">
                <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-[#1A1916] dark:text-[#ECEEF2] leading-snug">
                  {currentSlide.title}
                </h2>
                <span className="text-xs font-mono tabular-nums text-[#8A867D] dark:text-[#7E8596] shrink-0">
                  {String(currentSlide.slideNumber).padStart(2, '0')} /{' '}
                  {String(totalSlides).padStart(2, '0')}
                </span>
              </div>

              <div className="flex-1 space-y-4">
                {currentSlide.blocks.length > 0 && (
                  <ul className="space-y-2.5 text-sm sm:text-[15px] text-[#2D2B26] dark:text-[#D5DAE5] leading-relaxed">
                    {currentSlide.blocks.map((blk, i) => (
                      <li
                        key={i}
                        style={{ paddingLeft: `${blk.level * 18}px` }}
                        className="flex items-start gap-2.5"
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[#2B6E5C] dark:bg-[#6EE7B7] mt-2 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{blk.text}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {currentSlide.tables.map((tbl, tIdx) => (
                  <div
                    key={tIdx}
                    className="overflow-x-auto rounded border border-[#E2DED4] dark:border-[#2C3140]"
                  >
                    <table className="w-full text-xs border-collapse">
                      <tbody>
                        {tbl.rows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className={
                              rIdx === 0
                                ? 'bg-[#F5F3EC] dark:bg-[#202430] font-semibold text-[#1C1B18] dark:text-white'
                                : 'border-t border-[#ECE9E0] dark:border-[#262B38] text-[#3B3934] dark:text-[#CFD5E2]'
                            }
                          >
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} className="px-3 py-2 text-left">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}

                {currentSlide.images.length > 0 && (
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    {currentSlide.images.map((src, imgIdx) => (
                      <img
                        key={imgIdx}
                        src={src}
                        alt={`幻灯片 ${currentSlide.slideNumber} 配图 ${imgIdx + 1}`}
                        className="max-h-44 object-contain rounded border border-[#E5E2D9] dark:border-[#2A2E3B] bg-[#FAF9F6] dark:bg-[#13151B]"
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Optional Speaker Notes */}
            {showNotes && currentSlide.notes && (
              <div className="w-full max-w-[780px] rounded-lg border border-[#DDD9CE] dark:border-[#2A2E3B] bg-[#FAF9F5] dark:bg-[#171A21] px-4 py-2.5 text-xs text-[#4E4B44] dark:text-[#AEB5C4] leading-relaxed">
                <span className="font-semibold text-[#2B6E5C] dark:text-[#6EE7B7] mr-2">
                  演讲者备注
                </span>
                {currentSlide.notes}
              </div>
            )}

            {/* Compact Slide Filmstrip */}
            {totalSlides > 1 && (
              <div className="w-full max-w-[780px] flex items-center gap-2 overflow-x-auto py-1">
                {deck.slides.map((s, idx) => {
                  const active = idx === slideIdx;
                  return (
                    <button
                      key={s.slideNumber}
                      type="button"
                      onClick={() => goToSlide(idx)}
                      className={`shrink-0 w-36 px-2.5 py-2 rounded-lg border text-left transition-colors ${
                        active
                          ? 'border-[#2B6E5C] dark:border-[#6EE7B7] bg-white dark:bg-[#1B1E26] shadow-2xs'
                          : 'border-[#DDD9CE] dark:border-[#262A35] bg-[#FAF9F5]/80 dark:bg-[#16181E] hover:bg-white dark:hover:bg-[#1B1E26]'
                      }`}
                    >
                      <div className="text-[10px] font-mono text-[#8A867D] dark:text-[#7E8596]">
                        Slide {s.slideNumber}
                      </div>
                      <div className="text-[11px] font-medium text-[#1C1B18] dark:text-[#ECEEF2] truncate mt-0.5">
                        {s.title}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom PPTX Control & Metadata Strip */}
      <div className="h-8 px-3 border-t border-[#DEDAD0] dark:border-[#242731] bg-[#F5F3EC] dark:bg-[#16181D] text-[11px] font-mono tabular-nums text-[#6E6B63] dark:text-[#8E95A5] flex items-center justify-between gap-3 shrink-0">
        <span>
          PPTX · {formatFileSize(file.rawBytes?.byteLength ?? 0)} · {totalSlides} 页
        </span>

        <div className="flex items-center gap-1.5">
          {currentSlide?.notes && (
            <button
              type="button"
              aria-pressed={showNotes}
              onClick={() => setShowNotes((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-sans text-[11px] transition-colors ${
                showNotes
                  ? 'bg-[#2B6E5C]/12 text-[#2B6E5C] dark:bg-[#6EE7B7]/16 dark:text-[#6EE7B7]'
                  : 'hover:bg-[#EAE7DE] dark:hover:bg-[#232631]'
              }`}
            >
              <StickyNote className="w-3 h-3" />
              <span>备注</span>
            </button>
          )}
          <button
            type="button"
            disabled={slideIdx <= 0}
            onClick={() => goToSlide(slideIdx - 1)}
            aria-label="上一页幻灯片"
            className="p-1 rounded hover:bg-[#EAE7DE] dark:hover:bg-[#232631] disabled:opacity-35"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <span>
            {totalSlides > 0 ? `${slideIdx + 1} / ${totalSlides}` : '0 / 0'}
          </span>
          <button
            type="button"
            disabled={slideIdx >= totalSlides - 1}
            onClick={() => goToSlide(slideIdx + 1)}
            aria-label="下一页幻灯片"
            className="p-1 rounded hover:bg-[#EAE7DE] dark:hover:bg-[#232631] disabled:opacity-35"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
