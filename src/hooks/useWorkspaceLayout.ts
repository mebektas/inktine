import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { SettingNavigationTarget } from "../components/SettingsView";
import type { TabDisplayMeta } from "../components/TabBar";
import type { TabContextMenuState } from "../components/TabContextMenu";
import type { CoreRuntime } from "../core/appRuntime";
import {
  closeAllTabs,
  closeOtherTabs,
  closePane,
  closeTabInPane,
  closeTabsToRight,
  createInitialLayout,
  findLeaf,
  findTabByViewType,
  isResourceReferencedInTree,
  listLeaves,
  moveTab,
  navigatePaneHistory,
  openTabInPane,
  resizeSplitDivider,
  resolveFocusedPaneId,
  selectTabInPane,
  serializeLayout,
  splitPane,
  syncTreeWithFileEvents,
  togglePinTab,
  type LayoutNode,
  type PaneTab,
  type SplitDirection,
} from "../core/layoutTree";
import type { VaultInfo } from "../types/vault";

export interface UseWorkspaceLayoutParams {
  core: CoreRuntime;
  vaultRef: MutableRefObject<VaultInfo | null>;
  erroredDocumentPaths: ReadonlySet<string>;
  setSelectedFolderPath: Dispatch<SetStateAction<string | null>>;
}

export function useWorkspaceLayout({
  core,
  vaultRef,
  erroredDocumentPaths,
  setSelectedFolderPath,
}: UseWorkspaceLayoutParams) {
  const [layoutRoot, setLayoutRoot] = useState<LayoutNode>(() =>
    createInitialLayout(),
  );
  const [focusedPaneId, setFocusedPaneId] = useState<string>("pane-1");
  const [tabContextMenu, setTabContextMenu] =
    useState<TabContextMenuState | null>(null);
  const [settingNavTarget, setSettingNavTarget] =
    useState<SettingNavigationTarget | null>(null);

  const layoutRootRef = useRef<LayoutNode>(layoutRoot);
  layoutRootRef.current = layoutRoot;
  const focusedPaneIdRef = useRef<string>(focusedPaneId);
  focusedPaneIdRef.current = focusedPaneId;
  const layoutLoadedRef = useRef<boolean>(false);
  const nextTabSeqRef = useRef(1);
  const settingNavSeqRef = useRef(1);

  const ensureActiveTabsLoaded = useCallback(
    (root: LayoutNode) => {
      for (const leaf of listLeaves(root)) {
        if (!leaf.activeTabId) {
          continue;
        }
        const active = leaf.tabs.find((tab) => tab.id === leaf.activeTabId);
        if (
          active &&
          active.viewType === "markdown" &&
          !core.documentStore.get(active.resourceId)
        ) {
          void core.documentStore.open(active.resourceId);
        }
      }
    },
    [core.documentStore],
  );

  const commitLayout = useCallback(
    (
      nextRoot: LayoutNode,
      preferredFocusId?: string | null,
      options?: { persist?: boolean },
    ) => {
      const nextFocus = resolveFocusedPaneId(
        nextRoot,
        preferredFocusId !== undefined
          ? preferredFocusId
          : focusedPaneIdRef.current,
      );
      layoutRootRef.current = nextRoot;
      focusedPaneIdRef.current = nextFocus;
      setLayoutRoot(nextRoot);
      setFocusedPaneId(nextFocus);
      if (vaultRef.current) {
        ensureActiveTabsLoaded(nextRoot);
      }
      if (
        options?.persist !== false &&
        vaultRef.current &&
        layoutLoadedRef.current
      ) {
        core.layoutPersister.schedule(serializeLayout(nextRoot, nextFocus));
      }
    },
    [core.layoutPersister, ensureActiveTabsLoaded, vaultRef],
  );

  const flushActiveDocumentInPane = useCallback(
    (paneId?: string) => {
      const targetId = resolveFocusedPaneId(
        layoutRootRef.current,
        paneId ?? focusedPaneIdRef.current,
      );
      const leaf = findLeaf(layoutRootRef.current, targetId);
      if (!leaf || !leaf.activeTabId) {
        return;
      }
      const active = leaf.tabs.find((tab) => tab.id === leaf.activeTabId);
      if (active && active.viewType === "markdown") {
        void core.documentStore.flush(active.resourceId);
      }
    },
    [core.documentStore],
  );

  const closeUnreferencedDocuments = useCallback(
    (prevRoot: LayoutNode, nextRoot: LayoutNode) => {
      const isFileBacked = (viewType: string) =>
        core.viewRegistry.isFileBacked(viewType);
      const prevResources = new Set<string>();
      for (const leaf of listLeaves(prevRoot)) {
        for (const tab of leaf.tabs) {
          if (isFileBacked(tab.viewType)) {
            prevResources.add(tab.resourceId);
          }
        }
      }
      for (const resourceId of prevResources) {
        if (!isResourceReferencedInTree(nextRoot, resourceId, isFileBacked)) {
          void core.documentStore.flushAndClose(resourceId);
        }
      }
    },
    [core.documentStore, core.viewRegistry],
  );

  const handleOpenSettings = useCallback(() => {
    setSelectedFolderPath(null);
    const existing = findTabByViewType(layoutRootRef.current, "settings");
    if (existing) {
      const existingLeaf = findLeaf(layoutRootRef.current, existing.paneId);
      if (existingLeaf && existingLeaf.activeTabId !== existing.tab.id) {
        flushActiveDocumentInPane(existing.paneId);
      }
      const nextRoot = selectTabInPane(
        layoutRootRef.current,
        existing.paneId,
        existing.tab.id,
      );
      commitLayout(nextRoot, existing.paneId);
      return;
    }

    const targetPaneId = resolveFocusedPaneId(
      layoutRootRef.current,
      focusedPaneIdRef.current,
    );
    flushActiveDocumentInPane(targetPaneId);
    const settingsTab: PaneTab = {
      id: "settings",
      viewType: "settings",
      resourceId: "settings",
      title: "Settings",
    };
    const nextRoot = openTabInPane(
      layoutRootRef.current,
      targetPaneId,
      settingsTab,
    );
    commitLayout(nextRoot, targetPaneId);
  }, [commitLayout, flushActiveDocumentInPane, setSelectedFolderPath]);

  const navigateToSetting = useCallback(
    (settingId: string) => {
      handleOpenSettings();
      setSettingNavTarget({
        id: settingNavSeqRef.current++,
        settingId,
      });
    },
    [handleOpenSettings],
  );

  const handleOpenGlobalGraph = useCallback(() => {
    setSelectedFolderPath(null);
    const existing = findTabByViewType(layoutRootRef.current, "graph");
    if (existing) {
      const existingLeaf = findLeaf(layoutRootRef.current, existing.paneId);
      if (existingLeaf && existingLeaf.activeTabId !== existing.tab.id) {
        flushActiveDocumentInPane(existing.paneId);
      }
      const nextRoot = selectTabInPane(
        layoutRootRef.current,
        existing.paneId,
        existing.tab.id,
      );
      commitLayout(nextRoot, existing.paneId);
      return;
    }

    const targetPaneId = resolveFocusedPaneId(
      layoutRootRef.current,
      focusedPaneIdRef.current,
    );
    flushActiveDocumentInPane(targetPaneId);
    const graphTab: PaneTab = {
      id: "graph",
      viewType: "graph",
      resourceId: "graph",
      title: "Graph View",
    };
    const nextRoot = openTabInPane(
      layoutRootRef.current,
      targetPaneId,
      graphTab,
      { mode: "new-tab" },
    );
    commitLayout(nextRoot, targetPaneId);
  }, [commitLayout, flushActiveDocumentInPane, setSelectedFolderPath]);

  const handleOpenLocalGraph = useCallback(
    (relativePath: string) => {
      setSelectedFolderPath(null);
      for (const leaf of listLeaves(layoutRootRef.current)) {
        const existing = leaf.tabs.find(
          (tab) =>
            tab.viewType === "local-graph" && tab.resourceId === relativePath,
        );
        if (existing) {
          if (leaf.activeTabId !== existing.id) {
            flushActiveDocumentInPane(leaf.id);
          }
          const nextRoot = selectTabInPane(
            layoutRootRef.current,
            leaf.id,
            existing.id,
          );
          commitLayout(nextRoot, leaf.id);
          return;
        }
      }

      const targetPaneId = resolveFocusedPaneId(
        layoutRootRef.current,
        focusedPaneIdRef.current,
      );
      flushActiveDocumentInPane(targetPaneId);
      const localGraphTab: PaneTab = {
        id: `local-graph:${relativePath}:${nextTabSeqRef.current++}`,
        viewType: "local-graph",
        resourceId: relativePath,
        title: `Graph: ${relativePath}`,
      };
      const nextRoot = openTabInPane(
        layoutRootRef.current,
        targetPaneId,
        localGraphTab,
        { mode: "new-tab" },
      );
      commitLayout(nextRoot, targetPaneId);
    },
    [commitLayout, flushActiveDocumentInPane, setSelectedFolderPath],
  );

  const handleFocusPane = useCallback(
    (paneId: string) => {
      if (paneId === focusedPaneIdRef.current) {
        return;
      }
      if (!findLeaf(layoutRootRef.current, paneId)) {
        return;
      }
      flushActiveDocumentInPane(focusedPaneIdRef.current);
      focusedPaneIdRef.current = paneId;
      setFocusedPaneId(paneId);
      if (vaultRef.current && layoutLoadedRef.current) {
        core.layoutPersister.schedule(
          serializeLayout(layoutRootRef.current, paneId),
        );
      }
    },
    [core.layoutPersister, flushActiveDocumentInPane, vaultRef],
  );

  const splitPaneWithTab = useCallback(
    (paneId: string, sourceTab: PaneTab | null, direction: SplitDirection) => {
      const targetId = resolveFocusedPaneId(layoutRootRef.current, paneId);
      if (!findLeaf(layoutRootRef.current, targetId)) {
        return;
      }
      flushActiveDocumentInPane(targetId);

      const initialTab: PaneTab =
        sourceTab && core.viewRegistry.isFileBacked(sourceTab.viewType)
          ? {
              id: `md:${sourceTab.resourceId}:${nextTabSeqRef.current++}`,
              viewType: sourceTab.viewType,
              resourceId: sourceTab.resourceId,
              title: sourceTab.title,
            }
          : {
              id: `welcome:${nextTabSeqRef.current++}`,
              viewType: "welcome",
              resourceId: "welcome",
              title: "New Tab",
            };

      const beforeIds = new Set(
        listLeaves(layoutRootRef.current).map((leaf) => leaf.id),
      );
      const nextRoot = splitPane(
        layoutRootRef.current,
        targetId,
        direction,
        initialTab,
      );
      const newLeaf = listLeaves(nextRoot).find(
        (leaf) => !beforeIds.has(leaf.id),
      );
      commitLayout(nextRoot, newLeaf?.id ?? targetId);
      if (initialTab.viewType === "markdown") {
        void core.documentStore.open(initialTab.resourceId);
      }
    },
    [
      commitLayout,
      core.documentStore,
      core.viewRegistry,
      flushActiveDocumentInPane,
    ],
  );

  const handleSplitPane = useCallback(
    (paneId: string, direction: SplitDirection) => {
      const targetId = resolveFocusedPaneId(layoutRootRef.current, paneId);
      const sourceLeaf = findLeaf(layoutRootRef.current, targetId);
      if (!sourceLeaf) {
        return;
      }
      const activeTab =
        sourceLeaf.tabs.find((tab) => tab.id === sourceLeaf.activeTabId) ??
        null;
      splitPaneWithTab(targetId, activeTab, direction);
    },
    [splitPaneWithTab],
  );

  const handleCloseTab = useCallback(
    (paneId: string, tabId: string) => {
      const prevRoot = layoutRootRef.current;
      const leaf = findLeaf(prevRoot, paneId);
      const closing = leaf?.tabs.find((tab) => tab.id === tabId);
      if (!closing) {
        return;
      }
      const nextRoot = closeTabInPane(prevRoot, paneId, tabId);
      commitLayout(nextRoot);
      closeUnreferencedDocuments(prevRoot, nextRoot);
    },
    [closeUnreferencedDocuments, commitLayout],
  );

  const handleClosePane = useCallback(
    (paneId: string) => {
      const prevRoot = layoutRootRef.current;
      if (!findLeaf(prevRoot, paneId)) {
        return;
      }
      const nextRoot = closePane(prevRoot, paneId);
      commitLayout(nextRoot);
      closeUnreferencedDocuments(prevRoot, nextRoot);
    },
    [closeUnreferencedDocuments, commitLayout],
  );

  const handleTogglePinTab = useCallback(
    (paneId: string, tabId: string) => {
      const nextRoot = togglePinTab(layoutRootRef.current, paneId, tabId);
      commitLayout(nextRoot, paneId);
    },
    [commitLayout],
  );

  const handleCloseOtherTabs = useCallback(
    (paneId: string, keepTabId: string) => {
      const prevRoot = layoutRootRef.current;
      const nextRoot = closeOtherTabs(prevRoot, paneId, keepTabId);
      commitLayout(nextRoot, paneId);
      closeUnreferencedDocuments(prevRoot, nextRoot);
    },
    [closeUnreferencedDocuments, commitLayout],
  );

  const handleCloseTabsToRight = useCallback(
    (paneId: string, tabId: string) => {
      const prevRoot = layoutRootRef.current;
      const nextRoot = closeTabsToRight(prevRoot, paneId, tabId);
      commitLayout(nextRoot, paneId);
      closeUnreferencedDocuments(prevRoot, nextRoot);
    },
    [closeUnreferencedDocuments, commitLayout],
  );

  const handleCloseAllTabs = useCallback(
    (paneId: string) => {
      const prevRoot = layoutRootRef.current;
      const nextRoot = closeAllTabs(prevRoot, paneId);
      commitLayout(nextRoot);
      closeUnreferencedDocuments(prevRoot, nextRoot);
    },
    [closeUnreferencedDocuments, commitLayout],
  );

  const handleMoveTab = useCallback(
    (
      fromPaneId: string,
      tabId: string,
      toPaneId: string,
      targetIndex?: number,
    ) => {
      flushActiveDocumentInPane(fromPaneId);
      if (toPaneId !== fromPaneId) {
        flushActiveDocumentInPane(toPaneId);
      }
      const nextRoot = moveTab(
        layoutRootRef.current,
        fromPaneId,
        tabId,
        toPaneId,
        targetIndex,
      );
      commitLayout(nextRoot, toPaneId);
    },
    [commitLayout, flushActiveDocumentInPane],
  );

  const handleNavigateHistory = useCallback(
    (paneId: string, delta: -1 | 1) => {
      const targetId = resolveFocusedPaneId(layoutRootRef.current, paneId);
      flushActiveDocumentInPane(targetId);
      const nextRoot = navigatePaneHistory(
        layoutRootRef.current,
        targetId,
        delta,
      );
      if (nextRoot === layoutRootRef.current) {
        return;
      }
      commitLayout(nextRoot, targetId);
      const updatedLeaf = findLeaf(nextRoot, targetId);
      const active = updatedLeaf?.tabs.find(
        (tab) => tab.id === updatedLeaf.activeTabId,
      );
      if (active && active.viewType === "markdown") {
        void core.documentStore.open(active.resourceId);
      }
    },
    [commitLayout, core.documentStore, flushActiveDocumentInPane],
  );

  const handleOpenTabContextMenu = useCallback(
    (paneId: string, tab: PaneTab, x: number, y: number) => {
      const leaf = findLeaf(layoutRootRef.current, paneId);
      if (!leaf) {
        return;
      }
      const tabIdx = leaf.tabs.findIndex((item) => item.id === tab.id);
      if (tabIdx === -1) {
        return;
      }
      const hasOtherClosableTabs = leaf.tabs.some(
        (item) => item.id !== tab.id && !item.pinned,
      );
      const hasRightClosableTabs = leaf.tabs.some(
        (item, idx) => idx > tabIdx && !item.pinned,
      );
      const hasAnyClosableTabs = leaf.tabs.some((item) => !item.pinned);

      setTabContextMenu({
        paneId,
        tab,
        x,
        y,
        hasOtherClosableTabs,
        hasRightClosableTabs,
        hasAnyClosableTabs,
      });
    },
    [],
  );

  const handleResizeSplitDivider = useCallback(
    (splitId: string, dividerIndex: number, delta: number) => {
      const nextRoot = resizeSplitDivider(
        layoutRootRef.current,
        splitId,
        dividerIndex,
        delta,
      );
      commitLayout(nextRoot);
    },
    [commitLayout],
  );

  const handleCloseExternallyDeleted = useCallback(
    (relativePath: string) => {
      const isFileBacked = (viewType: string) =>
        core.viewRegistry.isFileBacked(viewType);
      core.documentStore.close(relativePath);
      commitLayout(
        syncTreeWithFileEvents(
          layoutRootRef.current,
          { type: "file:deleted", relativePath },
          isFileBacked,
        ),
      );
    },
    [commitLayout, core.documentStore, core.viewRegistry],
  );

  const handleSelectTab = useCallback(
    (paneId: string, tabId: string) => {
      setSelectedFolderPath(null);
      const leaf = findLeaf(layoutRootRef.current, paneId);
      if (leaf && leaf.activeTabId !== tabId) {
        flushActiveDocumentInPane(paneId);
      }
      const nextRoot = selectTabInPane(layoutRootRef.current, paneId, tabId);
      commitLayout(nextRoot, paneId);
      const targetTab = leaf?.tabs.find((tab) => tab.id === tabId);
      if (targetTab && targetTab.viewType === "markdown") {
        void core.documentStore.open(targetTab.resourceId);
      }
    },
    [
      commitLayout,
      core.documentStore,
      flushActiveDocumentInPane,
      setSelectedFolderPath,
    ],
  );

  const resolveTabMeta = useCallback(
    (tab: PaneTab): TabDisplayMeta => {
      const descriptor = core.viewRegistry.getView(tab.viewType);
      const title = descriptor
        ? descriptor.title(tab.resourceId)
        : tab.title || tab.resourceId;
      const isFileBacked = core.viewRegistry.isFileBacked(tab.viewType);
      const hasError = isFileBacked && erroredDocumentPaths.has(tab.resourceId);

      return {
        title,
        tooltip: isFileBacked ? tab.resourceId : title,
        hasError,
        icon: descriptor?.icon,
      };
    },
    [core.viewRegistry, erroredDocumentPaths],
  );

  const leaves = listLeaves(layoutRoot);
  const isMultiPane = leaves.length > 1;
  const resolvedFocusedPaneId = resolveFocusedPaneId(layoutRoot, focusedPaneId);
  const focusedLeaf = findLeaf(layoutRoot, resolvedFocusedPaneId) ?? leaves[0];
  const activeTab =
    focusedLeaf.tabs.find((tab) => tab.id === focusedLeaf.activeTabId) ?? null;
  const activeFilePath =
    activeTab && core.viewRegistry.isFileBacked(activeTab.viewType)
      ? activeTab.resourceId
      : null;
  const activeNotePath =
    activeTab && activeTab.viewType === "markdown"
      ? activeTab.resourceId
      : null;

  return {
    layoutRoot,
    layoutRootRef,
    focusedPaneIdRef,
    layoutLoadedRef,
    nextTabSeqRef,
    tabContextMenu,
    setTabContextMenu,
    settingNavTarget,
    leaves,
    isMultiPane,
    resolvedFocusedPaneId,
    activeTab,
    activeFilePath,
    activeNotePath,
    commitLayout,
    flushActiveDocumentInPane,
    closeUnreferencedDocuments,
    handleFocusPane,
    splitPaneWithTab,
    handleSplitPane,
    handleCloseTab,
    handleClosePane,
    handleTogglePinTab,
    handleCloseOtherTabs,
    handleCloseTabsToRight,
    handleCloseAllTabs,
    handleMoveTab,
    handleNavigateHistory,
    handleOpenTabContextMenu,
    handleResizeSplitDivider,
    handleOpenSettings,
    navigateToSetting,
    handleOpenGlobalGraph,
    handleOpenLocalGraph,
    handleCloseExternallyDeleted,
    handleSelectTab,
    resolveTabMeta,
  };
}
