import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeafPane, createWorkspaceTab } from './paneTree';
import {
  countTabMemoryStats,
  forceHibernateBackgroundTabs,
  sweepHibernatableTabs,
} from './hibernation';
import type { WorkspaceFile } from '../types';

function makeFile(id: string, isDirty: boolean): WorkspaceFile {
  return {
    id,
    name: `${id}.md`,
    kind: 'markdown',
    markdownContent: '# hello',
    isDirty,
    updatedAt: 1000,
    revision: 0,
  };
}

test('sweepHibernatableTabs hibernates only idle background unmodified tabs', () => {
  const visibleTab = createWorkspaceTab('f-visible', 'visible.md', 'markdown', 1000, 't-vis');
  const bgCleanTab = createWorkspaceTab('f-clean', 'clean.md', 'markdown', 1000, 't-clean');
  const bgDirtyTab = createWorkspaceTab('f-dirty', 'dirty.md', 'markdown', 1000, 't-dirty');

  const root = createLeafPane([visibleTab, bgCleanTab, bgDirtyTab], 't-vis', 'pane-1');
  const fileMap: Record<string, WorkspaceFile> = {
    'f-visible': makeFile('f-visible', false),
    'f-clean': makeFile('f-clean', false),
    'f-dirty': makeFile('f-dirty', true),
  };

  // Before timeout (5s < 10s) -> none hibernated
  const early = sweepHibernatableTabs(root, fileMap, 6000, 10_000);
  assert.deepEqual(early.newlyHibernatedTabIds, []);

  // After timeout (12s >= 10s) -> only bgCleanTab hibernated
  const swept = sweepHibernatableTabs(root, fileMap, 12_000, 10_000);
  assert.deepEqual(swept.newlyHibernatedTabIds, ['t-clean']);
  assert.deepEqual(swept.newlyHibernatedFileIds, ['f-clean']);

  const stats = countTabMemoryStats(swept.root);
  assert.equal(stats.totalTabs, 3);
  assert.equal(stats.hibernatedTabs, 1);
  assert.equal(stats.activeTabs, 2);
});

test('forceHibernateBackgroundTabs immediately releases clean background tabs while sparing dirty ones', () => {
  const t1 = createWorkspaceTab('f1', 'a.md', 'markdown', 5000, 't1');
  const t2 = createWorkspaceTab('f2', 'b.md', 'markdown', 5000, 't2');
  const t3 = createWorkspaceTab('f3', 'c.md', 'markdown', 5000, 't3');
  const root = createLeafPane([t1, t2, t3], 't1', 'pane-1');

  const fileMap: Record<string, WorkspaceFile> = {
    f1: makeFile('f1', false),
    f2: makeFile('f2', false),
    f3: makeFile('f3', true),
  };

  const res = forceHibernateBackgroundTabs(root, fileMap, 5000);
  assert.deepEqual(res.newlyHibernatedTabIds, ['t2']);
});
