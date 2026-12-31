import React, { useEffect, useMemo, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  FilePlus,
  FileText,
  FolderOpen,
  Maximize2,
  Moon,
  Presentation,
  Search,
  Sun,
  Table2,
} from 'lucide-react';
import type { FileKind, WorkspaceFile } from '../types';
import { fuzzyScoreMatch } from '../utils/ferriteUtils';

interface QuickSwitcherModalProps {
  files: WorkspaceFile[];
  zenMode: boolean;
  theme: 'light' | 'dark';
  onSelectFile: (fileId: string) => void;
  onToggleZenMode: () => void;
  onToggleTheme: () => void;
  onOpenLocalFiles: () => void;
  onCreateNewMarkdown: () => void;
  onClose: () => void;
}

interface SwitcherItem {
  id: string;
  label: string;
  meta: string;
  icon: React.ReactNode;
  onRun: () => void;
}

function getKindIcon(kind: FileKind): React.ReactNode {
  switch (kind) {
    case 'pdf':
      return <BookOpen className="w-3.5 h-3.5 text-[#3B5BDB] dark:text-[#7C9BFF]" />;
    case 'epub':
    case 'fb2':
    case 'txt':
      return <BookMarked className="w-3.5 h-3.5 text-[#2B6E5C] dark:text-[#6EE7B7]" />;
    case 'docx':
      return <FileText className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />;
    case 'pptx':
      return <Presentation className="w-3.5 h-3.5 text-[#C2410C] dark:text-[#FB923C]" />;
    case 'csv':
      return <Table2 className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF]" />;
    default:
      return <FileText className="w-3.5 h-3.5 text-[#7A776F] dark:text-[#8E95A5]" />;
  }
}

export const QuickSwitcherModal: React.FC<QuickSwitcherModalProps> = ({
  files,
  zenMode,
  theme,
  onSelectFile,
  onToggleZenMode,
  onToggleTheme,
  onOpenLocalFiles,
  onCreateNewMarkdown,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const items = useMemo<SwitcherItem[]>(() => {
    const fileItems: SwitcherItem[] = files.map((file) => ({
      id: `file-${file.id}`,
      label: file.name,
      meta: file.kind.toUpperCase(),
      icon: getKindIcon(file.kind),
      onRun: () => {
        onSelectFile(file.id);
        onClose();
      },
    }));

    const commandItems: SwitcherItem[] = [
      {
        id: 'cmd-zen',
        label: zenMode ? '退出禅模式（恢复工具栏）' : '进入禅模式（专注阅读与写作）',
        meta: 'Ctrl+Shift+Z',
        icon: <Maximize2 className="w-3.5 h-3.5 text-[#2B6E5C] dark:text-[#6EE7B7]" />,
        onRun: () => {
          onToggleZenMode();
          onClose();
        },
      },
      {
        id: 'cmd-theme',
        label: theme === 'dark' ? '切换为浅色温纸主题' : '切换为深色暗夜主题',
        meta: '主题',
        icon:
          theme === 'dark' ? (
            <Sun className="w-3.5 h-3.5 text-amber-400" />
          ) : (
            <Moon className="w-3.5 h-3.5 text-[#5C5952]" />
          ),
        onRun: () => {
          onToggleTheme();
          onClose();
        },
      },
      {
        id: 'cmd-open',
        label: '打开本地文档（PDF / MD / EPUB / DOCX / PPTX / CSV）',
        meta: '文件',
        icon: <FolderOpen className="w-3.5 h-3.5 text-[#5C5952] dark:text-[#9CA3B4]" />,
        onRun: () => {
          onClose();
          onOpenLocalFiles();
        },
      },
      {
        id: 'cmd-new',
        label: '在当前聚焦窗格新建 Markdown 笔记',
        meta: '新建',
        icon: <FilePlus className="w-3.5 h-3.5 text-[#5C5952] dark:text-[#9CA3B4]" />,
        onRun: () => {
          onCreateNewMarkdown();
          onClose();
        },
      },
    ];

    const all = [...fileItems, ...commandItems];
    if (!query.trim()) return all;

    return all
      .map((item) => ({
        item,
        score: Math.max(
          fuzzyScoreMatch(query, item.label),
          fuzzyScoreMatch(query, item.meta)
        ),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.item);
  }, [
    files,
    onClose,
    onCreateNewMarkdown,
    onOpenLocalFiles,
    onSelectFile,
    onToggleTheme,
    onToggleZenMode,
    query,
    theme,
    zenMode,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] bg-black/40 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="快速切换文档与命令"
      data-testid="quick-switcher-modal"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-[#DCD8CD] dark:border-[#2C3140] bg-[#FAF9F5] dark:bg-[#181B22] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-[#E5E2D8] dark:border-[#262B38]">
          <Search className="w-4 h-4 text-[#7A776F] dark:text-[#8E95A5] shrink-0" />
          <input
            autoFocus
            type="text"
            aria-label="搜索工作区文件或命令"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => (items.length ? (i + 1) % items.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) =>
                  items.length ? (i - 1 + items.length) % items.length : 0
                );
              } else if (e.key === 'Enter' && items[activeIndex]) {
                e.preventDefault();
                items[activeIndex].onRun();
              }
            }}
            placeholder="输入文件名或命令（如 epub、禅模式、主题）..."
            className="flex-1 bg-transparent text-sm text-[#1C1B18] dark:text-[#ECEEF2] focus:outline-none"
          />
          <span className="text-[11px] font-mono text-[#8A867D] dark:text-[#747B8C] shrink-0">
            ESC
          </span>
        </div>

        <div className="max-h-72 overflow-y-auto py-1.5">
          {items.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-[#8A867D] dark:text-[#747B8C]">
              未找到匹配的文件或命令
            </div>
          ) : (
            items.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.onRun}
                  className={`w-full flex items-center justify-between gap-3 px-3.5 py-2 text-left text-[13px] transition-colors ${
                    selected
                      ? 'bg-[#ECE9E0] dark:bg-[#242836] text-[#141311] dark:text-white font-medium'
                      : 'text-[#4A4842] dark:text-[#B4BAC8]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0 truncate">
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span className="text-[11px] font-mono text-[#8A867D] dark:text-[#7A8294] shrink-0">
                    {item.meta}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
