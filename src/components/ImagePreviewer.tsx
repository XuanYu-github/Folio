import React, { useEffect, useState } from 'react';
import { Grid2x2, Maximize2, Minus, Plus, RotateCw } from 'lucide-react';
import type { WorkspaceFile } from '../types';
import { formatFileSize } from '../utils/pdfAnnotations';

interface ImagePreviewerProps {
  file: WorkspaceFile;
}

export const ImagePreviewer: React.FC<ImagePreviewerProps> = ({ file }) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [rotation, setRotation] = useState<number>(0);
  const [fitMode, setFitMode] = useState<boolean>(true);
  const [checkerboard, setCheckerboard] = useState<boolean>(true);
  const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    if (!file.rawBytes) {
      setObjectUrl(null);
      return;
    }
    const copy = new Uint8Array(file.rawBytes.byteLength);
    copy.set(file.rawBytes);
    const blob = new Blob([copy], { type: file.mimeType || 'image/png' });
    const url = URL.createObjectURL(blob);
    setObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file.mimeType, file.rawBytes]);

  return (
    <div
      className="flex flex-col h-full min-h-0 bg-[#F5F4EF] dark:bg-[#111318]"
      data-testid="winc-image-previewer"
    >
      {/* Compact Image Controls */}
      <div className="h-9 px-3 border-b border-[#E5E3DC] dark:border-[#242731] bg-[#FAF9F6] dark:bg-[#181A20] flex items-center justify-between gap-2 shrink-0">
        <span className="text-xs font-medium text-[#4E4B44] dark:text-[#C8CFDE] truncate">
          {file.name}
        </span>

        <div className="flex items-center gap-1 shrink-0 text-[#5C5952] dark:text-[#9CA3B4]">
          <button
            type="button"
            aria-pressed={checkerboard}
            onClick={() => setCheckerboard((v) => !v)}
            title="切换透明棋盘格背景"
            className={`p-1.5 rounded transition-colors ${
              checkerboard
                ? 'bg-[#EAE7DF] dark:bg-[#232631] text-[#1C1B18] dark:text-white'
                : 'hover:bg-[#EAE7DF] dark:hover:bg-[#232631]'
            }`}
          >
            <Grid2x2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            title="顺时针旋转 90°"
            aria-label="旋转图像"
            className="p-1.5 rounded hover:bg-[#EAE7DF] dark:hover:bg-[#232631]"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setFitMode(false);
              setZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))));
            }}
            aria-label="缩小图像"
            className="p-1.5 rounded hover:bg-[#EAE7DF] dark:hover:bg-[#232631]"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setFitMode(false);
              setZoom(1);
            }}
            className="px-1.5 text-[11px] font-mono tabular-nums hover:text-[#1C1B18] dark:hover:text-white"
          >
            {fitMode ? '适应' : `${Math.round(zoom * 100)}%`}
          </button>

          <button
            type="button"
            onClick={() => {
              setFitMode(false);
              setZoom((z) => Math.min(5, Number((z + 0.25).toFixed(2))));
            }}
            aria-label="放大图像"
            className="p-1.5 rounded hover:bg-[#EAE7DF] dark:hover:bg-[#232631]"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            aria-pressed={fitMode}
            onClick={() => {
              setFitMode(true);
              setZoom(1);
            }}
            title="自适应窗口大小"
            className={`p-1.5 rounded transition-colors ${
              fitMode
                ? 'bg-[#EAE7DF] dark:bg-[#232631] text-[#1C1B18] dark:text-white'
                : 'hover:bg-[#EAE7DF] dark:hover:bg-[#232631]'
            }`}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Viewport */}
      <div
        className={`flex-1 min-h-0 overflow-auto flex items-center justify-center p-6 ${
          checkerboard
            ? 'bg-[radial-gradient(#D8D4C9_1px,transparent_1px)] dark:bg-[radial-gradient(#262A36_1px,transparent_1px)] [background-size:14px_14px]'
            : ''
        }`}
      >
        {objectUrl ? (
          <img
            src={objectUrl}
            alt={file.name}
            onLoad={(e) =>
              setDimensions({
                w: e.currentTarget.naturalWidth,
                h: e.currentTarget.naturalHeight,
              })
            }
            style={{
              transform: `scale(${fitMode ? 1 : zoom}) rotate(${rotation}deg)`,
              transformOrigin: 'center center',
            }}
            className={`transition-transform shadow-sm rounded ${
              fitMode ? 'max-w-full max-h-full object-contain' : 'max-w-none'
            }`}
          />
        ) : (
          <p className="text-xs text-[#8A867D] dark:text-[#747B8C]">暂无图像数据</p>
        )}
      </div>

      {/* Metadata Footer */}
      <div className="h-7 px-3 border-t border-[#E5E3DC] dark:border-[#242731] bg-[#FAF9F6] dark:bg-[#171920] text-[11px] font-mono tabular-nums text-[#7A776F] dark:text-[#868D9E] flex items-center justify-between shrink-0">
        <span>
          {dimensions ? `${dimensions.w} × ${dimensions.h} px` : '加载尺寸中...'} ·{' '}
          {formatFileSize(file.rawBytes?.byteLength ?? 0)}
        </span>
        <span>{file.mimeType || 'image'}</span>
      </div>
    </div>
  );
};
