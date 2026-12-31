export interface InlineDiffSpan {
  type: 'equal' | 'insert' | 'delete';
  text: string;
}

export interface SideBySideDiffRow {
  kind: 'equal' | 'modified' | 'added' | 'removed';
  leftLineNumber: number | null;
  rightLineNumber: number | null;
  leftText: string;
  rightText: string;
  leftSpans?: InlineDiffSpan[];
  rightSpans?: InlineDiffSpan[];
}

export interface DiffSummary {
  rows: SideBySideDiffRow[];
  addedCount: number;
  removedCount: number;
  changedCount: number;
}

/**
 * Computes word-level diff spans between two lines using Myers/LCS tokenization,
 * inspired by Winc's side-by-side word-highlighted Git diff view.
 */
export function computeWordDiff(
  leftLine: string,
  rightLine: string
): { leftSpans: InlineDiffSpan[]; rightSpans: InlineDiffSpan[] } {
  const leftTokens = leftLine.match(/[\u4e00-\u9fff]|[\w]+|\s+|[^\s\w\u4e00-\u9fff]+/g) ?? [];
  const rightTokens = rightLine.match(/[\u4e00-\u9fff]|[\w]+|\s+|[^\s\w\u4e00-\u9fff]+/g) ?? [];

  const n = leftTokens.length;
  const m = rightTokens.length;

  // Guard pathological very long single lines
  if (n * m > 36000) {
    return {
      leftSpans: leftLine ? [{ type: 'delete', text: leftLine }] : [],
      rightSpans: rightLine ? [{ type: 'insert', text: rightLine }] : [],
    };
  }

  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (leftTokens[i] === rightTokens[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const leftSpans: InlineDiffSpan[] = [];
  const rightSpans: InlineDiffSpan[] = [];
  const pushSpan = (list: InlineDiffSpan[], type: InlineDiffSpan['type'], text: string) => {
    const prev = list[list.length - 1];
    if (prev && prev.type === type) prev.text += text;
    else list.push({ type, text });
  };

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (leftTokens[i] === rightTokens[j]) {
      pushSpan(leftSpans, 'equal', leftTokens[i]);
      pushSpan(rightSpans, 'equal', rightTokens[j]);
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      pushSpan(leftSpans, 'delete', leftTokens[i]);
      i += 1;
    } else {
      pushSpan(rightSpans, 'insert', rightTokens[j]);
      j += 1;
    }
  }
  while (i < n) {
    pushSpan(leftSpans, 'delete', leftTokens[i++]);
  }
  while (j < m) {
    pushSpan(rightSpans, 'insert', rightTokens[j++]);
  }

  return { leftSpans, rightSpans };
}

/**
 * Computes a side-by-side line diff with word-level highlighting on modified line pairs.
 */
export function computeSideBySideDiff(original: string, modified: string): DiffSummary {
  const leftLines = original.replace(/\r\n/g, '\n').split('\n');
  const rightLines = modified.replace(/\r\n/g, '\n').split('\n');

  const n = leftLines.length;
  const m = rightLines.length;

  // Bounded LCS for crisp speed even on large documents
  const maxMatrix = 90000;
  const ops: Array<{ type: 'equal' | 'delete' | 'insert'; leftIdx?: number; rightIdx?: number }> =
    [];

  if (n * m <= maxMatrix) {
    const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        if (leftLines[i] === rightLines[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (leftLines[i] === rightLines[j]) {
        ops.push({ type: 'equal', leftIdx: i, rightIdx: j });
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: 'delete', leftIdx: i });
        i += 1;
      } else {
        ops.push({ type: 'insert', rightIdx: j });
        j += 1;
      }
    }
    while (i < n) ops.push({ type: 'delete', leftIdx: i++ });
    while (j < m) ops.push({ type: 'insert', rightIdx: j++ });
  } else {
    const maxLen = Math.max(n, m);
    for (let k = 0; k < maxLen; k += 1) {
      if (k < n && k < m && leftLines[k] === rightLines[k]) {
        ops.push({ type: 'equal', leftIdx: k, rightIdx: k });
      } else {
        if (k < n) ops.push({ type: 'delete', leftIdx: k });
        if (k < m) ops.push({ type: 'insert', rightIdx: k });
      }
    }
  }

  // Pair contiguous deletes + inserts into side-by-side 'modified' rows with word highlights
  const rows: SideBySideDiffRow[] = [];
  let addedCount = 0;
  let removedCount = 0;
  let changedCount = 0;

  let idx = 0;
  while (idx < ops.length) {
    const op = ops[idx];
    if (op.type === 'equal') {
      const li = op.leftIdx!;
      const ri = op.rightIdx!;
      rows.push({
        kind: 'equal',
        leftLineNumber: li + 1,
        rightLineNumber: ri + 1,
        leftText: leftLines[li],
        rightText: rightLines[ri],
      });
      idx += 1;
      continue;
    }

    const deletes: number[] = [];
    const inserts: number[] = [];
    while (idx < ops.length && ops[idx].type !== 'equal') {
      if (ops[idx].type === 'delete') deletes.push(ops[idx].leftIdx!);
      else inserts.push(ops[idx].rightIdx!);
      idx += 1;
    }

    const pairCount = Math.max(deletes.length, inserts.length);
    for (let p = 0; p < pairCount; p += 1) {
      const li = deletes[p];
      const ri = inserts[p];
      if (li !== undefined && ri !== undefined) {
        const { leftSpans, rightSpans } = computeWordDiff(leftLines[li], rightLines[ri]);
        rows.push({
          kind: 'modified',
          leftLineNumber: li + 1,
          rightLineNumber: ri + 1,
          leftText: leftLines[li],
          rightText: rightLines[ri],
          leftSpans,
          rightSpans,
        });
        changedCount += 1;
      } else if (li !== undefined) {
        rows.push({
          kind: 'removed',
          leftLineNumber: li + 1,
          rightLineNumber: null,
          leftText: leftLines[li],
          rightText: '',
        });
        removedCount += 1;
      } else if (ri !== undefined) {
        rows.push({
          kind: 'added',
          leftLineNumber: null,
          rightLineNumber: ri + 1,
          leftText: '',
          rightText: rightLines[ri],
        });
        addedCount += 1;
      }
    }
  }

  return { rows, addedCount, removedCount, changedCount };
}

export interface TextMatchRange {
  start: number;
  end: number;
  lineNumber: number;
  linePreview: string;
}

export interface FindOptions {
  caseSensitive: boolean;
  useRegex: boolean;
}

/**
 * Finds all match offsets + 1-based line numbers in a text buffer.
 */
export function findTextMatches(
  text: string,
  query: string,
  options: FindOptions
): { matches: TextMatchRange[]; regexError: string | null } {
  if (!query) return { matches: [], regexError: null };

  let regex: RegExp;
  try {
    const pattern = options.useRegex
      ? query
      : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    regex = new RegExp(pattern, options.caseSensitive ? 'g' : 'gi');
  } catch (err) {
    return {
      matches: [],
      regexError: err instanceof Error ? err.message : '正则表达式语法错误',
    };
  }

  const lines = text.split('\n');
  const lineStarts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }

  const findLineIdx = (pos: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= pos) lo = mid + 1;
      else hi = mid - 1;
    }
    return Math.max(0, hi);
  };

  const matches: TextMatchRange[] = [];
  let m: RegExpExecArray | null;
  let guard = 0;
  while ((m = regex.exec(text)) !== null && guard < 2000) {
    guard += 1;
    if (m[0].length === 0) {
      regex.lastIndex += 1;
      continue;
    }
    const lineIdx = findLineIdx(m.index);
    matches.push({
      start: m.index,
      end: m.index + m[0].length,
      lineNumber: lineIdx + 1,
      linePreview: lines[lineIdx]?.trim().slice(0, 120) ?? '',
    });
  }

  return { matches, regexError: null };
}

/**
 * Replaces either a specific match range or all matches across a text buffer.
 */
export function replaceTextMatches(
  text: string,
  query: string,
  replacement: string,
  options: FindOptions,
  targetIndex?: number
): { nextText: string; replacedCount: number } {
  const { matches, regexError } = findTextMatches(text, query, options);
  if (regexError || matches.length === 0) {
    return { nextText: text, replacedCount: 0 };
  }

  if (typeof targetIndex === 'number') {
    const target = matches[targetIndex];
    if (!target) return { nextText: text, replacedCount: 0 };
    return {
      nextText: `${text.slice(0, target.start)}${replacement}${text.slice(target.end)}`,
      replacedCount: 1,
    };
  }

  // Replace all from back to front to preserve indices cleanly
  let out = text;
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const m = matches[i];
    out = `${out.slice(0, m.start)}${replacement}${out.slice(m.end)}`;
  }
  return { nextText: out, replacedCount: matches.length };
}

/**
 * Lightweight Winc-inspired local document formatter for Markdown, JSON, and XML/SVG.
 */
export function formatDocumentText(content: string, fileName: string): string {
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.json')) {
    try {
      return `${JSON.stringify(JSON.parse(content), null, 2)}\n`;
    } catch {
      return content;
    }
  }

  if (lower.endsWith('.svg') || lower.endsWith('.xml') || lower.endsWith('.html')) {
    return formatXmlLike(content);
  }

  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    return formatMarkdownText(content);
  }

  // Generic code/text normalization: trim trailing spaces & normalize line endings
  return `${content
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()}\n`;
}

function formatMarkdownText(md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    if (raw.trim().startsWith('```')) {
      inFence = !inFence;
      out.push(raw.replace(/[ \t]+$/, ''));
      continue;
    }
    if (inFence) {
      out.push(raw.replace(/[ \t]+$/, ''));
      continue;
    }

    let line = raw.replace(/[ \t]+$/, '');
    // Normalize ATX heading spacing ("##Title" -> "## Title")
    line = line.replace(/^(#{1,6})([^#\s])/, '$1 $2');
    // Normalize unordered list spacing
    line = line.replace(/^(\s*[-*+])\s+/, '$1 ');

    // Collapse multiple consecutive blank lines
    if (line === '' && out[out.length - 1] === '') {
      continue;
    }
    out.push(line);
  }

  return `${out.join('\n').trimEnd()}\n`;
}

function formatXmlLike(xml: string): string {
  const compact = xml.replace(/>\s+</g, '><').trim();
  const tokens = compact.replace(/(>)(<)/g, '$1\n$2').split('\n');
  let indent = 0;
  const formatted: string[] = [];
  for (const token of tokens) {
    const t = token.trim();
    if (!t) continue;
    if (/^<\/[^>]+>/.test(t)) {
      indent = Math.max(0, indent - 1);
    }
    formatted.push(`${'  '.repeat(indent)}${t}`);
    if (/^<[^!?/][^>]*[^/]>$/.test(t) && !/<\/[^>]+>$/.test(t)) {
      indent += 1;
    }
  }
  return `${formatted.join('\n')}\n`;
}

export function detectCodeLanguageLabel(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'TypeScript',
    tsx: 'TSX',
    js: 'JavaScript',
    jsx: 'JSX',
    rs: 'Rust',
    py: 'Python',
    json: 'JSON',
    toml: 'TOML',
    yaml: 'YAML',
    yml: 'YAML',
    css: 'CSS',
    html: 'HTML',
    xml: 'XML',
    svg: 'SVG',
    sh: 'Shell',
    sql: 'SQL',
    go: 'Go',
    c: 'C',
    cpp: 'C++',
  };
  return map[ext] || ext.toUpperCase() || 'Text';
}

export interface SyntaxToken {
  type: 'plain' | 'keyword' | 'string' | 'comment' | 'number' | 'tag';
  text: string;
}

const CODE_KEYWORDS = new Set([
  'async',
  'await',
  'break',
  'case',
  'class',
  'const',
  'continue',
  'def',
  'default',
  'else',
  'enum',
  'export',
  'false',
  'fn',
  'for',
  'from',
  'function',
  'if',
  'impl',
  'import',
  'in',
  'interface',
  'let',
  'match',
  'mod',
  'mut',
  'new',
  'null',
  'pub',
  'return',
  'self',
  'static',
  'struct',
  'switch',
  'trait',
  'true',
  'type',
  'undefined',
  'use',
  'var',
  'where',
  'while',
]);

/**
 * Fast, zero-dependency line tokenizer for Winc-style syntax highlighting in Code/SVG/JSON editors.
 */
export function tokenizeCodeLine(line: string, fileName: string): SyntaxToken[] {
  if (!line) return [];
  const lower = fileName.toLowerCase();
  const isMarkup = lower.endsWith('.svg') || lower.endsWith('.xml') || lower.endsWith('.html');

  const tokens: SyntaxToken[] = [];
  const regex = isMarkup
    ? /(<!--[\s\S]*?-->|<\/?[\w:-]+|\/?>|"[^"]*"|'[^']*'|[\w:-]+(?==))/g
    : /(\/\/.*$|#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/gm;

  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(line)) !== null) {
    if (m.index > lastIdx) {
      tokens.push({ type: 'plain', text: line.slice(lastIdx, m.index) });
    }
    const val = m[0];
    if (val.startsWith('//') || val.startsWith('<!--') || (val.startsWith('#') && !isMarkup)) {
      tokens.push({ type: 'comment', text: val });
    } else if (val.startsWith('"') || val.startsWith("'") || val.startsWith('`')) {
      tokens.push({ type: 'string', text: val });
    } else if (isMarkup && (val.startsWith('<') || val === '>' || val === '/>')) {
      tokens.push({ type: 'tag', text: val });
    } else if (/^\d/.test(val)) {
      tokens.push({ type: 'number', text: val });
    } else if (CODE_KEYWORDS.has(val) || isMarkup) {
      tokens.push({ type: 'keyword', text: val });
    } else {
      tokens.push({ type: 'plain', text: val });
    }
    lastIdx = m.index + val.length;
  }

  if (lastIdx < line.length) {
    tokens.push({ type: 'plain', text: line.slice(lastIdx) });
  }
  return tokens;
}
