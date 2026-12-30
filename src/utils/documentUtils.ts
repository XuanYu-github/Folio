import Papa from 'papaparse';
import DOMPurify from 'dompurify';

export interface ParsedCsvData {
  headers: string[];
  rows: string[][];
  delimiter: string;
  totalRows: number;
  totalCols: number;
}

export interface TxtChapter {
  id: string;
  title: string;
  paragraphs: string[];
}

export interface PptxSlideTextBlock {
  text: string;
  level: number;
  isTitle?: boolean;
}

export interface PptxSlideTable {
  rows: string[][];
}

export interface PptxSlideData {
  slideNumber: number;
  title: string;
  blocks: PptxSlideTextBlock[];
  tables: PptxSlideTable[];
  images: string[];
  notes: string;
}

/**
 * Resolves a relative path inside a ZIP archive (EPUB/PPTX) safely without escaping archive root.
 */
export function resolveZipPath(baseFilePath: string, relativeHref: string): string {
  const cleanHref = relativeHref.split('#')[0].split('?')[0].trim();
  if (!cleanHref) return '';
  if (cleanHref.startsWith('/')) {
    return cleanHref.replace(/^\/+/, '');
  }
  const baseParts = baseFilePath.split('/');
  baseParts.pop(); // drop filename
  const relParts = cleanHref.split('/');
  for (const part of relParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join('/');
}

/**
 * Strictly sanitizes parsed HTML from untrusted EPUB/FB2/DOCX files.
 * Uses DOMPurify in the browser and a safe tag-stripping fallback in pure Node test environments.
 */
export function sanitizeDocumentHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  if (typeof window !== 'undefined' && typeof DOMPurify?.sanitize === 'function') {
    return DOMPurify.sanitize(rawHtml, {
      FORBID_TAGS: [
        'script',
        'iframe',
        'object',
        'embed',
        'form',
        'input',
        'button',
        'textarea',
        'select',
        'style',
        'link',
        'meta',
        'base',
      ],
      FORBID_ATTR: [
        'onerror',
        'onload',
        'onclick',
        'onmouseover',
        'onfocus',
        'onblur',
        'style',
      ],
      ALLOWED_URI_REGEXP:
        /^(?:(?:https?|mailto):|#|data:image\/(?:png|jpe?g|gif|webp|avif);base64,)/i,
    });
  }

  // Node fallback for pure unit tests
  return rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(href|src)\s*=\s*["']\s*javascript:[^"']*["']/gi, ' $1="#"');
}

export function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

export function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Splits a plain-text e-book (.txt) into logical chapters using Chinese/English chapter headings.
 */
export function splitTxtIntoChapters(rawText: string, fallbackTitle: string): TxtChapter[] {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const chapterHeadingRe =
    /^(?:第[零一二三四五六七八九十百千万0-9]+[章节回卷节部篇][^\n]{0,40}|Chapter\s+\d+[^\n]{0,50}|PART\s+[IVX0-9]+[^\n]{0,50}|#{1,3}\s+.+)$/i;

  const chapters: TxtChapter[] = [];
  let currentTitle = fallbackTitle.replace(/\.txt$/i, '');
  let currentParas: string[] = [];

  const flush = () => {
    const cleaned = currentParas.map((p) => p.trim()).filter(Boolean);
    if (cleaned.length > 0 || chapters.length === 0) {
      chapters.push({
        id: `txt-ch-${chapters.length + 1}`,
        title: currentTitle,
        paragraphs: cleaned,
      });
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (chapterHeadingRe.test(trimmed) && (currentParas.length > 0 || chapters.length > 0)) {
      flush();
      currentTitle = trimmed.replace(/^#+\s*/, '');
      currentParas = [];
    } else if (chapterHeadingRe.test(trimmed) && currentParas.length === 0 && chapters.length === 0) {
      currentTitle = trimmed.replace(/^#+\s*/, '');
    } else {
      currentParas.push(trimmed);
    }
  }
  flush();

  // If a very long TXT had no chapter headings, split into readable 80-paragraph segments
  if (chapters.length === 1 && chapters[0].paragraphs.length > 100) {
    const allParas = chapters[0].paragraphs;
    const chunked: TxtChapter[] = [];
    const chunkSize = 80;
    for (let i = 0; i < allParas.length; i += chunkSize) {
      const idx = Math.floor(i / chunkSize) + 1;
      chunked.push({
        id: `txt-ch-${idx}`,
        title: `${currentTitle}（第 ${idx} 部分）`,
        paragraphs: allParas.slice(i, i + chunkSize),
      });
    }
    return chunked;
  }

  return chapters;
}

/**
 * Parses CSV / TSV content using PapaParse with automatic delimiter detection.
 */
export function parseCsvContent(rawText: string, firstRowIsHeader = true): ParsedCsvData {
  const clean = rawText.replace(/^\uFEFF/, '');
  const parsed = Papa.parse<string[]>(clean, {
    skipEmptyLines: 'greedy',
    delimitersToGuess: [',', '\t', ';', '|'],
  });

  const matrix = (parsed.data ?? []).map((row) =>
    Array.isArray(row) ? row.map((cell) => String(cell ?? '')) : [String(row ?? '')]
  );

  const totalCols = matrix.reduce((max, r) => Math.max(max, r.length), 0);
  if (matrix.length === 0 || totalCols === 0) {
    return {
      headers: [],
      rows: [],
      delimiter: parsed.meta.delimiter || ',',
      totalRows: 0,
      totalCols: 0,
    };
  }

  const normalizeRow = (row: string[]): string[] => {
    const padded = [...row];
    while (padded.length < totalCols) padded.push('');
    return padded;
  };

  if (firstRowIsHeader && matrix.length >= 1) {
    const headers = normalizeRow(matrix[0]).map((h, i) => h.trim() || `列 ${i + 1}`);
    const rows = matrix.slice(1).map(normalizeRow);
    return {
      headers,
      rows,
      delimiter: parsed.meta.delimiter || ',',
      totalRows: rows.length,
      totalCols,
    };
  }

  const headers = Array.from({ length: totalCols }, (_, i) => `列 ${i + 1}`);
  const rows = matrix.map(normalizeRow);
  return {
    headers,
    rows,
    delimiter: parsed.meta.delimiter || ',',
    totalRows: rows.length,
    totalCols,
  };
}

export function sortCsvRows(
  rows: string[][],
  colIndex: number,
  direction: 'asc' | 'desc'
): string[][] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = (a[colIndex] ?? '').trim();
    const vb = (b[colIndex] ?? '').trim();
    const na = Number(va.replace(/[,%$¥€]/g, ''));
    const nb = Number(vb.replace(/[,%$¥€]/g, ''));
    if (va !== '' && vb !== '' && Number.isFinite(na) && Number.isFinite(nb)) {
      return (na - nb) * factor;
    }
    return va.localeCompare(vb, 'zh-CN', { numeric: true }) * factor;
  });
}

export function csvToMarkdownTable(headers: string[], rows: string[][], maxRows = 50): string {
  if (headers.length === 0) return '';
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const lines: string[] = [
    `| ${headers.map(esc).join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
  ];
  for (const row of rows.slice(0, maxRows)) {
    lines.push(`| ${headers.map((_, idx) => esc(row[idx] ?? '')).join(' | ')} |`);
  }
  return lines.join('\n');
}

/**
 * Extracts structured slide text blocks and tables from raw PowerPoint OpenXML slide XML.
 * Works identically in both browser and Node.js test environments.
 */
export function parsePptxSlideXml(
  slideXml: string,
  slideNumber: number,
  notesXml = '',
  images: string[] = []
): PptxSlideData {
  const blocks: PptxSlideTextBlock[] = [];
  const tables: PptxSlideTable[] = [];

  // Extract tables (<a:tbl>...</a:tbl>)
  const tblMatches = slideXml.matchAll(/<a:tbl\b[\s\S]*?<\/a:tbl>/g);
  for (const tblMatch of tblMatches) {
    const rowMatches = tblMatch[0].matchAll(/<a:tr\b[\s\S]*?<\/a:tr>/g);
    const tableRows: string[][] = [];
    for (const rowMatch of rowMatches) {
      const cellMatches = rowMatch[0].matchAll(/<a:tc\b[\s\S]*?<\/a:tc>/g);
      const cells: string[] = [];
      for (const cellMatch of cellMatches) {
        const texts = Array.from(cellMatch[0].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)).map((m) =>
          decodeXmlEntities(m[1])
        );
        cells.push(texts.join('').trim());
      }
      if (cells.length > 0) tableRows.push(cells);
    }
    if (tableRows.length > 0) {
      tables.push({ rows: tableRows });
    }
  }

  // Strip tables before scanning text shapes so table cell text isn't duplicated
  const xmlWithoutTables = slideXml.replace(/<a:tbl\b[\s\S]*?<\/a:tbl>/g, '');

  // Scan <p:sp> shapes to distinguish title placeholders from body bullets
  const shapeMatches = xmlWithoutTables.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g);
  let extractedTitle = '';

  for (const spMatch of shapeMatches) {
    const sp = spMatch[0];
    const isTitleShape = /<p:ph[^>]*type="(?:title|ctrTitle)"/i.test(sp);
    const paraMatches = sp.matchAll(/<a:p\b[\s\S]*?<\/a:p>/g);
    for (const pMatch of paraMatches) {
      const pXml = pMatch[0];
      const lvlMatch = pXml.match(/<a:pPr[^>]*\blvl="(\d+)"/);
      const level = lvlMatch ? Math.min(4, Number(lvlMatch[1])) : 0;
      const runs = Array.from(pXml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)).map((m) =>
        decodeXmlEntities(m[1])
      );
      const text = runs.join('').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      if (isTitleShape && !extractedTitle) {
        extractedTitle = text;
      } else {
        blocks.push({ text, level, isTitle: isTitleShape });
      }
    }
  }

  if (!extractedTitle && blocks.length > 0) {
    const first = blocks.shift()!;
    extractedTitle = first.text;
  }

  // Extract speaker notes text
  let notes = '';
  if (notesXml) {
    const noteRuns = Array.from(notesXml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g))
      .map((m) => decodeXmlEntities(m[1]).trim())
      .filter((t) => t && t !== String(slideNumber));
    notes = noteRuns.join(' ').replace(/\s+/g, ' ').trim();
  }

  return {
    slideNumber,
    title: extractedTitle || `第 ${slideNumber} 页幻灯片`,
    blocks,
    tables,
    images,
    notes,
  };
}
