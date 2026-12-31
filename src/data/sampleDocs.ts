export const SAMPLE_MARKDOWN_TITLE = '阅读笔记与数学推导.md';

export const SAMPLE_MARKDOWN_CONTENT = `# Folio 对照阅读笔记

欢迎使用 **Folio** —— 极简克制的本地 PDF + Markdown 对等分屏工作台。右侧支持 *Typora / Vialo* 风格的无缝实时编辑，点击任意段落或公式即可展开源码编辑，离开后自动渲染；按 \`Ctrl+/\` 可随时切换纯文本源码视图。

## 1. 无主次对等分屏约束

在对照阅读论文与整理笔记时，窗格之间应当完全平等：

- 每个窗格都拥有独立的顶部标签栏，仅全局维护一个 \`activePaneId\`。
- 点击左侧边栏文件、新建笔记或拖入外部 \`.pdf\` / \`.md\` 文件时，**严格只在当前聚焦窗格打开**，绝不抢占或打乱现有左右窗格顺序。
- 支持顶部一键切换 **锁定窗格顺序** 与 **双窗格同步滚动**。

> 架构说明：所有底层文件读写与 PDF 渲染均已解耦在 \`src/services/fileService.ts\` 与 \`src/services/pdfEngine.ts\` 中，后续迁移至 Tauri v2 + Rust MuPDF 时无需改动 UI 层代码。

## 2. 数学公式与坐标推导

行内公式示例：当视口缩放比为 $s \\in [0.5, 3.0]$ 且屏幕像素比为 $d = \\text{devicePixelRatio}$ 时，单页 RGBA 纹理内存占用约为 $M = 4 \\cdot W \\cdot H \\cdot s^2 d^2$。

在 PDF 页面裁剪（CropBox）中，需要将浏览器左上角归一化坐标 $(x, y, w, h)$ 映射回 PDF 左下角坐标系：

$$
\\begin{aligned}
x_{\\text{pdf}} &= x_0 + x \\cdot W, \\quad w_{\\text{pdf}} = w \\cdot W \\\\
y_{\\text{pdf}} &= y_0 + (1 - y - h) \\cdot H, \\quad h_{\\text{pdf}} = h \\cdot H
\\end{aligned}
$$

以及经典高斯积分用于验证 KaTeX 块级排版效果：

$$
\\int_{-\\infty}^{+\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}
$$

## 3. 内存与后台休眠策略对比

| 策略阶段 | 活跃 Canvas 数 | 预计显存/内存 | 切回恢复延迟 |
| --- | --- | --- | --- |
| 全量预渲染（500 页） | 500 | ~2.4 GB | 0 ms |
| 视口虚拟化（±2 页） | ≤ 5 | ~24 MB | < 35 ms |
| 后台标签页自动休眠 | 0（已释放） | < 0.2 MB 快照 | < 45 ms |

## 4. 离线 Mermaid 流程图渲染

在任意代码块中标记 \`mermaid\`，即可离线实时渲染流程图、时序图或思维导图，支持一键展开源码或切换至「分屏」实时对照编辑：

\`\`\`mermaid
graph TD
  A[打开本地 PDF / EPUB / Markdown] --> B{选择阅读模式}
  B -->|对照研读| C[无主次对等分屏 + 同步滚动]
  B -->|专注写作| D[禅模式 / Raw-Split-Live 切换]
  C --> E[四边停靠批注 + 一键导出笔记]
\`\`\`

## 5. Tauri v2 接入接口示例

\`\`\`ts
// 仅需替换实现类，无需修改任何 React 组件
export interface IPdfEngine {
  loadDocument(docKey: string, bytes: Uint8Array, revision?: number): Promise<PdfDocumentMeta>;
  renderPageToCanvas(docKey: string, page: number, canvas: HTMLCanvasElement, scale: number, dpr: number): RenderHandle;
  buildEditedPdf(sources: Record<string, Uint8Array>, descriptors: PdfPageDescriptor[]): Promise<Uint8Array>;
}
\`\`\`

## 6. 快速体验清单

1. 点击 Markdown 工具栏的 **分屏** 或 **源码** 按钮（或按 \`Ctrl+/\`），体验行号、语义缩略地图与实时 Mermaid 渲染。
2. 按 \`Ctrl+P\` 呼出快速文件与命令切换器，或点击右上角 **专注** 进入禅模式。
3. 拖拽 PDF 悬浮批注栏手柄停靠到上/下/左/右任意边缘，或直接拖入本地 \`.epub\` / \`.docx\` / \`.pptx\` / \`.csv\` 文件预览。
`;

export const SECONDARY_NOTE_TITLE = 'Tauri_v2_迁移清单.md';

export const SECONDARY_NOTE_CONTENT = `# Tauri v2 + Rust MuPDF 迁移清单

本文件用于快速测试**多标签页切换**、**拖拽跨窗格移动**以及**后台标签页自动休眠**功能。

## 核心替换模块

- \`src/services/fileService.ts\`：替换为 \`@tauri-apps/plugin-dialog\` 与 \`@tauri-apps/plugin-fs\` 原生读写。
- \`src/services/pdfEngine.ts\`：通过 \`invoke('render_pdf_page', { path, page, dpi })\` 调用 Rust \`mupdf-rs\` 渲染管线。

## 状态机验证要点

当此标签页位于后台且处于**未修改状态**时，超过休眠阈值（可在设置中调至 10 秒）或点击底部「立即释放后台内存」后，系统将卸载编辑器实例并保留滚动快照；若您在此输入了未保存内容，休眠状态机将自动跳过本标签页以防止数据丢失。
`;

export const SAMPLE_SVG_TITLE = 'Folio_架构图.svg';

export const SAMPLE_SVG_CONTENT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 320" width="640" height="320">
  <rect x="8" y="8" width="624" height="304" rx="12" fill="#FAF9F6" stroke="#DCD8CD" stroke-width="1.5" />
  <text x="32" y="44" font-family="system-ui, sans-serif" font-size="16" font-weight="600" fill="#1C1B18">Folio Workbench — Decoupled Engine Architecture</text>
  <text x="32" y="64" font-family="monospace" font-size="11" fill="#6E6B63">Web Sandbox (pdfjs + pdf-lib)  ↔  Tauri v2 Native (Rust MuPDF)</text>

  <rect x="32" y="92" width="170" height="84" rx="8" fill="#FFFFFF" stroke="#3B5BDB" stroke-width="1.5" />
  <text x="48" y="120" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="#3B5BDB">Peer Pane Tree</text>
  <text x="48" y="140" font-family="monospace" font-size="10.5" fill="#5C5952">activePaneId</text>
  <text x="48" y="158" font-family="monospace" font-size="10.5" fill="#5C5952">Sync Scroll + Diff</text>

  <rect x="235" y="92" width="170" height="84" rx="8" fill="#FFFFFF" stroke="#2B6E5C" stroke-width="1.5" />
  <text x="251" y="120" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="#2B6E5C">IPdfEngine</text>
  <text x="251" y="140" font-family="monospace" font-size="10.5" fill="#5C5952">Reflow · Forms</text>
  <text x="251" y="158" font-family="monospace" font-size="10.5" fill="#5C5952">Sign · Sanitize</text>

  <rect x="438" y="92" width="170" height="84" rx="8" fill="#FFFFFF" stroke="#C2410C" stroke-width="1.5" />
  <text x="454" y="120" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="#C2410C">IFileService</text>
  <text x="454" y="140" font-family="monospace" font-size="10.5" fill="#5C5952">FS Access API</text>
  <text x="454" y="158" font-family="monospace" font-size="10.5" fill="#5C5952">Tauri Plugin-FS</text>

  <line x1="202" y1="134" x2="235" y2="134" stroke="#8A867D" stroke-width="1.5" />
  <line x1="405" y1="134" x2="438" y2="134" stroke="#8A867D" stroke-width="1.5" />

  <rect x="32" y="206" width="576" height="74" rx="8" fill="#F1EFE8" stroke="#E2DFD7" stroke-width="1.2" />
  <text x="52" y="236" font-family="system-ui, sans-serif" font-size="12.5" font-weight="600" fill="#1C1B18">Local-First Privacy Guarantee</text>
  <text x="52" y="258" font-family="monospace" font-size="11" fill="#5C5952">Zero server uploads · All PDF, Markdown, SVG, EPUB, DOCX, CSV processing runs locally</text>
</svg>
`;

