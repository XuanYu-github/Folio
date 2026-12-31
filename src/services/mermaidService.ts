import mermaid from 'mermaid';
import DOMPurify from 'dompurify';

export interface MermaidRenderResult {
  svg: string;
  error?: string;
}

let renderCounter = 0;
let lastInitializedTheme: 'light' | 'dark' | null = null;
const svgCache = new Map<string, string>();

function configureMermaidTheme(theme: 'light' | 'dark') {
  if (lastInitializedTheme === theme) return;
  lastInitializedTheme = theme;

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    flowchart: {
      curve: 'basis',
      padding: 14,
      nodeSpacing: 36,
      rankSpacing: 44,
    },
    themeVariables:
      theme === 'dark'
        ? {
            darkMode: true,
            background: '#171A21',
            primaryColor: '#222836',
            primaryTextColor: '#E8ECF4',
            primaryBorderColor: '#4E6FA8',
            lineColor: '#7C93B8',
            secondaryColor: '#1E2330',
            tertiaryColor: '#1A1E28',
            edgeLabelBackground: '#171A21',
            clusterBkg: '#1C202B',
            clusterBorder: '#353D52',
            fontFamily:
              '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif',
            fontSize: '13px',
          }
        : {
            darkMode: false,
            background: '#FAF9F5',
            primaryColor: '#F3F1E9',
            primaryTextColor: '#1C1B18',
            primaryBorderColor: '#2B6E5C',
            lineColor: '#5C6F68',
            secondaryColor: '#EFECE3',
            tertiaryColor: '#FAF9F5',
            edgeLabelBackground: '#FAF9F5',
            clusterBkg: '#F4F2EA',
            clusterBorder: '#D5D0C3',
            fontFamily:
              '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif',
            fontSize: '13px',
          },
  });
}

function sanitizeMermaidSvg(rawSvg: string): string {
  return DOMPurify.sanitize(rawSvg, {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ['foreignObject'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['onload', 'onerror', 'onclick', 'onmouseover', 'onfocus'],
  });
}

/**
 * Decoupled offline Mermaid diagram renderer (for Web sandbox; can be swapped to Rust native SVG engine in Tauri).
 */
export async function renderMermaidDiagram(
  source: string,
  theme: 'light' | 'dark'
): Promise<MermaidRenderResult> {
  const trimmed = source.trim();
  if (!trimmed) {
    return { svg: '', error: '图表内容为空' };
  }

  const cacheKey = `${theme}::${trimmed}`;
  const cached = svgCache.get(cacheKey);
  if (cached) {
    return { svg: cached };
  }

  try {
    configureMermaidTheme(theme);
    renderCounter += 1;
    const uniqueId = `folio-mmd-${renderCounter}`;
    const { svg } = await mermaid.render(uniqueId, trimmed);
    const safeSvg = sanitizeMermaidSvg(svg);

    // Keep cache bounded
    if (svgCache.size > 120) {
      const oldest = svgCache.keys().next().value;
      if (oldest) svgCache.delete(oldest);
    }
    svgCache.set(cacheKey, safeSvg);
    return { svg: safeSvg };
  } catch (err) {
    // Clean up any temporary mermaid error container left in document.body
    if (typeof document !== 'undefined') {
      document.querySelectorAll('[id^="dfolio-mmd-"]').forEach((el) => el.remove());
    }
    return {
      svg: '',
      error: err instanceof Error ? err.message : 'Mermaid 语法解析失败',
    };
  }
}
