import React, { useEffect, useRef, useState } from 'react';
import { X, RotateCcw, Check } from 'lucide-react';
import type { CropBoxRect } from '../types';

interface PdfCropModalProps {
  previewDataUrl: string;
  pageLabel: string;
  initialCrop?: CropBoxRect;
  onClose: () => void;
  onApply: (crop: CropBoxRect | undefined, scope: 'selected' | 'all') => void;
}

const DEFAULT_CROP: CropBoxRect = { x: 0.06, y: 0.06, width: 0.88, height: 0.88 };

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;

export const PdfCropModal: React.FC<PdfCropModalProps> = ({
  previewDataUrl,
  pageLabel,
  initialCrop,
  onClose,
  onApply,
}) => {
  const [rect, setRect] = useState<CropBoxRect>(initialCrop ?? DEFAULT_CROP);
  const [scope, setScope] = useState<'selected' | 'all'>('selected');
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    origin: CropBoxRect;
  } | null>(null);

  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      const stage = stageRef.current;
      if (!ds || !stage) return;

      const bounds = stage.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) return;
      const dx = (e.clientX - ds.startX) / bounds.width;
      const dy = (e.clientY - ds.startY) / bounds.height;
      const minSize = 0.12;
      const o = ds.origin;

      if (ds.mode === 'move') {
        const nx = Math.max(0, Math.min(1 - o.width, o.x + dx));
        const ny = Math.max(0, Math.min(1 - o.height, o.y + dy));
        setRect({ ...o, x: nx, y: ny });
      } else if (ds.mode === 'nw') {
        const nx = Math.max(0, Math.min(o.x + o.width - minSize, o.x + dx));
        const ny = Math.max(0, Math.min(o.y + o.height - minSize, o.y + dy));
        setRect({
          x: nx,
          y: ny,
          width: o.x + o.width - nx,
          height: o.y + o.height - ny,
        });
      } else if (ds.mode === 'ne') {
        const ny = Math.max(0, Math.min(o.y + o.height - minSize, o.y + dy));
        const nw = Math.max(minSize, Math.min(1 - o.x, o.width + dx));
        setRect({
          x: o.x,
          y: ny,
          width: nw,
          height: o.y + o.height - ny,
        });
      } else if (ds.mode === 'sw') {
        const nx = Math.max(0, Math.min(o.x + o.width - minSize, o.x + dx));
        const nh = Math.max(minSize, Math.min(1 - o.y, o.height + dy));
        setRect({
          x: nx,
          y: o.y,
          width: o.x + o.width - nx,
          height: nh,
        });
      } else if (ds.mode === 'se') {
        const nw = Math.max(minSize, Math.min(1 - o.x, o.width + dx));
        const nh = Math.max(minSize, Math.min(1 - o.y, o.height + dy));
        setRect({
          x: o.x,
          y: o.y,
          width: nw,
          height: nh,
        });
      }
    };

    const handleUp = () => {
      dragStateRef.current = null;
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, []);

  const beginDrag = (mode: DragMode) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragStateRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      origin: rect,
    };
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="可视化页面裁剪"
    >
      <div className="w-full max-w-2xl rounded-lg border border-[#E2DFD7] dark:border-[#2C303C] bg-white dark:bg-[#181A20] shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E7E5DE] dark:border-[#262A35]">
          <div>
            <h3 className="text-sm font-semibold text-[#1C1B18] dark:text-[#ECEEF2]">
              可视化页面裁剪（CropBox）
            </h3>
            <p className="text-xs text-[#7A776F] dark:text-[#8E95A5] mt-0.5">
              拖拽蓝色框或四角控制点调整保留区域 · 预览参考：{pageLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭裁剪弹窗"
            className="p-1.5 rounded text-[#6E6B63] dark:text-[#8E95A5] hover:bg-[#EFECE5] dark:hover:bg-[#252834]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Interactive Stage */}
        <div className="flex-1 min-h-0 overflow-auto p-6 bg-[#F2F0EA] dark:bg-[#121316] flex items-center justify-center">
          <div
            ref={stageRef}
            className="relative inline-block select-none shadow-md border border-[#DCD9D0] dark:border-[#2C303C] bg-white"
          >
            {previewDataUrl ? (
              <img
                src={previewDataUrl}
                alt="待裁剪页面预览"
                draggable={false}
                className="block max-h-[52vh] w-auto pointer-events-none"
              />
            ) : (
              <div className="w-[320px] h-[440px] flex items-center justify-center text-xs text-[#7A776F]">
                空白页预览
              </div>
            )}

            {/* Shaded outside masks */}
            <div
              className="absolute inset-0 pointer-events-none bg-black/35"
              style={{
                clipPath: `polygon(
                  0% 0%, 100% 0%, 100% 100%, 0% 100%,
                  0% ${rect.y * 100}%,
                  ${rect.x * 100}% ${rect.y * 100}%,
                  ${rect.x * 100}% ${(rect.y + rect.height) * 100}%,
                  ${(rect.x + rect.width) * 100}% ${(rect.y + rect.height) * 100}%,
                  ${(rect.x + rect.width) * 100}% ${rect.y * 100}%,
                  0% ${rect.y * 100}%
                )`,
              }}
            />

            {/* Draggable Crop Box */}
            <div
              onPointerDown={beginDrag('move')}
              className="absolute border-2 border-[#3B5BDB] dark:border-[#6C8CFF] cursor-move"
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.width * 100}%`,
                height: `${rect.height * 100}%`,
              }}
            >
              {/* Rule-of-thirds hairline guide */}
              <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none opacity-40">
                <div className="border-r border-b border-[#3B5BDB]" />
                <div className="border-r border-b border-[#3B5BDB]" />
                <div className="border-b border-[#3B5BDB]" />
                <div className="border-r border-b border-[#3B5BDB]" />
                <div className="border-r border-b border-[#3B5BDB]" />
                <div className="border-b border-[#3B5BDB]" />
                <div className="border-r border-[#3B5BDB]" />
                <div className="border-r border-[#3B5BDB]" />
                <div />
              </div>

              {/* 4 Corner Handles */}
              <div
                onPointerDown={beginDrag('nw')}
                className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 rounded-sm bg-white border-2 border-[#3B5BDB] cursor-nwse-resize"
              />
              <div
                onPointerDown={beginDrag('ne')}
                className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-sm bg-white border-2 border-[#3B5BDB] cursor-nesw-resize"
              />
              <div
                onPointerDown={beginDrag('sw')}
                className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 rounded-sm bg-white border-2 border-[#3B5BDB] cursor-nesw-resize"
              />
              <div
                onPointerDown={beginDrag('se')}
                className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-sm bg-white border-2 border-[#3B5BDB] cursor-nwse-resize"
              />
            </div>
          </div>
        </div>

        {/* Footer Controls */}
        <div className="px-4 py-3 border-t border-[#E7E5DE] dark:border-[#262A35] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs">
            <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#F2F0EA] dark:bg-[#232631]">
              <button
                type="button"
                onClick={() => setScope('selected')}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  scope === 'selected'
                    ? 'bg-white dark:bg-[#15171C] text-[#1C1B18] dark:text-white shadow-xs'
                    : 'text-[#6E6B63] dark:text-[#8E95A5]'
                }`}
              >
                应用到当前选中页
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  scope === 'all'
                    ? 'bg-white dark:bg-[#15171C] text-[#1C1B18] dark:text-white shadow-xs'
                    : 'text-[#6E6B63] dark:text-[#8E95A5]'
                }`}
              >
                应用到全部页面
              </button>
            </div>

            <span className="font-mono tabular-nums text-[11px] text-[#7A776F] dark:text-[#8E95A5]">
              W {Math.round(rect.width * 100)}% × H {Math.round(rect.height * 100)}%
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onApply(undefined, scope)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded border border-[#DDDAD0] dark:border-[#2E3240] text-[#5C5952] dark:text-[#A0A7B8] hover:bg-[#F2F0EA] dark:hover:bg-[#232631]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>清除裁剪</span>
            </button>
            <button
              type="button"
              onClick={() => onApply(rect, scope)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded bg-[#3B5BDB] hover:bg-[#324EC2] text-white transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              <span>确认裁剪</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
