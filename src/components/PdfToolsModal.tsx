import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Eraser,
  FileCheck2,
  History,
  Info,
  PenTool,
  RotateCcw,
  ShieldCheck,
  Stamp,
  X,
} from 'lucide-react';
import type {
  PdfDocumentProperties,
  PdfFormFieldInfo,
  PdfMetadataEditable,
  PdfRevisionCheckpoint,
  PdfSanitizeOptions,
  PdfSignatureAnnotation,
  PdfWatermarkOptions,
  WorkspaceFile,
} from '../types';
import { pdfEngine } from '../services/pdfEngine';
import { fileService } from '../services/fileService';
import { formatFileSize } from '../utils/pdfAnnotations';
import { normalizeSignatureStrokes } from '../utils/pdfCraftUtils';
import { createRuntimeId } from '../utils/paneTree';

export type PdfToolsTab = 'properties' | 'forms' | 'signature' | 'watermark' | 'sanitize';

interface PdfToolsModalProps {
  file: WorkspaceFile;
  currentPage: number;
  initialTab?: PdfToolsTab;
  onClose: () => void;
  onApplyPdfBytes: (
    fileId: string,
    nextBytes: Uint8Array,
    pageCount: number,
    checkpointLabel: string
  ) => void;
  onRestoreCheckpoint: (fileId: string, checkpoint: PdfRevisionCheckpoint) => void;
  onPlaceSignature: (signature: PdfSignatureAnnotation) => void;
  onClearWorkspaceAnnotations?: () => void;
  onNotify: (message: string) => void;
}

const SIGNATURE_INKS = [
  { name: '深蓝墨水', hex: '#1E3A8A' },
  { name: '炭黑墨水', hex: '#1C1B18' },
  { name: '朱红印章', hex: '#B91C1C' },
] as const;

export const PdfToolsModal: React.FC<PdfToolsModalProps> = ({
  file,
  currentPage,
  initialTab = 'properties',
  onClose,
  onApplyPdfBytes,
  onRestoreCheckpoint,
  onPlaceSignature,
  onClearWorkspaceAnnotations,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<PdfToolsTab>(initialTab);
  const [busy, setBusy] = useState<string | null>(null);

  // Properties & Metadata state
  const [docProps, setDocProps] = useState<PdfDocumentProperties | null>(null);
  const [metaDraft, setMetaDraft] = useState<PdfMetadataEditable>({
    title: '',
    author: '',
    subject: '',
    keywords: '',
    creator: '',
  });

  // Interactive AcroForm state
  const [formFields, setFormFields] = useState<PdfFormFieldInfo[]>([]);
  const [formValues, setFormValues] = useState<Record<string, string | boolean>>({});
  const [flattenOnSave, setFlattenOnSave] = useState<boolean>(false);

  // Signature Studio state
  const [sigMode, setSigMode] = useState<'draw' | 'type'>('draw');
  const [sigColor, setSigColor] = useState<string>(SIGNATURE_INKS[0].hex);
  const [typedSig, setTypedSig] = useState<string>('Folio Reviewer');
  const [rawStrokes, setRawStrokes] = useState<Array<Array<{ x: number; y: number }>>>([]);
  const drawingSigRef = useRef<boolean>(false);
  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Watermark & Header/Footer state
  const [wmOptions, setWmOptions] = useState<PdfWatermarkOptions>({
    watermarkText: 'CONFIDENTIAL',
    watermarkColor: '#3B5BDB',
    watermarkOpacity: 0.16,
    watermarkAngle: -38,
    watermarkFontSize: 44,
    headerText: '',
    footerText: 'Folio Workbench',
    includePageNumbers: true,
  });

  // Sanitize / Preflight state
  const [sanitizeOpts, setSanitizeOpts] = useState<PdfSanitizeOptions>({
    stripMetadata: true,
    flattenForms: true,
    stripEmbeddedAnnotations: false,
  });
  const [alsoClearWorkbenchAnns, setAlsoClearWorkbenchAnns] = useState<boolean>(false);

  // Inspect document metadata and AcroForm fields through decoupled IPdfEngine
  useEffect(() => {
    if (!file.pdfBytes) return;
    let cancelled = false;
    const bytes = file.pdfBytes;

    Promise.all([
      pdfEngine.inspectDocumentInfo(bytes),
      pdfEngine.inspectFormFields(bytes),
    ])
      .then(([info, fields]) => {
        if (cancelled) return;
        setDocProps(info);
        setMetaDraft({
          title: info.title,
          author: info.author,
          subject: info.subject,
          keywords: info.keywords,
          creator: info.creator,
        });
        setFormFields(fields);
        const initialValues: Record<string, string | boolean> = {};
        for (const f of fields) {
          initialValues[f.name] = f.value;
        }
        setFormValues(initialValues);
      })
      .catch(() => {
        // Ignore inspection failure on non-standard PDFs
      });

    return () => {
      cancelled = true;
    };
  }, [file.pdfBytes, file.revision]);

  // Repaint signature pad canvas cleanly whenever strokes or color change
  useEffect(() => {
    if (activeTab !== 'signature' || sigMode !== 'draw') return;
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Subtle baseline guide
    ctx.strokeStyle = 'rgba(138, 134, 125, 0.28)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(24, canvas.height - 28);
    ctx.lineTo(canvas.width - 24, canvas.height - 28);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = sigColor;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of rawStrokes) {
      if (stroke.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(stroke[0].x, stroke[0].y);
      for (let i = 1; i < stroke.length; i += 1) {
        ctx.lineTo(stroke[i].x, stroke[i].y);
      }
      ctx.stroke();
    }
  }, [activeTab, rawStrokes, sigColor, sigMode]);

  const getSigPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handleSaveMetadata = async () => {
    if (!file.pdfBytes) return;
    setBusy('正在写入 PDF 元数据...');
    try {
      const nextBytes = await pdfEngine.updateDocumentMetadata(file.pdfBytes, metaDraft);
      onApplyPdfBytes(
        file.id,
        nextBytes,
        docProps?.pageCount ?? file.pdfPageCount ?? 1,
        '更新文档属性'
      );
      onNotify('已写入 PDF 文档属性与元数据（已自动保存上一版本快照）');
    } finally {
      setBusy(null);
    }
  };

  const handleApplyFormValues = async () => {
    if (!file.pdfBytes) return;
    setBusy(flattenOnSave ? '正在填写并压平表单...' : '正在写入表单字段...');
    try {
      const nextBytes = await pdfEngine.applyFormFieldValues(
        file.pdfBytes,
        formValues,
        flattenOnSave
      );
      onApplyPdfBytes(
        file.id,
        nextBytes,
        docProps?.pageCount ?? file.pdfPageCount ?? 1,
        flattenOnSave ? '填写并压平表单' : '更新表单内容'
      );
      onNotify(
        flattenOnSave
          ? '表单已填写并永久压平写入 PDF'
          : '表单字段已更新至当前 PDF'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleInsertSignature = () => {
    if (sigMode === 'type') {
      const clean = typedSig.trim();
      if (!clean) {
        onNotify('请输入签名文字');
        return;
      }
      onPlaceSignature({
        id: createRuntimeId('ann-sig'),
        kind: 'signature',
        pageNumber: currentPage,
        x: 0.56,
        y: 0.78,
        width: 0.3,
        height: 0.085,
        strokes: [],
        typedText: clean,
        color: sigColor,
        strokeWidth: 2.6,
        createdAt: Date.now(),
      });
      onNotify(`已将签名放置到第 ${currentPage} 页（可拖动调整位置）`);
      onClose();
      return;
    }

    const canvas = sigCanvasRef.current;
    const normalized = normalizeSignatureStrokes(
      rawStrokes,
      canvas?.width ?? 420,
      canvas?.height ?? 140
    );
    if (normalized.length === 0) {
      onNotify('请先在签名板上手写绘制签名，或切换为「文字签名」');
      return;
    }
    onPlaceSignature({
      id: createRuntimeId('ann-sig'),
      kind: 'signature',
      pageNumber: currentPage,
      x: 0.56,
      y: 0.78,
      width: 0.3,
      height: 0.1,
      strokes: normalized,
      color: sigColor,
      strokeWidth: 2.8,
      createdAt: Date.now(),
    });
    onNotify(`已将手写签名放置到第 ${currentPage} 页（可拖动调整位置）`);
    onClose();
  };

  const handleApplyWatermark = async () => {
    if (!file.pdfBytes) return;
    if (
      !wmOptions.watermarkText.trim() &&
      !wmOptions.headerText.trim() &&
      !wmOptions.footerText.trim() &&
      !wmOptions.includePageNumbers
    ) {
      onNotify('请至少填写水印文本、页眉或页脚中的一项');
      return;
    }
    setBusy('正在为全部页面写入水印与页码...');
    try {
      const nextBytes = await pdfEngine.applyWatermarkAndHeaderFooter(
        file.pdfBytes,
        wmOptions
      );
      onApplyPdfBytes(
        file.id,
        nextBytes,
        docProps?.pageCount ?? file.pdfPageCount ?? 1,
        wmOptions.watermarkText.trim()
          ? `水印：${wmOptions.watermarkText.trim().slice(0, 14)}`
          : '添加页眉/页脚'
      );
      onNotify('已为全部页面应用水印与页眉页脚');
      onClose();
    } finally {
      setBusy(null);
    }
  };

  const handleRunSanitize = async (mode: 'apply' | 'export') => {
    if (!file.pdfBytes) return;
    setBusy('正在执行隐私预检与脱敏清理...');
    try {
      const { bytes: cleanBytes, removedSummary } = await pdfEngine.sanitizePdf(
        file.pdfBytes,
        sanitizeOpts
      );
      if (mode === 'export') {
        const baseName = file.name.replace(/\.pdf$/i, '');
        await fileService.savePdf(`${baseName}_脱敏副本.pdf`, cleanBytes);
        onNotify(
          removedSummary.length > 0
            ? `已导出脱敏副本（${removedSummary.length} 项已清理）`
            : '已导出脱敏副本'
        );
      } else {
        onApplyPdfBytes(
          file.id,
          cleanBytes,
          docProps?.pageCount ?? file.pdfPageCount ?? 1,
          '隐私脱敏清理'
        );
        if (alsoClearWorkbenchAnns && onClearWorkspaceAnnotations) {
          onClearWorkspaceAnnotations();
        }
        onNotify(
          removedSummary.length > 0
            ? `隐私清理完成：${removedSummary[0]}`
            : '已完成隐私清理'
        );
        onClose();
      }
    } finally {
      setBusy(null);
    }
  };

  const checkpoints = file.pdfCheckpoints ?? [];

  const tabs: Array<{ id: PdfToolsTab; label: string; icon: React.ReactNode }> = [
    { id: 'properties', label: '属性与版本', icon: <Info className="w-3.5 h-3.5" /> },
    {
      id: 'forms',
      label: `表单 (${formFields.length})`,
      icon: <FileCheck2 className="w-3.5 h-3.5" />,
    },
    { id: 'signature', label: '手写签名', icon: <PenTool className="w-3.5 h-3.5" /> },
    { id: 'watermark', label: '水印与页码', icon: <Stamp className="w-3.5 h-3.5" /> },
    { id: 'sanitize', label: '隐私清理', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="PDF 工具箱与文档检查器"
      data-testid="pdf-tools-modal"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-xl border border-[#DEDAD0] dark:border-[#2C303D] bg-[#FAF9F5] dark:bg-[#171920] shadow-2xl overflow-hidden flex flex-col max-h-[86vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#E5E2D9] dark:border-[#252936] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#1C1B18] dark:text-[#ECEEF2] truncate">
              PDF 工具箱 · {file.name}
            </h2>
            <p className="text-[11px] text-[#7A776F] dark:text-[#8E95A5] font-mono tabular-nums mt-0.5">
              {docProps
                ? `${docProps.pageCount} 页 · ${docProps.pageSizeLabel} · ${formatFileSize(docProps.fileSizeBytes)} · ${docProps.formFieldCount} 表单字段`
                : '正在读取 PDF 结构信息...'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭 PDF 工具箱"
            className="p-1.5 rounded-lg text-[#6E6B63] dark:text-[#8E95A5] hover:bg-[#ECEAE2] dark:hover:bg-[#232631] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Clean Segmented Tabs */}
        <div
          className="px-4 pt-2.5 pb-2 border-b border-[#EAE7DF] dark:border-[#222530] flex items-center gap-1 overflow-x-auto bg-[#F5F3EC] dark:bg-[#14161C]"
          role="tablist"
          aria-label="PDF 工具分类"
        >
          {tabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white dark:bg-[#20232E] text-[#1C1B18] dark:text-white shadow-2xs border border-[#E2DFD7] dark:border-[#303546]'
                    : 'text-[#66635B] dark:text-[#8E95A5] hover:text-[#1C1B18] dark:hover:text-white border border-transparent'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {busy && (
          <div className="px-4 py-2 text-xs text-[#2B6E5C] dark:text-[#6EE7B7] bg-[#2B6E5C]/8 border-b border-[#2B6E5C]/15">
            {busy}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {/* TAB 1: Properties, Metadata Editor & Fearless Revision Checkpoints */}
          {activeTab === 'properties' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs border-b border-[#EAE7DF] dark:border-[#242733] pb-3.5">
                <div>
                  <div className="text-[11px] text-[#7A776F] dark:text-[#868D9E]">页面规格</div>
                  <div className="font-mono tabular-nums text-[#1C1B18] dark:text-[#ECEEF2] mt-0.5">
                    {docProps ? `${docProps.pageCount} 页 · ${docProps.pageSizeLabel}` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#7A776F] dark:text-[#868D9E]">目录书签</div>
                  <div className="text-[#1C1B18] dark:text-[#ECEEF2] mt-0.5">
                    {docProps?.hasOutlines ? '已嵌入书签' : '无嵌入书签'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#7A776F] dark:text-[#868D9E]">交互表单</div>
                  <div className="font-mono tabular-nums text-[#1C1B18] dark:text-[#ECEEF2] mt-0.5">
                    {docProps ? `${docProps.formFieldCount} 个字段` : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#7A776F] dark:text-[#868D9E]">底层对象</div>
                  <div className="font-mono tabular-nums text-[#1C1B18] dark:text-[#ECEEF2] mt-0.5">
                    {docProps ? `${docProps.embeddedAnnotationCount} 个批注对象` : '—'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#4F4D46] dark:text-[#B4BAC8]">
                    文档标题 (Title)
                  </span>
                  <input
                    type="text"
                    value={metaDraft.title}
                    onChange={(e) => setMetaDraft({ ...metaDraft, title: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[#DCD8CD] dark:border-[#2E3240] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#2B6E5C]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#4F4D46] dark:text-[#B4BAC8]">
                    作者 (Author)
                  </span>
                  <input
                    type="text"
                    value={metaDraft.author}
                    onChange={(e) => setMetaDraft({ ...metaDraft, author: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[#DCD8CD] dark:border-[#2E3240] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#2B6E5C]"
                  />
                </label>
                <label className="block space-y-1 sm:col-span-2">
                  <span className="text-xs font-medium text-[#4F4D46] dark:text-[#B4BAC8]">
                    主题摘要 (Subject)
                  </span>
                  <input
                    type="text"
                    value={metaDraft.subject}
                    onChange={(e) => setMetaDraft({ ...metaDraft, subject: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[#DCD8CD] dark:border-[#2E3240] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#2B6E5C]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#4F4D46] dark:text-[#B4BAC8]">
                    关键词 (逗号分隔)
                  </span>
                  <input
                    type="text"
                    value={metaDraft.keywords}
                    onChange={(e) => setMetaDraft({ ...metaDraft, keywords: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[#DCD8CD] dark:border-[#2E3240] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#2B6E5C]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#4F4D46] dark:text-[#B4BAC8]">
                    创建工具 (Creator)
                  </span>
                  <input
                    type="text"
                    value={metaDraft.creator}
                    onChange={(e) => setMetaDraft({ ...metaDraft, creator: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[#DCD8CD] dark:border-[#2E3240] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#2B6E5C]"
                  />
                </label>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={handleSaveMetadata}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1C1B18] text-white dark:bg-[#ECEEF2] dark:text-[#121316] hover:opacity-90 disabled:opacity-45"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>写入文档元数据</span>
                </button>
              </div>

              {/* Fearless Revision Checkpoints */}
              <div className="pt-3 border-t border-[#EAE7DF] dark:border-[#242733] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#3B3934] dark:text-[#D5DAE5]">
                    <History className="w-3.5 h-3.5" />
                    <span>安全版本快照（保留原始字节，随时回滚）</span>
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-[#7A776F] dark:text-[#868D9E]">
                    当前修订 v{file.revision}
                  </span>
                </div>
                {checkpoints.length === 0 ? (
                  <p className="text-xs text-[#8A867D] dark:text-[#747B8C]">
                    尚未产生修订快照。执行页面编辑、水印、表单填写或元数据写入时会自动保留修改前字节快照。
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {checkpoints.map((cp) => (
                      <div
                        key={cp.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-[#E5E2D9] dark:border-[#262A36] bg-white dark:bg-[#1B1E26] text-xs"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-medium text-[#1C1B18] dark:text-[#ECEEF2]">
                            {cp.label}
                          </span>
                          <span className="ml-2 text-[11px] font-mono tabular-nums text-[#7A776F] dark:text-[#8E95A5]">
                            {cp.pageCount} 页 · {formatFileSize(cp.bytes.byteLength)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onRestoreCheckpoint(file.id, cp);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded text-[#2B6E5C] dark:text-[#6EE7B7] hover:bg-[#2B6E5C]/10 shrink-0 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>恢复此版本</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Interactive AcroForm Inspector & Filler */}
          {activeTab === 'forms' && (
            <div className="space-y-3.5">
              {formFields.length === 0 ? (
                <div className="py-8 text-center space-y-1.5">
                  <p className="text-sm font-medium text-[#3B3934] dark:text-[#D5DAE5]">
                    当前 PDF 未检测到交互式 AcroForm 表单字段
                  </p>
                  <p className="text-xs text-[#7A776F] dark:text-[#868D9E]">
                    打开包含文本域、复选框或下拉菜单的 PDF（或内置示例 PDF 第 6 页）即可在此直接填写与压平。
                  </p>
                </div>
              ) : (
                <>
                  <p className="text-xs text-[#6E6B63] dark:text-[#8E95A5]">
                    检测到 {formFields.length} 个 PDF 原生交互表单字段（修改后将直接写入 PDF 表单域；勾选「压平」可锁定为静态内容）。
                  </p>
                  <div className="space-y-2.5">
                    {formFields.map((field) => (
                      <div
                        key={field.name}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E5E2D9] dark:border-[#262A36] bg-white dark:bg-[#1B1E26]"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#1C1B18] dark:text-[#ECEEF2] font-mono">
                            {field.name}
                          </div>
                          <div className="text-[11px] text-[#7A776F] dark:text-[#868D9E]">
                            {field.kind === 'text'
                              ? '文本输入框'
                              : field.kind === 'checkbox'
                                ? '复选框'
                                : field.kind === 'dropdown'
                                  ? '下拉选择'
                                  : field.kind === 'radio'
                                    ? '单选组'
                                    : '只读字段'}
                          </div>
                        </div>

                        {field.kind === 'checkbox' ? (
                          <label className="inline-flex items-center gap-2 text-xs text-[#1C1B18] dark:text-[#ECEEF2] cursor-pointer">
                            <input
                              type="checkbox"
                              aria-label={`表单复选框 ${field.name}`}
                              disabled={field.readOnly}
                              checked={Boolean(formValues[field.name])}
                              onChange={(e) =>
                                setFormValues((prev) => ({
                                  ...prev,
                                  [field.name]: e.target.checked,
                                }))
                              }
                              className="w-4 h-4 accent-[#2B6E5C]"
                            />
                            <span>{formValues[field.name] ? '已勾选' : '未勾选'}</span>
                          </label>
                        ) : field.kind === 'dropdown' || field.kind === 'radio' ? (
                          <select
                            aria-label={`表单选择 ${field.name}`}
                            disabled={field.readOnly}
                            value={String(formValues[field.name] ?? '')}
                            onChange={(e) =>
                              setFormValues((prev) => ({
                                ...prev,
                                [field.name]: e.target.value,
                              }))
                            }
                            className="px-2.5 py-1.5 text-xs rounded-md border border-[#DCD8CD] dark:border-[#2E3240] bg-[#FAF9F6] dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] min-w-[180px]"
                          >
                            {(field.options ?? []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            aria-label={`表单字段 ${field.name}`}
                            disabled={field.readOnly}
                            value={String(formValues[field.name] ?? '')}
                            onChange={(e) =>
                              setFormValues((prev) => ({
                                ...prev,
                                [field.name]: e.target.value,
                              }))
                            }
                            placeholder="输入 ASCII 文本值..."
                            className="px-2.5 py-1.5 text-xs rounded-md border border-[#DCD8CD] dark:border-[#2E3240] bg-[#FAF9F6] dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] min-w-[210px] focus:outline-none focus:border-[#2B6E5C]"
                          />
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <label className="inline-flex items-center gap-2 text-xs text-[#4F4D46] dark:text-[#B4BAC8] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={flattenOnSave}
                        onChange={(e) => setFlattenOnSave(e.target.checked)}
                        className="accent-[#2B6E5C]"
                      />
                      <span>写入同时压平表单（防止后续篡改）</span>
                    </label>
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={handleApplyFormValues}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#2B6E5C] text-white hover:opacity-95 disabled:opacity-45"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>写入 PDF 表单</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 3: Fill & Sign Signature Pad */}
          {activeTab === 'signature' && (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center p-0.5 rounded-lg bg-[#EAE7DF] dark:bg-[#20232E]">
                  <button
                    type="button"
                    onClick={() => setSigMode('draw')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                      sigMode === 'draw'
                        ? 'bg-white dark:bg-[#14161C] text-[#1C1B18] dark:text-white shadow-2xs'
                        : 'text-[#66635B] dark:text-[#8E95A5]'
                    }`}
                  >
                    手绘签名
                  </button>
                  <button
                    type="button"
                    onClick={() => setSigMode('type')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                      sigMode === 'type'
                        ? 'bg-white dark:bg-[#14161C] text-[#1C1B18] dark:text-white shadow-2xs'
                        : 'text-[#66635B] dark:text-[#8E95A5]'
                    }`}
                  >
                    文字签名
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-[#7A776F] dark:text-[#8E95A5]">墨水颜色</span>
                  {SIGNATURE_INKS.map((ink) => (
                    <button
                      key={ink.hex}
                      type="button"
                      aria-label={ink.name}
                      title={ink.name}
                      onClick={() => setSigColor(ink.hex)}
                      style={{ backgroundColor: ink.hex }}
                      className={`w-4 h-4 rounded-full transition-transform ${
                        sigColor === ink.hex
                          ? 'ring-2 ring-offset-1 ring-[#2B6E5C] dark:ring-[#6EE7B7] scale-110'
                          : 'hover:scale-105'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {sigMode === 'draw' ? (
                <div className="space-y-2">
                  <div className="rounded-lg border border-[#DCD8CD] dark:border-[#2E3240] bg-white overflow-hidden">
                    <canvas
                      ref={sigCanvasRef}
                      width={540}
                      height={150}
                      aria-label="手写签名画板"
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        drawingSigRef.current = true;
                        const pt = getSigPoint(e);
                        setRawStrokes((prev) => [...prev, [pt]]);
                      }}
                      onPointerMove={(e) => {
                        if (!drawingSigRef.current) return;
                        const pt = getSigPoint(e);
                        setRawStrokes((prev) => {
                          if (prev.length === 0) return [[pt]];
                          const copy = [...prev];
                          copy[copy.length - 1] = [...copy[copy.length - 1], pt];
                          return copy;
                        });
                      }}
                      onPointerUp={(e) => {
                        drawingSigRef.current = false;
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        }
                      }}
                      className="w-full h-[150px] block cursor-crosshair touch-none"
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#7A776F] dark:text-[#868D9E]">
                    <span>在上方签名板中用鼠标或触控笔书写矢量签名</span>
                    <button
                      type="button"
                      onClick={() => setRawStrokes([])}
                      className="inline-flex items-center gap-1 hover:text-[#1C1B18] dark:hover:text-white"
                    >
                      <Eraser className="w-3 h-3" />
                      <span>清空重签</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <input
                    type="text"
                    aria-label="输入签名文字"
                    value={typedSig}
                    onChange={(e) => setTypedSig(e.target.value)}
                    placeholder="输入姓名或签署标识..."
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#DCD8CD] dark:border-[#2E3240] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#2B6E5C]"
                  />
                  <div className="h-24 rounded-lg border border-[#E5E2D9] dark:border-[#262A36] bg-white flex items-center justify-center px-4">
                    <span
                      style={{ color: sigColor }}
                      className="text-3xl italic font-serif tracking-wide select-none"
                    >
                      {typedSig || 'Signature Preview'}
                    </span>
                  </div>
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={handleInsertSignature}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-[#2B6E5C] text-white hover:opacity-95"
                >
                  <PenTool className="w-3.5 h-3.5" />
                  <span>放置签名到第 {currentPage} 页</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 4: Watermark, Header & Page Numbers */}
          {activeTab === 'watermark' && (
            <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
              <div className="md:col-span-3 space-y-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#4F4D46] dark:text-[#B4BAC8]">
                    斜向/居中水印文本 (ASCII)
                  </span>
                  <input
                    type="text"
                    aria-label="水印文本"
                    value={wmOptions.watermarkText}
                    onChange={(e) =>
                      setWmOptions({ ...wmOptions, watermarkText: e.target.value })
                    }
                    placeholder="例如 CONFIDENTIAL / DRAFT / REVIEW"
                    className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[#DCD8CD] dark:border-[#2E3240] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none focus:border-[#2B6E5C]"
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs text-[#66635B] dark:text-[#9CA3B4]">
                      不透明度 ({Math.round(wmOptions.watermarkOpacity * 100)}%)
                    </span>
                    <input
                      type="range"
                      min={0.06}
                      max={0.6}
                      step={0.02}
                      value={wmOptions.watermarkOpacity}
                      onChange={(e) =>
                        setWmOptions({
                          ...wmOptions,
                          watermarkOpacity: Number(e.target.value),
                        })
                      }
                      className="w-full accent-[#2B6E5C]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#66635B] dark:text-[#9CA3B4]">
                      旋转角度 ({wmOptions.watermarkAngle}°)
                    </span>
                    <input
                      type="range"
                      min={-60}
                      max={60}
                      step={2}
                      value={wmOptions.watermarkAngle}
                      onChange={(e) =>
                        setWmOptions({
                          ...wmOptions,
                          watermarkAngle: Number(e.target.value),
                        })
                      }
                      className="w-full accent-[#2B6E5C]"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs text-[#66635B] dark:text-[#9CA3B4]">
                      页眉文本（支持 {'{page}'}/{'{total}'}）
                    </span>
                    <input
                      type="text"
                      value={wmOptions.headerText}
                      onChange={(e) =>
                        setWmOptions({ ...wmOptions, headerText: e.target.value })
                      }
                      placeholder="留空则不添加页眉"
                      className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[#DCD8CD] dark:border-[#2E3240] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#66635B] dark:text-[#9CA3B4]">
                      页脚文本
                    </span>
                    <input
                      type="text"
                      value={wmOptions.footerText}
                      onChange={(e) =>
                        setWmOptions({ ...wmOptions, footerText: e.target.value })
                      }
                      placeholder="例如 Page {page} of {total}"
                      className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[#DCD8CD] dark:border-[#2E3240] bg-white dark:bg-[#12141A] text-[#1C1B18] dark:text-[#ECEEF2]"
                    />
                  </label>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-[#4F4D46] dark:text-[#B4BAC8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wmOptions.includePageNumbers}
                    onChange={(e) =>
                      setWmOptions({ ...wmOptions, includePageNumbers: e.target.checked })
                    }
                    className="accent-[#2B6E5C]"
                  />
                  <span>页脚自动附加动态页码（1 / {docProps?.pageCount ?? file.pdfPageCount ?? 1}）</span>
                </label>
              </div>

              {/* Live Mini Page Preview */}
              <div className="md:col-span-2 flex flex-col items-center justify-between gap-3">
                <div className="relative w-40 aspect-[1/1.38] rounded-lg border border-[#DCD8CD] dark:border-[#2E3240] bg-white shadow-sm overflow-hidden flex flex-col justify-between p-2.5 select-none">
                  <div className="text-[7px] text-center text-[#6E6B63] truncate h-3">
                    {wmOptions.headerText.replace(/\{page\}/gi, '1').replace(/\{total\}/gi, String(docProps?.pageCount ?? 6))}
                  </div>
                  <div className="space-y-1.5 px-1 opacity-30">
                    <div className="h-1.5 w-3/4 bg-[#9A968D] rounded" />
                    <div className="h-1 w-full bg-[#B4B0A6] rounded" />
                    <div className="h-1 w-5/6 bg-[#B4B0A6] rounded" />
                    <div className="h-1 w-full bg-[#B4B0A6] rounded" />
                  </div>
                  {wmOptions.watermarkText.trim() && (
                    <div
                      style={{
                        color: wmOptions.watermarkColor,
                        opacity: wmOptions.watermarkOpacity,
                        transform: `translate(-50%, -50%) rotate(${-wmOptions.watermarkAngle}deg)`,
                      }}
                      className="absolute left-1/2 top-1/2 font-bold text-sm tracking-wider whitespace-nowrap pointer-events-none"
                    >
                      {wmOptions.watermarkText}
                    </div>
                  )}
                  <div className="text-[7px] text-center text-[#6E6B63] truncate h-3">
                    {[
                      wmOptions.footerText,
                      wmOptions.includePageNumbers
                        ? `1 / ${docProps?.pageCount ?? 6}`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' | ')}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={handleApplyWatermark}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#2B6E5C] text-white hover:opacity-95 disabled:opacity-45"
                >
                  <Stamp className="w-3.5 h-3.5" />
                  <span>应用到全部页面</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 5: PdfCraft Privacy Preflight & Sanitization */}
          {activeTab === 'sanitize' && (
            <div className="space-y-3.5">
              <p className="text-xs text-[#5C5952] dark:text-[#A4ABB9] leading-relaxed">
                分享或归档 PDF 前，可执行预检脱敏清理以移除作者元数据、压平可编辑表单及隐藏批注对象。
              </p>

              <div className="space-y-2">
                <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-[#E5E2D9] dark:border-[#262A36] bg-white dark:bg-[#1B1E26] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sanitizeOpts.stripMetadata}
                    onChange={(e) =>
                      setSanitizeOpts({ ...sanitizeOpts, stripMetadata: e.target.checked })
                    }
                    className="mt-0.5 accent-[#2B6E5C]"
                  />
                  <div className="text-xs">
                    <div className="font-medium text-[#1C1B18] dark:text-[#ECEEF2]">
                      清除全部文档元数据
                    </div>
                    <div className="text-[11px] text-[#7A776F] dark:text-[#868D9E] mt-0.5">
                      清空 Title、Author、Subject、Keywords、Creator 等身份属性（当前作者：{docProps?.author || '无'}）
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-[#E5E2D9] dark:border-[#262A36] bg-white dark:bg-[#1B1E26] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sanitizeOpts.flattenForms}
                    onChange={(e) =>
                      setSanitizeOpts({ ...sanitizeOpts, flattenForms: e.target.checked })
                    }
                    className="mt-0.5 accent-[#2B6E5C]"
                  />
                  <div className="text-xs">
                    <div className="font-medium text-[#1C1B18] dark:text-[#ECEEF2]">
                      压平交互式表单字段（检测到 {docProps?.formFieldCount ?? 0} 个）
                    </div>
                    <div className="text-[11px] text-[#7A776F] dark:text-[#868D9E] mt-0.5">
                      将可编辑文本框与复选框固化为页面静态矢量内容，防止接收方改动
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-[#E5E2D9] dark:border-[#262A36] bg-white dark:bg-[#1B1E26] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sanitizeOpts.stripEmbeddedAnnotations}
                    onChange={(e) =>
                      setSanitizeOpts({
                        ...sanitizeOpts,
                        stripEmbeddedAnnotations: e.target.checked,
                      })
                    }
                    className="mt-0.5 accent-[#2B6E5C]"
                  />
                  <div className="text-xs">
                    <div className="font-medium text-[#1C1B18] dark:text-[#ECEEF2]">
                      移除底层隐藏批注 / 控件对象（检测到 {docProps?.embeddedAnnotationCount ?? 0} 个）
                    </div>
                    <div className="text-[11px] text-[#7A776F] dark:text-[#868D9E] mt-0.5">
                      清理每页的 PDF /Annots 字典对象，去除遗留批注与交互控件
                    </div>
                  </div>
                </label>

                {(file.annotations?.length ?? 0) > 0 && (
                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-[#E5E2D9] dark:border-[#262A36] bg-white dark:bg-[#1B1E26] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={alsoClearWorkbenchAnns}
                      onChange={(e) => setAlsoClearWorkbenchAnns(e.target.checked)}
                      className="mt-0.5 accent-[#2B6E5C]"
                    />
                    <div className="text-xs">
                      <div className="font-medium text-[#1C1B18] dark:text-[#ECEEF2]">
                        同时清空工作台中的 {file.annotations?.length} 条阅读批注
                      </div>
                    </div>
                  </label>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => handleRunSanitize('export')}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-[#D8D4C9] dark:border-[#2E3240] text-[#3B3934] dark:text-[#D5DAE5] hover:bg-[#EFECE4] dark:hover:bg-[#232631] disabled:opacity-45"
                >
                  导出脱敏副本
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => handleRunSanitize('apply')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1C1B18] text-white dark:bg-[#ECEEF2] dark:text-[#121316] hover:opacity-90 disabled:opacity-45"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>应用到当前文档</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
