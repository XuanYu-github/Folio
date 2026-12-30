import React from 'react';
import { Moon, Sun, X } from 'lucide-react';
import type { WorkbenchSettings } from '../types';

interface SettingsModalProps {
  settings: WorkbenchSettings;
  onUpdateSettings: (patch: Partial<WorkbenchSettings>) => void;
  onClose: () => void;
}

const TIMEOUT_OPTIONS: Array<{ label: string; valueMs: number; hint: string }> = [
  { label: '10 秒', valueMs: 10_000, hint: '便于快速测试后台休眠与恢复' },
  { label: '1 分钟', valueMs: 60_000, hint: '轻量多文档切换' },
  { label: '3 分钟（默认）', valueMs: 180_000, hint: '平衡响应与内存回收' },
  { label: '5 分钟', valueMs: 300_000, hint: '长时间对照阅读' },
  { label: '关闭自动休眠', valueMs: 0, hint: '仅手动点击释放后台内存' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onUpdateSettings,
  onClose,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="工作台设置"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-lg border border-[#E2DFD7] dark:border-[#2C303C] bg-white dark:bg-[#181A20] shadow-xl overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E7E5DE] dark:border-[#262A35] shrink-0">
          <h2 className="text-sm font-semibold text-[#1C1B18] dark:text-[#ECEEF2]">
            工作台设置
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="p-1 rounded text-[#6E6B63] dark:text-[#8E95A5] hover:bg-[#EFECE5] dark:hover:bg-[#252834]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {/* 外观主题 */}
          <div>
            <h3 className="text-xs font-semibold text-[#3B3934] dark:text-[#D5DAE5] mb-2">
              外观主题
            </h3>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="外观主题">
              <button
                type="button"
                role="radio"
                aria-checked={settings.theme === 'light'}
                onClick={() => onUpdateSettings({ theme: 'light' })}
                className={`flex items-center justify-center gap-2 px-3 py-2 rounded-md border text-xs font-medium transition-colors ${
                  settings.theme === 'light'
                    ? 'border-[#3B5BDB] bg-[#3B5BDB]/8 text-[#3B5BDB]'
                    : 'border-[#E5E3DC] dark:border-[#262A35] text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#FAF9F6] dark:hover:bg-[#1E212B]'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>浅色模式</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={settings.theme === 'dark'}
                onClick={() => onUpdateSettings({ theme: 'dark' })}
                className={`flex items-center justify-center gap-2 px-3 py-2 rounded-md border text-xs font-medium transition-colors ${
                  settings.theme === 'dark'
                    ? 'border-[#6C8CFF] bg-[#6C8CFF]/15 text-[#8DA8FF]'
                    : 'border-[#E5E3DC] dark:border-[#262A35] text-[#5C5952] dark:text-[#9CA3B4] hover:bg-[#FAF9F6] dark:hover:bg-[#1E212B]'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>深色模式</span>
              </button>
            </div>
          </div>

          <div className="pt-4 border-t border-[#ECEAE3] dark:border-[#242833]">
            <h3 className="text-xs font-semibold text-[#3B3934] dark:text-[#D5DAE5] mb-1">
              后台标签页自动休眠时间
            </h3>
            <p className="text-xs text-[#7A776F] dark:text-[#8E95A5] mb-3 leading-relaxed">
              非激活且无未保存修改的标签页闲置超时后，将自动卸载 Canvas / 编辑器实例以回收内存，切回时自动恢复页码与滚动位置。
            </p>
            <div className="space-y-1.5" role="radiogroup" aria-label="后台休眠时间">
              {TIMEOUT_OPTIONS.map((opt) => {
                const selected = settings.hibernationTimeoutMs === opt.valueMs;
                return (
                  <button
                    key={opt.valueMs}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() =>
                      onUpdateSettings({ hibernationTimeoutMs: opt.valueMs })
                    }
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-md border text-left transition-colors ${
                      selected
                        ? 'border-[#3B5BDB] dark:border-[#6C8CFF] bg-[#3B5BDB]/6 dark:bg-[#6C8CFF]/10'
                        : 'border-[#E5E3DC] dark:border-[#262A35] hover:bg-[#FAF9F6] dark:hover:bg-[#1E212B]'
                    }`}
                  >
                    <span className="text-xs font-medium text-[#1C1B18] dark:text-[#ECEEF2]">
                      {opt.label}
                    </span>
                    <span className="text-[11px] text-[#7A776F] dark:text-[#8E95A5]">
                      {opt.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-[#ECEAE3] dark:border-[#242833] space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-medium text-[#1C1B18] dark:text-[#ECEEF2]">
                  锁定窗格顺序
                </div>
                <div className="text-[11px] text-[#7A776F] dark:text-[#8E95A5]">
                  禁止新增拆分或自动折叠空窗格，保持当前对照排版
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.lockPaneOrder}
                onClick={() =>
                  onUpdateSettings({ lockPaneOrder: !settings.lockPaneOrder })
                }
                className={`relative w-9 h-5 rounded-full transition-colors ${
                  settings.lockPaneOrder
                    ? 'bg-[#3B5BDB] dark:bg-[#6C8CFF]'
                    : 'bg-[#D8D5CC] dark:bg-[#323646]'
                }`}
              >
                <span
                  className={`block w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                    settings.lockPaneOrder ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
