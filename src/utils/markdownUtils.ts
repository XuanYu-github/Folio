import katex from 'katex';
import type { MarkdownHeading } from '../types';

export type MarkdownBlockType =
  | 'heading'
  | 'paragraph'
  | 'code'
  | 'math'
  | 'blockquote'
  | 'list'
  | 'table'
  | 'hr';

export interface MarkdownBlock {
  index: number;
  type: MarkdownBlockType;
  raw: string;
  startLine: number;
  headingLevel?: number;
  headingId?: string;
}

export function slugifyHeading(text: string, occurrence = 0): string {
  const cleaned = text
    .trim()
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
  const base = cleaned || 'section';
  return occurrence > 0 ? `${base}-${occurrence}` : base;
}

/**
 * Splits a Markdown string into logical editable blocks while preserving exact raw source text.
 * Re-joining with "\n\n" or preserving blank separators keeps formatting faithful.
 */
export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  const slugCounts = new Map<string, number>();

  let i = 0;
  let blockIndex = 0;

  while (i < lines.length) {
    // Skip empty lines between blocks
    if (lines[i].trim() === '') {
      i += 1;
      continue;
    }

    const startLine = i + 1;
    const line = lines[i];

    // 1. Fenced code block ```
    if (/^```/.test(line.trim())) {
      const fenceMatch = line.trim().match(/^(`{3,})/);
      const fence = fenceMatch ? fenceMatch[1] : '```';
      const buf = [line];
      i += 1;
      while (i < lines.length) {
        buf.push(lines[i]);
        if (lines[i].trim().startsWith(fence) && lines[i].trim() === fence) {
          i += 1;
          break;
        }
        i += 1;
      }
      blocks.push({ index: blockIndex++, type: 'code', raw: buf.join('\n'), startLine });
      continue;
    }

    // 2. Display math block $$...$$
    if (/^\$\$/.test(line.trim())) {
      const trimmed = line.trim();
      if (trimmed.length > 4 && trimmed.endsWith('$$')) {
        blocks.push({ index: blockIndex++, type: 'math', raw: line, startLine });
        i += 1;
        continue;
      }
      const buf = [line];
      i += 1;
      while (i < lines.length) {
        buf.push(lines[i]);
        if (lines[i].trim() === '$$') {
          i += 1;
          break;
        }
        i += 1;
      }
      blocks.push({ index: blockIndex++, type: 'math', raw: buf.join('\n'), startLine });
      continue;
    }

    // 3. ATX Heading
    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2].trim();
      const baseSlug = slugifyHeading(text);
      const count = slugCounts.get(baseSlug) ?? 0;
      slugCounts.set(baseSlug, count + 1);
      blocks.push({
        index: blockIndex++,
        type: 'heading',
        raw: line,
        startLine,
        headingLevel: level,
        headingId: count > 0 ? `${baseSlug}-${count}` : baseSlug,
      });
      i += 1;
      continue;
    }

    // 4. Horizontal rule
    if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push({ index: blockIndex++, type: 'hr', raw: line, startLine });
      i += 1;
      continue;
    }

    // 5. Blockquote
    if (/^\s*>\s?/.test(line)) {
      const buf = [line];
      i += 1;
      while (i < lines.length && lines[i].trim() !== '' && /^\s*>\s?/.test(lines[i])) {
        buf.push(lines[i]);
        i += 1;
      }
      blocks.push({ index: blockIndex++, type: 'blockquote', raw: buf.join('\n'), startLine });
      continue;
    }

    // 6. GFM Table (header row with | + separator row ---)
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const buf = [line, lines[i + 1]];
      i += 2;
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        buf.push(lines[i]);
        i += 1;
      }
      blocks.push({ index: blockIndex++, type: 'table', raw: buf.join('\n'), startLine });
      continue;
    }

    // 7. Ordered or unordered list
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const buf = [line];
      i += 1;
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        (/^\s*([-*+]|\d+\.)\s+/.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))
      ) {
        buf.push(lines[i]);
        i += 1;
      }
      blocks.push({ index: blockIndex++, type: 'list', raw: buf.join('\n'), startLine });
      continue;
    }

    // 8. Paragraph (collect until blank line or start of another block)
    const buf = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^```/.test(lines[i].trim()) &&
      !/^\$\$/.test(lines[i].trim()) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*([-*+]|\d+\.)\s+/.test(lines[i]) &&
      !/^(\*{3,}|-{3,}|_{3,})\s*$/.test(lines[i].trim())
    ) {
      buf.push(lines[i]);
      i += 1;
    }
    blocks.push({ index: blockIndex++, type: 'paragraph', raw: buf.join('\n'), startLine });
  }

  return blocks;
}

export function extractToc(markdown: string): MarkdownHeading[] {
  const blocks = parseMarkdownBlocks(markdown);
  const headings: MarkdownHeading[] = [];
  for (const b of blocks) {
    if (b.type === 'heading' && b.headingLevel && b.headingId) {
      const text = b.raw.replace(/^#{1,6}\s+/, '').trim();
      headings.push({
        id: b.headingId,
        level: b.headingLevel,
        text,
        blockIndex: b.index,
        lineNumber: b.startLine,
      });
    }
  }
  return headings;
}

export function reconstructMarkdownFromBlocks(blocks: MarkdownBlock[]): string {
  return blocks
    .map((b) => b.raw)
    .filter((raw) => raw.trim().length > 0)
    .join('\n\n');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeUrl(url: string): string {
  const trimmed = url.trim();
  if (/^(https?:|mailto:|#)/i.test(trimmed)) {
    return trimmed;
  }
  return '#';
}

export function renderLatexToHtml(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return `<code class="text-rose-600 dark:text-rose-400">${escapeHtml(tex)}</code>`;
  }
}

/**
 * Converts inline Markdown (code spans, inline $...$ math, bold, italic, strikethrough, links)
 * into safe HTML for Live Preview display.
 */
export function renderInlineMarkdownToHtml(text: string): string {
  const tokens: string[] = [];
  const stash = (html: string) => {
    const key = `\u0000TOK${tokens.length}\u0000`;
    tokens.push(html);
    return key;
  };

  // 1. Inline code spans
  let out = text.replace(/`([^`\n]+)`/g, (_m, code: string) =>
    stash(
      `<code class="px-1.5 py-0.5 rounded bg-[#EFEDE7] dark:bg-[#232630] text-[#1C1B18] dark:text-[#E2E6F0] font-mono text-[0.875em]">${escapeHtml(code)}</code>`
    )
  );

  // 2. Inline LaTeX math $...$ (avoid matching $$)
  out = out.replace(/(?<!\$)\$(?!\$)([^$\n]+?)(?<!\$)\$(?!\$)/g, (_m, math: string) =>
    stash(renderLatexToHtml(math, false))
  );

  // Escape remaining raw HTML before applying emphasis
  out = escapeHtml(out);

  // 3. Links [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) => {
    const safe = sanitizeUrl(url);
    return `<a href="${safe}" target="_blank" rel="noopener noreferrer" class="text-[#3B5BDB] dark:text-[#7C9BFF] underline decoration-[#3B5BDB]/35 underline-offset-2 hover:decoration-[#3B5BDB]">${label}</a>`;
  });

  // 4. Bold + Italic ***text***
  out = out.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  // 5. Bold **text** or __text__
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong class="font-semibold text-[#11100E] dark:text-white">$1</strong>');
  out = out.replace(/__([^_]+)__/g, '<strong class="font-semibold text-[#11100E] dark:text-white">$1</strong>');
  // 6. Italic *text* or _text_
  out = out.replace(/\*([^*\n]+)\*/g, '<em class="italic">$1</em>');
  // 7. Strikethrough ~~text~~
  out = out.replace(/~~([^~]+)~~/g, '<del class="line-through opacity-65">$1</del>');

  // Restore stashed HTML tokens
  out = out.replace(/\u0000TOK(\d+)\u0000/g, (_m, idx: string) => tokens[Number(idx)] ?? '');

  return out;
}

export function parseTableBlock(raw: string): { headers: string[]; rows: string[][] } {
  const lines = raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const splitRow = (line: string) =>
    line
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim());

  const headers = lines[0] ? splitRow(lines[0]) : [];
  const rows = lines.slice(2).map(splitRow);
  return { headers, rows };
}
