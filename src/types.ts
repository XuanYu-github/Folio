export type FileKind = 'pdf' | 'markdown';

export type SidebarTab = 'files' | 'outline' | 'thumbnails';

export type SplitDirection = 'horizontal' | 'vertical';

export type TabRuntimeStatus = 'active' | 'hibernated';

export interface CropBoxRect {
  /** Normalized ratios [0, 1] relative to the page width/height from top-left */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TabViewSnapshot {
  /** Current 1-based page number for PDFs */
  page: number;
  /** Scroll top in pixels */
  scrollTop: number;
  /** Scroll ratio [0, 1] used for dual-pane sync scrolling */
  scrollRatio: number;
  /** Zoom scale (1.0 = 100%) for PDFs */
  zoom: number;
  /** Raw source mode toggle for Markdown */
  isSourceMode?: boolean;
  /** PDF page editor mode toggle */
  isPageEditorOpen?: boolean;
}

/**
 * Decoupled document handle stored in memory / backed by FileSystemFileHandle
 * (or Tauri v2 path handle when migrated to desktop).
 */
export interface WorkspaceFile {
  id: string;
  name: string;
  kind: FileKind;
  /** Present for markdown files */
  markdownContent?: string;
  /** Present for PDF files */
  pdfBytes?: Uint8Array;
  /** Total page count for PDFs once loaded */
  pdfPageCount?: number;
  /** Optional Web File System Access API handle for direct local save */
  fileHandle?: FileSystemFileHandle;
  /** Optional Tauri native path for future desktop adapter */
  nativePath?: string;
  /** Whether file has unsaved edits */
  isDirty: boolean;
  /** Last modified timestamp */
  updatedAt: number;
  /** Whether built-in sample document */
  isSample?: boolean;
  /** Version counter bumped whenever PDF bytes are replaced by page editor */
  revision: number;
}

export interface WorkspaceTab {
  id: string;
  fileId: string;
  title: string;
  kind: FileKind;
  status: TabRuntimeStatus;
  lastAccessedAt: number;
  viewSnapshot: TabViewSnapshot;
}

export interface LeafPaneNode {
  type: 'leaf';
  id: string;
  tabs: WorkspaceTab[];
  activeTabId: string | null;
}

export interface SplitPaneNode {
  type: 'split';
  id: string;
  direction: SplitDirection;
  /** Fraction [0.15, 0.85] for first child */
  ratio: number;
  first: PaneNode;
  second: PaneNode;
}

export type PaneNode = LeafPaneNode | SplitPaneNode;

export interface MarkdownHeading {
  id: string;
  level: number;
  text: string;
  blockIndex: number;
  lineNumber: number;
}

export interface PdfPageDescriptor {
  uid: string;
  /** Source PDF pool key ('main' for current doc, or external import id) */
  sourceId: string;
  /** 0-based page index in source PDF, or -1 for inserted blank page */
  sourcePageIndex: number;
  /** Additional clockwise rotation in degrees: 0 | 90 | 180 | 270 */
  rotation: number;
  /** Soft delete flag (can be restored before export/apply) */
  deleted: boolean;
  /** Optional normalized crop box */
  cropBox?: CropBoxRect;
  /** Optional display badge/note for imported pages */
  sourceLabel?: string;
}

export interface WorkbenchSettings {
  theme: 'light' | 'dark';
  /** Auto-hibernation timeout in ms; 0 means disabled */
  hibernationTimeoutMs: number;
  /** Prevent changing pane structure/order */
  lockPaneOrder: boolean;
  /** Synchronize vertical scroll ratio across visible panes */
  syncScroll: boolean;
}
