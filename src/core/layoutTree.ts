import {
  baseNameFromRelativePath,
  isSameOrDescendantPath,
  remapRenamedPath,
} from "../lib/relativePath";

export type SplitDirection = "horizontal" | "vertical";

export interface PaneTab {
  id: string;
  viewType: string;
  resourceId: string;
  title: string;
  pinned?: boolean;
}

export interface LayoutLeaf {
  kind: "leaf";
  id: string;
  tabs: PaneTab[];
  activeTabId: string | null;
  history: string[];
  historyIndex: number;
}

export interface LayoutSplit {
  kind: "split";
  id: string;
  direction: SplitDirection;
  ratio: number;
  first: LayoutNode;
  second: LayoutNode;
}

export type LayoutNode = LayoutLeaf | LayoutSplit;

export type LayoutFileEvent =
  | { type: "file:moved"; fromPath: string; toPath: string }
  | { type: "file:deleted"; relativePath: string };

export interface OpenTabOptions {
  /** View types restricted to a single instance across the entire layout tree. */
  singletonViewTypes?: readonly string[];
}

export const MIN_SPLIT_RATIO = 0.15;
export const MAX_SPLIT_RATIO = 0.85;
export const DEFAULT_SPLIT_RATIO = 0.5;
export const DEFAULT_SINGLETON_VIEW_TYPES: readonly string[] = ["settings"];

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) {
    return DEFAULT_SPLIT_RATIO;
  }
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

function normalizeTabOrder(tabs: readonly PaneTab[]): PaneTab[] {
  const pinned: PaneTab[] = [];
  const unpinned: PaneTab[] = [];
  for (const tab of tabs) {
    if (tab.pinned) {
      pinned.push(tab);
    } else {
      unpinned.push(tab);
    }
  }
  return [...pinned, ...unpinned];
}

function collectNodeIds(node: LayoutNode, into: Set<string>): void {
  into.add(node.id);
  if (node.kind === "split") {
    collectNodeIds(node.first, into);
    collectNodeIds(node.second, into);
  }
}

function allocateNodeId(root: LayoutNode, prefix: "pane" | "split"): string {
  const existing = new Set<string>();
  collectNodeIds(root, existing);
  let seq = 1;
  while (existing.has(`${prefix}-${seq}`)) {
    seq += 1;
  }
  return `${prefix}-${seq}`;
}

function pushHistory(
  history: readonly string[],
  historyIndex: number,
  tabId: string | null,
): { history: string[]; historyIndex: number } {
  if (tabId === null) {
    return { history: [...history], historyIndex };
  }
  if (historyIndex >= 0 && history[historyIndex] === tabId) {
    return { history: [...history], historyIndex };
  }
  const base = historyIndex >= 0 ? history.slice(0, historyIndex + 1) : [];
  const next = [...base, tabId];
  return { history: next, historyIndex: next.length - 1 };
}

function reconcileHistory(
  history: readonly string[],
  remainingTabs: readonly PaneTab[],
  activeTabId: string | null,
): { history: string[]; historyIndex: number } {
  const validIds = new Set(remainingTabs.map((tab) => tab.id));
  const filtered: string[] = [];
  for (const id of history) {
    if (!validIds.has(id)) {
      continue;
    }
    if (filtered[filtered.length - 1] !== id) {
      filtered.push(id);
    }
  }

  if (activeTabId === null) {
    return { history: [], historyIndex: -1 };
  }
  if (filtered.length === 0) {
    return { history: [activeTabId], historyIndex: 0 };
  }
  const activeIdx = filtered.lastIndexOf(activeTabId);
  if (activeIdx !== -1) {
    return { history: filtered, historyIndex: activeIdx };
  }
  return {
    history: [...filtered, activeTabId],
    historyIndex: filtered.length,
  };
}

function mapLeaves(
  node: LayoutNode,
  updater: (leaf: LayoutLeaf) => LayoutLeaf,
): LayoutNode {
  if (node.kind === "leaf") {
    return updater(node);
  }
  const nextFirst = mapLeaves(node.first, updater);
  const nextSecond = mapLeaves(node.second, updater);
  if (nextFirst === node.first && nextSecond === node.second) {
    return node;
  }
  return { ...node, first: nextFirst, second: nextSecond };
}

function updateLeafById(
  root: LayoutNode,
  paneId: string,
  updater: (leaf: LayoutLeaf) => LayoutLeaf,
): LayoutNode {
  return mapLeaves(root, (leaf) => (leaf.id === paneId ? updater(leaf) : leaf));
}

export function findLeaf(root: LayoutNode, paneId: string): LayoutLeaf | null {
  if (root.kind === "leaf") {
    return root.id === paneId ? root : null;
  }
  return findLeaf(root.first, paneId) ?? findLeaf(root.second, paneId);
}

export function findSplit(root: LayoutNode, splitId: string): LayoutSplit | null {
  if (root.kind === "leaf") {
    return null;
  }
  if (root.id === splitId) {
    return root;
  }
  return findSplit(root.first, splitId) ?? findSplit(root.second, splitId);
}

export function listLeaves(root: LayoutNode): LayoutLeaf[] {
  if (root.kind === "leaf") {
    return [root];
  }
  return [...listLeaves(root.first), ...listLeaves(root.second)];
}

export function findTabByViewType(
  root: LayoutNode,
  viewType: string,
): { paneId: string; tab: PaneTab } | null {
  if (root.kind === "leaf") {
    const tab = root.tabs.find((item) => item.viewType === viewType);
    return tab ? { paneId: root.id, tab } : null;
  }
  return (
    findTabByViewType(root.first, viewType) ??
    findTabByViewType(root.second, viewType)
  );
}

export function createInitialLayout(
  initialTabs: readonly PaneTab[] = [],
): LayoutLeaf {
  const tabs = normalizeTabOrder(initialTabs);
  const activeTabId = tabs.length > 0 ? tabs[0].id : null;
  return {
    kind: "leaf",
    id: "pane-1",
    tabs,
    activeTabId,
    history: activeTabId ? [activeTabId] : [],
    historyIndex: activeTabId ? 0 : -1,
  };
}

export function selectTabInPane(
  root: LayoutNode,
  paneId: string,
  tabId: string,
): LayoutNode {
  return updateLeafById(root, paneId, (leaf) => {
    if (leaf.activeTabId === tabId || !leaf.tabs.some((tab) => tab.id === tabId)) {
      return leaf;
    }
    const nextHistory = pushHistory(leaf.history, leaf.historyIndex, tabId);
    return {
      ...leaf,
      activeTabId: tabId,
      ...nextHistory,
    };
  });
}

export function splitPane(
  root: LayoutNode,
  paneId: string,
  direction: SplitDirection,
  initialTab?: PaneTab,
): LayoutNode {
  if (!findLeaf(root, paneId)) {
    return root;
  }

  const splitId = allocateNodeId(root, "split");
  const newPaneId = allocateNodeId(root, "pane");
  const secondTabs = initialTab ? [initialTab] : [];
  const secondActiveId = initialTab ? initialTab.id : null;
  const secondLeaf: LayoutLeaf = {
    kind: "leaf",
    id: newPaneId,
    tabs: secondTabs,
    activeTabId: secondActiveId,
    history: secondActiveId ? [secondActiveId] : [],
    historyIndex: secondActiveId ? 0 : -1,
  };

  const replace = (node: LayoutNode): LayoutNode => {
    if (node.kind === "leaf") {
      if (node.id !== paneId) {
        return node;
      }
      return {
        kind: "split",
        id: splitId,
        direction,
        ratio: DEFAULT_SPLIT_RATIO,
        first: node,
        second: secondLeaf,
      };
    }
    const nextFirst = replace(node.first);
    const nextSecond = replace(node.second);
    if (nextFirst === node.first && nextSecond === node.second) {
      return node;
    }
    return { ...node, first: nextFirst, second: nextSecond };
  };

  return replace(root);
}

export function closePane(root: LayoutNode, paneId: string): LayoutNode {
  if (root.kind === "leaf") {
    if (root.id !== paneId) {
      return root;
    }
    return {
      ...root,
      tabs: [],
      activeTabId: null,
      history: [],
      historyIndex: -1,
    };
  }

  if (root.first.kind === "leaf" && root.first.id === paneId) {
    return root.second;
  }
  if (root.second.kind === "leaf" && root.second.id === paneId) {
    return root.first;
  }

  const nextFirst = closePane(root.first, paneId);
  const nextSecond = closePane(root.second, paneId);
  if (nextFirst === root.first && nextSecond === root.second) {
    return root;
  }
  return { ...root, first: nextFirst, second: nextSecond };
}

export function setSplitRatio(
  root: LayoutNode,
  splitId: string,
  ratio: number,
): LayoutNode {
  if (root.kind === "leaf") {
    return root;
  }
  if (root.id === splitId) {
    const clamped = clampSplitRatio(ratio);
    return clamped === root.ratio ? root : { ...root, ratio: clamped };
  }
  const nextFirst = setSplitRatio(root.first, splitId, ratio);
  const nextSecond = setSplitRatio(root.second, splitId, ratio);
  if (nextFirst === root.first && nextSecond === root.second) {
    return root;
  }
  return { ...root, first: nextFirst, second: nextSecond };
}

export function openTabInPane(
  root: LayoutNode,
  paneId: string,
  tab: PaneTab,
  options: OpenTabOptions = {},
): LayoutNode {
  const singletonTypes =
    options.singletonViewTypes ?? DEFAULT_SINGLETON_VIEW_TYPES;

  if (singletonTypes.includes(tab.viewType)) {
    const existing = findTabByViewType(root, tab.viewType);
    if (existing) {
      return selectTabInPane(root, existing.paneId, existing.tab.id);
    }
  }

  return updateLeafById(root, paneId, (leaf) => {
    const existing = leaf.tabs.find(
      (item) =>
        item.id === tab.id ||
        (item.viewType === tab.viewType && item.resourceId === tab.resourceId),
    );
    if (existing) {
      if (leaf.activeTabId === existing.id) {
        return leaf;
      }
      const nextHistory = pushHistory(leaf.history, leaf.historyIndex, existing.id);
      return {
        ...leaf,
        activeTabId: existing.id,
        ...nextHistory,
      };
    }

    const nextTabs = normalizeTabOrder([...leaf.tabs, tab]);
    const nextHistory = pushHistory(leaf.history, leaf.historyIndex, tab.id);
    return {
      ...leaf,
      tabs: nextTabs,
      activeTabId: tab.id,
      ...nextHistory,
    };
  });
}

function removeTabFromLeaf(leaf: LayoutLeaf, tabId: string): LayoutLeaf {
  const closedIdx = leaf.tabs.findIndex((tab) => tab.id === tabId);
  if (closedIdx === -1) {
    return leaf;
  }

  const remaining = leaf.tabs.filter((tab) => tab.id !== tabId);
  let nextActiveId = leaf.activeTabId;
  if (leaf.activeTabId === tabId) {
    if (remaining.length === 0) {
      nextActiveId = null;
    } else {
      const nextIdx = Math.min(closedIdx, remaining.length - 1);
      nextActiveId = remaining[nextIdx].id;
    }
  }

  const nextHistory = reconcileHistory(leaf.history, remaining, nextActiveId);
  return {
    ...leaf,
    tabs: remaining,
    activeTabId: nextActiveId,
    ...nextHistory,
  };
}

export function closeTabInPane(
  root: LayoutNode,
  paneId: string,
  tabId: string,
): LayoutNode {
  const leaf = findLeaf(root, paneId);
  if (!leaf || !leaf.tabs.some((tab) => tab.id === tabId)) {
    return root;
  }

  const updatedLeaf = removeTabFromLeaf(leaf, tabId);
  if (updatedLeaf.tabs.length === 0 && root.kind === "split") {
    return closePane(root, paneId);
  }
  return updateLeafById(root, paneId, () => updatedLeaf);
}

export function moveTab(
  root: LayoutNode,
  fromPaneId: string,
  tabId: string,
  toPaneId: string,
  targetIndex?: number,
): LayoutNode {
  const fromLeaf = findLeaf(root, fromPaneId);
  const toLeaf = findLeaf(root, toPaneId);
  if (!fromLeaf || !toLeaf) {
    return root;
  }

  const movingTab = fromLeaf.tabs.find((tab) => tab.id === tabId);
  if (!movingTab) {
    return root;
  }

  if (fromPaneId === toPaneId) {
    const without = fromLeaf.tabs.filter((tab) => tab.id !== tabId);
    const insertAt =
      targetIndex === undefined
        ? without.length
        : Math.min(without.length, Math.max(0, Math.round(targetIndex)));
    const reordered = [
      ...without.slice(0, insertAt),
      movingTab,
      ...without.slice(insertAt),
    ];
    const normalized = normalizeTabOrder(reordered);
    return updateLeafById(root, fromPaneId, (leaf) => ({
      ...leaf,
      tabs: normalized,
    }));
  }

  const existingInTarget = toLeaf.tabs.find(
    (tab) =>
      tab.id === tabId ||
      (tab.viewType === movingTab.viewType &&
        tab.resourceId === movingTab.resourceId),
  );

  let nextRoot: LayoutNode;
  if (existingInTarget) {
    const nextToHistory = pushHistory(
      toLeaf.history,
      toLeaf.historyIndex,
      existingInTarget.id,
    );
    nextRoot = updateLeafById(root, toPaneId, (leaf) => ({
      ...leaf,
      activeTabId: existingInTarget.id,
      ...nextToHistory,
    }));
  } else {
    const insertAt =
      targetIndex === undefined
        ? toLeaf.tabs.length
        : Math.min(toLeaf.tabs.length, Math.max(0, Math.round(targetIndex)));
    const nextToTabs = normalizeTabOrder([
      ...toLeaf.tabs.slice(0, insertAt),
      movingTab,
      ...toLeaf.tabs.slice(insertAt),
    ]);
    const nextToHistory = pushHistory(
      toLeaf.history,
      toLeaf.historyIndex,
      movingTab.id,
    );

    nextRoot = updateLeafById(root, toPaneId, (leaf) => ({
      ...leaf,
      tabs: nextToTabs,
      activeTabId: movingTab.id,
      ...nextToHistory,
    }));
  }

  const updatedFrom = removeTabFromLeaf(fromLeaf, tabId);
  if (updatedFrom.tabs.length === 0 && nextRoot.kind === "split") {
    nextRoot = closePane(nextRoot, fromPaneId);
  } else {
    nextRoot = updateLeafById(nextRoot, fromPaneId, () => updatedFrom);
  }

  return nextRoot;
}

export function togglePinTab(
  root: LayoutNode,
  paneId: string,
  tabId: string,
): LayoutNode {
  return updateLeafById(root, paneId, (leaf) => {
    const idx = leaf.tabs.findIndex((tab) => tab.id === tabId);
    if (idx === -1) {
      return leaf;
    }
    const target = leaf.tabs[idx];
    const toggled: PaneTab = { ...target, pinned: !target.pinned };
    const without = leaf.tabs.filter((tab) => tab.id !== tabId);
    const pinned = without.filter((tab) => tab.pinned);
    const unpinned = without.filter((tab) => !tab.pinned);

    const nextTabs = [...pinned, toggled, ...unpinned];

    return {
      ...leaf,
      tabs: nextTabs,
    };
  });
}

function retainTabsInPane(
  root: LayoutNode,
  paneId: string,
  predicate: (tab: PaneTab, index: number) => boolean,
  preferredActiveId?: string,
): LayoutNode {
  const leaf = findLeaf(root, paneId);
  if (!leaf) {
    return root;
  }

  const remaining = leaf.tabs.filter(predicate);
  if (remaining.length === leaf.tabs.length) {
    return root;
  }

  if (remaining.length === 0 && root.kind === "split") {
    return closePane(root, paneId);
  }

  let nextActiveId: string | null = null;
  if (
    preferredActiveId &&
    remaining.some((tab) => tab.id === preferredActiveId)
  ) {
    nextActiveId = preferredActiveId;
  } else if (
    leaf.activeTabId &&
    remaining.some((tab) => tab.id === leaf.activeTabId)
  ) {
    nextActiveId = leaf.activeTabId;
  } else if (remaining.length > 0) {
    nextActiveId = remaining[0].id;
  }

  const nextHistory = reconcileHistory(leaf.history, remaining, nextActiveId);
  return updateLeafById(root, paneId, () => ({
    ...leaf,
    tabs: remaining,
    activeTabId: nextActiveId,
    ...nextHistory,
  }));
}

export function closeOtherTabs(
  root: LayoutNode,
  paneId: string,
  keepTabId: string,
): LayoutNode {
  const leaf = findLeaf(root, paneId);
  if (!leaf || !leaf.tabs.some((tab) => tab.id === keepTabId)) {
    return root;
  }
  return retainTabsInPane(
    root,
    paneId,
    (tab) => tab.id === keepTabId || Boolean(tab.pinned),
    keepTabId,
  );
}

export function closeTabsToRight(
  root: LayoutNode,
  paneId: string,
  tabId: string,
): LayoutNode {
  const leaf = findLeaf(root, paneId);
  if (!leaf) {
    return root;
  }
  const pivotIdx = leaf.tabs.findIndex((tab) => tab.id === tabId);
  if (pivotIdx === -1) {
    return root;
  }
  return retainTabsInPane(
    root,
    paneId,
    (tab, idx) => idx <= pivotIdx || Boolean(tab.pinned),
    leaf.activeTabId && leaf.tabs.findIndex((t) => t.id === leaf.activeTabId) <= pivotIdx
      ? leaf.activeTabId
      : tabId,
  );
}

export function closeAllTabs(root: LayoutNode, paneId: string): LayoutNode {
  return retainTabsInPane(root, paneId, (tab) => Boolean(tab.pinned));
}

function defaultIsFileBacked(viewType: string): boolean {
  return viewType === "markdown";
}

function pruneCollapsedLeaves(
  node: LayoutNode,
  collapsedLeafIds: ReadonlySet<string>,
): LayoutNode | null {
  if (node.kind === "leaf") {
    return collapsedLeafIds.has(node.id) ? null : node;
  }
  const nextFirst = pruneCollapsedLeaves(node.first, collapsedLeafIds);
  const nextSecond = pruneCollapsedLeaves(node.second, collapsedLeafIds);
  if (nextFirst === null && nextSecond === null) {
    return null;
  }
  if (nextFirst === null) {
    return nextSecond;
  }
  if (nextSecond === null) {
    return nextFirst;
  }
  if (nextFirst === node.first && nextSecond === node.second) {
    return node;
  }
  return { ...node, first: nextFirst, second: nextSecond };
}

export function syncTreeWithFileEvents(
  root: LayoutNode,
  event: LayoutFileEvent,
  isFileBacked: (viewType: string) => boolean = defaultIsFileBacked,
): LayoutNode {
  if (event.type === "file:moved") {
    return mapLeaves(root, (leaf) => {
      let changed = false;
      const nextTabs = leaf.tabs.map((tab) => {
        if (!isFileBacked(tab.viewType)) {
          return tab;
        }
        const remapped = remapRenamedPath(
          tab.resourceId,
          event.fromPath,
          event.toPath,
        );
        if (remapped === tab.resourceId) {
          return tab;
        }
        changed = true;
        return {
          ...tab,
          resourceId: remapped,
          title: baseNameFromRelativePath(remapped),
        };
      });
      return changed ? { ...leaf, tabs: nextTabs } : leaf;
    });
  }

  const collapsedLeafIds = new Set<string>();
  const updated = mapLeaves(root, (leaf) => {
    const remaining = leaf.tabs.filter(
      (tab) =>
        !isFileBacked(tab.viewType) ||
        !isSameOrDescendantPath(tab.resourceId, event.relativePath),
    );
    if (remaining.length === leaf.tabs.length) {
      return leaf;
    }

    if (remaining.length === 0) {
      collapsedLeafIds.add(leaf.id);
      return {
        ...leaf,
        tabs: [],
        activeTabId: null,
        history: [],
        historyIndex: -1,
      };
    }

    const nextActiveId =
      leaf.activeTabId && remaining.some((tab) => tab.id === leaf.activeTabId)
        ? leaf.activeTabId
        : remaining[0].id;
    const nextHistory = reconcileHistory(leaf.history, remaining, nextActiveId);
    return {
      ...leaf,
      tabs: remaining,
      activeTabId: nextActiveId,
      ...nextHistory,
    };
  });

  if (collapsedLeafIds.size === 0 || updated.kind === "leaf") {
    return updated;
  }

  const pruned = pruneCollapsedLeaves(updated, collapsedLeafIds);
  if (pruned !== null) {
    return pruned;
  }

  const firstLeaf = listLeaves(updated)[0];
  return {
    kind: "leaf",
    id: firstLeaf.id,
    tabs: [],
    activeTabId: null,
    history: [],
    historyIndex: -1,
  };
}
