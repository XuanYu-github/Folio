import React, { useEffect, useState } from 'react';
import { BarChart2, ChevronDown, ChevronRight } from 'lucide-react';
import { renderMermaidDiagram } from '../services/mermaidService';
import { detectMermaidDiagramLabel } from '../utils/ferriteUtils';

interface MermaidDiagramBlockProps {
  source: string;
}

function getCurrentDomTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

export const MermaidDiagramBlock: React.FC<MermaidDiagramBlockProps> = ({ source }) => {
  const [theme, setTheme] = useState<'light' | 'dark'>(getCurrentDomTheme);
  const [svgHtml, setSvgHtml] = useState<string>('');
  const [renderError, setRenderError] = useState<string | null>(null);
  const [showSource, setShowSource] = useState<boolean>(false);

  const diagramLabel = detectMermaidDiagramLabel(source);

  // Sync automatically whenever user toggles Light / Dark theme in Settings
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => {
      setTheme(getCurrentDomTheme());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, []);

  // Offline Mermaid SVG rendering with stale-while-typing gracefulness
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      renderMermaidDiagram(source, theme).then((res) => {
        if (cancelled) return;
        if (res.svg) {
          setSvgHtml(res.svg);
          setRenderError(null);
        } else if (res.error) {
          setRenderError(res.error);
        }
      });
    }, 80);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [source, theme]);

  return (
    <div
      data-testid="mermaid-diagram-card"
      className="rounded-lg border border-[#DDD9CE] dark:border-[#2E3648] bg-[#FAF9F5] dark:bg-[#171A21] overflow-hidden"
    >
      {/* Ferrite-inspired Diagram Card Header: Diagram Type + Source Toggle */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[#EAE7DE] dark:border-[#252B3A] bg-[#F4F2EA]/75 dark:bg-[#1C202B]/80">
        <div className="flex items-center gap-1.5 text-xs font-medium text-[#2B6E5C] dark:text-[#7DA8F0]">
          <BarChart2 className="w-3.5 h-3.5 shrink-0" />
          <span>{diagramLabel}</span>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setShowSource((v) => !v);
          }}
          aria-expanded={showSource}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono text-[#6E6B63] dark:text-[#949EB2] hover:bg-[#EAE7DE] dark:hover:bg-[#262C3C] hover:text-[#1C1B18] dark:hover:text-white transition-colors"
        >
          {showSource ? (
            <ChevronDown className="w-3 h-3" />
          ) : (
            <ChevronRight className="w-3 h-3" />
          )}
          <span>Source</span>
          <span className="italic opacity-75">mermaid</span>
        </button>
      </div>

      {/* Expandable Raw Source View */}
      {showSource && (
        <pre
          onClick={(e) => e.stopPropagation()}
          className="px-3.5 py-2.5 text-xs font-mono leading-5 bg-[#F2F0E8] dark:bg-[#12151C] text-[#2A2824] dark:text-[#CFD6E5] border-b border-[#E6E2D8] dark:border-[#252B3A] overflow-x-auto"
        >
          <code>{source}</code>
        </pre>
      )}

      {/* Rendered Vector SVG Canvas */}
      <div className="p-4 overflow-x-auto flex flex-col items-center justify-center min-h-[96px]">
        {svgHtml ? (
          <div
            className="w-full flex justify-center [&_svg]:max-w-full [&_svg]:h-auto"
            dangerouslySetInnerHTML={{ __html: svgHtml }}
          />
        ) : !renderError ? (
          <span className="text-xs font-mono text-[#8A867D] dark:text-[#7E8596]">
            正在渲染 {diagramLabel}...
          </span>
        ) : null}

        {renderError && (
          <div className="mt-2 w-full px-3 py-1.5 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-[11.5px] font-mono text-amber-800 dark:text-amber-300">
            语法提示：{renderError.split('\n')[0]}
          </div>
        )}
      </div>
    </div>
  );
};
