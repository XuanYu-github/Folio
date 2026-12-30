import type {
  FileKind,
  LeafPaneNode,
  PaneNode,
  SplitDirection,
  TabViewSnapshot,
  WorkspaceTab,
} from '../types';

let idCounter = 1;

export function createRuntimeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export function createDefaultSnapshot(kind: FileKind): TabViewSnapshot {
  return {
    page: 1,
    scrollTop: 0,
    scrollRatio: 0,
    zoom: 1,
    isSourceMode: false,
    isPageEditorOpen: false,
  };
}

export function createWorkspaceTab(
  fileId: string,
  title: string,
  kind: FileKind,
  now = Date.now(),
  id = createRuntimeId('tab')
): WorkspaceTab {
  return {
    id,
    fileId,
    title,
    kind,
    status: 'active',
    lastAccessedAt: now,
    viewSnapshot: createDefaultSnapshot(kind),
  };
}

export function createLeafPane(
  tabs: WorkspaceTab[] = [],
  activeTabId: string | null = tabs[0]?.id ?? null,
  id = createRuntimeId('pane')
): LeafPaneNode {
  return {
    type: 'leaf',
    id,
    tabs,
    activeTabId,
  };
}

export function getAllLeafPanes(node: PaneNode): LeafPaneNode[] {
  if (node.type === 'leaf') return [node];
  return [...getAllLeafPanes(node.first), ...getAllLeafPanes(node.second)];
}

export function getAllTabs(node: PaneNode): WorkspaceTab[] {
  return getAllLeafPanes(node).flatMap((pane) => pane.tabs);
}

export function getVisibleTabIds(node: PaneNode): Set<string> {
  const set = new Set<string>();
  for (const pane of getAllLeafPanes(node)) {
    if (pane.activeTabId) {
      set.add(pane.activeTabId);
    }
  }
  return set;
}

export function findLeafPane(node: PaneNode, paneId: string): LeafPaneNode | null {
  if (node.type === 'leaf') {
    return node.id === paneId ? node : null;
  }
  return findLeafPane(node.first, paneId) ?? findLeafPane(node.second, paneId);
}

export function mapLeafPanes(
  node: PaneNode,
  updater: (leaf: LeafPaneNode) => LeafPaneNode
): PaneNode {
  if (node.type === 'leaf') {
    return updater(node);
  }
  const nextFirst = mapLeafPanes(node.first, updater);
  const nextSecond = mapLeafPanes(node.second, updater);
  if (nextFirst === node.first && nextSecond === node.second) {
    return node;
  }
  return {
    ...node,
    first: nextFirst,
    second: nextSecond,
  };
}

/**
 * Strictly opens or activates a file ONLY inside `targetPaneId` (the activePaneId).
 * Never hijacks another pane or alters the left/right pane layout order.
 */
export function openFileInPane(
  root: PaneNode,
  targetPaneId: string,
  file: { id: string; name: string; kind: FileKind },
  now = Date.now()
): { root: PaneNode; openedTabId: string; resolvedPaneId: string } {
  const targetExists = findLeafPane(root, targetPaneId);
  const resolvedPaneId = targetExists ? targetPaneId : getAllLeafPanes(root)[0].id;
  let openedTabId = '';

  const nextRoot = mapLeafPanes(root, (leaf) => {
    if (leaf.id !== resolvedPaneId) return leaf;

    const existing = leaf.tabs.find((t) => t.fileId === file.id);
    if (existing) {
      openedTabId = existing.id;
      const updatedTabs = leaf.tabs.map((t) =>
        t.id === existing.id
          ? { ...t, title: file.name, status: 'active' as const, lastAccessedAt: now }
          : t
      );
      return {
        ...leaf,
        tabs: updatedTabs,
        activeTabId: existing.id,
      };
    }

    const newTab = createWorkspaceTab(file.id, file.name, file.kind, now);
    openedTabId = newTab.id;
    return {
      ...leaf,
      tabs: [...leaf.tabs, newTab],
      activeTabId: newTab.id,
    };
  });

  return { root: nextRoot, openedTabId, resolvedPaneId };
}

export function setActiveTabInPane(
  root: PaneNode,
  paneId: string,
  tabId: string,
  now = Date.now()
): PaneNode {
  return mapLeafPanes(root, (leaf) => {
    if (leaf.id !== paneId) return leaf;
    if (!leaf.tabs.some((t) => t.id === tabId)) return leaf;
    return {
      ...leaf,
      activeTabId: tabId,
      tabs: leaf.tabs.map((t) =>
        t.id === tabId
          ? { ...t, status: 'active', lastAccessedAt: now }
          : t.id === leaf.activeTabId
            ? { ...t, lastAccessedAt: now }
            : t
      ),
    };
  });
}

/**
 * Splits a peer leaf pane horizontally or vertically.
 * Copies the currently active tab into the new sibling pane (or creates an empty pane if none).
 */
export function splitPeerPane(
  root: PaneNode,
  paneId: string,
  direction: SplitDirection,
  now = Date.now(),
  newPaneId = createRuntimeId('pane'),
  splitId = createRuntimeId('split')
): { root: PaneNode; createdPaneId: string | null } {
  let createdPaneId: string | null = null;

  const visit = (node: PaneNode): PaneNode => {
    if (node.type === 'leaf') {
      if (node.id !== paneId) return node;
      createdPaneId = newPaneId;
      const activeTab = node.tabs.find((t) => t.id === node.activeTabId) ?? null;
      const clonedTab = activeTab
        ? {
            ...activeTab,
            id: createRuntimeId('tab'),
            status: 'active' as const,
            lastAccessedAt: now,
            viewSnapshot: { ...activeTab.viewSnapshot },
          }
        : null;
      const siblingLeaf = createLeafPane(
        clonedTab ? [clonedTab] : [],
        clonedTab ? clonedTab.id : null,
        newPaneId
      );
      return {
        type: 'split',
        id: splitId,
        direction,
        ratio: 0.5,
        first: node,
        second: siblingLeaf,
      };
    }

    const nextFirst = visit(node.first);
    const nextSecond = visit(node.second);
    if (nextFirst === node.first && nextSecond === node.second) return node;
    return { ...node, first: nextFirst, second: nextSecond };
  };

  const nextRoot = visit(root);
  return { root: nextRoot, createdPaneId };
}

/**
 * Removes empty leaf panes when they are part of a split, automatically collapsing
 * the parent SplitPaneNode into its surviving sibling.
 */
function collapseEmptyLeaf(node: PaneNode, targetEmptyPaneId: string): PaneNode | null {
  if (node.type === 'leaf') {
    if (node.id === targetEmptyPaneId && node.tabs.length === 0) {
      return null;
    }
    return node;
  }

  const nextFirst = collapseEmptyLeaf(node.first, targetEmptyPaneId);
  const nextSecond = collapseEmptyLeaf(node.second, targetEmptyPaneId);

  if (nextFirst === null && nextSecond === null) return null;
  if (nextFirst === null) return nextSecond;
  if (nextSecond === null) return nextFirst;

  if (nextFirst === node.first && nextSecond === node.second) return node;
  return {
    ...node,
    first: nextFirst,
    second: nextSecond,
  };
}

/**
 * Closes a tab inside a pane. If that was the last tab of a split pane,
 * the pane collapses automatically and focus moves cleanly to a surviving peer pane.
 */
export function closeTabInPane(
  root: PaneNode,
  paneId: string,
  tabId: string,
  currentActivePaneId: string
): { root: PaneNode; nextActivePaneId: string } {
  const leafCountBefore = getAllLeafPanes(root).length;

  let paneBecameEmpty = false;
  let updated = mapLeafPanes(root, (leaf) => {
    if (leaf.id !== paneId) return leaf;
    const idx = leaf.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return leaf;

    const remaining = leaf.tabs.filter((t) => t.id !== tabId);
    let nextActiveTabId = leaf.activeTabId;
    if (leaf.activeTabId === tabId) {
      const fallback = remaining[Math.min(idx, remaining.length - 1)] ?? null;
      nextActiveTabId = fallback ? fallback.id : null;
    }

    if (remaining.length === 0) {
      paneBecameEmpty = true;
    }

    return {
      ...leaf,
      tabs: remaining,
      activeTabId: nextActiveTabId,
    };
  });

  if (paneBecameEmpty && leafCountBefore > 1) {
    const collapsed = collapseEmptyLeaf(updated, paneId);
    if (collapsed) {
      updated = collapsed;
    }
  }

  const survivingLeaves = getAllLeafPanes(updated);
  const stillHasActivePane = survivingLeaves.some((l) => l.id === currentActivePaneId);
  const nextActivePaneId = stillHasActivePane
    ? currentActivePaneId
    : survivingLeaves[0].id;

  return { root: updated, nextActivePaneId };
}

/**
 * Moves a tab from sourcePaneId to targetPaneId (or reorders within the same pane).
 * If sourcePaneId becomes empty after moving its last tab and another pane exists,
 * sourcePaneId collapses cleanly unless `lockPaneOrder` is enabled.
 */
export function moveTabBetweenPanes(
  root: PaneNode,
  sourcePaneId: string,
  tabId: string,
  targetPaneId: string,
  targetIndex?: number,
  options?: { lockPaneOrder?: boolean; now?: number }
): { root: PaneNode; nextActivePaneId: string } {
  const now = options?.now ?? Date.now();
  const lockPaneOrder = options?.lockPaneOrder ?? false;
  const sourcePane = findLeafPane(root, sourcePaneId);
  const targetPane = findLeafPane(root, targetPaneId);
  if (!sourcePane || !targetPane) {
    return { root, nextActivePaneId: targetPaneId };
  }

  const movingTab = sourcePane.tabs.find((t) => t.id === tabId);
  if (!movingTab) {
    return { root, nextActivePaneId: targetPaneId };
  }

  // Reorder inside the same pane
  if (sourcePaneId === targetPaneId) {
    const filtered = sourcePane.tabs.filter((t) => t.id !== tabId);
    const insertAt =
      targetIndex === undefined
        ? filtered.length
        : Math.max(0, Math.min(filtered.length, targetIndex));
    filtered.splice(insertAt, 0, { ...movingTab, status: 'active', lastAccessedAt: now });

    const nextRoot = mapLeafPanes(root, (leaf) =>
      leaf.id === sourcePaneId
        ? { ...leaf, tabs: filtered, activeTabId: movingTab.id }
        : leaf
    );
    return { root: nextRoot, nextActivePaneId: sourcePaneId };
  }

  // Cross-pane move
  let sourceBecameEmpty = false;
  let nextRoot = mapLeafPanes(root, (leaf) => {
    if (leaf.id === sourcePaneId) {
      const idx = leaf.tabs.findIndex((t) => t.id === tabId);
      const remaining = leaf.tabs.filter((t) => t.id !== tabId);
      if (remaining.length === 0) sourceBecameEmpty = true;
      const nextActive =
        leaf.activeTabId === tabId
          ? (remaining[Math.min(idx, remaining.length - 1)]?.id ?? null)
          : leaf.activeTabId;
      return { ...leaf, tabs: remaining, activeTabId: nextActive };
    }
    if (leaf.id === targetPaneId) {
      const nextTabs = [...leaf.tabs];
      const insertAt =
        targetIndex === undefined
          ? nextTabs.length
          : Math.max(0, Math.min(nextTabs.length, targetIndex));
      nextTabs.splice(insertAt, 0, { ...movingTab, status: 'active', lastAccessedAt: now });
      return {
        ...leaf,
        tabs: nextTabs,
        activeTabId: movingTab.id,
      };
    }
    return leaf;
  });

  if (sourceBecameEmpty && !lockPaneOrder && getAllLeafPanes(nextRoot).length > 1) {
    const collapsed = collapseEmptyLeaf(nextRoot, sourcePaneId);
    if (collapsed) nextRoot = collapsed;
  }

  return { root: nextRoot, nextActivePaneId: targetPaneId };
}

export function updateSplitRatio(
  node: PaneNode,
  splitId: string,
  ratio: number
): PaneNode {
  const clamped = Math.max(0.18, Math.min(0.82, ratio));
  if (node.type === 'leaf') return node;
  if (node.id === splitId) {
    return { ...node, ratio: clamped };
  }
  const nextFirst = updateSplitRatio(node.first, splitId, clamped);
  const nextSecond = updateSplitRatio(node.second, splitId, clamped);
  if (nextFirst === node.first && nextSecond === node.second) return node;
  return { ...node, first: nextFirst, second: nextSecond };
}

export function updateTabSnapshot(
  root: PaneNode,
  tabId: string,
  patch: Partial<TabViewSnapshot>
): PaneNode {
  return mapLeafPanes(root, (leaf) => {
    let changed = false;
    const nextTabs = leaf.tabs.map((tab) => {
      if (tab.id !== tabId) return tab;
      changed = true;
      return {
        ...tab,
        viewSnapshot: {
          ...tab.viewSnapshot,
          ...patch,
        },
      };
    });
    return changed ? { ...leaf, tabs: nextTabs } : leaf;
  });
}

export function updateTabTitlesForFile(
  root: PaneNode,
  fileId: string,
  title: string
): PaneNode {
  return mapLeafPanes(root, (leaf) => {
    let changed = false;
    const nextTabs = leaf.tabs.map((tab) => {
      if (tab.id && tab.fileId === fileId && tab.title !== title) {
        changed = true;
        return { ...tab, title };
      }
      return tab;
    });
    return changed ? { ...leaf, tabs: nextTabs } : leaf;
  });
}
