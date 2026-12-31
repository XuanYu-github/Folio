import React, { useMemo } from 'react';
import { RotateCcw } from 'lucide-react';
import { computeSideBySideDiff, type InlineDiffSpan } from '../utils/wincUtils';

interface SideBySideDiffViewProps {
  leftLabel: string;
  rightLabel: string;
  originalText: string;
  modifiedText: string;
  onRevertToOriginal?: () => void;
}

function renderInlineSpans(spans: InlineDiffSpan[] | undefined, fallbackText: string): React.ReactNode {
  if (!spans || spans.length === 0) return fallbackText || ' ';
  return spans.map((sp, i) => {
    if (sp.type === 'delete') {
      return (
        <span
          key={i}
          className="bg-rose-500/25 dark:bg-rose-500/35 text-rose-950 dark:text-rose-100 rounded-[2px] px-0.5"
        >
          {sp.text}
        </span>
      );
    }
    if (sp.type === 'insert') {
      return (
        <span
          key={i}
          className="bg-emerald-500/25 dark:bg-emerald-500/35 text-emerald-950 dark:text-emerald-100 rounded-[2px] px-0.5"
        >
          {sp.text}
        </span>
      );
    }
    return <React.Fragment key={i}>{sp.text}</React.Fragment>;
  });
}

export const SideBySideDiffView: React.FC<SideBySideDiffViewProps> = ({
  leftLabel,
  rightLabel,
  originalText,
  modifiedText,
  onRevertToOriginal,
}) => {
  const diff = useMemo(
    () => computeSideBySideDiff(originalText, modifiedText),
    [originalText, modifiedText]
  );

  const hasChanges = diff.addedCount + diff.removedCount + diff.changedCount > 0;

  return (
    <div
      className="flex flex-col flex-1 min-h-0 bg-white dark:bg-[#14161B]"
      data-testid="winc-diff-view"
    >
      {/* Compact Diff Header */}
      <div className="h-8 px-3 border-b border-[#E5E3DC] dark:border-[#242731] bg-[#F7F6F1] dark:bg-[#181A20] flex items-center justify-between gap-3 text-[11px] shrink-0">
        <div className="flex items-center gap-2 font-mono tabular-nums text-[#6E6B63] dark:text-[#8E95A5] min-w-0 truncate">
          <span className="truncate">{leftLabel}</span>
          <span aria-hidden="true">→</span>
          <span className="truncate text-[#1C1B18] dark:text-[#ECEEF2]">{rightLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="text-emerald-700 dark:text-emerald-400">
            +{diff.addedCount + diff.changedCount}
          </span>
          <span className="text-rose-700 dark:text-rose-400">
            -{diff.removedCount + diff.changedCount}
          </span>
        </div>

        {hasChanges && onRevertToOriginal && (
          <button
            type="button"
            onClick={onRevertToOriginal}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[#5C5952] dark:text-[#AEB5C4] hover:bg-[#EAE7DF] dark:hover:bg-[#252834] hover:text-[#1C1B18] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            <span>还原基准版本</span>
          </button>
        )}
      </div>

      {!hasChanges ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <p className="text-sm font-medium text-[#3B3934] dark:text-[#D5DAE5]">
            当前内容与基准版本完全一致
          </p>
          <p className="text-xs text-[#8A867D] dark:text-[#747B8C] mt-1">
            在「实时」「分屏」或「源码」模式下编辑文档后，此处将自动显示词级并排差异对比。
          </p>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden font-mono text-[12px] leading-[1.65]">
          <div className="w-full min-w-0">
            {diff.rows.map((row, idx) => {
              const leftBg =
                row.kind === 'removed' || row.kind === 'modified'
                  ? 'bg-rose-500/8 dark:bg-rose-500/10'
                  : '';
              const rightBg =
                row.kind === 'added' || row.kind === 'modified'
                  ? 'bg-emerald-500/8 dark:bg-emerald-500/10'
                  : '';

              return (
                <div
                  key={idx}
                  className="grid grid-cols-2 border-b border-[#F0EFEA] dark:border-[#1E212B]"
                >
                  {/* Left (Original) */}
                  <div className={`flex min-w-0 border-r border-[#E5E3DC] dark:border-[#242731] ${leftBg}`}>
                    <span className="w-8 shrink-0 select-none text-right pr-2 text-[11px] tabular-nums text-[#9A968D] dark:text-[#5F6676] bg-[#FAF9F6] dark:bg-[#13151A] border-r border-[#EFECE4] dark:border-[#1F222C]">
                      {row.leftLineNumber ?? ''}
                    </span>
                    <div className="px-2 py-0.5 whitespace-pre-wrap break-all min-w-0 flex-1 text-[#2A2925] dark:text-[#D5DAE5]">
                      {row.kind === 'modified'
                        ? renderInlineSpans(row.leftSpans, row.leftText)
                        : row.leftText || ' '}
                    </div>
                  </div>

                  {/* Right (Current) */}
                  <div className={`flex min-w-0 ${rightBg}`}>
                    <span className="w-8 shrink-0 select-none text-right pr-2 text-[11px] tabular-nums text-[#9A968D] dark:text-[#5F6676] bg-[#FAF9F6] dark:bg-[#13151A] border-r border-[#EFECE4] dark:border-[#1F222C]">
                      {row.rightLineNumber ?? ''}
                    </span>
                    <div className="px-2 py-0.5 whitespace-pre-wrap break-all min-w-0 flex-1 text-[#2A2925] dark:text-[#D5DAE5]">
                      {row.kind === 'modified'
                        ? renderInlineSpans(row.rightSpans, row.rightText)
                        : row.rightText || ' '}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
