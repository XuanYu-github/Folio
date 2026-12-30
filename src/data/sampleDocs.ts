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

## 4. Tauri v2 接入接口示例

\`\`\`ts
// 仅需替换实现类，无需修改任何 React 组件
export interface IPdfEngine {
  loadDocument(docKey: string, bytes: Uint8Array, revision?: number): Promise<PdfDocumentMeta>;
  renderPageToCanvas(docKey: string, page: number, canvas: HTMLCanvasElement, scale: number, dpr: number): RenderHandle;
  buildEditedPdf(sources: Record<string, Uint8Array>, descriptors: PdfPageDescriptor[]): Promise<Uint8Array>;
}
\`\`\`

## 5. 快速体验清单

1. 点击 PDF 顶部工具栏的 **页面编辑**，尝试多选拖拽排序、旋转、软删除恢复、插入空白页或可视化裁剪。
2. 点击右上角 **设置**，将后台休眠时间调整为 \`10 秒\`，或直接点击底部状态栏的 **立即释放后台内存** 观察休眠与恢复状态。
3. 将本地任意 \`.pdf\` 或 \`.md\` 文件直接拖入窗口，体验无打扰对等分屏打开。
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
