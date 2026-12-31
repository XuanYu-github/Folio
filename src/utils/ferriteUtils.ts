import {
  parseMarkdownBlocks,
  parseTableBlock,
  renderInlineMarkdownToHtml,
  renderLatexToHtml,
} from './markdownUtils';

export interface MarkdownDocumentStats {
  words: number;
  chars: number;
  lines: number;
  readMinutes: number;
}

export interface CursorLineCol {
  line: number;
  col: number;
}

export interface MinimapEntry {
  lineNumber: number;
  kind: 'heading' | 'mermaid' | 'code' | 'math' | 'text' | 'blank';
  level?: number;
  label?: string;
  density: number; // 0..1 normalized visual bar length
}

/**
 * Detects a human-readable Mermaid diagram type label matching Ferrite's diagram header cards.
 */
export function detectMermaidDiagramLabel(source: string): string {
  const firstMeaningful = source
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith('%%'));

  if (!firstMeaningful) return 'Diagram';
  const lower = firstMeaningful.toLowerCase();

  if (lower.startsWith('graph ') || lower.startsWith('flowchart')) return 'Flowchart';
  if (lower.startsWith('sequencediagram')) return 'Sequence';
  if (lower.startsWith('classdiagram')) return 'Class Diagram';
  if (lower.startsWith('statediagram')) return 'State Diagram';
  if (lower.startsWith('erdiagram')) return 'ER Diagram';
  if (lower.startsWith('gantt')) return 'Gantt';
  if (lower.startsWith('pie')) return 'Pie Chart';
  if (lower.startsWith('gitgraph')) return 'Git Graph';
  if (lower.startsWith('mindmap')) return 'Mindmap';
  if (lower.startsWith('timeline')) return 'Timeline';
  if (lower.startsWith('journey')) return 'User Journey';
  if (lower.startsWith('quadrantchart')) return 'Quadrant';
  return 'Diagram';
}

/**
 * Computes Ferrite-style document metrics (CJK + Latin word count, chars, lines, reading time).
 */
export function computeDocumentStats(content: string): MarkdownDocumentStats {
  const normalized = content.replace(/\r\n/g, '\n');
  const trimmed = normalized.trim();
  const lines = normalized.length === 0 ? 1 : normalized.split('\n').length;
  const chars = normalized.length;

  if (!trimmed) {
    return { words: 0, chars, lines, readMinutes: 1 };
  }

  const cjk = (trimmed.match(/[\u4e00-\u9fa5]/g) || []).length;
  const latin = (trimmed.replace(/[\u4e00-\u9fa5]/g, ' ').match(/\b\w+\b/g) || []).length;
  const words = cjk + latin;
  const readMinutes = Math.max(1, Math.ceil(words / 260));

  return { words, chars, lines, readMinutes };
}

/**
 * Computes 1-based line and column from a textarea selectionStart offset.
 */
export function getCursorLineCol(content: string, offset: number): CursorLineCol {
  const clamped = Math.max(0, Math.min(offset, content.length));
  const before = content.slice(0, clamped);
  const parts = before.split('\n');
  return {
    line: parts.length,
    col: parts[parts.length - 1].length + 1,
  };
}

/**
 * Builds semantic minimap entries for Ferrite-style code/heading navigation.
 */
export function buildSemanticMinimap(content: string): MinimapEntry[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const entries: MinimapEntry[] = [];
  let inFence = false;
  let fenceLang = '';
  let inMath = false;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    const lineNumber = i + 1;

    if (/^```/.test(trimmed)) {
      if (!inFence) {
        inFence = true;
        fenceLang = trimmed.replace(/^```+/, '').trim().toLowerCase();
      } else {
        inFence = false;
        fenceLang = '';
      }
      entries.push({
        lineNumber,
        kind: fenceLang === 'mermaid' ? 'mermaid' : 'code',
        label: fenceLang === 'mermaid' ? 'mermaid' : undefined,
        density: 0.45,
      });
      continue;
    }

    if (inFence) {
      entries.push({
        lineNumber,
        kind: fenceLang === 'mermaid' ? 'mermaid' : 'code',
        density: Math.min(1, trimmed.length / 55),
      });
      continue;
    }

    if (/^\$\$/.test(trimmed)) {
      inMath = !inMath;
      entries.push({ lineNumber, kind: 'math', density: 0.5 });
      continue;
    }

    if (inMath) {
      entries.push({
        lineNumber,
        kind: 'math',
        density: Math.min(1, trimmed.length / 50),
      });
      continue;
    }

    const headingMatch = raw.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      entries.push({
        lineNumber,
        kind: 'heading',
        level: headingMatch[1].length,
        label: headingMatch[2].trim().slice(0, 26),
        density: 0.95,
      });
      continue;
    }

    if (!trimmed) {
      entries.push({ lineNumber, kind: 'blank', density: 0 });
      continue;
    }

    entries.push({
      lineNumber,
      kind: 'text',
      density: Math.max(0.15, Math.min(1, trimmed.length / 64)),
    });
  }

  return entries;
}

/**
 * Simple case-insensitive fuzzy/substring scorer for Ctrl+P Quick Switcher.
 */
export function fuzzyScoreMatch(query: string, candidate: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const target = candidate.toLowerCase();
  const exactIdx = target.indexOf(q);
  if (exactIdx !== -1) {
    return 100 - Math.min(exactIdx, 50);
  }
  // Subsequence fuzzy match
  let qi = 0;
  let streak = 0;
  let score = 0;
  for (let ti = 0; ti < target.length && qi < q.length; ti += 1) {
    if (target[ti] === q[qi]) {
      qi += 1;
      streak += 1;
      score += 5 + streak * 2;
    } else {
      streak = 0;
    }
  }
  return qi === q.length ? score : 0;
}

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Exports a Markdown document to a self-contained styled HTML file (Ferrite-inspired HTML export).
 */
export function buildStandaloneHtmlExport(title: string, markdown: string): string {
  const blocks = parseMarkdownBlocks(markdown);
  const bodyParts: string[] = [];

  for (const block of blocks) {
    if (block.type === 'heading') {
      const level = Math.min(6, Math.max(1, block.headingLevel ?? 2));
      const text = block.raw.replace(/^#{1,6}\s+/, '');
      bodyParts.push(`<h${level}>${renderInlineMarkdownToHtml(text)}</h${level}>`);
    } else if (block.type === 'hr') {
      bodyParts.push('<hr />');
    } else if (block.type === 'math') {
      const inner = block.raw.replace(/^\$\$\s*/, '').replace(/\s*\$\$$/, '');
      bodyParts.push(`<div class="math-block">${renderLatexToHtml(inner, true)}</div>`);
    } else if (block.type === 'code') {
      const lines = block.raw.split('\n');
      const lang = lines[0].replace(/^```+/, '').trim();
      const body = lines
        .slice(1, lines[lines.length - 1].trim().startsWith('```') ? -1 : undefined)
        .join('\n');
      bodyParts.push(
        `<pre><code data-lang="${escapeHtmlAttr(lang)}">${escapeHtmlAttr(body)}</code></pre>`
      );
    } else if (block.type === 'blockquote') {
      const inner = block.raw
        .split('\n')
        .map((l) => `<p>${renderInlineMarkdownToHtml(l.replace(/^\s*>\s?/, ''))}</p>`)
        .join('');
      bodyParts.push(`<blockquote>${inner}</blockquote>`);
    } else if (block.type === 'table') {
      const { headers, rows } = parseTableBlock(block.raw);
      const thead = headers.map((h) => `<th>${renderInlineMarkdownToHtml(h)}</th>`).join('');
      const tbody = rows
        .map(
          (r) =>
            `<tr>${r.map((c) => `<td>${renderInlineMarkdownToHtml(c)}</td>`).join('')}</tr>`
        )
        .join('');
      bodyParts.push(`<table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>`);
    } else if (block.type === 'list') {
      const lines = block.raw.split('\n');
      const isOrdered = /^\s*\d+\.\s+/.test(lines[0]);
      const tag = isOrdered ? 'ol' : 'ul';
      const items = lines
        .map(
          (l) =>
            `<li>${renderInlineMarkdownToHtml(l.replace(/^\s*([-*+]|\d+\.)\s+/, ''))}</li>`
        )
        .join('');
      bodyParts.push(`<${tag}>${items}</${tag}>`);
    } else {
      bodyParts.push(`<p>${renderInlineMarkdownToHtml(block.raw)}</p>`);
    }
  }

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlAttr(title)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 780px; margin: 40px auto; padding: 0 24px; color: #1C1B18; background: #FAF9F6; line-height: 1.75; }
    h1, h2, h3 { color: #141311; line-height: 1.3; }
    h2 { border-bottom: 1px solid #E5E3DC; padding-bottom: 6px; margin-top: 28px; }
    pre { background: #F2F0E9; border: 1px solid #E2DFD7; border-radius: 6px; padding: 14px; overflow-x: auto; font-size: 13px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    blockquote { border-left: 3px solid #2B6E5C; margin: 16px 0; padding: 4px 16px; color: #524F48; background: #F5F4EF; }
    table { border-collapse: collapse; width: 100%; margin: 16px 0; font-size: 14px; }
    th, td { border: 1px solid #E2DFD7; padding: 8px 12px; text-align: left; }
    th { background: #F2F0E9; }
    .math-block { text-align: center; padding: 12px; margin: 14px 0; background: #F5F4EF; border-radius: 6px; }
  </style>
</head>
<body>
${bodyParts.join('\n')}
</body>
</html>`;
}
