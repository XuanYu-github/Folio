import React, { useRef, useState } from 'react';
import { CheckCircle2, Circle, MessageSquare, Send, Trash2, X } from 'lucide-react';
import type {
  NormalizedPoint,
  NormalizedRect,
  PdfAnnotation,
  PdfAnnotationTool,
} from '../types';
import {
  clamp01,
  computeArrowHeadPoints,
  hitTestAnnotation,
  normalizeBoxFromPoints,
  simplifyInkPoints,
} from '../utils/pdfAnnotations';
import { createRuntimeId } from '../utils/paneTree';

interface PdfAnnotationLayerProps {
  pageNumber: number;
  tool: PdfAnnotationTool;
  color: string;
  strokeWidth: number;
  opacity: number;
  annotations: PdfAnnotation[];
  activeNoteId: string | null;
  onSelectNoteId: (id: string | null) => void;
  onAddAnnotation: (ann: PdfAnnotation) => void;
  onUpdateAnnotation: (id: string, patch: Partial<PdfAnnotation>) => void;
  onDeleteAnnotation: (id: string) => void;
  onAddReply?: (id: string, replyText: string) => void;
  onToggleResolved?: (id: string) => void;
}

const SHAPE_TOOLS: ReadonlySet<PdfAnnotationTool> = new Set([
  'line',
  'arrow',
  'rect',
  'filledRect',
  'ellipse',
]);

export const PdfAnnotationLayer: React.FC<PdfAnnotationLayerProps> = ({
  pageNumber,
  tool,
  color,
  strokeWidth,
  opacity,
  annotations,
  activeNoteId,
  onSelectNoteId,
  onAddAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onAddReply,
  onToggleResolved,
}) => {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [draftPoints, setDraftPoints] = useState<NormalizedPoint[] | null>(null);
  const [draftBox, setDraftBox] = useState<{
    start: NormalizedPoint;
    current: NormalizedPoint;
  } | null>(null);
  const [popoverReplyDraft, setPopoverReplyDraft] = useState<string>('');
  const erasingRef = useRef(false);

  const pageAnnotations = annotations.filter((a) => a.pageNumber === pageNumber);

  const toNormalizedPoint = (e: React.PointerEvent): NormalizedPoint => {
    const rect = layerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: clamp01((e.clientX - rect.left) / rect.width),
      y: clamp01((e.clientY - rect.top) / rect.height),
    };
  };

  const isDrawingTool =
    tool === 'highlight' ||
    tool === 'underline' ||
    tool === 'pen' ||
    SHAPE_TOOLS.has(tool) ||
    tool === 'note' ||
    tool === 'text' ||
    tool === 'eraser';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDrawingTool || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-annotation-ui="true"]')) return;

    const pt = toNormalizedPoint(e);

    if (tool === 'note') {
      e.preventDefault();
      const id = createRuntimeId('ann-note');
      onAddAnnotation({
        id,
        kind: 'note',
        pageNumber,
        x: pt.x,
        y: pt.y,
        color,
        content: '',
        createdAt: Date.now(),
      });
      onSelectNoteId(id);
      return;
    }

    if (tool === 'text') {
      e.preventDefault();
      const id = createRuntimeId('ann-text');
      onAddAnnotation({
        id,
        kind: 'text',
        pageNumber,
        x: pt.x,
        y: pt.y,
        color,
        content: '批注文字',
        fontSize: Math.max(12, Math.min(20, Math.round(11 + strokeWidth * 1.1))),
        createdAt: Date.now(),
      });
      onSelectNoteId(id);
      return;
    }

    if (tool === 'eraser') {
      e.preventDefault();
      erasingRef.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      const hit = hitTestAnnotation(pageAnnotations, pageNumber, pt.x, pt.y);
      if (hit) onDeleteAnnotation(hit.id);
      return;
    }

    if (tool === 'pen') {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftPoints([pt]);
      return;
    }

    if (tool === 'highlight' || tool === 'underline' || SHAPE_TOOLS.has(tool)) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftBox({ start: pt, current: pt });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDrawingTool) return;
    const pt = toNormalizedPoint(e);

    if (tool === 'eraser' && erasingRef.current) {
      const hit = hitTestAnnotation(pageAnnotations, pageNumber, pt.x, pt.y);
      if (hit) onDeleteAnnotation(hit.id);
      return;
    }

    if (tool === 'pen' && draftPoints) {
      setDraftPoints((prev) => (prev ? [...prev, pt] : [pt]));
      return;
    }

    if ((tool === 'highlight' || tool === 'underline' || SHAPE_TOOLS.has(tool)) && draftBox) {
      setDraftBox((prev) => (prev ? { ...prev, current: pt } : null));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (tool === 'eraser') {
      erasingRef.current = false;
      return;
    }

    if (tool === 'pen' && draftPoints) {
      const simplified = simplifyInkPoints(draftPoints);
      setDraftPoints(null);
      if (simplified.length >= 2) {
        onAddAnnotation({
          id: createRuntimeId('ann-pen'),
          kind: 'pen',
          pageNumber,
          points: simplified,
          color,
          strokeWidth,
          opacity,
          createdAt: Date.now(),
        });
      }
      return;
    }

    if ((tool === 'highlight' || tool === 'underline') && draftBox) {
      const rect: NormalizedRect = normalizeBoxFromPoints(draftBox.start, draftBox.current);
      setDraftBox(null);
      if (rect.width >= 0.015 && rect.height >= 0.008) {
        onAddAnnotation({
          id: createRuntimeId('ann-hl'),
          kind: tool,
          pageNumber,
          rects: [rect],
          color,
          opacity: tool === 'highlight' ? Math.min(0.45, opacity * 0.4) : opacity,
          createdAt: Date.now(),
        });
      }
      return;
    }

    if (SHAPE_TOOLS.has(tool) && draftBox) {
      const { start, current } = draftBox;
      setDraftBox(null);
      const dist = Math.hypot(current.x - start.x, current.y - start.y);
      if (dist >= 0.012) {
        onAddAnnotation({
          id: createRuntimeId(`ann-${tool}`),
          kind: tool as 'line' | 'arrow' | 'rect' | 'filledRect' | 'ellipse',
          pageNumber,
          start,
          end: current,
          color,
          strokeWidth,
          opacity: tool === 'filledRect' ? Math.min(0.85, opacity) : opacity,
          createdAt: Date.now(),
        });
      }
    }
  };

  const renderSvgShape = (
    kind: 'line' | 'arrow' | 'rect' | 'filledRect' | 'ellipse',
    start: NormalizedPoint,
    end: NormalizedPoint,
    shapeColor: string,
    shapeStroke: number,
    shapeOpacity: number,
    key: string,
    isDraft = false
  ) => {
    const x1 = start.x * 1000;
    const y1 = start.y * 1000;
    const x2 = end.x * 1000;
    const y2 = end.y * 1000;
    const sw = Math.max(1.5, shapeStroke * 1.35);

    if (kind === 'line') {
      return (
        <line
          key={key}
          data-annotation-id={isDraft ? undefined : key}
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={shapeColor}
          strokeWidth={sw}
          strokeLinecap="round"
          strokeOpacity={shapeOpacity}
          strokeDasharray={isDraft ? '6 4' : undefined}
        />
      );
    }

    if (kind === 'arrow') {
      const [leftWing, rightWing] = computeArrowHeadPoints(
        { x: x1, y: y1 },
        { x: x2, y: y2 },
        Math.max(14, sw * 4.2)
      );
      return (
        <g key={key} data-annotation-id={isDraft ? undefined : key} opacity={shapeOpacity}>
          <line
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={shapeColor}
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <polyline
            points={`${leftWing.x},${leftWing.y} ${x2},${y2} ${rightWing.x},${rightWing.y}`}
            fill="none"
            stroke={shapeColor}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    }

    const box = normalizeBoxFromPoints(start, end);
    const bx = box.x * 1000;
    const by = box.y * 1000;
    const bw = box.width * 1000;
    const bh = box.height * 1000;

    if (kind === 'rect') {
      return (
        <rect
          key={key}
          data-annotation-id={isDraft ? undefined : key}
          x={bx}
          y={by}
          width={bw}
          height={bh}
          rx={3}
          fill="none"
          stroke={shapeColor}
          strokeWidth={sw}
          strokeOpacity={shapeOpacity}
          strokeDasharray={isDraft ? '6 4' : undefined}
        />
      );
    }

    if (kind === 'filledRect') {
      return (
        <rect
          key={key}
          data-annotation-id={isDraft ? undefined : key}
          x={bx}
          y={by}
          width={bw}
          height={bh}
          rx={3}
          fill={shapeColor}
          fillOpacity={isDraft ? shapeOpacity * 0.65 : shapeOpacity}
        />
      );
    }

    // ellipse
    return (
      <ellipse
        key={key}
        data-annotation-id={isDraft ? undefined : key}
        cx={bx + bw / 2}
        cy={by + bh / 2}
        rx={bw / 2}
        ry={bh / 2}
        fill="none"
        stroke={shapeColor}
        strokeWidth={sw}
        strokeOpacity={shapeOpacity}
        strokeDasharray={isDraft ? '6 4' : undefined}
      />
    );
  };

  const draftPreviewRect =
    draftBox && (tool === 'highlight' || tool === 'underline')
      ? normalizeBoxFromPoints(draftBox.start, draftBox.current)
      : null;

  const cursorClass =
    tool === 'pen' ||
    tool === 'highlight' ||
    tool === 'underline' ||
    SHAPE_TOOLS.has(tool)
      ? 'cursor-crosshair'
      : tool === 'note' || tool === 'text'
        ? 'cursor-cell'
        : tool === 'eraser'
          ? 'cursor-not-allowed'
          : '';

  return (
    <div
      ref={layerRef}
      data-testid={`pdf-annotation-layer-${pageNumber}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className={`absolute inset-0 z-10 ${
        isDrawingTool ? `pointer-events-auto ${cursorClass}` : 'pointer-events-none'
      }`}
    >
      {/* Vector SVG Layer for Highlights, Underlines, Shapes, and Freehand Ink Strokes */}
      <svg
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        className="absolute inset-0 w-full h-full pointer-events-none"
      >
        {pageAnnotations.map((ann) => {
          if (ann.kind === 'highlight') {
            return (
              <g key={ann.id} data-annotation-id={ann.id}>
                {ann.rects.map((r, idx) => (
                  <rect
                    key={idx}
                    x={r.x * 1000}
                    y={r.y * 1000}
                    width={r.width * 1000}
                    height={r.height * 1000}
                    rx={2}
                    fill={ann.color}
                    fillOpacity={ann.opacity ?? 0.35}
                    style={{ mixBlendMode: 'multiply' }}
                  />
                ))}
              </g>
            );
          }

          if (ann.kind === 'underline') {
            return (
              <g key={ann.id} data-annotation-id={ann.id}>
                {ann.rects.map((r, idx) => (
                  <line
                    key={idx}
                    x1={r.x * 1000}
                    y1={(r.y + r.height) * 1000}
                    x2={(r.x + r.width) * 1000}
                    y2={(r.y + r.height) * 1000}
                    stroke={ann.color}
                    strokeWidth={3.2}
                    strokeLinecap="round"
                    strokeOpacity={ann.opacity ?? 0.92}
                  />
                ))}
              </g>
            );
          }

          if (ann.kind === 'pen') {
            const ptsStr = ann.points.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ');
            return (
              <polyline
                key={ann.id}
                data-annotation-id={ann.id}
                points={ptsStr}
                fill="none"
                stroke={ann.color}
                strokeWidth={ann.strokeWidth * 1.4}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity={ann.opacity ?? 0.9}
              />
            );
          }

          if (
            ann.kind === 'line' ||
            ann.kind === 'arrow' ||
            ann.kind === 'rect' ||
            ann.kind === 'filledRect' ||
            ann.kind === 'ellipse'
          ) {
            return renderSvgShape(
              ann.kind,
              ann.start,
              ann.end,
              ann.color,
              ann.strokeWidth,
              ann.opacity ?? (ann.kind === 'filledRect' ? 0.85 : 0.92),
              ann.id
            );
          }

          return null;
        })}

        {/* Active Freehand Ink Preview */}
        {draftPoints && draftPoints.length >= 2 && (
          <polyline
            points={draftPoints.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ')}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth * 1.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={opacity * 0.85}
          />
        )}

        {/* Active Highlight / Underline Drag Preview */}
        {draftPreviewRect &&
          (tool === 'highlight' ? (
            <rect
              x={draftPreviewRect.x * 1000}
              y={draftPreviewRect.y * 1000}
              width={draftPreviewRect.width * 1000}
              height={draftPreviewRect.height * 1000}
              fill={color}
              fillOpacity={0.3}
              stroke={color}
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
          ) : (
            <line
              x1={draftPreviewRect.x * 1000}
              y1={(draftPreviewRect.y + draftPreviewRect.height) * 1000}
              x2={(draftPreviewRect.x + draftPreviewRect.width) * 1000}
              y2={(draftPreviewRect.y + draftPreviewRect.height) * 1000}
              stroke={color}
              strokeWidth={3.2}
              strokeLinecap="round"
            />
          ))}

        {/* Active Geometric Shape Preview */}
        {draftBox &&
          SHAPE_TOOLS.has(tool) &&
          renderSvgShape(
            tool as 'line' | 'arrow' | 'rect' | 'filledRect' | 'ellipse',
            draftBox.start,
            draftBox.current,
            color,
            strokeWidth,
            opacity,
            'draft-shape',
            true
          )}
      </svg>

      {/* Interactive Comment Badges on Highlights that have Comments */}
      {pageAnnotations
        .filter(
          (a): a is Extract<PdfAnnotation, { kind: 'highlight' | 'underline' }> =>
            (a.kind === 'highlight' || a.kind === 'underline') && a.rects.length > 0
        )
        .map((ann) => {
          const anchor = ann.rects[0];
          const isOpen = activeNoteId === ann.id;
          return (
            <div
              key={`${ann.id}-anchor`}
              data-annotation-ui="true"
              className="absolute pointer-events-auto"
              style={{
                left: `${Math.min(92, (anchor.x + anchor.width) * 100)}%`,
                top: `${Math.max(1, anchor.y * 100)}%`,
              }}
            >
              {ann.comment && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectNoteId(isOpen ? null : ann.id);
                  }}
                  aria-label="查看高亮评注"
                  style={{ backgroundColor: ann.color }}
                  className="w-4 h-4 rounded-full shadow-xs flex items-center justify-center text-white -translate-x-1/2 -translate-y-1/2 hover:scale-110 transition-transform"
                >
                  <MessageSquare className="w-2.5 h-2.5" />
                </button>
              )}

              {isOpen && (
                <div
                  className="absolute z-30 top-3 right-0 w-56 rounded-md border border-[#DCD9D0] dark:border-[#2E3240] bg-white dark:bg-[#1A1D24] shadow-lg p-2.5 space-y-2 text-left"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between text-[11px] text-[#7A776F] dark:text-[#8E95A5]">
                    <span>高亮评注 · P{pageNumber}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteAnnotation(ann.id);
                          onSelectNoteId(null);
                        }}
                        aria-label="删除高亮"
                        className="p-0.5 rounded hover:text-rose-600"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectNoteId(null)}
                        aria-label="关闭评注"
                        className="p-0.5 rounded hover:text-[#1C1B18] dark:hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <textarea
                    autoFocus
                    aria-label="编辑高亮评注"
                    value={ann.comment ?? ''}
                    onChange={(e) =>
                      onUpdateAnnotation(ann.id, { comment: e.target.value })
                    }
                    rows={3}
                    placeholder="添加你的阅读评注..."
                    className="w-full text-xs leading-relaxed p-1.5 rounded border border-[#E5E3DC] dark:border-[#2B2F3C] bg-[#FAF9F6] dark:bg-[#13151A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#2B6E5C] resize-none"
                  />
                </div>
              )}
            </div>
          );
        })}

      {/* Sticky Comment Pins (Note Annotations) */}
      {pageAnnotations
        .filter((a): a is Extract<PdfAnnotation, { kind: 'note' }> => a.kind === 'note')
        .map((note, idx) => {
          const isOpen = activeNoteId === note.id;
          const placeLeft = note.x > 0.62;

          return (
            <div
              key={note.id}
              data-annotation-ui="true"
              className="absolute pointer-events-auto"
              style={{
                left: `${note.x * 100}%`,
                top: `${note.y * 100}%`,
              }}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (tool === 'eraser') {
                    onDeleteAnnotation(note.id);
                    return;
                  }
                  onSelectNoteId(isOpen ? null : note.id);
                }}
                aria-label={`评注 ${idx + 1}：${note.content || '点击编辑'}`}
                style={{ backgroundColor: note.color }}
                className="w-6 h-6 -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/15 shadow-sm flex items-center justify-center text-white hover:scale-110 transition-transform"
              >
                <MessageSquare className="w-3.5 h-3.5 drop-shadow-2xs" />
              </button>

              {isOpen && (
                <div
                  className={`absolute z-30 top-3 ${
                    placeLeft ? 'right-0' : 'left-0'
                  } w-60 rounded-md border border-[#DCD9D0] dark:border-[#2E3240] bg-white dark:bg-[#1A1D24] shadow-lg p-2.5 space-y-2 text-left`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between text-[11px] text-[#7A776F] dark:text-[#8E95A5]">
                    <span className="font-medium text-[#1C1B18] dark:text-[#ECEEF2]">
                      评论评注 · P{pageNumber}
                    </span>
                    <div className="flex items-center gap-1">
                      {onToggleResolved && (
                        <button
                          type="button"
                          onClick={() => onToggleResolved(note.id)}
                          aria-label={note.resolved ? '重新打开评注' : '标记为已解决'}
                          title={note.resolved ? '重新打开' : '标记已解决'}
                          className={`p-0.5 rounded ${
                            note.resolved
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'hover:text-emerald-600'
                          }`}
                        >
                          {note.resolved ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <Circle className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteAnnotation(note.id);
                          onSelectNoteId(null);
                        }}
                        aria-label="删除此评注"
                        className="p-0.5 rounded hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectNoteId(null)}
                        aria-label="收起评注窗口"
                        className="p-0.5 rounded hover:text-[#1C1B18] dark:hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <textarea
                    autoFocus
                    aria-label="输入 PDF 评论评注"
                    value={note.content}
                    onChange={(e) =>
                      onUpdateAnnotation(note.id, { content: e.target.value })
                    }
                    rows={2}
                    placeholder="写下针对此处内容的想法、疑问或引用..."
                    className="w-full text-xs leading-relaxed p-2 rounded border border-[#E5E3DC] dark:border-[#2B2F3C] bg-[#FAF9F6] dark:bg-[#13151A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#2B6E5C] resize-none"
                  />

                  {/* Threaded Replies Preview inside On-Page Popover */}
                  {note.replies && note.replies.length > 0 && (
                    <div className="space-y-1 pt-1 border-t border-[#ECE9E0] dark:border-[#252834] max-h-24 overflow-y-auto">
                      {note.replies.map((rep) => (
                        <div
                          key={rep.id}
                          className="text-[11px] leading-snug text-[#4E4B44] dark:text-[#C2C8D6]"
                        >
                          <span className="font-medium text-[#1C1B18] dark:text-white">
                            {rep.author}：
                          </span>
                          <span>{rep.text}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {onAddReply && (
                    <form
                      className="flex items-center gap-1 pt-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!popoverReplyDraft.trim()) return;
                        onAddReply(note.id, popoverReplyDraft);
                        setPopoverReplyDraft('');
                      }}
                    >
                      <input
                        type="text"
                        aria-label="回复此评注"
                        value={popoverReplyDraft}
                        onChange={(e) => setPopoverReplyDraft(e.target.value)}
                        placeholder="添加回复..."
                        className="flex-1 min-w-0 px-2 py-1 text-[11px] rounded border border-[#E5E3DC] dark:border-[#2B2F3C] bg-[#FAF9F6] dark:bg-[#13151A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#2B6E5C]"
                      />
                      <button
                        type="submit"
                        aria-label="发送回复"
                        className="p-1 rounded bg-[#2B6E5C] text-white hover:opacity-90 shrink-0"
                      >
                        <Send className="w-3 h-3" />
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          );
        })}

      {/* Inline Free-Text Annotations */}
      {pageAnnotations
        .filter((a): a is Extract<PdfAnnotation, { kind: 'text' }> => a.kind === 'text')
        .map((txt) => {
          const isEditing = activeNoteId === txt.id;
          return (
            <div
              key={txt.id}
              data-annotation-ui="true"
              className="absolute pointer-events-auto max-w-[44%]"
              style={{
                left: `${txt.x * 100}%`,
                top: `${txt.y * 100}%`,
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (tool === 'eraser') {
                  onDeleteAnnotation(txt.id);
                  return;
                }
                onSelectNoteId(txt.id);
              }}
            >
              {isEditing ? (
                <div className="flex items-start gap-1 rounded border border-[#2B6E5C] bg-white/95 dark:bg-[#1A1D24]/95 px-2 py-1 shadow-md">
                  <input
                    autoFocus
                    type="text"
                    aria-label="编辑 PDF 文字标注"
                    value={txt.content}
                    onChange={(e) =>
                      onUpdateAnnotation(txt.id, { content: e.target.value })
                    }
                    onBlur={() => onSelectNoteId(null)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === 'Escape') {
                        onSelectNoteId(null);
                      }
                    }}
                    style={{ color: txt.color, fontSize: `${txt.fontSize}px` }}
                    className="bg-transparent font-medium focus:outline-none min-w-[110px]"
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onDeleteAnnotation(txt.id);
                      onSelectNoteId(null);
                    }}
                    aria-label="删除文字标注"
                    className="p-0.5 text-[#7A776F] hover:text-rose-600"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <div
                  style={{
                    color: txt.color,
                    fontSize: `${txt.fontSize}px`,
                  }}
                  className="px-1.5 py-0.5 rounded bg-white/85 border border-black/10 font-medium leading-snug shadow-2xs cursor-text"
                >
                  {txt.content || '（点击输入文字）'}
                </div>
              )}
            </div>
          );
        })}

      {/* Draggable PdfCraft Signature Stamps */}
      {pageAnnotations
        .filter((a): a is Extract<PdfAnnotation, { kind: 'signature' }> => a.kind === 'signature')
        .map((sig) => (
          <div
            key={sig.id}
            data-annotation-ui="true"
            data-testid={`pdf-signature-${sig.id}`}
            style={{
              left: `${sig.x * 100}%`,
              top: `${sig.y * 100}%`,
              width: `${sig.width * 100}%`,
              height: `${sig.height * 100}%`,
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              if (tool === 'eraser') {
                onDeleteAnnotation(sig.id);
                return;
              }
              const layerEl = layerRef.current;
              if (!layerEl) return;
              const layerRect = layerEl.getBoundingClientRect();
              const startX = e.clientX;
              const startY = e.clientY;
              const origX = sig.x;
              const origY = sig.y;

              const onMove = (me: PointerEvent) => {
                const dx = (me.clientX - startX) / Math.max(1, layerRect.width);
                const dy = (me.clientY - startY) / Math.max(1, layerRect.height);
                onUpdateAnnotation(sig.id, {
                  x: clamp01(Math.min(1 - sig.width, origX + dx)),
                  y: clamp01(Math.min(1 - sig.height, origY + dy)),
                });
              };
              const onUp = () => {
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
              };
              window.addEventListener('pointermove', onMove);
              window.addEventListener('pointerup', onUp);
            }}
            className="group absolute pointer-events-auto cursor-move rounded border border-transparent hover:border-[#2B6E5C]/55 hover:bg-white/40 transition-colors flex items-center justify-center select-none"
          >
            {sig.typedText ? (
              <svg
                viewBox="0 0 260 64"
                preserveAspectRatio="xMidYMid meet"
                className="w-full h-full pointer-events-none"
                aria-label={`文字签名：${sig.typedText}`}
              >
                <text
                  x="130"
                  y="44"
                  textAnchor="middle"
                  fill={sig.color}
                  fontFamily="Georgia, 'Times New Roman', serif"
                  fontStyle="italic"
                  fontSize="30"
                >
                  {sig.typedText}
                </text>
              </svg>
            ) : (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="w-full h-full pointer-events-none"
              >
                {sig.strokes.map((stroke, idx) => (
                  <polyline
                    key={idx}
                    points={stroke.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
                    fill="none"
                    stroke={sig.color}
                    strokeWidth={sig.strokeWidth}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}
              </svg>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteAnnotation(sig.id);
              }}
              aria-label="删除签名"
              className="opacity-0 group-hover:opacity-100 absolute -top-2.5 -right-2.5 w-5 h-5 rounded-full bg-white dark:bg-[#1A1D24] border border-[#DCD8CD] dark:border-[#2E3240] text-[#5C5952] hover:text-rose-600 flex items-center justify-center shadow-xs transition-opacity"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        ))}
    </div>
  );
};
