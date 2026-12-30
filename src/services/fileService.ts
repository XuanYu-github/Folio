import type { FileKind } from '../types';

export interface OpenedFileResult {
  name: string;
  kind: FileKind;
  markdownContent?: string;
  pdfBytes?: Uint8Array;
  fileHandle?: FileSystemFileHandle;
  nativePath?: string;
}

export interface SaveFileResult {
  saved: boolean;
  method: 'fs-access' | 'download' | 'tauri';
  fileHandle?: FileSystemFileHandle;
  fileName: string;
}

/**
 * Decoupled File Service contract.
 * Web implementation uses File System Access API with <input>/Blob download fallback.
 * To migrate to Tauri v2, implement IFileService using `@tauri-apps/plugin-dialog`
 * and `@tauri-apps/plugin-fs` without touching any React UI components.
 */
export interface IFileService {
  openFiles(accept?: ('pdf' | 'markdown')[]): Promise<OpenedFileResult[]>;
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

function detectFileKind(name: string): FileKind | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt')) {
    return 'markdown';
  }
  return null;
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

  const text = await file.text();
  return {
    name: file.name,
    kind: 'markdown',
    markdownContent: text,
    fileHandle,
  };
}

function openViaHiddenInput(accept: ('pdf' | 'markdown')[]): Promise<OpenedFileResult[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    const exts: string[] = [];
    if (accept.includes('pdf')) exts.push('.pdf', 'application/pdf');
    if (accept.includes('markdown')) exts.push('.md', '.markdown', '.txt', 'text/markdown');
    input.accept = exts.join(',');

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
  async openFiles(accept: ('pdf' | 'markdown')[] = ['pdf', 'markdown']): Promise<OpenedFileResult[]> {
    // Prefer File System Access API when running in a top-level context that supports it.
    if (typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function') {
      try {
        const types: Array<{ description: string; accept: Record<string, string[]> }> = [];
        const acceptMap: Record<string, string[]> = {};
        if (accept.includes('pdf')) {
          acceptMap['application/pdf'] = ['.pdf'];
        }
        if (accept.includes('markdown')) {
          acceptMap['text/markdown'] = ['.md', '.markdown', '.txt'];
        }
        types.push({
          description: 'Documents (PDF, Markdown)',
          accept: acceptMap,
        });

        const handles = await window.showOpenFilePicker({
          multiple: true,
          types,
        });
        const results: OpenedFileResult[] = [];
        for (const handle of handles) {
          const file = await handle.getFile();
          const parsed = await readFileObject(file, handle);
          if (parsed) results.push(parsed);
        }
        return results;
      } catch (err) {
        // User cancelled dialog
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
    const normalizedName = fileName.endsWith('.md') || fileName.endsWith('.markdown')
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
        // Fall through to save picker or download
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
        // Fall through to blob download if blocked by iframe sandbox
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
    const normalizedName = fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`;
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
