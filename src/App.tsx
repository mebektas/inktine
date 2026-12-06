import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookmarkModal,
  type BookmarkModalTarget,
} from "./components/BookmarkModal";
import type { OpenFileOptions, RevealTarget } from "./components/FileTree";
import { MergeNoteModal } from "./components/MergeNoteModal";
import {
  PermanentDeleteModal,
  type PermanentDeleteRequest,
} from "./components/PermanentDeleteModal";
import { ResizeHandle } from "./components/ResizeHandle";
import { SidebarDock, type PanelDragState } from "./components/SidebarDock";
import { SidebarFooter } from "./components/SidebarFooter";
import { SplitLayout } from "./components/SplitLayout";
import type { TabDisplayMeta } from "./components/TabBar";
import {
  TabContextMenu,
  type TabContextMenuState,
} from "./components/TabContextMenu";
import { TitleBar } from "./components/TitleBar";
import { WelcomeView } from "./components/WelcomeView";
import { WindowResizeFrame } from "./components/WindowResizeFrame";
import {
  DEFAULT_VAULT_BOOKMARKS,
  addOrUpdateBookmark,
  createBookmarkGroup,
  deleteBookmarkGroup,
  findBookmarkByPath,
  moveBookmarkNodeToGroup,
  pruneBookmarksForDelete,
  remapBookmarksForMove,
  removeBookmark,
  renameBookmarkGroup,
  reorderBookmarkNode,
} from "./core/bookmarks";
import {
  registerBuiltinSidebarViews,
  registerBuiltinViews,
  type MainViewHost,
  type SidebarViewHost,
} from "./core/builtinViews";
import { CommandRegistry } from "./core/commandRegistry";
import { DocumentStore } from "./core/documentStore";
import { moveSidebarPanel } from "./core/dragGuard";
import { EventBus, type VaultnEvents } from "./core/eventBus";
import {
  computeNewFolderName,
  computeSmartDatedNoteName,
  computeToggleCollapseExpand,
  getAncestorFolderPaths,
  getSiblingNamesInTree,
  listAllNoteFiles,
  treeContainsFolder,
} from "./core/explorerUtils";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_PANEL_WIDTH,
  DEFAULT_ZOOM,
  applyAllPanelWidthCssVars,
  clampPanelWidth,
  createSettingsPersister,
  stepZoomLevel,
  type SettingsPersister,
} from "./core/layoutSettings";
import {
  closeAllTabs,
  closeOtherTabs,
  closePane,
  closeTabInPane,
  closeTabsToRight,
  collectTreeFilePaths,
  createInitialLayout,
  findLeaf,
  findMaxTabSequence,
  findNextLeafId,
  findTabByViewType,
  isResourceReferencedInTree,
  listLeaves,
  moveTab,
  navigatePaneHistory,
  openTabInPane,
  resizeSplitDivider,
  resolveFocusedPaneId,
  restoreLayout,
  selectTabInPane,
  serializeLayout,
  splitPane,
  syncTreeWithFileEvents,
  togglePinTab,
  type LayoutNode,
  type PaneTab,
  type SplitDirection,
} from "./core/layoutTree";
import { SidebarRegistry, type SidebarViewDescriptor } from "./core/sidebarRegistry";
import { SnippetManager } from "./core/snippetManager";
import { useStore } from "./core/store";
import {
  DEFAULT_VAULT_THEME,
  applyVaultThemeToDocument,
  createAsyncPersister,
  sanitizeVaultTheme,
  watchSystemThemePreference,
  type AsyncPersister,
} from "./core/themeEngine";
import { VaultService } from "./core/vaultService";
import { ViewRegistry } from "./core/viewRegistry";
import {
  pruneExpandedFolders,
  remapExpandedFolders,
} from "./core/workspaceState";
import { isMacOS } from "./lib/platform";
import {
  isWindowMaximized,
  subscribeWindowCloseRequested,
  subscribeWindowMaximized,
} from "./lib/windowControls";
import {
  baseNameFromRelativePath,
  isSameOrDescendantPath,
  joinRelativePath,
  remapRenamedPath,
  replaceBaseName,
} from "./lib/relativePath";
import { vaultFs } from "./lib/vaultFs";
import type {
  AppSettings,
  CssSnippet,
  KeybindingsMap,
  NodeKind,
  RecentVaultInfo,
  SortOrder,
  TreeNode,
  VaultBookmarks,
  VaultInfo,
  VaultLayout,
  VaultSettings,
  VaultTheme,
} from "./types/vault";

const DEFAULT_VAULT_SETTINGS: VaultSettings = {
  defaultNoteExtension: "md",
  sortOrder: "nameAsc",
  showHiddenFiles: false,
  excludedFolders: [],
};

function areRecentVaultsEqual(
  a: readonly RecentVaultInfo[],
  b: readonly RecentVaultInfo[],
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].id !== b[i].id ||
      a[i].name !== b[i].name ||
      a[i].parentHint !== b[i].parentHint
    ) {
      return false;
    }
  }
  return true;
}

function areStringArraysEqual(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function formatError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return "Unexpected operation error";
}

interface CoreRuntime {
  eventBus: EventBus<VaultnEvents>;
  vaultService: VaultService;
  documentStore: DocumentStore;
  commandRegistry: CommandRegistry;
  viewRegistry: ViewRegistry<MainViewHost>;
  sidebarRegistry: SidebarRegistry<SidebarViewHost>;
  snippetManager: SnippetManager;
  settingsPersister: SettingsPersister;
  themePersister: AsyncPersister<VaultTheme>;
  layoutPersister: AsyncPersister<VaultLayout>;
  bookmarksPersister: AsyncPersister<VaultBookmarks>;
}

function createCoreRuntime(): CoreRuntime {
  const eventBus = new EventBus<VaultnEvents>();
  const vaultService = new VaultService(vaultFs, eventBus);
  const documentStore = new DocumentStore(vaultService, eventBus);
  const commandRegistry = new CommandRegistry();
  const viewRegistry = new ViewRegistry<MainViewHost>();
  const sidebarRegistry = new SidebarRegistry<SidebarViewHost>();
  const snippetManager = new SnippetManager(eventBus);
  const settingsPersister = createSettingsPersister(
    (next) => vaultService.writeAppSettings(next),
    (err) => {
      console.error("[settings] failed to persist AppSettings", err);
    },
  );
  const themePersister = createAsyncPersister<VaultTheme>(
    (next) => vaultService.writeVaultTheme(next),
    (err) => {
      console.error("[theme] failed to persist VaultTheme", err);
    },
  );
  const layoutPersister = createAsyncPersister<VaultLayout>(
    (next) => vaultService.writeVaultLayout(next),
    (err) => {
      console.error("[layout] failed to persist VaultLayout", err);
    },
  );
  const bookmarksPersister = createAsyncPersister<VaultBookmarks>(
    (next) => vaultService.saveBookmarks(next),
    (err) => {
      console.error("[bookmarks] failed to persist VaultBookmarks", err);
    },
  );

  registerBuiltinViews(viewRegistry);
  registerBuiltinSidebarViews(sidebarRegistry);

  return {
    eventBus,
    vaultService,
    documentStore,
    commandRegistry,
    viewRegistry,
    sidebarRegistry,
    snippetManager,
    settingsPersister,
    themePersister,
    layoutPersister,
    bookmarksPersister,
  };
}

export default function App() {
  const core = useMemo(() => createCoreRuntime(), []);
  const documents = useStore(core.documentStore);

  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [layoutRoot, setLayoutRoot] = useState<LayoutNode>(() =>
    createInitialLayout(),
  );
  const [focusedPaneId, setFocusedPaneId] = useState<string>("pane-1");
  const [tabContextMenu, setTabContextMenu] =
    useState<TabContextMenuState | null>(null);
  const [selectedFolderPath, setSelectedFolderPath] = useState<string | null>(null);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [revealTarget, setRevealTarget] = useState<RevealTarget | null>(null);
  const [mergeSourcePath, setMergeSourcePath] = useState<string | null>(null);
  const [permanentDeleteRequest, setPermanentDeleteRequest] =
    useState<PermanentDeleteRequest | null>(null);
  const [bookmarkModalTarget, setBookmarkModalTarget] =
    useState<BookmarkModalTarget | null>(null);
  const [sidebarError, setSidebarError] = useState<string | null>(null);
  const [vaultSettings, setVaultSettings] = useState<VaultSettings>(
    DEFAULT_VAULT_SETTINGS,
  );
  const [bookmarks, setBookmarks] = useState<VaultBookmarks>(
    DEFAULT_VAULT_BOOKMARKS,
  );
  const [activeLeftPanelId, setActiveLeftPanelId] = useState<string>("explorer");
  const [activeRightPanelId, setActiveRightPanelId] = useState<string>("inspector");
  const [activePanelDrag, setActivePanelDrag] = useState<PanelDragState | null>(null);
  const [vaultTheme, setVaultTheme] = useState<VaultTheme>(DEFAULT_VAULT_THEME);
  const [snippets, setSnippets] = useState<CssSnippet[]>([]);
  const [snippetsEmergencyDisabled, setSnippetsEmergencyDisabled] =
    useState<boolean>(false);
  const [userKeybindings, setUserKeybindings] = useState<KeybindingsMap>({});
  const [windowMaximized, setWindowMaximized] = useState<boolean>(false);

  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);

  const vaultRef = useRef<VaultInfo | null>(vault);
  vaultRef.current = vault;

  const treeRef = useRef<TreeNode[]>(tree);
  treeRef.current = tree;

  const vaultSettingsRef = useRef<VaultSettings>(vaultSettings);
  vaultSettingsRef.current = vaultSettings;

  const bookmarksRef = useRef<VaultBookmarks>(bookmarks);
  bookmarksRef.current = bookmarks;

  const appSettingsRef = useRef<AppSettings>(appSettings);
  appSettingsRef.current = appSettings;

  const vaultThemeRef = useRef<VaultTheme>(vaultTheme);
  vaultThemeRef.current = vaultTheme;

  const snippetsRef = useRef<CssSnippet[]>(snippets);
  snippetsRef.current = snippets;

  const userKeybindingsRef = useRef<KeybindingsMap>(userKeybindings);
  userKeybindingsRef.current = userKeybindings;

  const vaultLoadSeqRef = useRef(0);

  const layoutRootRef = useRef<LayoutNode>(layoutRoot);
  layoutRootRef.current = layoutRoot;
  const focusedPaneIdRef = useRef<string>(focusedPaneId);
  focusedPaneIdRef.current = focusedPaneId;
  const layoutLoadedRef = useRef<boolean>(false);
  const nextTabSeqRef = useRef(1);
  const revealSeqRef = useRef(1);

  const ensureActiveTabsLoaded = useCallback(
    (root: LayoutNode) => {
      for (const leaf of listLeaves(root)) {
        if (!leaf.activeTabId) {
          continue;
        }
        const active = leaf.tabs.find((tab) => tab.id === leaf.activeTabId);
        if (
          active &&
          core.viewRegistry.isFileBacked(active.viewType) &&
          !core.documentStore.get(active.resourceId)
        ) {
          void core.documentStore.open(active.resourceId);
        }
      }
    },
    [core.documentStore, core.viewRegistry],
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
    [core.layoutPersister, ensureActiveTabsLoaded],
  );

  const updateAppSettings = useCallback(
    (updater: (prev: AppSettings) => AppSettings) => {
      const next = updater(appSettingsRef.current);
      if (next === appSettingsRef.current) {
        return;
      }
      appSettingsRef.current = next;
      setAppSettings(next);
      applyAllPanelWidthCssVars(next);
      core.settingsPersister.schedule(next);
    },
    [core.settingsPersister],
  );

  const handleToggleSidebar = useCallback(() => {
    updateAppSettings((prev) =>
      prev.leftSidebarPanels.length === 0
        ? prev
        : { ...prev, sidebarOpen: !prev.sidebarOpen },
    );
  }, [updateAppSettings]);

  const handleToggleRightPanel = useCallback(() => {
    updateAppSettings((prev) =>
      prev.rightSidebarPanels.length === 0
        ? prev
        : { ...prev, rightPanelOpen: !prev.rightPanelOpen },
    );
  }, [updateAppSettings]);

  const handleSwapSidebars = useCallback(() => {
    updateAppSettings((prev) => ({
      ...prev,
      swapSidebars: !prev.swapSidebars,
    }));
  }, [updateAppSettings]);

  const handleCommitLeftWidth = useCallback(
    (width: number) => {
      const clamped = clampPanelWidth(width);
      updateAppSettings((prev) =>
        prev.leftSidebarWidth === clamped
          ? prev
          : { ...prev, leftSidebarWidth: clamped },
      );
    },
    [updateAppSettings],
  );

  const handleCommitRightWidth = useCallback(
    (width: number) => {
      const clamped = clampPanelWidth(width);
      updateAppSettings((prev) =>
        prev.rightPanelWidth === clamped
          ? prev
          : { ...prev, rightPanelWidth: clamped },
      );
    },
    [updateAppSettings],
  );

  const handleResetPanelWidths = useCallback(() => {
    updateAppSettings((prev) =>
      prev.leftSidebarWidth === DEFAULT_PANEL_WIDTH &&
      prev.rightPanelWidth === DEFAULT_PANEL_WIDTH
        ? prev
        : {
            ...prev,
            leftSidebarWidth: DEFAULT_PANEL_WIDTH,
            rightPanelWidth: DEFAULT_PANEL_WIDTH,
          },
    );
  }, [updateAppSettings]);

  const handleAdjustZoom = useCallback(
    (action: "in" | "out" | "reset") => {
      const nextZoom = stepZoomLevel(appSettingsRef.current.zoomLevel, action);
      if (nextZoom === appSettingsRef.current.zoomLevel) {
        return;
      }
      updateAppSettings((prev) => ({ ...prev, zoomLevel: nextZoom }));
      void vaultFs.setWindowZoom(nextZoom).catch(() => {});
    },
    [updateAppSettings],
  );

  const handleUpdateVaultTheme = useCallback(
    (updater: (prev: VaultTheme) => VaultTheme) => {
      const next = sanitizeVaultTheme(updater(vaultThemeRef.current));
      vaultThemeRef.current = next;
      setVaultTheme(next);
      applyVaultThemeToDocument(next);
      core.snippetManager.apply(snippetsRef.current, next.disabledSnippets);
      core.themePersister.schedule(next);
    },
    [core.snippetManager, core.themePersister],
  );

  const handleUpdateVaultSettings = useCallback(
    async (next: VaultSettings) => {
      try {
        await core.vaultService.writeVaultSettings(next);
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.vaultService],
  );

  const handleReloadSnippets = useCallback(async () => {
    try {
      const loaded = await core.vaultService.listCssSnippets();
      snippetsRef.current = loaded;
      setSnippets(loaded);
      core.snippetManager.apply(loaded, vaultThemeRef.current.disabledSnippets);
    } catch (err) {
      setSidebarError(formatError(err));
    }
  }, [core.snippetManager, core.vaultService]);

  const handleEmergencyDisableSnippets = useCallback(() => {
    core.snippetManager.emergencyDisable();
    if (!vaultRef.current) {
      return;
    }
    const allSnippetNames = snippetsRef.current.map((s) => s.name);
    const nextTheme = sanitizeVaultTheme({
      ...vaultThemeRef.current,
      disabledSnippets: [
        ...vaultThemeRef.current.disabledSnippets,
        ...allSnippetNames,
      ],
    });
    vaultThemeRef.current = nextTheme;
    setVaultTheme(nextTheme);
    core.themePersister.schedule(nextTheme);
  }, [core.snippetManager, core.themePersister]);

  const handleReenableSnippets = useCallback(() => {
    core.snippetManager.resetEmergencyDisable();
    setSnippetsEmergencyDisabled(false);
  }, [core.snippetManager]);

  const handleUpdateKeybinding = useCallback(
    async (commandId: string, shortcut: string | null) => {
      const previousBindings = userKeybindingsRef.current;
      const nextBindings: KeybindingsMap = { ...previousBindings };
      if (shortcut === null) {
        delete nextBindings[commandId];
      } else {
        nextBindings[commandId] = shortcut;
      }
      userKeybindingsRef.current = nextBindings;
      try {
        const saved = await vaultFs.writeKeybindings(nextBindings);
        userKeybindingsRef.current = saved;
        core.commandRegistry.setUserKeybindings(saved);
        setUserKeybindings(saved);
      } catch (err) {
        userKeybindingsRef.current = previousBindings;
        setSidebarError(formatError(err));
      }
    },
    [core.commandRegistry],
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
      if (active && core.viewRegistry.isFileBacked(active.viewType)) {
        void core.documentStore.flush(active.resourceId);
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
  }, [commitLayout, flushActiveDocumentInPane]);

  const handleBeforeClose = useCallback(async () => {
    await Promise.all([
      core.documentStore.flushAll(),
      core.settingsPersister.flush(),
      core.themePersister.flush(),
      core.layoutPersister.flush(),
      core.bookmarksPersister.flush(),
      vaultFs.saveWindowState().catch(() => {}),
    ]);
  }, [
    core.bookmarksPersister,
    core.documentStore,
    core.layoutPersister,
    core.settingsPersister,
    core.themePersister,
  ]);

  const refreshVaultData = useCallback(
    async (restoreSavedLayout = false) => {
      const loadSeq = ++vaultLoadSeqRef.current;
      const [
        loadedTree,
        loadedSettings,
        loadedTheme,
        loadedSnippets,
        loadedBookmarks,
        loadedLayout,
      ] = await Promise.all([
        core.vaultService.refreshTree(),
        core.vaultService.readVaultSettings().catch(() => null),
        core.vaultService.readVaultTheme().catch(() => null),
        core.vaultService.listCssSnippets().catch(() => [] as CssSnippet[]),
        core.vaultService.loadBookmarks().catch(() => DEFAULT_VAULT_BOOKMARKS),
        restoreSavedLayout
          ? core.vaultService.readVaultLayout().catch(() => null)
          : Promise.resolve(null),
      ]);
      if (vaultLoadSeqRef.current !== loadSeq) {
        return;
      }
      setVaultSettings(loadedSettings ?? DEFAULT_VAULT_SETTINGS);
      bookmarksRef.current = loadedBookmarks;
      setBookmarks(loadedBookmarks);
      const theme = sanitizeVaultTheme(loadedTheme ?? DEFAULT_VAULT_THEME);
      vaultThemeRef.current = theme;
      setVaultTheme(theme);
      applyVaultThemeToDocument(theme);
      snippetsRef.current = loadedSnippets;
      setSnippets(loadedSnippets);
      core.snippetManager.apply(loadedSnippets, theme.disabledSnippets);

      if (restoreSavedLayout) {
        const isFileBacked = (viewType: string) =>
          core.viewRegistry.isFileBacked(viewType);
        if (loadedLayout) {
          const existingFiles = collectTreeFilePaths(loadedTree);
          const restored = restoreLayout(
            loadedLayout,
            existingFiles,
            isFileBacked,
          );
          nextTabSeqRef.current = Math.max(
            nextTabSeqRef.current,
            findMaxTabSequence(restored.root) + 1,
          );
          commitLayout(restored.root, restored.focusedPaneId, {
            persist: false,
          });
          const activeFilesToLoad = new Set<string>();
          for (const leaf of listLeaves(restored.root)) {
            const active = leaf.tabs.find((tab) => tab.id === leaf.activeTabId);
            if (active && isFileBacked(active.viewType)) {
              activeFilesToLoad.add(active.resourceId);
            }
          }
          for (const path of activeFilesToLoad) {
            void core.documentStore.open(path);
          }
        }
        layoutLoadedRef.current = true;
      }
    },
    [
      commitLayout,
      core.documentStore,
      core.snippetManager,
      core.vaultService,
      core.viewRegistry,
    ],
  );

  useEffect(() => {
    applyVaultThemeToDocument(vaultThemeRef.current);
    if (vaultTheme.mode !== "system") {
      return;
    }
    return watchSystemThemePreference((prefersDark) => {
      applyVaultThemeToDocument(vaultThemeRef.current, !prefersDark);
    });
  }, [vaultTheme.mode]);

  useEffect(() => {
    let active = true;
    let unlistenResize: (() => void) | null = null;
    let unlistenClose: (() => void) | null = null;

    void isWindowMaximized().then((value) => {
      if (active) {
        setWindowMaximized(value);
      }
    });

    void subscribeWindowMaximized((value) => {
      if (active) {
        setWindowMaximized(value);
      }
    }).then((fn) => {
      if (active) {
        unlistenResize = fn;
      } else {
        fn();
      }
    });

    void subscribeWindowCloseRequested(handleBeforeClose).then((fn) => {
      if (active) {
        unlistenClose = fn;
      } else {
        fn();
      }
    });

    const onWindowBlur = () => {
      void core.documentStore.flushAll();
    };
    const onGlobalContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("contextmenu", onGlobalContextMenu);

    return () => {
      active = false;
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("contextmenu", onGlobalContextMenu);
      unlistenResize?.();
      unlistenClose?.();
    };
  }, [core.documentStore, handleBeforeClose]);

  useEffect(() => {
    core.documentStore.connect();
    const isFileBacked = (viewType: string) =>
      core.viewRegistry.isFileBacked(viewType);

    const unsubs = [
      core.eventBus.on("vault:opened", ({ vault: nextVault }) => {
        vaultLoadSeqRef.current += 1;
        layoutLoadedRef.current = false;
        setTabContextMenu(null);
        setSidebarError(null);
        setRenamingPath(null);
        setRevealTarget(null);
        setMergeSourcePath(null);
        setPermanentDeleteRequest(null);
        setBookmarkModalTarget(null);
        setSelectedFolderPath(null);
        setExpandedFolders({});
        setSnippetsEmergencyDisabled(false);
        core.snippetManager.clear();
        vaultRef.current = nextVault;
        setVault(nextVault);
        commitLayout(createInitialLayout(), "pane-1", { persist: false });
        void refreshVaultData(true).catch((err) => {
          setSidebarError(formatError(err));
        });
        void core.vaultService
          .readAppSettings()
          .then((latest) => {
            const cur = appSettingsRef.current;
            if (!areRecentVaultsEqual(cur.recentVaults, latest.recentVaults)) {
              const merged = { ...cur, recentVaults: latest.recentVaults };
              appSettingsRef.current = merged;
              setAppSettings(merged);
            }
          })
          .catch(() => {});
      }),
      core.eventBus.on("vault:closed", () => {
        vaultLoadSeqRef.current += 1;
        layoutLoadedRef.current = false;
        setTabContextMenu(null);
        setSidebarError(null);
        setRenamingPath(null);
        setRevealTarget(null);
        setMergeSourcePath(null);
        setPermanentDeleteRequest(null);
        setBookmarkModalTarget(null);
        setSelectedFolderPath(null);
        setExpandedFolders({});
        setVaultSettings(DEFAULT_VAULT_SETTINGS);
        bookmarksRef.current = DEFAULT_VAULT_BOOKMARKS;
        setBookmarks(DEFAULT_VAULT_BOOKMARKS);
        vaultThemeRef.current = DEFAULT_VAULT_THEME;
        setVaultTheme(DEFAULT_VAULT_THEME);
        applyVaultThemeToDocument(DEFAULT_VAULT_THEME);
        snippetsRef.current = [];
        setSnippets([]);
        setSnippetsEmergencyDisabled(false);
        core.snippetManager.clear();
        vaultRef.current = null;
        setVault(null);
        setTree([]);
        commitLayout(createInitialLayout(), "pane-1", { persist: false });
      }),
      core.eventBus.on("snippets:emergency-disabled", () => {
        setSnippetsEmergencyDisabled(true);
      }),
      core.eventBus.on("settings:app-changed", ({ settings }) => {
        // Ignore stale completions while a newer local update is already queued.
        if (core.settingsPersister.hasQueued()) {
          return;
        }
        const cur = appSettingsRef.current;
        if (
          cur.zoomLevel === settings.zoomLevel &&
          cur.swapSidebars === settings.swapSidebars &&
          cur.sidebarOpen === settings.sidebarOpen &&
          cur.rightPanelOpen === settings.rightPanelOpen &&
          cur.leftSidebarWidth === settings.leftSidebarWidth &&
          cur.rightPanelWidth === settings.rightPanelWidth &&
          areStringArraysEqual(cur.leftSidebarPanels, settings.leftSidebarPanels) &&
          areStringArraysEqual(cur.rightSidebarPanels, settings.rightSidebarPanels) &&
          areRecentVaultsEqual(cur.recentVaults, settings.recentVaults)
        ) {
          return;
        }
        const zoomChanged = cur.zoomLevel !== settings.zoomLevel;
        appSettingsRef.current = settings;
        setAppSettings(settings);
        applyAllPanelWidthCssVars(settings);
        if (zoomChanged) {
          void vaultFs.setWindowZoom(settings.zoomLevel).catch(() => {});
        }
      }),
      core.eventBus.on("settings:vault-changed", ({ settings }) => {
        vaultSettingsRef.current = settings;
        setVaultSettings(settings);
        void core.vaultService.refreshTree().catch((err) => {
          setSidebarError(formatError(err));
        });
      }),
      core.eventBus.on("theme:changed", ({ theme }) => {
        // Ignore stale completions while a newer slider/theme update is queued.
        if (core.themePersister.hasQueued()) {
          return;
        }
        const next = sanitizeVaultTheme(theme);
        const cur = vaultThemeRef.current;
        if (
          cur.mode === next.mode &&
          cur.useCustomAccent === next.useCustomAccent &&
          cur.accentColor === next.accentColor &&
          cur.editorFontSize === next.editorFontSize &&
          cur.disabledSnippets.length === next.disabledSnippets.length &&
          cur.disabledSnippets.every((name, idx) => name === next.disabledSnippets[idx])
        ) {
          return;
        }
        vaultThemeRef.current = next;
        setVaultTheme(next);
        applyVaultThemeToDocument(next);
        core.snippetManager.apply(snippetsRef.current, next.disabledSnippets);
      }),
      core.eventBus.on("tree:refreshed", ({ tree: nextTree }) => {
        treeRef.current = nextTree;
        setTree(nextTree);
        setSelectedFolderPath((prev) =>
          prev && !treeContainsFolder(nextTree, prev) ? null : prev,
        );
      }),
      core.eventBus.on("bookmarks:changed", ({ bookmarks: nextBookmarks }) => {
        if (core.bookmarksPersister.hasQueued()) {
          return;
        }
        bookmarksRef.current = nextBookmarks;
        setBookmarks(nextBookmarks);
      }),
      core.eventBus.on("file:moved", ({ fromPath, toPath }) => {
        setTabContextMenu(null);
        commitLayout(
          syncTreeWithFileEvents(
            layoutRootRef.current,
            { type: "file:moved", fromPath, toPath },
            isFileBacked,
          ),
        );
        setSelectedFolderPath((prev) =>
          prev ? remapRenamedPath(prev, fromPath, toPath) : null,
        );
        setRenamingPath((prev) =>
          prev ? remapRenamedPath(prev, fromPath, toPath) : null,
        );
        setMergeSourcePath((prev) =>
          prev ? remapRenamedPath(prev, fromPath, toPath) : null,
        );
        setExpandedFolders((prev) =>
          remapExpandedFolders(prev, fromPath, toPath),
        );
        setBookmarks((prev) => {
          const next = remapBookmarksForMove(prev, fromPath, toPath);
          bookmarksRef.current = next;
          return next;
        });
      }),
      core.eventBus.on("file:deleted", ({ relativePath }) => {
        setTabContextMenu(null);
        commitLayout(
          syncTreeWithFileEvents(
            layoutRootRef.current,
            { type: "file:deleted", relativePath },
            isFileBacked,
          ),
        );
        setSelectedFolderPath((prev) =>
          prev && isSameOrDescendantPath(prev, relativePath) ? null : prev,
        );
        setRenamingPath((prev) =>
          prev && isSameOrDescendantPath(prev, relativePath) ? null : prev,
        );
        setMergeSourcePath((prev) =>
          prev && isSameOrDescendantPath(prev, relativePath) ? null : prev,
        );
        setExpandedFolders((prev) => pruneExpandedFolders(prev, relativePath));
        setBookmarks((prev) => {
          const next = pruneBookmarksForDelete(prev, relativePath);
          bookmarksRef.current = next;
          return next;
        });
      }),
    ];

    return () => {
      for (const unsub of unsubs) {
        unsub();
      }
      core.documentStore.disconnect();
      core.snippetManager.clear();
    };
  }, [commitLayout, core, refreshVaultData]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [keybindings, loadedSettings] = await Promise.all([
          vaultFs.readKeybindings().catch(() => null),
          core.vaultService.readAppSettings().catch(() => null),
        ]);
        if (cancelled) {
          return;
        }
        if (keybindings) {
          core.commandRegistry.setUserKeybindings(keybindings);
          setUserKeybindings(keybindings);
        }
        if (loadedSettings) {
          appSettingsRef.current = loadedSettings;
          setAppSettings(loadedSettings);
          applyAllPanelWidthCssVars(loadedSettings);
          if (loadedSettings.zoomLevel !== DEFAULT_ZOOM) {
            void vaultFs.setWindowZoom(loadedSettings.zoomLevel).catch(() => {});
          }
        }
        await core.vaultService.openVault();
      } catch (err) {
        if (!cancelled) {
          setSidebarError(formatError(err));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [core]);

  useEffect(() => {
    let active = true;
    let unlistenFs: (() => void) | null = null;

    void vaultFs
      .subscribeVaultFsChanged((batch) => {
        if (!active || !vaultRef.current) {
          return;
        }
        if (batch.treeChanged) {
          void core.vaultService.refreshTree().catch(() => {});
        }
        for (const modifiedPath of batch.modifiedFiles) {
          void core.documentStore.handleExternalModified(modifiedPath);
        }
        for (const deletedPath of batch.deletedFiles) {
          core.documentStore.handleExternalDeleted(deletedPath);
        }
        if (batch.bookmarksChanged || batch.deletedFiles.length > 0) {
          void core.vaultService
            .loadBookmarks()
            .then((loaded) => {
              if (!active || core.bookmarksPersister.hasQueued()) {
                return;
              }
              bookmarksRef.current = loaded;
              setBookmarks(loaded);
            })
            .catch(() => {});
        }
        if (batch.snippetsChanged) {
          void handleReloadSnippets();
        }
      })
      .then((unlisten) => {
        if (active) {
          unlistenFs = unlisten;
        } else {
          unlisten();
        }
      });

    return () => {
      active = false;
      unlistenFs?.();
    };
  }, [core, handleReloadSnippets]);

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
    [core.layoutPersister, flushActiveDocumentInPane],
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
      if (core.viewRegistry.isFileBacked(initialTab.viewType)) {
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
      if (active && core.viewRegistry.isFileBacked(active.viewType)) {
        void core.documentStore.open(active.resourceId);
      }
    },
    [
      commitLayout,
      core.documentStore,
      core.viewRegistry,
      flushActiveDocumentInPane,
    ],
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

  useEffect(() => {
    const unsubs = [
      core.commandRegistry.register({
        id: "file.save",
        title: "Save Active Note",
        category: "File",
        defaultShortcut: "Mod+KeyS",
        execute: () => {
          const targetId = resolveFocusedPaneId(
            layoutRootRef.current,
            focusedPaneIdRef.current,
          );
          const leaf = findLeaf(layoutRootRef.current, targetId);
          const active = leaf?.tabs.find((tab) => tab.id === leaf.activeTabId);
          if (active && core.viewRegistry.isFileBacked(active.viewType)) {
            void core.documentStore.saveNow(active.resourceId);
          }
        },
      }),
      core.commandRegistry.register({
        id: "pane.splitHorizontal",
        title: "Split Pane Right",
        category: "View",
        defaultShortcut: "Mod+Alt+KeyD",
        execute: () =>
          handleSplitPane(focusedPaneIdRef.current, "horizontal"),
      }),
      core.commandRegistry.register({
        id: "pane.splitVertical",
        title: "Split Pane Down",
        category: "View",
        defaultShortcut: "Mod+Shift+Alt+KeyD",
        execute: () => handleSplitPane(focusedPaneIdRef.current, "vertical"),
      }),
      core.commandRegistry.register({
        id: "pane.closeActiveTab",
        title: "Close Active Tab",
        category: "View",
        defaultShortcut: "Mod+KeyW",
        execute: () => {
          const targetId = resolveFocusedPaneId(
            layoutRootRef.current,
            focusedPaneIdRef.current,
          );
          const leaf = findLeaf(layoutRootRef.current, targetId);
          if (!leaf) {
            return;
          }
          if (leaf.activeTabId) {
            const active = leaf.tabs.find((tab) => tab.id === leaf.activeTabId);
            if (active && !active.pinned) {
              handleCloseTab(leaf.id, leaf.activeTabId);
            }
          } else if (layoutRootRef.current.kind === "split") {
            handleClosePane(leaf.id);
          }
        },
      }),
      core.commandRegistry.register({
        id: "pane.focusNext",
        title: "Focus Next Pane",
        category: "View",
        defaultShortcut: "Mod+Alt+KeyN",
        execute: () => {
          const nextId = findNextLeafId(
            layoutRootRef.current,
            focusedPaneIdRef.current,
          );
          handleFocusPane(nextId);
        },
      }),
      core.commandRegistry.register({
        id: "pane.navigateBack",
        title: "Navigate Back in Pane",
        category: "View",
        defaultShortcut: "Mod+Alt+ArrowLeft",
        execute: () => handleNavigateHistory(focusedPaneIdRef.current, -1),
      }),
      core.commandRegistry.register({
        id: "pane.navigateForward",
        title: "Navigate Forward in Pane",
        category: "View",
        defaultShortcut: "Mod+Alt+ArrowRight",
        execute: () => handleNavigateHistory(focusedPaneIdRef.current, 1),
      }),
      core.commandRegistry.register({
        id: "view.toggleSidebar",
        title: "Toggle Sidebar",
        category: "View",
        defaultShortcut: "Mod+KeyB",
        execute: handleToggleSidebar,
      }),
      core.commandRegistry.register({
        id: "view.toggleRightPanel",
        title: "Toggle Right Panel",
        category: "View",
        defaultShortcut: "Mod+Backslash",
        execute: handleToggleRightPanel,
      }),
      core.commandRegistry.register({
        id: "view.swapSidebars",
        title: "Swap Sidebars",
        category: "View",
        defaultShortcut: "Mod+Shift+Backslash",
        execute: handleSwapSidebars,
      }),
      core.commandRegistry.register({
        id: "view.zoomIn",
        title: "Zoom In",
        category: "View",
        defaultShortcut: "Mod+Plus",
        execute: () => handleAdjustZoom("in"),
      }),
      core.commandRegistry.register({
        id: "view.zoomOut",
        title: "Zoom Out",
        category: "View",
        defaultShortcut: "Mod+Minus",
        execute: () => handleAdjustZoom("out"),
      }),
      core.commandRegistry.register({
        id: "view.zoomReset",
        title: "Reset Zoom",
        category: "View",
        defaultShortcut: "Mod+Digit0",
        execute: () => handleAdjustZoom("reset"),
      }),
      core.commandRegistry.register({
        id: "app.openSettings",
        title: "Open Settings",
        category: "App",
        defaultShortcut: "Mod+Comma",
        execute: handleOpenSettings,
      }),
      core.commandRegistry.register({
        id: "snippets.emergencyDisable",
        title: "Emergency Disable CSS Snippets",
        category: "Appearance",
        defaultShortcut: "Mod+Shift+Alt+KeyC",
        execute: handleEmergencyDisableSnippets,
      }),
    ];

    const onKeyDown = (event: KeyboardEvent) => {
      core.commandRegistry.handleKeyDown(event);
    };
    const mac = isMacOS();
    const onWheel = (event: WheelEvent) => {
      const modPressed = mac ? event.metaKey : event.ctrlKey;
      if (!modPressed || event.altKey || event.deltaY === 0) {
        return;
      }
      event.preventDefault();
      handleAdjustZoom(event.deltaY < 0 ? "in" : "out");
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("wheel", onWheel);
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [
    core,
    handleAdjustZoom,
    handleClosePane,
    handleCloseTab,
    handleEmergencyDisableSnippets,
    handleFocusPane,
    handleNavigateHistory,
    handleOpenSettings,
    handleSplitPane,
    handleSwapSidebars,
    handleToggleRightPanel,
    handleToggleSidebar,
  ]);

  const flushBeforeVaultChange = useCallback(async () => {
    await Promise.all([
      core.documentStore.flushAll(),
      core.themePersister.flush(),
      core.layoutPersister.flush(),
      core.bookmarksPersister.flush(),
    ]);
  }, [
    core.bookmarksPersister,
    core.documentStore,
    core.layoutPersister,
    core.themePersister,
  ]);

  const handleOpenVault = useCallback(async () => {
    setSidebarError(null);
    try {
      await flushBeforeVaultChange();
      await core.vaultService.pickAndOpenVault();
    } catch (err) {
      setSidebarError(formatError(err));
    }
  }, [core.vaultService, flushBeforeVaultChange]);

  const handleOpenRecentVault = useCallback(
    async (id: string) => {
      setSidebarError(null);
      try {
        await flushBeforeVaultChange();
        await core.vaultService.openRecentVault(id);
      } catch (err) {
        setSidebarError(formatError(err));
        void core.vaultService
          .readAppSettings()
          .then((latest) => {
            const cur = appSettingsRef.current;
            if (!areRecentVaultsEqual(cur.recentVaults, latest.recentVaults)) {
              const merged = { ...cur, recentVaults: latest.recentVaults };
              appSettingsRef.current = merged;
              setAppSettings(merged);
            }
          })
          .catch(() => {});
      }
    },
    [core.vaultService, flushBeforeVaultChange],
  );

  const handleRemoveRecentVault = useCallback(
    async (id: string) => {
      setSidebarError(null);
      try {
        await core.vaultService.removeRecentVault(id);
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.vaultService],
  );

  const handleCloseVault = useCallback(async () => {
    setSidebarError(null);
    try {
      await flushBeforeVaultChange();
      await core.vaultService.closeVault();
    } catch (err) {
      setSidebarError(formatError(err));
    }
  }, [core.vaultService, flushBeforeVaultChange]);

  const handleOpenFile = useCallback(
    async (relativePath: string, options?: OpenFileOptions) => {
      setSidebarError(null);
      setSelectedFolderPath(null);

      const prevRoot = layoutRootRef.current;
      const targetPaneId = resolveFocusedPaneId(
        prevRoot,
        focusedPaneIdRef.current,
      );
      const targetLeaf = findLeaf(prevRoot, targetPaneId);
      const existingInPane = targetLeaf?.tabs.find(
        (tab) => tab.viewType === "markdown" && tab.resourceId === relativePath,
      );

      if (existingInPane) {
        if (targetLeaf && targetLeaf.activeTabId !== existingInPane.id) {
          flushActiveDocumentInPane(targetPaneId);
        }
        const nextRoot = selectTabInPane(
          prevRoot,
          targetPaneId,
          existingInPane.id,
        );
        commitLayout(nextRoot, targetPaneId);
        await core.documentStore.open(relativePath);
        return;
      }

      flushActiveDocumentInPane(targetPaneId);
      const newTab: PaneTab = {
        id: `md:${relativePath}:${nextTabSeqRef.current++}`,
        viewType: "markdown",
        resourceId: relativePath,
        title: baseNameFromRelativePath(relativePath),
      };

      const nextRoot = openTabInPane(prevRoot, targetPaneId, newTab, {
        mode: options?.openInNewTab ? "new-tab" : "replace",
      });
      commitLayout(nextRoot, targetPaneId);
      closeUnreferencedDocuments(prevRoot, nextRoot);
      await core.documentStore.open(relativePath);
    },
    [
      closeUnreferencedDocuments,
      commitLayout,
      core.documentStore,
      flushActiveDocumentInPane,
    ],
  );

  const handleCreateSmartNote = useCallback(
    async (parentPath: string | null) => {
      if (!vaultRef.current) return;
      setSidebarError(null);
      if (!appSettingsRef.current.sidebarOpen) {
        updateAppSettings((prev) => ({ ...prev, sidebarOpen: true }));
      }
      if (parentPath) {
        const ancestors = [...getAncestorFolderPaths(parentPath), parentPath];
        setExpandedFolders((prev) => {
          const next = { ...prev };
          for (const dir of ancestors) {
            next[dir] = true;
          }
          return next;
        });
      }
      try {
        const siblings = [...getSiblingNamesInTree(treeRef.current, parentPath)];
        let created: TreeNode | null = null;
        for (let attempt = 0; attempt < 32; attempt += 1) {
          const fileName = computeSmartDatedNoteName(
            siblings,
            vaultSettingsRef.current.defaultNoteExtension,
          );
          const targetRelPath = joinRelativePath(parentPath, fileName);
          try {
            created = await core.vaultService.createNote(targetRelPath);
            break;
          } catch (err) {
            if (formatError(err) === "Target already exists") {
              siblings.push(fileName);
              continue;
            }
            throw err;
          }
        }
        if (!created) {
          throw new Error("Could not allocate a unique filename for the new note");
        }
        await core.vaultService.refreshTree();
        await handleOpenFile(created.relativePath);
        setRenamingPath(created.relativePath);
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.vaultService, handleOpenFile, updateAppSettings],
  );

  const handleCreateNewFolder = useCallback(
    async (parentPath: string | null) => {
      if (!vaultRef.current) return;
      setSidebarError(null);
      if (!appSettingsRef.current.sidebarOpen) {
        updateAppSettings((prev) => ({ ...prev, sidebarOpen: true }));
      }
      if (parentPath) {
        const ancestors = [...getAncestorFolderPaths(parentPath), parentPath];
        setExpandedFolders((prev) => {
          const next = { ...prev };
          for (const dir of ancestors) {
            next[dir] = true;
          }
          return next;
        });
      }
      try {
        const siblings = [...getSiblingNamesInTree(treeRef.current, parentPath)];
        let created: TreeNode | null = null;
        for (let attempt = 0; attempt < 32; attempt += 1) {
          const folderName = computeNewFolderName(siblings);
          const targetRelPath = joinRelativePath(parentPath, folderName);
          try {
            created = await core.vaultService.createFolder(targetRelPath);
            break;
          } catch (err) {
            if (formatError(err) === "Target already exists") {
              siblings.push(folderName);
              continue;
            }
            throw err;
          }
        }
        if (!created) {
          throw new Error("Could not allocate a unique name for the new folder");
        }
        setSelectedFolderPath(created.relativePath);
        await core.vaultService.refreshTree();
        setRenamingPath(created.relativePath);
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.vaultService, updateAppSettings],
  );

  const handleChangeSortOrder = useCallback(
    (order: SortOrder) => {
      if (vaultSettingsRef.current.sortOrder === order) {
        return;
      }
      void handleUpdateVaultSettings({
        ...vaultSettingsRef.current,
        sortOrder: order,
      });
    },
    [handleUpdateVaultSettings],
  );

  const handleToggleCollapseExpand = useCallback(() => {
    setExpandedFolders((prev) =>
      computeToggleCollapseExpand(treeRef.current, prev),
    );
  }, []);

  const handleCollapseAll = useCallback(() => {
    setExpandedFolders({});
  }, []);

  const handleSplitFile = useCallback(
    (filePath: string, direction: SplitDirection) => {
      const fileTab: PaneTab = {
        id: `md:${filePath}:${nextTabSeqRef.current++}`,
        viewType: "markdown",
        resourceId: filePath,
        title: baseNameFromRelativePath(filePath),
      };
      splitPaneWithTab(focusedPaneIdRef.current, fileTab, direction);
    },
    [splitPaneWithTab],
  );

  const handleRenameEntry = useCallback(
    async (relativePath: string, newName: string) => {
      setSidebarError(null);
      const trimmedName = newName.trim();
      if (!trimmedName) {
        return;
      }
      if (trimmedName.includes("/") || trimmedName.includes("\\")) {
        setSidebarError("Name cannot contain '/' or '\\'.");
        return;
      }
      const nextRelativePath = replaceBaseName(relativePath, trimmedName);
      if (nextRelativePath === relativePath) {
        return;
      }

      try {
        await core.vaultService.renameEntry(relativePath, nextRelativePath);
        await core.vaultService.refreshTree();
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.vaultService],
  );

  const handleDuplicateNote = useCallback(
    async (relativePath: string) => {
      setSidebarError(null);
      try {
        await core.documentStore.flush(relativePath);
        const duplicatedPath = await core.vaultService.duplicateNote(relativePath);
        await core.vaultService.refreshTree();
        await handleOpenFile(duplicatedPath, { openInNewTab: true });
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.documentStore, core.vaultService, handleOpenFile],
  );

  const handleConfirmMergeNote = useCallback(
    async (sourcePath: string, targetPath: string) => {
      setMergeSourcePath(null);
      setSidebarError(null);
      try {
        await Promise.all([
          core.documentStore.flush(sourcePath),
          core.documentStore.flush(targetPath),
        ]);
        await core.vaultService.mergeNotes(sourcePath, targetPath);
        await core.documentStore.reload(targetPath);
        await core.vaultService.refreshTree();
        await handleOpenFile(targetPath);
      } catch (err) {
        setSidebarError(formatError(err));
        void core.documentStore.reload(targetPath).catch(() => {});
        void core.vaultService.refreshTree().catch(() => {});
      }
    },
    [core.documentStore, core.vaultService, handleOpenFile],
  );

  const handleRevealInFileManager = useCallback(
    async (relativePath: string) => {
      setSidebarError(null);
      try {
        await core.vaultService.revealInFileManager(relativePath);
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.vaultService],
  );

  const handleTrashEntry = useCallback(
    async (relativePath: string) => {
      setSidebarError(null);
      try {
        await core.vaultService.trashEntry(relativePath);
        await core.vaultService.refreshTree();
      } catch (err) {
        setPermanentDeleteRequest({
          relativePath,
          errorMessage: formatError(err),
        });
      }
    },
    [core.vaultService],
  );

  const handleConfirmPermanentDelete = useCallback(
    async (relativePath: string) => {
      setPermanentDeleteRequest(null);
      setSidebarError(null);
      try {
        await core.vaultService.deleteEntryPermanently(relativePath);
        await core.vaultService.refreshTree();
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.vaultService],
  );

  const handleToggleFolder = useCallback((folderPath: string) => {
    setExpandedFolders((prev) => ({
      ...prev,
      [folderPath]: !prev[folderPath],
    }));
  }, []);

  const handleExpandFolder = useCallback((folderPath: string) => {
    setExpandedFolders((prev) =>
      prev[folderPath] ? prev : { ...prev, [folderPath]: true },
    );
  }, []);

  const handleMoveEntry = useCallback(
    async (sourcePath: string, targetDirPath: string) => {
      setSidebarError(null);
      try {
        await core.documentStore.flushAll();
        await core.vaultService.moveEntry(sourcePath, targetDirPath);
        if (targetDirPath) {
          setExpandedFolders((prev) =>
            prev[targetDirPath] ? prev : { ...prev, [targetDirPath]: true },
          );
        }
        await core.vaultService.refreshTree();
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.documentStore, core.vaultService],
  );

  const updateBookmarks = useCallback(
    (updater: (prev: VaultBookmarks) => VaultBookmarks) => {
      if (!vaultRef.current) {
        return;
      }
      const next = updater(bookmarksRef.current);
      if (next === bookmarksRef.current) {
        return;
      }
      bookmarksRef.current = next;
      setBookmarks(next);
      core.bookmarksPersister.schedule(next);
    },
    [core.bookmarksPersister],
  );

  const handleRequestAddBookmark = useCallback(
    (relativePath: string, kind: NodeKind) => {
      const existing = findBookmarkByPath(bookmarksRef.current, relativePath);
      if (existing) {
        setBookmarkModalTarget({
          relativePath,
          kind: existing.item.kind,
          mode: "edit",
          initialTitle: existing.item.title,
          initialGroupId: existing.parentGroupId,
        });
        return;
      }
      setBookmarkModalTarget({
        relativePath,
        kind,
        mode: "add",
        initialGroupId: null,
      });
    },
    [],
  );

  const handleRequestEditBookmark = useCallback((relativePath: string) => {
    const existing = findBookmarkByPath(bookmarksRef.current, relativePath);
    if (!existing) {
      return;
    }
    setBookmarkModalTarget({
      relativePath,
      kind: existing.item.kind,
      mode: "edit",
      initialTitle: existing.item.title,
      initialGroupId: existing.parentGroupId,
    });
  }, []);

  const handleSaveBookmark = useCallback(
    (options: {
      relativePath: string;
      kind: NodeKind;
      title?: string;
      parentGroupId: string | null;
    }) => {
      updateBookmarks((prev) => addOrUpdateBookmark(prev, options));
      setBookmarkModalTarget(null);
    },
    [updateBookmarks],
  );

  const handleRemoveBookmark = useCallback(
    (relativePath: string) => {
      updateBookmarks((prev) => removeBookmark(prev, relativePath));
    },
    [updateBookmarks],
  );

  const handleCreateBookmarkGroup = useCallback(
    (title: string, parentGroupId: string | null): string | null => {
      if (!vaultRef.current) {
        return null;
      }
      const result = createBookmarkGroup(bookmarksRef.current, title, parentGroupId);
      if (!result.groupId) {
        return null;
      }
      bookmarksRef.current = result.bookmarks;
      setBookmarks(result.bookmarks);
      core.bookmarksPersister.schedule(result.bookmarks);
      return result.groupId;
    },
    [core.bookmarksPersister],
  );

  const handleRenameBookmarkGroup = useCallback(
    (groupId: string, nextTitle: string) => {
      updateBookmarks((prev) => renameBookmarkGroup(prev, groupId, nextTitle));
    },
    [updateBookmarks],
  );

  const handleDeleteBookmarkGroup = useCallback(
    (groupId: string) => {
      updateBookmarks((prev) => deleteBookmarkGroup(prev, groupId));
    },
    [updateBookmarks],
  );

  const handleReorderBookmarkNode = useCallback(
    (nodeKey: string, direction: -1 | 1) => {
      updateBookmarks((prev) => reorderBookmarkNode(prev, nodeKey, direction));
    },
    [updateBookmarks],
  );

  const handleMoveBookmarkNode = useCallback(
    (nodeKey: string, targetGroupId: string | null) => {
      updateBookmarks((prev) =>
        moveBookmarkNodeToGroup(prev, nodeKey, targetGroupId),
      );
    },
    [updateBookmarks],
  );

  const focusSidebarPanelById = useCallback(
    (panelId: string) => {
      const settings = appSettingsRef.current;
      if (settings.leftSidebarPanels.includes(panelId)) {
        setActiveLeftPanelId(panelId);
        if (!settings.sidebarOpen) {
          updateAppSettings((prev) => ({ ...prev, sidebarOpen: true }));
        }
      } else if (settings.rightSidebarPanels.includes(panelId)) {
        setActiveRightPanelId(panelId);
        if (!settings.rightPanelOpen) {
          updateAppSettings((prev) => ({ ...prev, rightPanelOpen: true }));
        }
      }
    },
    [updateAppSettings],
  );

  const handleRevealFolder = useCallback(
    (folderPath: string) => {
      focusSidebarPanelById("explorer");
      const ancestors = getAncestorFolderPaths(folderPath);
      setExpandedFolders((prev) => {
        const next = { ...prev };
        for (const dir of ancestors) {
          next[dir] = true;
        }
        next[folderPath] = true;
        return next;
      });
      setSelectedFolderPath(folderPath);
      setRevealTarget({
        id: revealSeqRef.current++,
        path: folderPath,
      });
    },
    [focusSidebarPanelById],
  );

  const handleMoveSidebarPanel = useCallback(
    (
      panelId: string,
      targetSide: "left" | "right",
      targetIndex?: number,
    ) => {
      updateAppSettings((prev) => {
        const moved = moveSidebarPanel(
          prev.leftSidebarPanels,
          prev.rightSidebarPanels,
          panelId,
          targetSide,
          targetIndex,
        );
        return {
          ...prev,
          leftSidebarPanels: moved.left,
          rightSidebarPanels: moved.right,
          sidebarOpen:
            targetSide === "left"
              ? true
              : moved.left.length > 0
                ? prev.sidebarOpen
                : false,
          rightPanelOpen:
            targetSide === "right"
              ? true
              : moved.right.length > 0
                ? prev.rightPanelOpen
                : false,
        };
      });
      if (targetSide === "left") {
        setActiveLeftPanelId(panelId);
      } else {
        setActiveRightPanelId(panelId);
      }
    },
    [updateAppSettings],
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
      if (targetTab && core.viewRegistry.isFileBacked(targetTab.viewType)) {
        void core.documentStore.open(targetTab.resourceId);
      }
    },
    [
      commitLayout,
      core.documentStore,
      core.viewRegistry,
      flushActiveDocumentInPane,
    ],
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

  const allNoteFiles = useMemo(() => listAllNoteFiles(tree), [tree]);

  const handleRevealActiveFile = useCallback(() => {
    if (!activeFilePath) {
      return;
    }
    focusSidebarPanelById("explorer");
    const ancestors = getAncestorFolderPaths(activeFilePath);
    if (ancestors.length > 0) {
      setExpandedFolders((prev) => {
        const next = { ...prev };
        for (const dir of ancestors) {
          next[dir] = true;
        }
        return next;
      });
    }
    setSelectedFolderPath(null);
    setRevealTarget({
      id: revealSeqRef.current++,
      path: activeFilePath,
    });
  }, [activeFilePath, focusSidebarPanelById]);

  const resolveTabMeta = useCallback(
    (tab: PaneTab): TabDisplayMeta => {
      const descriptor = core.viewRegistry.getView(tab.viewType);
      const title = descriptor
        ? descriptor.title(tab.resourceId)
        : tab.title || tab.resourceId;
      const isFileBacked = core.viewRegistry.isFileBacked(tab.viewType);
      const doc = isFileBacked ? documents.get(tab.resourceId) : undefined;
      const hasError = doc !== undefined && doc.saveStatus === "error";

      return {
        title,
        tooltip: isFileBacked ? tab.resourceId : title,
        hasError,
        icon: descriptor?.icon,
      };
    },
    [core.viewRegistry, documents],
  );

  const mainViewHost: MainViewHost = {
    vault,
    recentVaults: appSettings.recentVaults,
    getDocument: (relativePath) => documents.get(relativePath),
    onOpenVault: () => {
      void handleOpenVault();
    },
    onOpenRecentVault: (id) => {
      void handleOpenRecentVault(id);
    },
    onRemoveRecentVault: (id) => {
      void handleRemoveRecentVault(id);
    },
    onNewNote: () => {
      void handleCreateSmartNote(selectedFolderPath);
    },
    onChangeContent: (relativePath, nextContent) => {
      core.documentStore.updateContent(relativePath, nextContent);
    },
    onReloadFromDisk: (relativePath) => {
      void core.documentStore.resolveConflictReload(relativePath);
    },
    onKeepMine: (relativePath) => {
      void core.documentStore.resolveConflictKeepMine(relativePath);
    },
    onCloseExternallyDeleted: handleCloseExternallyDeleted,
    settingsProps: {
      vault,
      appSettings,
      vaultSettings,
      vaultTheme,
      snippets,
      snippetsEmergencyDisabled,
      commands: core.commandRegistry.list(),
      userKeybindings,
      shortcutConflicts: core.commandRegistry.findConflicts(),
      getEffectiveShortcut: (commandId) =>
        core.commandRegistry.getShortcut(commandId),
      onUpdateVaultTheme: handleUpdateVaultTheme,
      onUpdateVaultSettings: handleUpdateVaultSettings,
      onToggleSidebar: handleToggleSidebar,
      onToggleRightPanel: handleToggleRightPanel,
      onSwapSidebars: handleSwapSidebars,
      onResetPanelWidths: handleResetPanelWidths,
      onAdjustZoom: handleAdjustZoom,
      onReloadSnippets: handleReloadSnippets,
      onEmergencyDisableSnippets: handleEmergencyDisableSnippets,
      onReenableSnippets: handleReenableSnippets,
      onUpdateKeybinding: handleUpdateKeybinding,
    },
  };

  const sidebarHost: SidebarViewHost = {
    explorer: {
      vault,
      tree,
      bookmarks,
      sortOrder: vaultSettings.sortOrder,
      activeFilePath,
      selectedFolderPath,
      expandedFolders,
      renamingPath,
      revealTarget,
      errorMessage: sidebarError,
      onDismissError: () => setSidebarError(null),
      onOpenVault: () => {
        void handleOpenVault();
      },
      onCreateSmartNote: (parentPath) => {
        void handleCreateSmartNote(parentPath);
      },
      onCreateNewFolder: (parentPath) => {
        void handleCreateNewFolder(parentPath);
      },
      onChangeSortOrder: handleChangeSortOrder,
      onToggleCollapseExpand: handleToggleCollapseExpand,
      onCollapseAll: handleCollapseAll,
      onRevealActiveFile: handleRevealActiveFile,
      onToggleFolder: handleToggleFolder,
      onExpandFolder: handleExpandFolder,
      onSelectFolder: setSelectedFolderPath,
      onOpenFile: (path, options) => {
        void handleOpenFile(path, options);
      },
      onSplitFile: handleSplitFile,
      onStartRename: setRenamingPath,
      onCancelRename: () => setRenamingPath(null),
      onRenameEntry: handleRenameEntry,
      onMoveEntry: handleMoveEntry,
      onRequestAddBookmark: handleRequestAddBookmark,
      onRequestEditBookmark: handleRequestEditBookmark,
      onRemoveBookmark: handleRemoveBookmark,
      onDuplicateNote: (path) => {
        void handleDuplicateNote(path);
      },
      onRequestMergeNote: setMergeSourcePath,
      onRevealInFileManager: (path) => {
        void handleRevealInFileManager(path);
      },
      onTrashEntry: handleTrashEntry,
    },
    bookmarks: {
      vault,
      bookmarks,
      activeFilePath,
      onOpenFile: (path, options) => {
        void handleOpenFile(path, options);
      },
      onRevealFolder: handleRevealFolder,
      onEditBookmark: handleRequestEditBookmark,
      onRemoveBookmark: handleRemoveBookmark,
      onCreateGroup: handleCreateBookmarkGroup,
      onRenameGroup: handleRenameBookmarkGroup,
      onDeleteGroup: handleDeleteBookmarkGroup,
      onReorderBookmarkNode: handleReorderBookmarkNode,
      onMoveBookmarkNode: handleMoveBookmarkNode,
    },
  };

  const resolveDockViews = (
    panelIds: readonly string[],
  ): SidebarViewDescriptor<SidebarViewHost>[] => {
    const views: SidebarViewDescriptor<SidebarViewHost>[] = [];
    for (const id of panelIds) {
      const descriptor = core.sidebarRegistry.getSidebarView(id);
      if (descriptor) {
        views.push(descriptor);
      }
    }
    return views;
  };

  const leftDockViews = resolveDockViews(appSettings.leftSidebarPanels);
  const rightDockViews = resolveDockViews(appSettings.rightSidebarPanels);

  const primaryFooter = (
    <SidebarFooter
      vault={vault}
      recentVaults={appSettings.recentVaults}
      settingsOpen={activeTab?.viewType === "settings"}
      onOpenVault={() => {
        void handleOpenVault();
      }}
      onOpenRecentVault={(id) => {
        void handleOpenRecentVault(id);
      }}
      onCloseVault={() => {
        void handleCloseVault();
      }}
      onOpenSettings={handleOpenSettings}
    />
  );

  const renderPaneContent = (tab: PaneTab | null) => {
    if (!tab) {
      return (
        <WelcomeView
          vault={vault}
          recentVaults={appSettings.recentVaults}
          onOpenVault={mainViewHost.onOpenVault}
          onOpenRecentVault={mainViewHost.onOpenRecentVault}
          onRemoveRecentVault={mainViewHost.onRemoveRecentVault}
          onNewNote={mainViewHost.onNewNote}
        />
      );
    }

    const descriptor = core.viewRegistry.getView(tab.viewType);
    if (!descriptor) {
      return (
        <WelcomeView
          vault={vault}
          recentVaults={appSettings.recentVaults}
          onOpenVault={mainViewHost.onOpenVault}
          onOpenRecentVault={mainViewHost.onOpenRecentVault}
          onRemoveRecentVault={mainViewHost.onRemoveRecentVault}
          onNewNote={mainViewHost.onNewNote}
        />
      );
    }

    return descriptor.render({
      host: mainViewHost,
      view: { viewType: tab.viewType, resourceId: tab.resourceId },
      tabId: tab.id,
    });
  };

  const renderSidebarSlot = (
    logicalSide: "left" | "right",
    physicalSide: "left" | "right",
  ) => {
    const isLeftLogical = logicalSide === "left";
    const isOpen = isLeftLogical
      ? appSettings.sidebarOpen
      : appSettings.rightPanelOpen;
    const views = isLeftLogical ? leftDockViews : rightDockViews;

    if (!isOpen || views.length === 0) {
      if (!activePanelDrag) {
        return null;
      }
      const isEdgeTarget = activePanelDrag.targetSide === logicalSide;
      return (
        <div
          className={`sidebar-dock-edge-drop${isEdgeTarget ? " is-drop-target" : ""}`}
          data-sidebar-dock-side={logicalSide}
          aria-label={`Drop panel into ${physicalSide} sidebar`}
        />
      );
    }

    const footerSide: "left" | "right" = appSettings.rightSidebarPanels.includes(
      "explorer",
    )
      ? "right"
      : "left";

    const dock = (
      <SidebarDock
        logicalSide={logicalSide}
        widthClass={isLeftLogical ? "sidebar-dock-left" : "sidebar-dock-right"}
        views={views}
        activeViewId={isLeftLogical ? activeLeftPanelId : activeRightPanelId}
        host={sidebarHost}
        activePanelDrag={activePanelDrag}
        onSelectView={
          isLeftLogical ? setActiveLeftPanelId : setActiveRightPanelId
        }
        onPanelDragChange={setActivePanelDrag}
        onMovePanel={handleMoveSidebarPanel}
        footer={logicalSide === footerSide ? primaryFooter : undefined}
      />
    );

    const handle = (
      <ResizeHandle
        label={
          isLeftLogical ? "Resize Primary sidebar" : "Resize Secondary sidebar"
        }
        physicalSide={physicalSide}
        cssVarName={isLeftLogical ? "--sidebar-width" : "--right-panel-width"}
        currentWidth={
          isLeftLogical
            ? appSettings.leftSidebarWidth
            : appSettings.rightPanelWidth
        }
        onCommitWidth={
          isLeftLogical ? handleCommitLeftWidth : handleCommitRightWidth
        }
      />
    );

    return physicalSide === "left" ? (
      <>
        {dock}
        {handle}
      </>
    ) : (
      <>
        {handle}
        {dock}
      </>
    );
  };

  const renderPhysicalLeftPanel = () =>
    renderSidebarSlot(appSettings.swapSidebars ? "right" : "left", "left");

  const renderPhysicalRightPanel = () =>
    renderSidebarSlot(appSettings.swapSidebars ? "left" : "right", "right");

  return (
    <div
      className={`app-shell${windowMaximized ? " is-maximized" : ""}`}
      onContextMenu={(e) => {
        e.preventDefault();
      }}
    >
      <WindowResizeFrame disabled={windowMaximized} />
      <TitleBar
        vault={vault}
        activeFilePath={activeFilePath}
        sidebarOpen={appSettings.sidebarOpen && leftDockViews.length > 0}
        rightPanelOpen={appSettings.rightPanelOpen && rightDockViews.length > 0}
        zoomLevel={appSettings.zoomLevel}
        maximized={windowMaximized}
        onMaximizedChange={setWindowMaximized}
        onToggleSidebar={handleToggleSidebar}
        onToggleRightPanel={handleToggleRightPanel}
        onResetZoom={() => handleAdjustZoom("reset")}
      />

      <div className="app-workspace">
        {renderPhysicalLeftPanel()}

        <main className="main-area">
          <SplitLayout
            node={layoutRoot}
            focusedPaneId={resolvedFocusedPaneId}
            isMultiPane={isMultiPane}
            resolveTabMeta={resolveTabMeta}
            renderTabContent={renderPaneContent}
            onFocusPane={handleFocusPane}
            onSelectTab={handleSelectTab}
            onCloseTab={handleCloseTab}
            onTogglePinTab={handleTogglePinTab}
            onMoveTab={handleMoveTab}
            onNavigateHistory={handleNavigateHistory}
            onSplitPane={handleSplitPane}
            onOpenTabContextMenu={handleOpenTabContextMenu}
            onResizeSplitDivider={handleResizeSplitDivider}
          />
        </main>

        {renderPhysicalRightPanel()}
      </div>

      <TabContextMenu
        menu={tabContextMenu}
        onCloseMenu={() => setTabContextMenu(null)}
        onTogglePin={handleTogglePinTab}
        onSplitWithTab={splitPaneWithTab}
        onCloseTab={handleCloseTab}
        onCloseOtherTabs={handleCloseOtherTabs}
        onCloseTabsToRight={handleCloseTabsToRight}
        onCloseAllTabs={handleCloseAllTabs}
      />

      <MergeNoteModal
        sourcePath={mergeSourcePath}
        candidates={allNoteFiles}
        onConfirm={(source, target) => {
          void handleConfirmMergeNote(source, target);
        }}
        onClose={() => setMergeSourcePath(null)}
      />

      <PermanentDeleteModal
        request={permanentDeleteRequest}
        onConfirm={(path) => {
          void handleConfirmPermanentDelete(path);
        }}
        onCancel={() => setPermanentDeleteRequest(null)}
      />

      <BookmarkModal
        target={bookmarkModalTarget}
        bookmarks={bookmarks}
        onCreateGroup={handleCreateBookmarkGroup}
        onSave={handleSaveBookmark}
        onRemove={handleRemoveBookmark}
        onClose={() => setBookmarkModalTarget(null)}
      />
    </div>
  );
}
