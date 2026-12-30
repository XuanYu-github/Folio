import test from 'node:test';
import assert from 'node:assert/strict';
import {
  closeTabInPane,
  createLeafPane,
  createWorkspaceTab,
  getAllLeafPanes,
  moveTabBetweenPanes,
  openFileInPane,
  splitPeerPane,
} from './paneTree';
import type { SplitPaneNode } from '../types';

test('openFileInPane strictly opens in activePaneId without modifying sibling panes or order', () => {
  const leftTab = createWorkspaceTab('file-pdf', 'doc.pdf', 'pdf', 1000, 'tab-left');
  const rightTab = createWorkspaceTab('file-md', 'notes.md', 'markdown', 1000, 'tab-right');
  const root: SplitPaneNode = {
    type: 'split',
    id: 'split-root',
    direction: 'horizontal',
    ratio: 0.5,
    first: createLeafPane([leftTab], leftTab.id, 'pane-left'),
    second: createLeafPane([rightTab], rightTab.id, 'pane-right'),
  };

  // Focus is pane-right; opening a new PDF must open in pane-right, NOT pane-left
  const res = openFileInPane(root, 'pane-right', {
    id: 'file-pdf-2',
    name: 'second.pdf',
    kind: 'pdf',
  });

  const leaves = getAllLeafPanes(res.root);
  assert.equal(leaves.length, 2);
  assert.equal(leaves[0].id, 'pane-left');
  assert.equal(leaves[1].id, 'pane-right');
  assert.equal(leaves[0].tabs.length, 1);
  assert.equal(leaves[1].tabs.length, 2);
  assert.equal(leaves[1].activeTabId, res.openedTabId);
});

test('splitPeerPane and closeTabInPane auto-collapse empty split pane', () => {
  const t1 = createWorkspaceTab('f1', 'a.md', 'markdown', 1000, 't1');
  const root = createLeafPane([t1], t1.id, 'pane-1');

  const splitRes = splitPeerPane(root, 'pane-1', 'horizontal', 2000, 'pane-2', 'split-1');
  assert.equal(splitRes.createdPaneId, 'pane-2');
  const leavesAfterSplit = getAllLeafPanes(splitRes.root);
  assert.equal(leavesAfterSplit.length, 2);

  const pane2TabId = leavesAfterSplit[1].tabs[0].id;
  const closedRes = closeTabInPane(splitRes.root, 'pane-2', pane2TabId, 'pane-2');
  assert.equal(closedRes.root.type, 'leaf');
  assert.equal(closedRes.nextActivePaneId, 'pane-1');
});

test('moveTabBetweenPanes respects lockPaneOrder when moving last tab out', () => {
  const t1 = createWorkspaceTab('f1', 'a.pdf', 'pdf', 1000, 't1');
  const t2 = createWorkspaceTab('f2', 'b.md', 'markdown', 1000, 't2');
  const root: SplitPaneNode = {
    type: 'split',
    id: 'split-root',
    direction: 'horizontal',
    ratio: 0.5,
    first: createLeafPane([t1], t1.id, 'pane-left'),
    second: createLeafPane([t2], t2.id, 'pane-right'),
  };

  const lockedMove = moveTabBetweenPanes(root, 'pane-left', 't1', 'pane-right', undefined, {
    lockPaneOrder: true,
  });
  assert.equal(getAllLeafPanes(lockedMove.root).length, 2);
  assert.equal(getAllLeafPanes(lockedMove.root)[0].tabs.length, 0);

  const unlockedMove = moveTabBetweenPanes(root, 'pane-left', 't1', 'pane-right', undefined, {
    lockPaneOrder: false,
  });
  assert.equal(getAllLeafPanes(unlockedMove.root).length, 1);
  assert.equal(getAllLeafPanes(unlockedMove.root)[0].tabs.length, 2);
});
