import type { WorkspaceTab } from "../components/TabBar";
import { isSameOrDescendantPath, remapRenamedPath } from "../lib/relativePath";

export interface TabWorkspaceState {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
}

export function createWelcomeTab(): WorkspaceTab {
  return {
    id: "welcome",
    view: { viewType: "welcome", resourceId: "welcome" },
  };
}

export function createInitialTabState(): TabWorkspaceState {
  return {
    tabs: [createWelcomeTab()],
    activeTabId: "welcome",
  };
}

export function selectTabInWorkspace(
  state: TabWorkspaceState,
  tabId: string | null,
): TabWorkspaceState {
  if (state.activeTabId === tabId) {
    return state;
  }
  return { ...state, activeTabId: tabId };
}

export function openTabInWorkspace(
  state: TabWorkspaceState,
  newTab: WorkspaceTab,
): TabWorkspaceState {
  return {
    tabs: [...state.tabs.filter((tab) => tab.view.viewType !== "welcome"), newTab],
    activeTabId: newTab.id,
  };
}

export function closeTabInWorkspace(
  state: TabWorkspaceState,
  tabId: string,
): TabWorkspaceState {
  const idx = state.tabs.findIndex((tab) => tab.id === tabId);
  if (idx === -1) {
    return state;
  }

  const remaining = state.tabs.filter((tab) => tab.id !== tabId);
  let nextActiveTabId = state.activeTabId;
  if (state.activeTabId === tabId) {
    if (remaining.length === 0) {
      nextActiveTabId = null;
    } else {
      const nextIndex = Math.min(idx, remaining.length - 1);
      nextActiveTabId = remaining[nextIndex].id;
    }
  }

  return {
    tabs: remaining,
    activeTabId: nextActiveTabId,
  };
}

export function remapMovedTabs(
  state: TabWorkspaceState,
  fromPath: string,
  toPath: string,
  isFileBacked: (viewType: string) => boolean,
): TabWorkspaceState {
  let changed = false;
  const nextTabs = state.tabs.map((tab) => {
    if (!isFileBacked(tab.view.viewType)) {
      return tab;
    }
    const remapped = remapRenamedPath(tab.view.resourceId, fromPath, toPath);
    if (remapped === tab.view.resourceId) {
      return tab;
    }
    changed = true;
    return {
      ...tab,
      view: { ...tab.view, resourceId: remapped },
    };
  });

  return changed ? { ...state, tabs: nextTabs } : state;
}

export function pruneDeletedTabs(
  state: TabWorkspaceState,
  deletedPath: string,
  isFileBacked: (viewType: string) => boolean,
): TabWorkspaceState {
  const remaining = state.tabs.filter(
    (tab) =>
      !isFileBacked(tab.view.viewType) ||
      !isSameOrDescendantPath(tab.view.resourceId, deletedPath),
  );
  if (remaining.length === state.tabs.length) {
    return state;
  }

  const activeStillExists =
    state.activeTabId !== null &&
    remaining.some((tab) => tab.id === state.activeTabId);

  return {
    tabs: remaining,
    activeTabId: activeStillExists
      ? state.activeTabId
      : remaining.length > 0
        ? remaining[0].id
        : null,
  };
}

export function remapExpandedFolders(
  expanded: Record<string, boolean>,
  fromPath: string,
  toPath: string,
): Record<string, boolean> {
  let changed = false;
  const untouched: [string, boolean][] = [];
  const remappedEntries: [string, boolean][] = [];

  for (const [key, isExpanded] of Object.entries(expanded)) {
    const nextKey = remapRenamedPath(key, fromPath, toPath);
    if (nextKey !== key) {
      changed = true;
      remappedEntries.push([nextKey, isExpanded]);
    } else {
      untouched.push([key, isExpanded]);
    }
  }

  if (!changed) {
    return expanded;
  }

  const next: Record<string, boolean> = {};
  for (const [key, isExpanded] of untouched) {
    next[key] = isExpanded;
  }
  for (const [key, isExpanded] of remappedEntries) {
    next[key] = isExpanded;
  }
  return next;
}

export function pruneExpandedFolders(
  expanded: Record<string, boolean>,
  deletedPath: string,
): Record<string, boolean> {
  let changed = false;
  const next: Record<string, boolean> = {};

  for (const [key, isExpanded] of Object.entries(expanded)) {
    if (isSameOrDescendantPath(key, deletedPath)) {
      changed = true;
    } else {
      next[key] = isExpanded;
    }
  }

  return changed ? next : expanded;
}
