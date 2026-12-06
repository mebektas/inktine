import {
  baseNameFromRelativePath,
  isSameOrDescendantPath,
  remapRenamedPath,
} from "../lib/relativePath";
import type {
  PersistedLayoutNode,
  PersistedPaneTab,
  TreeNode,
  VaultLayout,
} from "../types/vault";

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
  sizes: number[];
  children: LayoutNode[];
}

export type LayoutNode = LayoutLeaf | LayoutSplit;

export type LayoutFileEvent =
  | { type: "file:moved"; fromPath: string; toPath: string }
  | { type: "file:deleted"; relativePath: string };

export interface OpenTabOptions {
  /** View types restricted to a single instance across the entire layout tree. */
  singletonViewTypes?: readonly string[];
  /**
   * - `"new-tab"` (default): appends a new tab to the pane.
   * - `"replace"`: replaces the pane's active unpinned non-singleton tab in place.
   */
  mode?: "new-tab" | "replace";
}

export const MIN_PANE_RATIO = 0.12;
export const DEFAULT_SINGLETON_VIEW_TYPES: readonly string[] = ["settings"];

export function equalSizes(count: number): number[] {
  if (count <= 0) {
    return [];
  }
  const weight = 1 / count;
  return Array.from({ length: count }, () => weight);
}

export function normalizeSizes(sizes: readonly number[]): number[] {
  if (sizes.length === 0) {
    return [];
  }
  let sum = 0;
  for (const size of sizes) {
    if (!Number.isFinite(size) || size <= 0) {
      return equalSizes(sizes.length);
    }
    sum += size;
  }
  if (sum <= 0) {
    return equalSizes(sizes.length);
  }
  return sizes.map((size) => size / sum);
}

export function computeResizedPair(
  firstSize: number,
  secondSize: number,
  delta: number,
): [number, number] {
  if (!Number.isFinite(delta) || delta === 0) {
    return [firstSize, secondSize];
  }
  const pairSum = firstSize + secondSize;
  const minRatio = Math.min(MIN_PANE_RATIO, pairSum * 0.25);
  const nextFirst = Math.min(
    pairSum - minRatio,
    Math.max(minRatio, firstSize + delta),
  );
  const nextSecond = pairSum - nextFirst;
  return [nextFirst, nextSecond];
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
    for (const child of node.children) {
      collectNodeIds(child, into);
    }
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

/**
 * Ensures a split has >= 2 children, flattens any direct child split sharing
 * the same direction (preserving proportional weights), and normalizes sizes
 * so their sum equals 1.
 */
function flattenAndNormalizeSplit(
  id: string,
  direction: SplitDirection,
  children: readonly LayoutNode[],
  sizes: readonly number[],
): LayoutNode {
  const normalizedInputSizes =
    sizes.length === children.length
      ? normalizeSizes(sizes)
      : equalSizes(children.length);

  const flatChildren: LayoutNode[] = [];
  const flatSizes: number[] = [];

  for (let i = 0; i < children.length; i += 1) {
    const child = children[i];
    const slotWeight = normalizedInputSizes[i];
    if (child.kind === "split" && child.direction === direction) {
      const childSizes = normalizeSizes(child.sizes);
      for (let j = 0; j < child.children.length; j += 1) {
        flatChildren.push(child.children[j]);
        flatSizes.push(slotWeight * childSizes[j]);
      }
    } else {
      flatChildren.push(child);
      flatSizes.push(slotWeight);
    }
  }

  if (flatChildren.length === 1) {
    return flatChildren[0];
  }

  return {
    kind: "split",
    id,
    direction,
    sizes: normalizeSizes(flatSizes),
    children: flatChildren,
  };
}

function mapLeaves(
  node: LayoutNode,
  updater: (leaf: LayoutLeaf) => LayoutLeaf,
): LayoutNode {
  if (node.kind === "leaf") {
    return updater(node);
  }
  let changed = false;
  const nextChildren = node.children.map((child) => {
    const next = mapLeaves(child, updater);
    if (next !== child) {
      changed = true;
    }
    return next;
  });
  return changed ? { ...node, children: nextChildren } : node;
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
  for (const child of root.children) {
    const found = findLeaf(child, paneId);
    if (found) {
      return found;
    }
  }
  return null;
}

export function findSplit(root: LayoutNode, splitId: string): LayoutSplit | null {
  if (root.kind === "leaf") {
    return null;
  }
  if (root.id === splitId) {
    return root;
  }
  for (const child of root.children) {
    const found = findSplit(child, splitId);
    if (found) {
      return found;
    }
  }
  return null;
}

export function listLeaves(root: LayoutNode): LayoutLeaf[] {
  if (root.kind === "leaf") {
    return [root];
  }
  const result: LayoutLeaf[] = [];
  for (const child of root.children) {
    result.push(...listLeaves(child));
  }
  return result;
}

export function resolveFocusedPaneId(
  root: LayoutNode,
  preferredPaneId: string | null,
): string {
  if (preferredPaneId && findLeaf(root, preferredPaneId)) {
    return preferredPaneId;
  }
  return listLeaves(root)[0].id;
}

export function findNextLeafId(root: LayoutNode, currentPaneId: string): string {
  const leaves = listLeaves(root);
  if (leaves.length <= 1) {
    return leaves[0].id;
  }
  const idx = leaves.findIndex((leaf) => leaf.id === currentPaneId);
  if (idx === -1) {
    return leaves[0].id;
  }
  return leaves[(idx + 1) % leaves.length].id;
}

export function isResourceReferencedInTree(
  root: LayoutNode,
  resourceId: string,
  isFileBacked: (viewType: string) => boolean = defaultIsFileBacked,
): boolean {
  if (root.kind === "leaf") {
    return root.tabs.some(
      (tab) => isFileBacked(tab.viewType) && tab.resourceId === resourceId,
    );
  }
  return root.children.some((child) =>
    isResourceReferencedInTree(child, resourceId, isFileBacked),
  );
}

export function findTabByViewType(
  root: LayoutNode,
  viewType: string,
): { paneId: string; tab: PaneTab } | null {
  if (root.kind === "leaf") {
    const tab = root.tabs.find((item) => item.viewType === viewType);
    return tab ? { paneId: root.id, tab } : null;
  }
  for (const child of root.children) {
    const found = findTabByViewType(child, viewType);
    if (found) {
      return found;
    }
  }
  return null;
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

/**
 * N-ary equal-distribution split:
 * - If the target leaf's direct parent already splits in `direction`, insert
 *   the new leaf directly beside it and equalize all siblings (`1 / n`).
 * - If the target leaf is root or its direct parent splits perpendicular to
 *   `direction`, wrap only the target leaf in a new 2-child split `[0.5, 0.5]`.
 */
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
  const newLeaf: LayoutLeaf = {
    kind: "leaf",
    id: newPaneId,
    tabs: initialTab ? [initialTab] : [],
    activeTabId: initialTab ? initialTab.id : null,
    history: initialTab ? [initialTab.id] : [],
    historyIndex: initialTab ? 0 : -1,
  };

  if (root.kind === "leaf") {
    return {
      kind: "split",
      id: splitId,
      direction,
      sizes: [0.5, 0.5],
      children: [root, newLeaf],
    };
  }

  const visit = (node: LayoutNode): LayoutNode => {
    if (node.kind === "leaf") {
      return node;
    }

    const directIdx = node.children.findIndex(
      (child) => child.kind === "leaf" && child.id === paneId,
    );
    if (directIdx !== -1) {
      if (node.direction === direction) {
        const nextChildren = [
          ...node.children.slice(0, directIdx + 1),
          newLeaf,
          ...node.children.slice(directIdx + 1),
        ];
        return {
          ...node,
          children: nextChildren,
          sizes: equalSizes(nextChildren.length),
        };
      }

      const targetLeaf = node.children[directIdx];
      const wrapped: LayoutSplit = {
        kind: "split",
        id: splitId,
        direction,
        sizes: [0.5, 0.5],
        children: [targetLeaf, newLeaf],
      };
      const nextChildren = node.children.map((child, idx) =>
        idx === directIdx ? wrapped : child,
      );
      return {
        ...node,
        children: nextChildren,
      };
    }

    let changed = false;
    const nextChildren = node.children.map((child) => {
      const next = visit(child);
      if (next !== child) {
        changed = true;
      }
      return next;
    });
    return changed ? { ...node, children: nextChildren } : node;
  };

  return visit(root);
}

/**
 * Removes `paneId` from its parent split, re-normalizes sibling weights to sum
 * to 1, promotes a sole remaining child upward, and flattens any same-direction
 * split that becomes a direct child of a matching split. Closing the last root
 * leaf empties it instead of removing the root.
 */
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

  const remove = (node: LayoutNode): LayoutNode | null => {
    if (node.kind === "leaf") {
      return node.id === paneId ? null : node;
    }

    let changed = false;
    const keptChildren: LayoutNode[] = [];
    const keptSizes: number[] = [];

    for (let i = 0; i < node.children.length; i += 1) {
      const child = node.children[i];
      const next = remove(child);
      if (next !== child) {
        changed = true;
      }
      if (next !== null) {
        keptChildren.push(next);
        keptSizes.push(node.sizes[i] ?? 1 / node.children.length);
      }
    }

    if (!changed) {
      return node;
    }
    if (keptChildren.length === 0) {
      return null;
    }
    if (keptChildren.length === 1) {
      return keptChildren[0];
    }

    return flattenAndNormalizeSplit(
      node.id,
      node.direction,
      keptChildren,
      keptSizes,
    );
  };

  const result = remove(root);
  if (result !== null) {
    return result;
  }

  const firstLeaf = listLeaves(root)[0];
  return {
    kind: "leaf",
    id: firstLeaf.id,
    tabs: [],
    activeTabId: null,
    history: [],
    historyIndex: -1,
  };
}

/**
 * Resizes the boundary between `children[dividerIndex]` and
 * `children[dividerIndex + 1]` by `delta` (fraction of container space),
 * preserving `pairSum` and leaving all other siblings untouched.
 */
export function resizeSplitDivider(
  root: LayoutNode,
  splitId: string,
  dividerIndex: number,
  delta: number,
): LayoutNode {
  if (!Number.isFinite(delta) || delta === 0) {
    return root;
  }

  const visit = (node: LayoutNode): LayoutNode => {
    if (node.kind === "leaf") {
      return node;
    }
    if (node.id === splitId) {
      if (
        !Number.isInteger(dividerIndex) ||
        dividerIndex < 0 ||
        dividerIndex >= node.children.length - 1
      ) {
        return node;
      }
      const normalized = normalizeSizes(node.sizes);
      const firstSize = normalized[dividerIndex];
      const secondSize = normalized[dividerIndex + 1];
      const [nextFirst, nextSecond] = computeResizedPair(
        firstSize,
        secondSize,
        delta,
      );
      if (
        Math.abs(nextFirst - firstSize) < 1e-9 &&
        Math.abs(nextSecond - secondSize) < 1e-9
      ) {
        return node;
      }
      const nextSizes = [...normalized];
      nextSizes[dividerIndex] = nextFirst;
      nextSizes[dividerIndex + 1] = nextSecond;
      return {
        ...node,
        sizes: nextSizes,
      };
    }

    let changed = false;
    const nextChildren = node.children.map((child) => {
      const next = visit(child);
      if (next !== child) {
        changed = true;
      }
      return next;
    });
    return changed ? { ...node, children: nextChildren } : node;
  };

  return visit(root);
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

    if (options.mode === "replace" && leaf.activeTabId !== null) {
      const activeIdx = leaf.tabs.findIndex(
        (item) => item.id === leaf.activeTabId,
      );
      const activeTab = activeIdx !== -1 ? leaf.tabs[activeIdx] : null;
      if (
        activeTab &&
        !activeTab.pinned &&
        !singletonTypes.includes(activeTab.viewType)
      ) {
        const replaced = leaf.tabs.map((item, idx) =>
          idx === activeIdx ? tab : item,
        );
        const nextTabs = normalizeTabOrder(replaced);
        const nextHistory = reconcileHistory(leaf.history, nextTabs, tab.id);
        return {
          ...leaf,
          tabs: nextTabs,
          activeTabId: tab.id,
          ...nextHistory,
        };
      }
    }

    const baseTabs =
      tab.viewType !== "welcome"
        ? leaf.tabs.filter((item) => item.viewType !== "welcome" || item.pinned)
        : leaf.tabs;
    const nextTabs = normalizeTabOrder([...baseTabs, tab]);
    const nextHistory =
      baseTabs.length !== leaf.tabs.length
        ? reconcileHistory(leaf.history, nextTabs, tab.id)
        : pushHistory(leaf.history, leaf.historyIndex, tab.id);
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
    leaf.activeTabId &&
      leaf.tabs.findIndex((t) => t.id === leaf.activeTabId) <= pivotIdx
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

  let changed = false;
  const keptChildren: LayoutNode[] = [];
  const keptSizes: number[] = [];

  for (let i = 0; i < node.children.length; i += 1) {
    const child = node.children[i];
    const next = pruneCollapsedLeaves(child, collapsedLeafIds);
    if (next !== child) {
      changed = true;
    }
    if (next !== null) {
      keptChildren.push(next);
      keptSizes.push(node.sizes[i] ?? 1 / node.children.length);
    }
  }

  if (!changed) {
    return node;
  }
  if (keptChildren.length === 0) {
    return null;
  }
  if (keptChildren.length === 1) {
    return keptChildren[0];
  }

  return flattenAndNormalizeSplit(
    node.id,
    node.direction,
    keptChildren,
    keptSizes,
  );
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

export function canGoBackInPane(leaf: LayoutLeaf): boolean {
  return leaf.historyIndex > 0 && leaf.history.length > 1;
}

export function canGoForwardInPane(leaf: LayoutLeaf): boolean {
  return leaf.historyIndex >= 0 && leaf.historyIndex < leaf.history.length - 1;
}

export function navigatePaneHistory(
  root: LayoutNode,
  paneId: string,
  delta: -1 | 1,
): LayoutNode {
  return updateLeafById(root, paneId, (leaf) => {
    const nextIndex = leaf.historyIndex + delta;
    if (nextIndex < 0 || nextIndex >= leaf.history.length) {
      return leaf;
    }
    const targetTabId = leaf.history[nextIndex];
    if (!leaf.tabs.some((tab) => tab.id === targetTabId)) {
      return leaf;
    }
    return {
      ...leaf,
      activeTabId: targetTabId,
      historyIndex: nextIndex,
    };
  });
}

export function collectTreeFilePaths(nodes: readonly TreeNode[]): Set<string> {
  const paths = new Set<string>();
  const walk = (items: readonly TreeNode[]) => {
    for (const item of items) {
      if (item.kind === "file") {
        paths.add(item.relativePath);
      } else if (item.children) {
        walk(item.children);
      }
    }
  };
  walk(nodes);
  return paths;
}

function serializeLayoutNode(node: LayoutNode): PersistedLayoutNode {
  if (node.kind === "leaf") {
    const tabs: PersistedPaneTab[] = node.tabs.map((tab) => ({
      id: tab.id,
      viewType: tab.viewType,
      resourceId: tab.resourceId,
      title: tab.title,
      ...(tab.pinned ? { pinned: true } : {}),
    }));
    return {
      kind: "leaf",
      id: node.id,
      tabs,
      activeTabId: node.activeTabId,
    };
  }
  return {
    kind: "split",
    id: node.id,
    direction: node.direction,
    sizes: normalizeSizes(node.sizes),
    children: node.children.map(serializeLayoutNode),
  };
}

export function serializeLayout(
  root: LayoutNode,
  focusedPaneId: string,
): VaultLayout {
  return {
    version: 1,
    root: serializeLayoutNode(root),
    focusedPaneId: resolveFocusedPaneId(root, focusedPaneId),
  };
}

export function findMaxTabSequence(root: LayoutNode): number {
  let maxSeq = 0;
  for (const leaf of listLeaves(root)) {
    for (const tab of leaf.tabs) {
      const lastColon = tab.id.lastIndexOf(":");
      if (lastColon !== -1) {
        const parsed = Number.parseInt(tab.id.slice(lastColon + 1), 10);
        if (Number.isFinite(parsed) && parsed > maxSeq) {
          maxSeq = parsed;
        }
      }
    }
  }
  return maxSeq;
}

export function restoreLayout(
  saved: VaultLayout,
  existingFilePaths: ReadonlySet<string>,
  isFileBacked: (viewType: string) => boolean = defaultIsFileBacked,
  singletonViewTypes: readonly string[] = DEFAULT_SINGLETON_VIEW_TYPES,
): { root: LayoutNode; focusedPaneId: string } {
  const seenSingletons = new Set<string>();
  const seenNodeIds = new Set<string>();
  const collapsedLeafIds = new Set<string>();
  let paneSeq = 0;
  let splitSeq = 0;

  const allocUniqueNodeId = (raw: string, prefix: "pane" | "split"): string => {
    const trimmed = raw.trim();
    if (trimmed && !seenNodeIds.has(trimmed)) {
      seenNodeIds.add(trimmed);
      return trimmed;
    }
    while (true) {
      if (prefix === "pane") {
        paneSeq += 1;
        const candidate = `pane-${paneSeq}`;
        if (!seenNodeIds.has(candidate)) {
          seenNodeIds.add(candidate);
          return candidate;
        }
      } else {
        splitSeq += 1;
        const candidate = `split-${splitSeq}`;
        if (!seenNodeIds.has(candidate)) {
          seenNodeIds.add(candidate);
          return candidate;
        }
      }
    }
  };

  const hydrate = (node: PersistedLayoutNode): LayoutNode => {
    if (node.kind === "leaf") {
      const cleanId = allocUniqueNodeId(node.id, "pane");
      const keptTabs: PaneTab[] = [];
      for (const raw of node.tabs) {
        if (isFileBacked(raw.viewType) && !existingFilePaths.has(raw.resourceId)) {
          continue;
        }
        if (singletonViewTypes.includes(raw.viewType)) {
          if (seenSingletons.has(raw.viewType)) {
            continue;
          }
          seenSingletons.add(raw.viewType);
        }
        const dup = keptTabs.some(
          (existing) =>
            existing.id === raw.id ||
            (existing.viewType === raw.viewType &&
              existing.resourceId === raw.resourceId),
        );
        if (dup) {
          continue;
        }
        keptTabs.push({
          id: raw.id,
          viewType: raw.viewType,
          resourceId: raw.resourceId,
          title: isFileBacked(raw.viewType)
            ? baseNameFromRelativePath(raw.resourceId)
            : raw.title,
          ...(raw.pinned ? { pinned: true } : {}),
        });
      }

      const normalizedTabs = normalizeTabOrder(keptTabs);
      if (normalizedTabs.length === 0) {
        collapsedLeafIds.add(cleanId);
        return {
          kind: "leaf",
          id: cleanId,
          tabs: [],
          activeTabId: null,
          history: [],
          historyIndex: -1,
        };
      }

      const activeTabId =
        node.activeTabId &&
        normalizedTabs.some((tab) => tab.id === node.activeTabId)
          ? node.activeTabId
          : normalizedTabs[0].id;

      return {
        kind: "leaf",
        id: cleanId,
        tabs: normalizedTabs,
        activeTabId,
        history: [activeTabId],
        historyIndex: 0,
      };
    }

    const hydratedChildren = node.children.map(hydrate);
    if (hydratedChildren.length === 0) {
      const fallbackId = allocUniqueNodeId("", "pane");
      collapsedLeafIds.add(fallbackId);
      return {
        kind: "leaf",
        id: fallbackId,
        tabs: [],
        activeTabId: null,
        history: [],
        historyIndex: -1,
      };
    }
    return flattenAndNormalizeSplit(
      allocUniqueNodeId(node.id, "split"),
      node.direction,
      hydratedChildren,
      node.sizes,
    );
  };

  let root = hydrate(saved.root);
  if (root.kind === "split" && collapsedLeafIds.size > 0) {
    const pruned = pruneCollapsedLeaves(root, collapsedLeafIds);
    root = pruned ?? createInitialLayout();
  }

  return {
    root,
    focusedPaneId: resolveFocusedPaneId(root, saved.focusedPaneId),
  };
}
