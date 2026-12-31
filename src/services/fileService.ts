import type { FileKind } from '../types';

export interface OpenedFileResult {
  name: string;
  kind: FileKind;
  markdownContent?: string;
  pdfBytes?: Uint8Array;
  rawBytes?: Uint8Array;
  mimeType?: string;
  textContent?: string;
  fileHandle?: FileSystemFileHandle;
  nativePath?: string;
}

export interface SaveFileResult {
  saved: boolean;
  method: 'fs-access' | 'download' | 'tauri';
  fileHandle?: FileSystemFileHandle;
  fileName: string;
}

export const ALL_SUPPORTED_KINDS: FileKind[] = [
  'pdf',
  'markdown',
  'epub',
  'fb2',
  'txt',
  'docx',
  'pptx',
  'csv',
  'code',
  'svg',
  'image',
];

const CODE_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.rs',
  '.py',
  '.json',
  '.toml',
  '.yaml',
  '.yml',
  '.css',
  '.html',
  '.xml',
  '.sh',
  '.sql',
  '.go',
  '.c',
  '.cpp',
  '.h',
];

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'];

/**
 * Decoupled File Service contract.
 * Web implementation uses File System Access API with <input>/Blob download fallback.
 * To migrate to Tauri v2, implement IFileService using `@tauri-apps/plugin-dialog`
 * and `@tauri-apps/plugin-fs` without touching any React UI components.
 */
export interface IFileService {
  openFiles(accept?: FileKind[]): Promise<OpenedFileResult[]>;
  readDroppedFiles(fileList: FileList): Promise<OpenedFileResult[]>;
  saveMarkdown(
    fileName: string,
    content: string,
    existingHandle?: FileSystemFileHandle
  ): Promise<SaveFileResult>;
  savePdf(
    fileName: string,
    bytes: Uint8Array,
    existingHandle?: FileSystemFileHandle
  ): Promise<SaveFileResult>;
  exportBlob(fileName: string, bytes: Uint8Array | string, mimeType: string): void;
}

declare global {
  interface Window {
    showOpenFilePicker?: (options?: {
      multiple?: boolean;
      types?: Array<{
        description?: string;
        accept: Record<string, string[]>;
      }>;
    }) => Promise<FileSystemFileHandle[]>;
    showSaveFilePicker?: (options?: {
      suggestedName?: string;
      types?: Array<{
        description?: string;
        accept: Record<string, string[]>;
      }>;
    }) => Promise<FileSystemFileHandle>;
  }
}

export function detectFileKind(name: string): FileKind | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown';
  if (lower.endsWith('.epub')) return 'epub';
  if (lower.endsWith('.fb2')) return 'fb2';
  if (lower.endsWith('.txt')) return 'txt';
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.pptx')) return 'pptx';
  if (lower.endsWith('.csv') || lower.endsWith('.tsv')) return 'csv';
  if (lower.endsWith('.svg')) return 'svg';
  if (IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext))) return 'image';
  if (CODE_EXTENSIONS.some((ext) => lower.endsWith(ext))) return 'code';
  return null;
}

function guessImageMime(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

async function readFileObject(
  file: File,
  fileHandle?: FileSystemFileHandle
): Promise<OpenedFileResult | null> {
  const kind = detectFileKind(file.name);
  if (!kind) return null;

  if (kind === 'pdf') {
    const buffer = await file.arrayBuffer();
    return {
      name: file.name,
      kind: 'pdf',
      pdfBytes: new Uint8Array(buffer),
      fileHandle,
    };
  }

  if (kind === 'epub' || kind === 'docx' || kind === 'pptx' || kind === 'image') {
    const buffer = await file.arrayBuffer();
    return {
      name: file.name,
      kind,
      rawBytes: new Uint8Array(buffer),
      mimeType: kind === 'image' ? file.type || guessImageMime(file.name) : undefined,
      fileHandle,
    };
  }

  const text = await file.text();
  if (kind === 'markdown') {
    return {
      name: file.name,
      kind: 'markdown',
      markdownContent: text,
      fileHandle,
    };
  }

  return {
    name: file.name,
    kind,
    textContent: text,
    fileHandle,
  };
}

function buildExtensionsForAccept(accept: FileKind[]): string[] {
  const exts: string[] = [];
  if (accept.includes('pdf')) exts.push('.pdf', 'application/pdf');
  if (accept.includes('markdown')) exts.push('.md', '.markdown', 'text/markdown');
  if (accept.includes('epub')) exts.push('.epub', 'application/epub+zip');
  if (accept.includes('fb2')) exts.push('.fb2');
  if (accept.includes('txt')) exts.push('.txt', 'text/plain');
  if (accept.includes('docx')) {
    exts.push(
      '.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
  }
  if (accept.includes('pptx')) {
    exts.push(
      '.pptx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    );
  }
  if (accept.includes('csv')) exts.push('.csv', '.tsv', 'text/csv');
  if (accept.includes('svg')) exts.push('.svg', 'image/svg+xml');
  if (accept.includes('image')) exts.push(...IMAGE_EXTENSIONS, 'image/*');
  if (accept.includes('code')) exts.push(...CODE_EXTENSIONS);
  return exts;
}

function openViaHiddenInput(accept: FileKind[]): Promise<OpenedFileResult[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = buildExtensionsForAccept(accept).join(',');

    input.onchange = async () => {
      const files = input.files;
      if (!files || files.length === 0) {
        resolve([]);
        return;
      }
      const results: OpenedFileResult[] = [];
      for (let i = 0; i < files.length; i += 1) {
        const parsed = await readFileObject(files[i]);
        if (parsed) results.push(parsed);
      }
      resolve(results);
    };

    input.oncancel = () => resolve([]);
    input.click();
  });
}

class WebFileService implements IFileService {
  async openFiles(accept: FileKind[] = ALL_SUPPORTED_KINDS): Promise<OpenedFileResult[]> {
    if (typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function') {
      try {
        const acceptMap: Record<string, string[]> = {};
        if (accept.includes('pdf')) acceptMap['application/pdf'] = ['.pdf'];
        if (accept.includes('markdown')) acceptMap['text/markdown'] = ['.md', '.markdown'];
        if (accept.includes('epub')) acceptMap['application/epub+zip'] = ['.epub'];
        if (accept.includes('fb2')) acceptMap['application/x-fictionbook+xml'] = ['.fb2'];
        if (accept.includes('txt')) acceptMap['text/plain'] = ['.txt'];
        if (accept.includes('docx')) {
          acceptMap[
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          ] = ['.docx'];
        }
        if (accept.includes('pptx')) {
          acceptMap[
            'application/vnd.openxmlformats-officedocument.presentationml.presentation'
          ] = ['.pptx'];
        }
        if (accept.includes('csv')) acceptMap['text/csv'] = ['.csv', '.tsv'];
        if (accept.includes('svg')) acceptMap['image/svg+xml'] = ['.svg'];
        if (accept.includes('image')) acceptMap['image/*'] = IMAGE_EXTENSIONS;
        if (accept.includes('code')) acceptMap['text/x-source'] = CODE_EXTENSIONS;

        const handles = await window.showOpenFilePicker({
          multiple: true,
          types: [
            {
              description: 'Documents, Code & Media (PDF, MD, EPUB, Office, Code, SVG, Images)',
              accept: acceptMap,
            },
          ],
        });
        const results: OpenedFileResult[] = [];
        for (const handle of handles) {
          const file = await handle.getFile();
          const parsed = await readFileObject(file, handle);
          if (parsed) results.push(parsed);
        }
        return results;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return [];
        }
        // Fallback when blocked by cross-origin iframe security policy
      }
    }

    return openViaHiddenInput(accept);
  }

  async readDroppedFiles(fileList: FileList): Promise<OpenedFileResult[]> {
    const results: OpenedFileResult[] = [];
    for (let i = 0; i < fileList.length; i += 1) {
      const parsed = await readFileObject(fileList[i]);
      if (parsed) results.push(parsed);
    }
    return results;
  }

  async saveMarkdown(
    fileName: string,
    content: string,
    existingHandle?: FileSystemFileHandle
  ): Promise<SaveFileResult> {
    const normalizedName =
      fileName.endsWith('.md') || fileName.endsWith('.markdown')
        ? fileName
        : `${fileName}.md`;

    if (existingHandle && typeof existingHandle.createWritable === 'function') {
      try {
        const writable = await existingHandle.createWritable();
        await writable.write(content);
        await writable.close();
        return {
          saved: true,
          method: 'fs-access',
          fileHandle: existingHandle,
          fileName: normalizedName,
        };
      } catch {
        // Fall through
      }
    }

    if (typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function') {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: normalizedName,
          types: [
            {
              description: 'Markdown Document',
              accept: { 'text/markdown': ['.md', '.markdown'] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(content);
        await writable.close();
        return {
          saved: true,
          method: 'fs-access',
          fileHandle: handle,
          fileName: handle.name || normalizedName,
        };
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return { saved: false, method: 'fs-access', fileName: normalizedName };
        }
      }
    }

    this.exportBlob(normalizedName, content, 'text/markdown;charset=utf-8');
    return { saved: true, method: 'download', fileName: normalizedName };
  }

  async savePdf(
    fileName: string,
    bytes: Uint8Array,
    existingHandle?: FileSystemFileHandle
  ): Promise<SaveFileResult> {
    const normalizedName = fileName.toLowerCase().endsWith('.pdf')
      ? fileName
      : `${fileName}.pdf`;
    const safeBytes = new Uint8Array(bytes);

    if (existingHandle && typeof existingHandle.createWritable === 'function') {
      try {
        const writable = await existingHandle.createWritable();
        await writable.write(safeBytes);
        await writable.close();
        return {
          saved: true,
          method: 'fs-access',
          fileHandle: existingHandle,
          fileName: normalizedName,
        };
      } catch {
        // Fall through
      }
    }

    if (typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function') {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: normalizedName,
          types: [
            {
              description: 'PDF Document',
              accept: { 'application/pdf': ['.pdf'] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(safeBytes);
        await writable.close();
        return {
          saved: true,
          method: 'fs-access',
          fileHandle: handle,
          fileName: handle.name || normalizedName,
        };
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return { saved: false, method: 'fs-access', fileName: normalizedName };
        }
      }
    }

    this.exportBlob(normalizedName, safeBytes, 'application/pdf');
    return { saved: true, method: 'download', fileName: normalizedName };
  }

  exportBlob(fileName: string, data: Uint8Array | string, mimeType: string): void {
    const blobPart = typeof data === 'string' ? data : new Uint8Array(data);
    const blob = new Blob([blobPart], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}

export const fileService: IFileService = new WebFileService();
