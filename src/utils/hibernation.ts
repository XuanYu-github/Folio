import type { PaneNode, WorkspaceFile, WorkspaceTab } from '../types';
import { getVisibleTabIds, mapLeafPanes } from './paneTree';

export interface HibernationSweepResult {
  root: PaneNode;
  newlyHibernatedTabIds: string[];
  newlyHibernatedFileIds: string[];
}

export function isTabEligibleForHibernation(
  tab: WorkspaceTab,
  visibleTabIds: Set<string>,
  fileMap: Record<string, WorkspaceFile>,
  now: number,
  timeoutMs: number
): boolean {
  if (timeoutMs <= 0) return false;
  if (tab.status === 'hibernated') return false;
  // Visible active tabs in any split pane are never hibernated
  if (visibleTabIds.has(tab.id)) return false;
  // Never hibernate tabs with unsaved modifications
  const file = fileMap[tab.fileId];
  if (file?.isDirty) return false;

  return now - tab.lastAccessedAt >= timeoutMs;
}

export function sweepHibernatableTabs(
  root: PaneNode,
  fileMap: Record<string, WorkspaceFile>,
  now: number,
  timeoutMs: number
): HibernationSweepResult {
  if (timeoutMs <= 0) {
    return { root, newlyHibernatedTabIds: [], newlyHibernatedFileIds: [] };
  }

  const visibleTabIds = getVisibleTabIds(root);
  const newlyHibernatedTabIds: string[] = [];
  const candidateFileIds = new Set<string>();

  const nextRoot = mapLeafPanes(root, (leaf) => {
    let changed = false;
    const nextTabs = leaf.tabs.map((tab) => {
      if (isTabEligibleForHibernation(tab, visibleTabIds, fileMap, now, timeoutMs)) {
        changed = true;
        newlyHibernatedTabIds.push(tab.id);
        candidateFileIds.add(tab.fileId);
        return {
          ...tab,
          status: 'hibernated' as const,
        };
      }
      return tab;
    });
    return changed ? { ...leaf, tabs: nextTabs } : leaf;
  });

  // Determine which files have zero active tabs remaining so pdfEngine can release their worker proxy
  const activeFileIds = new Set<string>();
  const scanActive = (node: PaneNode) => {
    if (node.type === 'leaf') {
      for (const t of node.tabs) {
        if (t.status === 'active') activeFileIds.add(t.fileId);
      }
      return;
    }
    scanActive(node.first);
    scanActive(node.second);
  };
  scanActive(nextRoot);

  const newlyHibernatedFileIds = [...candidateFileIds].filter((fid) => !activeFileIds.has(fid));

  return {
    root: nextRoot,
    newlyHibernatedTabIds,
    newlyHibernatedFileIds,
  };
}

/**
 * Immediately hibernates every background (non-visible) unmodified tab.
 */
export function forceHibernateBackgroundTabs(
  root: PaneNode,
  fileMap: Record<string, WorkspaceFile>,
  now = Date.now()
): HibernationSweepResult {
  return sweepHibernatableTabs(root, fileMap, now + 1, 1);
}

export function countTabMemoryStats(root: PaneNode): {
  totalTabs: number;
  activeTabs: number;
  hibernatedTabs: number;
} {
  let totalTabs = 0;
  let hibernatedTabs = 0;
  const walk = (node: PaneNode) => {
    if (node.type === 'leaf') {
      for (const tab of node.tabs) {
        totalTabs += 1;
        if (tab.status === 'hibernated') hibernatedTabs += 1;
      }
      return;
    }
    walk(node.first);
    walk(node.second);
  };
  walk(root);
  return {
    totalTabs,
    activeTabs: totalTabs - hibernatedTabs,
    hibernatedTabs,
  };
}
