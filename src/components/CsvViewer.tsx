import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Copy, Search } from 'lucide-react';
import type { WorkspaceFile } from '../types';
import { documentEngine } from '../services/documentEngine';
import { csvToMarkdownTable, sortCsvRows } from '../utils/documentUtils';

interface CsvViewerProps {
  file: WorkspaceFile;
  onNotify: (message: string) => void;
}

export const CsvViewer: React.FC<CsvViewerProps> = ({ file, onNotify }) => {
  const [firstRowIsHeader, setFirstRowIsHeader] = useState(true);
  const [filterQuery, setFilterQuery] = useState('');
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [copiedMd, setCopiedMd] = useState(false);

  const parsed = useMemo(
    () => documentEngine.parseCsv(file.textContent ?? '', firstRowIsHeader),
    [file.textContent, firstRowIsHeader]
  );

  const displayRows = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    const filtered = q
      ? parsed.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
      : parsed.rows;
    if (sortCol === null) return filtered;
    return sortCsvRows(filtered, sortCol, sortDir);
  }, [filterQuery, parsed.rows, sortCol, sortDir]);

  const handleSortClick = (colIdx: number) => {
    if (sortCol === colIdx) {
      if (sortDir === 'asc') setSortDir('desc');
      else setSortCol(null);
    } else {
      setSortCol(colIdx);
      setSortDir('asc');
    }
  };

  const handleCopyMarkdown = async () => {
    const md = csvToMarkdownTable(parsed.headers, displayRows, 60);
    if (!md) return;
    try {
      await navigator.clipboard.writeText(md);
      setCopiedMd(true);
      onNotify(`已复制前 ${Math.min(displayRows.length, 60)} 行为 Markdown 表格`);
      window.setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      onNotify('复制失败，请检查浏览器剪贴板权限');
    }
  };

  const delimiterLabel =
    parsed.delimiter === '\t' ? 'TAB' : parsed.delimiter === ',' ? 'CSV' : parsed.delimiter;

  return (
    <div
      className="flex flex-col h-full w-full min-h-0 bg-white dark:bg-[#15171C]"
      data-testid="csv-viewer"
    >
      {/* Compact CSV Filter & Utility Bar */}
      <div className="h-9 px-3 border-b border-[#E5E2D9] dark:border-[#242731] bg-[#FAF9F5] dark:bg-[#181A20] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 flex-1 max-w-xs bg-white dark:bg-[#12141A] border border-[#DDD9CE] dark:border-[#2C303D] rounded-lg px-2 py-0.5">
          <Search className="w-3.5 h-3.5 text-[#8A867D] shrink-0" />
          <input
            type="text"
            aria-label="筛选表格数据"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="筛选任意列内容..."
            className="flex-1 min-w-0 bg-transparent text-xs text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-xs text-[#5C5952] dark:text-[#9CA3B4] cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={firstRowIsHeader}
              onChange={(e) => setFirstRowIsHeader(e.target.checked)}
              className="accent-[#2B6E5C]"
            />
            <span>首行为表头</span>
          </label>

          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-lg text-[#2B6E5C] dark:text-[#6EE7B7] hover:bg-[#2B6E5C]/10 transition-colors whitespace-nowrap"
          >
            {copiedMd ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>复制 Markdown 表格</span>
          </button>
        </div>
      </div>

      {/* Scrollable Data Grid */}
      <div className="flex-1 min-h-0 overflow-auto">
        {parsed.headers.length === 0 ? (
          <div className="flex items-center justify-center h-48 text-xs text-[#8A867D]">
            当前表格文件为空
          </div>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-[#F5F3EC] dark:bg-[#1C1F28] border-b border-[#DEDAD0] dark:border-[#2B303E]">
              <tr>
                <th className="w-10 px-2.5 py-2 text-right font-mono text-[11px] text-[#8A867D] dark:text-[#7A8193] border-r border-[#E8E5DC] dark:border-[#262A36] select-none">
                  #
                </th>
                {parsed.headers.map((header, idx) => (
                  <th
                    key={idx}
                    onClick={() => handleSortClick(idx)}
                    className="px-3 py-2 text-left font-semibold text-[#1C1B18] dark:text-[#ECEEF2] border-r border-[#E8E5DC] dark:border-[#262A36] cursor-pointer hover:bg-[#ECE9E0] dark:hover:bg-[#242834] select-none whitespace-nowrap"
                  >
                    <span className="inline-flex items-center gap-1">
                      <span>{header}</span>
                      {sortCol === idx &&
                        (sortDir === 'asc' ? (
                          <ArrowUp className="w-3 h-3 text-[#2B6E5C] dark:text-[#6EE7B7]" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-[#2B6E5C] dark:text-[#6EE7B7]" />
                        ))}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {displayRows.slice(0, 500).map((row, rIdx) => (
                <tr
                  key={rIdx}
                  className="border-b border-[#EFECE4] dark:border-[#21242E] hover:bg-[#FAF9F5] dark:hover:bg-[#1A1D25]"
                >
                  <td className="px-2.5 py-1.5 text-right font-mono tabular-nums text-[11px] text-[#9A968D] dark:text-[#6E7587] border-r border-[#EFECE4] dark:border-[#21242E] select-none">
                    {rIdx + 1}
                  </td>
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-3 py-1.5 text-[#2D2B26] dark:text-[#D5DAE5] border-r border-[#EFECE4] dark:border-[#21242E] max-w-[320px] truncate font-mono tabular-nums"
                      title={cell}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Bottom CSV Summary Strip */}
      <div className="h-6 px-3 border-t border-[#DEDAD0] dark:border-[#242731] bg-[#F5F3EC] dark:bg-[#16181D] text-[11px] font-mono tabular-nums text-[#6E6B63] dark:text-[#8E95A5] flex items-center justify-between shrink-0">
        <span>
          {delimiterLabel} · {parsed.totalRows} 行 × {parsed.totalCols} 列
        </span>
        <span>
          {filterQuery.trim()
            ? `已筛选 ${displayRows.length} / ${parsed.totalRows} 行`
            : displayRows.length > 500
              ? '当前展示前 500 行'
              : '点击表头可排序'}
        </span>
      </div>
    </div>
  );
};
