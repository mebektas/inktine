import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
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
import type { SettingNavigationTarget } from "./components/SettingsView";
import { SidebarDock, type PanelDragState } from "./components/SidebarDock";
import { SidebarFooter } from "./components/SidebarFooter";
import { SplitLayout } from "./components/SplitLayout";
import { isVaultnTabDrag, type TabDisplayMeta } from "./components/TabBar";
import {
  TabContextMenu,
  type TabContextMenuState,
} from "./components/TabContextMenu";
import { TitleBar } from "./components/TitleBar";
import { VaultBarModal } from "./components/VaultBarModal";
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
import {
  CommandRegistry,
  UNBOUND_SHORTCUT,
} from "./core/commandRegistry";
import { DocumentStore } from "./core/documentStore";
import { EditorSessionStore } from "./core/editorSessionStore";
import { VaultMediaCache, resolveFileViewType } from "./core/mediaFiles";
import {
  applyEditorSettingsToDocument,
  sanitizeEditorSettings,
} from "./core/editorSettings";
import { moveSidebarPanel } from "./core/dragGuard";
import { EventBus, type VaultnEvents } from "./core/eventBus";
import { UnifiedUndoManager } from "./core/unifiedUndoManager";
import {
  EMPTY_SPOTLIGHT_INDEX,
  applyIndexEntryCreated,
  applyIndexEntryDeleted,
  applyIndexEntryMoved,
  applyIndexFileTagsUpdate,
} from "./core/vaultBarIndex";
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
  stepZoomLevel,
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
import {
  applyInlineFormat,
  applyLinkFormat,
  insertCalloutTemplate,
  insertTableTemplate,
} from "./editor/formatting";
import { formatError } from "./lib/errors";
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
  parentRelativePath,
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
  VaultSpotlightIndex,
  VaultTheme,
} from "./types/vault";

const DEFAULT_VAULT_SETTINGS: VaultSettings = {
  defaultNoteExtension: "md",
  sortOrder: "nameAsc",
  showHiddenFiles: false,
  showAttachmentsFolder: false,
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

function areKeybindingsEqual(a: KeybindingsMap, b: KeybindingsMap): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every((key) => a[key] === b[key]);
}

function hasFocusedEditableNativeUndo(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    return false;
  }
  if (
    active.dataset.cmEditor === "true" ||
    active.closest("[data-cm-editor='true']")
  ) {
    return false;
  }
  if (active.tagName === "INPUT" || active.tagName === "TEXTAREA") {
    return true;
  }
  return active.isContentEditable;
}

const MAX_MERGE_UNDO_BYTES = 2 * 1024 * 1024;

interface CoreRuntime {
  eventBus: EventBus<VaultnEvents>;
  vaultService: VaultService;
  documentStore: DocumentStore;
  editorSessionStore: EditorSessionStore;
  mediaCache: VaultMediaCache;
  commandRegistry: CommandRegistry;
  undoManager: UnifiedUndoManager;
  viewRegistry: ViewRegistry<MainViewHost>;
  sidebarRegistry: SidebarRegistry<SidebarViewHost>;
  snippetManager: SnippetManager;
  settingsPersister: AsyncPersister<AppSettings>;
  themePersister: AsyncPersister<VaultTheme>;
  layoutPersister: AsyncPersister<VaultLayout>;
  bookmarksPersister: AsyncPersister<VaultBookmarks>;
}

function createCoreRuntime(): CoreRuntime {
  const eventBus = new EventBus<VaultnEvents>();
  const vaultService = new VaultService(vaultFs, eventBus);
  const documentStore = new DocumentStore(vaultService, eventBus);
  const editorSessionStore = new EditorSessionStore(eventBus);
  const mediaCache = new VaultMediaCache(vaultFs);
  const commandRegistry = new CommandRegistry();
  const undoManager = new UnifiedUndoManager();
  const viewRegistry = new ViewRegistry<MainViewHost>();
  const sidebarRegistry = new SidebarRegistry<SidebarViewHost>();
  const snippetManager = new SnippetManager(eventBus);
  const settingsPersister = createAsyncPersister<AppSettings>(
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
    editorSessionStore,
    mediaCache,
    commandRegistry,
    undoManager,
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
  const erroredDocumentPaths = useSyncExternalStore(
    core.documentStore.subscribe,
    core.documentStore.getErrorPaths,
  );
  const undoSnapshot = useSyncExternalStore(
    core.undoManager.subscribe,
    core.undoManager.getSnapshot,
  );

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
  const [settingNavTarget, setSettingNavTarget] =
    useState<SettingNavigationTarget | null>(null);
  const [vaultBarOpen, setVaultBarOpen] = useState(false);
  const [spotlightIndex, setSpotlightIndex] = useState<VaultSpotlightIndex>(
    EMPTY_SPOTLIGHT_INDEX,
  );
  const [commandsVersion, setCommandsVersion] = useState(0);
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

  const applyAppSettingsImmediate = useCallback(
    (next: AppSettings) => {
      const prevZoom = appSettingsRef.current.zoomLevel;
      appSettingsRef.current = next;
      setAppSettings(next);
      core.commandRegistry.setUserKeybindings(next.keybindings);
      userKeybindingsRef.current = next.keybindings;
      setUserKeybindings(next.keybindings);
      applyAllPanelWidthCssVars(next);
      applyEditorSettingsToDocument(next.editor);
      core.settingsPersister.schedule(next);
      if (next.zoomLevel !== prevZoom) {
        void vaultFs.setWindowZoom(next.zoomLevel).catch(() => {});
      }
    },
    [core.commandRegistry, core.settingsPersister],
  );

  const updateAppSettings = useCallback(
    (
      updater: (prev: AppSettings) => AppSettings,
      meta?: { label?: string; coalesceKey?: string; recordUndo?: boolean },
    ) => {
      const prev = appSettingsRef.current;
      const next = updater(prev);
      if (next === prev) {
        return;
      }
      applyAppSettingsImmediate(next);
      if (meta?.recordUndo !== false && meta?.label) {
        core.undoManager.pushStep({
          label: meta.label,
          scope: "app",
          coalesceKey: meta.coalesceKey,
          undo: () => applyAppSettingsImmediate(prev),
          redo: () => applyAppSettingsImmediate(next),
        });
      }
    },
    [applyAppSettingsImmediate, core.undoManager],
  );

  const handleToggleSidebar = useCallback(() => {
    updateAppSettings(
      (prev) =>
        prev.leftSidebarPanels.length === 0
          ? prev
          : { ...prev, sidebarOpen: !prev.sidebarOpen },
      { label: "Toggle Primary Sidebar" },
    );
  }, [updateAppSettings]);

  const handleToggleRightPanel = useCallback(() => {
    updateAppSettings(
      (prev) =>
        prev.rightSidebarPanels.length === 0
          ? prev
          : { ...prev, rightPanelOpen: !prev.rightPanelOpen },
      { label: "Toggle Secondary Sidebar" },
    );
  }, [updateAppSettings]);

  const handleSwapSidebars = useCallback(() => {
    updateAppSettings(
      (prev) => ({
        ...prev,
        swapSidebars: !prev.swapSidebars,
      }),
      { label: "Swap Sidebars" },
    );
  }, [updateAppSettings]);

  const handleCommitLeftWidth = useCallback(
    (width: number) => {
      const clamped = clampPanelWidth(width);
      updateAppSettings(
        (prev) =>
          prev.leftSidebarWidth === clamped
            ? prev
            : { ...prev, leftSidebarWidth: clamped },
        { recordUndo: false },
      );
    },
    [updateAppSettings],
  );

  const handleCommitRightWidth = useCallback(
    (width: number) => {
      const clamped = clampPanelWidth(width);
      updateAppSettings(
        (prev) =>
          prev.rightPanelWidth === clamped
            ? prev
            : { ...prev, rightPanelWidth: clamped },
        { recordUndo: false },
      );
    },
    [updateAppSettings],
  );

  const handleResetPanelWidths = useCallback(() => {
    updateAppSettings(
      (prev) =>
        prev.leftSidebarWidth === DEFAULT_PANEL_WIDTH &&
        prev.rightPanelWidth === DEFAULT_PANEL_WIDTH
          ? prev
          : {
              ...prev,
              leftSidebarWidth: DEFAULT_PANEL_WIDTH,
              rightPanelWidth: DEFAULT_PANEL_WIDTH,
            },
      { label: "Reset Panel Widths" },
    );
  }, [updateAppSettings]);

  const handleAdjustZoom = useCallback(
    (action: "in" | "out" | "reset") => {
      const nextZoom = stepZoomLevel(appSettingsRef.current.zoomLevel, action);
      if (nextZoom === appSettingsRef.current.zoomLevel) {
        return;
      }
      updateAppSettings(
        (prev) => ({ ...prev, zoomLevel: nextZoom }),
        {
          label:
            action === "reset"
              ? "Reset Window Zoom"
              : `Window Zoom (${Math.round(nextZoom * 100)}%)`,
          coalesceKey: action === "reset" ? undefined : "app.zoomLevel",
        },
      );
    },
    [updateAppSettings],
  );

  const applyVaultThemeImmediate = useCallback(
    (next: VaultTheme) => {
      vaultThemeRef.current = next;
      setVaultTheme(next);
      applyVaultThemeToDocument(next);
      core.snippetManager.apply(snippetsRef.current, next.enabledSnippets);
      core.themePersister.schedule(next);
    },
    [core.snippetManager, core.themePersister],
  );

  const handleUpdateVaultTheme = useCallback(
    (
      updater: (prev: VaultTheme) => VaultTheme,
      meta?: { label?: string; coalesceKey?: string; recordUndo?: boolean },
    ) => {
      const prev = vaultThemeRef.current;
      const next = sanitizeVaultTheme(updater(prev));
      if (
        prev.mode === next.mode &&
        prev.useCustomAccent === next.useCustomAccent &&
        prev.accentColor === next.accentColor &&
        prev.editorFontSize === next.editorFontSize &&
        areStringArraysEqual(prev.enabledSnippets, next.enabledSnippets)
      ) {
        return;
      }
      applyVaultThemeImmediate(next);
      if (meta?.recordUndo !== false) {
        core.undoManager.pushStep({
          label: meta?.label ?? "Appearance setting",
          scope: "vault",
          coalesceKey: meta?.coalesceKey,
          undo: () => applyVaultThemeImmediate(prev),
          redo: () => applyVaultThemeImmediate(next),
        });
      }
    },
    [applyVaultThemeImmediate, core.undoManager],
  );

  const handleUpdateVaultSettings = useCallback(
    async (next: VaultSettings, meta?: { label?: string; recordUndo?: boolean }) => {
      const prev = vaultSettingsRef.current;
      try {
        const saved = await core.vaultService.writeVaultSettings(next);
        if (meta?.recordUndo !== false) {
          core.undoManager.pushStep({
            label: meta?.label ?? "Vault setting",
            scope: "vault",
            undo: async () => {
              await core.vaultService.writeVaultSettings(prev);
            },
            redo: async () => {
              await core.vaultService.writeVaultSettings(saved);
            },
          });
        }
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.undoManager, core.vaultService],
  );

  const handleReloadSnippets = useCallback(async () => {
    try {
      const loaded = await core.vaultService.listCssSnippets();
      snippetsRef.current = loaded;
      setSnippets(loaded);
      core.snippetManager.apply(loaded, vaultThemeRef.current.enabledSnippets);
    } catch (err) {
      setSidebarError(formatError(err));
    }
  }, [core.snippetManager, core.vaultService]);

  const handleEmergencyDisableSnippets = useCallback(() => {
    core.snippetManager.emergencyDisable();
    if (!vaultRef.current) {
      return;
    }
    const nextTheme = sanitizeVaultTheme({
      ...vaultThemeRef.current,
      enabledSnippets: [],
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
    (
      commandId: string,
      shortcut: string | null,
      reassignConflictIds?: string[],
    ) => {
      const cmdTitle = core.commandRegistry.get(commandId)?.title ?? commandId;
      updateAppSettings(
        (prev) => {
          const nextBindings: KeybindingsMap = { ...prev.keybindings };
          if (reassignConflictIds) {
            for (const conflictId of reassignConflictIds) {
              nextBindings[conflictId] = UNBOUND_SHORTCUT;
            }
          }
          if (shortcut === null) {
            delete nextBindings[commandId];
          } else {
            nextBindings[commandId] = shortcut;
          }
          return { ...prev, keybindings: nextBindings };
        },
        {
          label:
            shortcut === null
              ? `Reset shortcut (${cmdTitle})`
              : shortcut === UNBOUND_SHORTCUT
                ? `Unbind shortcut (${cmdTitle})`
                : `Change shortcut (${cmdTitle})`,
        },
      );
    },
    [core.commandRegistry, updateAppSettings],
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

  const refreshSpotlightIndex = useCallback(() => {
    const seq = vaultLoadSeqRef.current;
    void core.vaultService
      .scanVaultSpotlightIndex()
      .then((idx) => {
        if (vaultLoadSeqRef.current === seq) {
          setSpotlightIndex(idx);
        }
      })
      .catch(() => {});
  }, [core.vaultService]);

  const refreshSpotlightFileTags = useCallback(
    (relativePath: string) => {
      const seq = vaultLoadSeqRef.current;
      void core.vaultService
        .scanSpotlightFileTags(relativePath)
        .then((tags) => {
          if (vaultLoadSeqRef.current === seq) {
            setSpotlightIndex((prev) =>
              applyIndexFileTagsUpdate(prev, relativePath, tags),
            );
          }
        })
        .catch(() => {});
    },
    [core.vaultService],
  );

  const refreshVaultData = useCallback(
    async (restoreSavedLayout = false) => {
      const loadSeq = ++vaultLoadSeqRef.current;
      const [
        loadedTree,
        loadedSettings,
        loadedTheme,
        loadedSnippets,
        loadedBookmarks,
        loadedSpotlight,
        loadedLayout,
      ] = await Promise.all([
        core.vaultService.refreshTree(),
        core.vaultService.readVaultSettings().catch(() => null),
        core.vaultService.readVaultTheme().catch(() => null),
        core.vaultService.listCssSnippets().catch(() => [] as CssSnippet[]),
        core.vaultService.loadBookmarks().catch(() => DEFAULT_VAULT_BOOKMARKS),
        core.vaultService
          .scanVaultSpotlightIndex()
          .catch(() => EMPTY_SPOTLIGHT_INDEX),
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
      setSpotlightIndex(loadedSpotlight);
      const theme = sanitizeVaultTheme(loadedTheme ?? DEFAULT_VAULT_THEME);
      vaultThemeRef.current = theme;
      setVaultTheme(theme);
      applyVaultThemeToDocument(theme);
      snippetsRef.current = loadedSnippets;
      setSnippets(loadedSnippets);
      core.snippetManager.apply(loadedSnippets, theme.enabledSnippets);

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
        }
        layoutLoadedRef.current = true;
      }
    },
    [
      commitLayout,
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
    const onExternalDrag = (event: DragEvent) => {
      if (!isVaultnTabDrag(event.dataTransfer)) {
        event.preventDefault();
      }
    };
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("contextmenu", onGlobalContextMenu);
    window.addEventListener("dragover", onExternalDrag);
    window.addEventListener("drop", onExternalDrag);

    return () => {
      active = false;
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("contextmenu", onGlobalContextMenu);
      window.removeEventListener("dragover", onExternalDrag);
      window.removeEventListener("drop", onExternalDrag);
      unlistenResize?.();
      unlistenClose?.();
    };
  }, [core.documentStore, handleBeforeClose]);

  useEffect(() => {
    core.documentStore.connect();
    core.editorSessionStore.connect();
    const disconnectMediaCache = core.mediaCache.connect(core.eventBus);
    const isFileBacked = (viewType: string) =>
      core.viewRegistry.isFileBacked(viewType);

    const resetTransientVaultUi = () => {
      vaultLoadSeqRef.current += 1;
      layoutLoadedRef.current = false;
      core.undoManager.clearScope("vault");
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
    };

    const unsubs = [
      core.eventBus.on("vault:opened", ({ vault: nextVault }) => {
        resetTransientVaultUi();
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
        resetTransientVaultUi();
        setVaultBarOpen(false);
        setSpotlightIndex(EMPTY_SPOTLIGHT_INDEX);
        setVaultSettings(DEFAULT_VAULT_SETTINGS);
        bookmarksRef.current = DEFAULT_VAULT_BOOKMARKS;
        setBookmarks(DEFAULT_VAULT_BOOKMARKS);
        vaultThemeRef.current = DEFAULT_VAULT_THEME;
        setVaultTheme(DEFAULT_VAULT_THEME);
        applyVaultThemeToDocument(DEFAULT_VAULT_THEME);
        snippetsRef.current = [];
        setSnippets([]);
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
          areRecentVaultsEqual(cur.recentVaults, settings.recentVaults) &&
          areKeybindingsEqual(cur.keybindings, settings.keybindings)
        ) {
          return;
        }
        const zoomChanged = cur.zoomLevel !== settings.zoomLevel;
        appSettingsRef.current = settings;
        setAppSettings(settings);
        core.commandRegistry.setUserKeybindings(settings.keybindings);
        userKeybindingsRef.current = settings.keybindings;
        setUserKeybindings(settings.keybindings);
        applyAllPanelWidthCssVars(settings);
        applyEditorSettingsToDocument(settings.editor);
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
        refreshSpotlightIndex();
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
          areStringArraysEqual(cur.enabledSnippets, next.enabledSnippets)
        ) {
          return;
        }
        vaultThemeRef.current = next;
        setVaultTheme(next);
        applyVaultThemeToDocument(next);
        core.snippetManager.apply(snippetsRef.current, next.enabledSnippets);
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
      core.eventBus.on("file:saved", ({ relativePath }) => {
        refreshSpotlightFileTags(relativePath);
      }),
      core.eventBus.on("file:created", ({ node }) => {
        setSpotlightIndex((prev) => applyIndexEntryCreated(prev, node));
      }),
      core.eventBus.on("file:moved", ({ fromPath, toPath }) => {
        core.undoManager.remapResourcePaths(fromPath, toPath);
        setSpotlightIndex((prev) => applyIndexEntryMoved(prev, fromPath, toPath));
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
        setSpotlightIndex((prev) => applyIndexEntryDeleted(prev, relativePath));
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
      core.editorSessionStore.disconnect();
      disconnectMediaCache();
      core.mediaCache.clear();
      core.snippetManager.clear();
    };
  }, [
    commitLayout,
    core,
    refreshSpotlightFileTags,
    refreshSpotlightIndex,
    refreshVaultData,
  ]);

  useEffect(() => {
    let cancelled = false;
    applyEditorSettingsToDocument(DEFAULT_APP_SETTINGS.editor);
    (async () => {
      try {
        const loadedSettings = await core.vaultService
          .readAppSettings()
          .catch(() => null);
        if (cancelled) {
          return;
        }
        if (loadedSettings) {
          const normalizedSettings: AppSettings = {
            ...DEFAULT_APP_SETTINGS,
            ...loadedSettings,
            keybindings: loadedSettings.keybindings ?? {},
            editor: sanitizeEditorSettings(loadedSettings.editor),
          };
          appSettingsRef.current = normalizedSettings;
          setAppSettings(normalizedSettings);
          applyEditorSettingsToDocument(normalizedSettings.editor);
          core.commandRegistry.setUserKeybindings(normalizedSettings.keybindings);
          userKeybindingsRef.current = normalizedSettings.keybindings;
          setUserKeybindings(normalizedSettings.keybindings);
          applyAllPanelWidthCssVars(normalizedSettings);
          if (normalizedSettings.zoomLevel !== DEFAULT_ZOOM) {
            void vaultFs
              .setWindowZoom(normalizedSettings.zoomLevel)
              .catch(() => {});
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
    if (!undoSnapshot.lastNotification) {
      return;
    }
    const timer = setTimeout(() => {
      core.undoManager.clearNotification();
    }, 2000);
    return () => clearTimeout(timer);
  }, [core.undoManager, undoSnapshot.lastNotification]);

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
          refreshSpotlightIndex();
        }
        for (const modifiedPath of batch.modifiedFiles) {
          core.mediaCache.invalidate(modifiedPath);
          void core.documentStore.handleExternalModified(modifiedPath);
          if (!batch.treeChanged) {
            refreshSpotlightFileTags(modifiedPath);
          }
        }
        for (const deletedPath of batch.deletedFiles) {
          core.mediaCache.invalidatePrefix(deletedPath);
          core.documentStore.handleExternalDeleted(deletedPath);
          if (!batch.treeChanged) {
            setSpotlightIndex((prev) =>
              applyIndexEntryDeleted(prev, deletedPath),
            );
          }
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
  }, [core, handleReloadSnippets, refreshSpotlightFileTags, refreshSpotlightIndex]);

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
    const resolveEditableEditorView = () => {
      if (hasFocusedEditableNativeUndo()) {
        return null;
      }
      const targetId = resolveFocusedPaneId(
        layoutRootRef.current,
        focusedPaneIdRef.current,
      );
      const leaf = findLeaf(layoutRootRef.current, targetId);
      const active = leaf?.tabs.find((tab) => tab.id === leaf.activeTabId);
      const activePath =
        active && core.viewRegistry.isFileBacked(active.viewType)
          ? active.resourceId
          : null;
      const view = core.editorSessionStore.getActiveView(activePath);
      if (!view || view.state.readOnly) {
        return null;
      }
      return view;
    };

    const unsubs = [
      core.commandRegistry.register({
        id: "vaultbar.open",
        title: "Open Vaultbar",
        category: "Navigation",
        defaultShortcut: "Alt+Enter",
        execute: () => setVaultBarOpen((prev) => !prev),
      }),
      core.commandRegistry.register({
        id: "edit.undo",
        title: "Undo",
        category: "Edit",
        defaultShortcut: "Mod+KeyZ",
        when: () =>
          !hasFocusedEditableNativeUndo() && core.undoManager.canUndo(),
        execute: () => core.undoManager.undo().then(() => undefined),
      }),
      core.commandRegistry.register({
        id: "edit.redo",
        title: "Redo",
        category: "Edit",
        defaultShortcut: "Mod+Shift+KeyZ",
        secondaryShortcuts: ["Mod+KeyY"],
        when: () =>
          !hasFocusedEditableNativeUndo() && core.undoManager.canRedo(),
        execute: () => core.undoManager.redo().then(() => undefined),
      }),
      core.commandRegistry.register({
        id: "editor.bold",
        title: "Toggle Bold",
        category: "Editor",
        defaultShortcut: "Mod+KeyB",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            applyInlineFormat(view, "bold");
          }
        },
      }),
      core.commandRegistry.register({
        id: "editor.italic",
        title: "Toggle Italic",
        category: "Editor",
        defaultShortcut: "Mod+KeyI",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            applyInlineFormat(view, "italic");
          }
        },
      }),
      core.commandRegistry.register({
        id: "editor.highlight",
        title: "Toggle Highlight",
        category: "Editor",
        defaultShortcut: "Mod+Shift+KeyH",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            applyInlineFormat(view, "highlight");
          }
        },
      }),
      core.commandRegistry.register({
        id: "editor.inlineCode",
        title: "Toggle Inline Code",
        category: "Editor",
        defaultShortcut: "Mod+KeyE",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            applyInlineFormat(view, "code");
          }
        },
      }),
      core.commandRegistry.register({
        id: "editor.link",
        title: "Insert Link",
        category: "Editor",
        defaultShortcut: "Mod+KeyK",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            applyLinkFormat(view);
          }
        },
      }),
      core.commandRegistry.register({
        id: "editor.insertTable",
        title: "Insert Table",
        category: "Editor",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            insertTableTemplate(view);
          }
        },
      }),
      core.commandRegistry.register({
        id: "editor.insertCallout",
        title: "Insert Callout",
        category: "Editor",
        when: () => resolveEditableEditorView() !== null,
        execute: () => {
          const view = resolveEditableEditorView();
          if (view) {
            insertCalloutTemplate(view);
          }
        },
      }),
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
        defaultShortcut: "Mod+Shift+KeyB",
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
    setCommandsVersion((v) => v + 1);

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

      const viewType = resolveFileViewType(relativePath);
      const prevRoot = layoutRootRef.current;
      const targetPaneId = resolveFocusedPaneId(
        prevRoot,
        focusedPaneIdRef.current,
      );
      const targetLeaf = findLeaf(prevRoot, targetPaneId);
      const existingInPane = targetLeaf?.tabs.find(
        (tab) => tab.viewType === viewType && tab.resourceId === relativePath,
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
        if (viewType === "markdown") {
          await core.documentStore.open(relativePath);
        }
        return;
      }

      flushActiveDocumentInPane(targetPaneId);
      const newTab: PaneTab = {
        id: `${viewType}:${relativePath}:${nextTabSeqRef.current++}`,
        viewType,
        resourceId: relativePath,
        title: baseNameFromRelativePath(relativePath),
      };

      const shouldOpenInNewTab =
        options?.openInNewTab ?? viewType !== "markdown";
      const nextRoot = openTabInPane(prevRoot, targetPaneId, newTab, {
        mode: shouldOpenInNewTab ? "new-tab" : "replace",
      });
      commitLayout(nextRoot, targetPaneId);
      closeUnreferencedDocuments(prevRoot, nextRoot);
      if (viewType === "markdown") {
        await core.documentStore.open(relativePath);
      }
    },
    [
      closeUnreferencedDocuments,
      commitLayout,
      core.documentStore,
      flushActiveDocumentInPane,
    ],
  );

  useEffect(() => {
    core.undoManager.setRevealHandler((path) => handleOpenFile(path));
    return () => {
      core.undoManager.setRevealHandler(undefined);
    };
  }, [core.undoManager, handleOpenFile]);

  const createUniqueVaultEntry = useCallback(
    async (kind: NodeKind, parentPath: string | null) => {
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
          const entryName =
            kind === "file"
              ? computeSmartDatedNoteName(
                  siblings,
                  vaultSettingsRef.current.defaultNoteExtension,
                )
              : computeNewFolderName(siblings);
          const targetRelPath = joinRelativePath(parentPath, entryName);
          try {
            created =
              kind === "file"
                ? await core.vaultService.createNote(targetRelPath)
                : await core.vaultService.createFolder(targetRelPath);
            break;
          } catch (err) {
            if (formatError(err) === "Target already exists") {
              siblings.push(entryName);
              continue;
            }
            throw err;
          }
        }
        if (!created) {
          throw new Error(
            kind === "file"
              ? "Could not allocate a unique filename for the new note"
              : "Could not allocate a unique name for the new folder",
          );
        }
        if (kind === "folder") {
          setSelectedFolderPath(created.relativePath);
        }
        await core.vaultService.refreshTree();
        if (kind === "file") {
          await handleOpenFile(created.relativePath);
        }
        setRenamingPath(created.relativePath);
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.vaultService, handleOpenFile, updateAppSettings],
  );

  const handleCreateSmartNote = useCallback(
    (parentPath: string | null) => createUniqueVaultEntry("file", parentPath),
    [createUniqueVaultEntry],
  );

  const handleCreateNewFolder = useCallback(
    (parentPath: string | null) => createUniqueVaultEntry("folder", parentPath),
    [createUniqueVaultEntry],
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
      const viewType = resolveFileViewType(filePath);
      const fileTab: PaneTab = {
        id: `${viewType}:${filePath}:${nextTabSeqRef.current++}`,
        viewType,
        resourceId: filePath,
        title: baseNameFromRelativePath(filePath),
      };
      splitPaneWithTab(focusedPaneIdRef.current, fileTab, direction);
    },
    [splitPaneWithTab],
  );

  const handleRenameEntry = useCallback(
    async (relativePath: string, newName: string): Promise<string | null> => {
      setSidebarError(null);
      const trimmedName = newName.trim();
      if (!trimmedName) {
        return "Name cannot be empty.";
      }
      if (trimmedName.includes("/") || trimmedName.includes("\\")) {
        const message = "Name cannot contain '/' or '\\'.";
        setSidebarError(message);
        return message;
      }
      const nextRelativePath = replaceBaseName(relativePath, trimmedName);
      if (nextRelativePath === relativePath) {
        return null;
      }

      try {
        await core.documentStore.flushAll();
        const renamedTo = await core.vaultService.renameEntry(
          relativePath,
          nextRelativePath,
        );
        await core.vaultService.refreshTree();
        const fromLabel = baseNameFromRelativePath(relativePath);
        const toLabel = baseNameFromRelativePath(renamedTo);
        core.undoManager.pushStep({
          label: `Rename "${fromLabel}" to "${toLabel}"`,
          scope: "vault",
          undo: async () => {
            await core.documentStore.flushAll();
            await core.vaultService.renameEntry(renamedTo, relativePath);
            await core.vaultService.refreshTree();
          },
          redo: async () => {
            await core.documentStore.flushAll();
            await core.vaultService.renameEntry(relativePath, renamedTo);
            await core.vaultService.refreshTree();
          },
        });
        return null;
      } catch (err) {
        const message = formatError(err);
        setSidebarError(message);
        return message;
      }
    },
    [core.documentStore, core.undoManager, core.vaultService],
  );

  const handleDuplicateNote = useCallback(
    async (relativePath: string) => {
      setSidebarError(null);
      try {
        await core.documentStore.flush(relativePath);
        let duplicatedPath = await core.vaultService.duplicateNote(relativePath);
        await core.vaultService.refreshTree();
        refreshSpotlightFileTags(duplicatedPath);
        await handleOpenFile(duplicatedPath, { openInNewTab: true });
        core.undoManager.notify(`Duplicated "${baseNameFromRelativePath(relativePath)}"`);
        let trashedInfo: { relativePath: string; deletedAtSec: number } | null = null;
        core.undoManager.pushStep({
          label: `Duplicate "${baseNameFromRelativePath(relativePath)}"`,
          scope: "vault",
          undo: async () => {
            await core.documentStore.flush(duplicatedPath);
            trashedInfo = await core.vaultService.trashEntry(duplicatedPath);
            await core.vaultService.refreshTree();
          },
          redo: async () => {
            if (isMacOS()) {
              duplicatedPath = await core.vaultService.duplicateNote(relativePath);
            } else {
              if (!trashedInfo) {
                throw new Error("Duplicate backup is no longer available");
              }
              await core.vaultService.restoreTrashedEntry(
                trashedInfo.relativePath,
                trashedInfo.deletedAtSec,
              );
            }
            await core.vaultService.refreshTree();
            refreshSpotlightFileTags(duplicatedPath);
          },
        });
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [
      core.documentStore,
      core.undoManager,
      core.vaultService,
      handleOpenFile,
      refreshSpotlightFileTags,
    ],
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
        const preMergeTarget = await core.vaultService.readNote(targetPath);
        const canRestoreContent =
          new TextEncoder().encode(preMergeTarget.content).length <= MAX_MERGE_UNDO_BYTES;
        let trashedSource = await core.vaultService.mergeNotes(sourcePath, targetPath);
        await core.documentStore.reload(targetPath);
        await core.vaultService.refreshTree();
        await handleOpenFile(targetPath);

        if (canRestoreContent && !isMacOS()) {
          const originalTargetContent = preMergeTarget.content;
          const prevBookmarks = bookmarksRef.current;
          core.undoManager.pushStep({
            label: `Merge "${baseNameFromRelativePath(sourcePath)}" into "${baseNameFromRelativePath(targetPath)}"`,
            scope: "vault",
            undo: async () => {
              await core.documentStore.flush(targetPath);
              await core.vaultService.saveNote(targetPath, originalTargetContent, null);
              await core.documentStore.reload(targetPath);
              await core.vaultService.restoreTrashedEntry(
                trashedSource.relativePath,
                trashedSource.deletedAtSec,
              );
              bookmarksRef.current = prevBookmarks;
              setBookmarks(prevBookmarks);
              core.bookmarksPersister.schedule(prevBookmarks);
              await core.vaultService.refreshTree();
              refreshSpotlightIndex();
            },
            redo: async () => {
              await Promise.all([
                core.documentStore.flush(sourcePath),
                core.documentStore.flush(targetPath),
              ]);
              trashedSource = await core.vaultService.mergeNotes(sourcePath, targetPath);
              await core.documentStore.reload(targetPath);
              await core.vaultService.refreshTree();
            },
          });
        }
      } catch (err) {
        setSidebarError(formatError(err));
        void core.documentStore.reload(targetPath).catch(() => {});
        void core.vaultService.refreshTree().catch(() => {});
      }
    },
    [
      core.bookmarksPersister,
      core.documentStore,
      core.undoManager,
      core.vaultService,
      handleOpenFile,
      refreshSpotlightIndex,
    ],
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
      const prevBookmarks = bookmarksRef.current;
      try {
        await core.documentStore.flushAll();
        let trashed = await core.vaultService.trashEntry(relativePath);
        await core.vaultService.refreshTree();
        core.undoManager.notify(`Moved "${baseNameFromRelativePath(relativePath)}" to Trash`);
        if (!isMacOS()) {
          core.undoManager.pushStep({
            label: `Move "${baseNameFromRelativePath(relativePath)}" to Trash`,
            scope: "vault",
            undo: async () => {
              await core.vaultService.restoreTrashedEntry(
                trashed.relativePath,
                trashed.deletedAtSec,
              );
              bookmarksRef.current = prevBookmarks;
              setBookmarks(prevBookmarks);
              core.bookmarksPersister.schedule(prevBookmarks);
              await core.vaultService.refreshTree();
              refreshSpotlightIndex();
            },
            redo: async () => {
              await core.documentStore.flushAll();
              trashed = await core.vaultService.trashEntry(trashed.relativePath);
              await core.vaultService.refreshTree();
            },
          });
        }
      } catch (err) {
        setPermanentDeleteRequest({
          relativePath,
          errorMessage: formatError(err),
        });
      }
    },
    [
      core.bookmarksPersister,
      core.documentStore,
      core.undoManager,
      core.vaultService,
      refreshSpotlightIndex,
    ],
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
      const originalParentDir = parentRelativePath(sourcePath) ?? "";
      try {
        await core.documentStore.flushAll();
        const movedPath = await core.vaultService.moveEntry(
          sourcePath,
          targetDirPath,
        );
        if (targetDirPath) {
          setExpandedFolders((prev) =>
            prev[targetDirPath] ? prev : { ...prev, [targetDirPath]: true },
          );
        }
        await core.vaultService.refreshTree();
        core.undoManager.pushStep({
          label: `Move "${baseNameFromRelativePath(sourcePath)}"`,
          scope: "vault",
          undo: async () => {
            await core.documentStore.flushAll();
            await core.vaultService.moveEntry(movedPath, originalParentDir);
            await core.vaultService.refreshTree();
          },
          redo: async () => {
            await core.documentStore.flushAll();
            await core.vaultService.moveEntry(sourcePath, targetDirPath);
            await core.vaultService.refreshTree();
          },
        });
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.documentStore, core.undoManager, core.vaultService],
  );

  const applyBookmarksImmediate = useCallback(
    (next: VaultBookmarks) => {
      bookmarksRef.current = next;
      setBookmarks(next);
      core.bookmarksPersister.schedule(next);
    },
    [core.bookmarksPersister],
  );

  const updateBookmarks = useCallback(
    (updater: (prev: VaultBookmarks) => VaultBookmarks, label = "Bookmarks") => {
      if (!vaultRef.current) {
        return;
      }
      const prev = bookmarksRef.current;
      const next = updater(prev);
      if (next === prev) {
        return;
      }
      applyBookmarksImmediate(next);
      core.undoManager.pushStep({
        label,
        scope: "vault",
        undo: () => applyBookmarksImmediate(prev),
        redo: () => applyBookmarksImmediate(next),
      });
    },
    [applyBookmarksImmediate, core.undoManager],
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
      updateBookmarks(
        (prev) => addOrUpdateBookmark(prev, options),
        `Bookmark "${baseNameFromRelativePath(options.relativePath)}"`,
      );
      setBookmarkModalTarget(null);
    },
    [updateBookmarks],
  );

  const handleRemoveBookmark = useCallback(
    (relativePath: string) => {
      updateBookmarks(
        (prev) => removeBookmark(prev, relativePath),
        `Remove bookmark "${baseNameFromRelativePath(relativePath)}"`,
      );
    },
    [updateBookmarks],
  );

  const handleCreateBookmarkGroup = useCallback(
    (title: string, parentGroupId: string | null): string | null => {
      if (!vaultRef.current) {
        return null;
      }
      const prev = bookmarksRef.current;
      const result = createBookmarkGroup(prev, title, parentGroupId);
      if (!result.groupId) {
        return null;
      }
      applyBookmarksImmediate(result.bookmarks);
      core.undoManager.pushStep({
        label: `Create bookmark folder "${title.trim() || "New Folder"}"`,
        scope: "vault",
        undo: () => applyBookmarksImmediate(prev),
        redo: () => applyBookmarksImmediate(result.bookmarks),
      });
      return result.groupId;
    },
    [applyBookmarksImmediate, core.undoManager],
  );

  const handleRenameBookmarkGroup = useCallback(
    (groupId: string, nextTitle: string) => {
      updateBookmarks(
        (prev) => renameBookmarkGroup(prev, groupId, nextTitle),
        `Rename bookmark folder to "${nextTitle.trim()}"`,
      );
    },
    [updateBookmarks],
  );

  const handleDeleteBookmarkGroup = useCallback(
    (groupId: string) => {
      updateBookmarks(
        (prev) => deleteBookmarkGroup(prev, groupId),
        "Delete bookmark folder",
      );
    },
    [updateBookmarks],
  );

  const handleReorderBookmarkNode = useCallback(
    (nodeKey: string, direction: -1 | 1) => {
      updateBookmarks(
        (prev) => reorderBookmarkNode(prev, nodeKey, direction),
        "Reorder bookmark",
      );
    },
    [updateBookmarks],
  );

  const handleMoveBookmarkNode = useCallback(
    (nodeKey: string, targetGroupId: string | null) => {
      updateBookmarks(
        (prev) => moveBookmarkNodeToGroup(prev, nodeKey, targetGroupId),
        "Move bookmark",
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
      if (targetTab && targetTab.viewType === "markdown") {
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
  const activeNotePath =
    activeTab && activeTab.viewType === "markdown"
      ? activeTab.resourceId
      : null;

  const allNoteFiles = useMemo(() => listAllNoteFiles(tree), [tree]);
  const registeredCommands = useMemo(() => {
    void commandsVersion;
    return core.commandRegistry.list();
  }, [commandsVersion, core.commandRegistry]);
  const shortcutConflicts = useMemo(() => {
    void commandsVersion;
    void userKeybindings;
    return core.commandRegistry.findConflicts();
  }, [commandsVersion, core.commandRegistry, userKeybindings]);

  const handleRevealFilePath = useCallback(
    (filePath: string) => {
      focusSidebarPanelById("explorer");
      const ancestors = getAncestorFolderPaths(filePath);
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
        path: filePath,
      });
    },
    [focusSidebarPanelById],
  );

  const handleRevealActiveFile = useCallback(() => {
    if (!activeFilePath) {
      return;
    }
    handleRevealFilePath(activeFilePath);
  }, [activeFilePath, handleRevealFilePath]);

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

  const mainViewHost: MainViewHost = {
    vault,
    recentVaults: appSettings.recentVaults,
    editorSettings: appSettings.editor,
    documentStore: core.documentStore,
    editorSessionStore: core.editorSessionStore,
    mediaCache: core.mediaCache,
    commandRegistry: core.commandRegistry,
    undoManager: core.undoManager,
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
    onSaveAttachment: async (fileName, data) => {
      const savedPath = await vaultFs.saveAttachment(fileName, data);
      void core.vaultService.refreshTree().catch(() => {});
      return savedPath;
    },
    onConsumeDroppedAttachments: async (dropId) => {
      const result = await vaultFs.consumeDroppedAttachments(dropId);
      if (result.savedPaths.length > 0) {
        void core.vaultService.refreshTree().catch(() => {});
      }
      return result;
    },
    onImportClipboardFiles: async () => {
      const result = await vaultFs.importClipboardFiles();
      if (result.savedPaths.length > 0) {
        void core.vaultService.refreshTree().catch(() => {});
      }
      return result;
    },
    onRenameNote: handleRenameEntry,
    onOpenLink: (target) => {
      if (target.kind === "external") {
        void vaultFs.openExternalUrl(target.url).catch((err) => {
          setSidebarError(formatError(err));
        });
      } else {
        const viewType = resolveFileViewType(target.relativePath);
        void handleOpenFile(target.relativePath, {
          openInNewTab: viewType !== "markdown",
        });
      }
    },
    isNoteBookmarked: (relativePath) =>
      findBookmarkByPath(bookmarks, relativePath) !== null,
    onToggleBookmarkNote: (relativePath) => {
      const existing = findBookmarkByPath(bookmarks, relativePath);
      if (existing) {
        handleRemoveBookmark(relativePath);
      } else {
        handleRequestAddBookmark(relativePath, "file");
      }
    },
    onSplitNote: handleSplitFile,
    onDuplicateNote: (relativePath) => {
      void handleDuplicateNote(relativePath);
    },
    onRevealNoteInExplorer: handleRevealFilePath,
    onRevealNoteInFileManager: (relativePath) => {
      void handleRevealInFileManager(relativePath);
    },
    onGetNoteFullPath: (relativePath) =>
      vaultFs.getEntryAbsolutePath(relativePath),
    onStartRenameNoteInExplorer: (relativePath) => {
      handleRevealFilePath(relativePath);
      setRenamingPath(relativePath);
    },
    onTrashNote: (relativePath) => {
      void handleTrashEntry(relativePath);
    },
    onNotify: (message, kind) => {
      core.undoManager.notify(message, kind);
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
      commands: registeredCommands,
      userKeybindings,
      shortcutConflicts,
      navigationTarget: settingNavTarget,
      getEffectiveShortcut: (commandId) =>
        core.commandRegistry.getShortcut(commandId),
      findConflictingCommands: (shortcut, excludeId) =>
        core.commandRegistry.findConflictingCommands(shortcut, excludeId),
      onSetCommandRoutingSuspended: (suspended) =>
        core.commandRegistry.setSuspended(suspended),
      onUpdateVaultTheme: handleUpdateVaultTheme,
      onUpdateVaultSettings: handleUpdateVaultSettings,
      onUpdateAppSettings: updateAppSettings,
      onToggleSidebar: handleToggleSidebar,
      onToggleRightPanel: handleToggleRightPanel,
      onSwapSidebars: handleSwapSidebars,
      onResetPanelWidths: handleResetPanelWidths,
      onAdjustZoom: handleAdjustZoom,
      onReloadSnippets: handleReloadSnippets,
      onListSystemFonts: () => core.vaultService.listSystemFonts(),
      onOpenAttachmentsFolder: () => vaultFs.openAttachmentsFolder(),
      onScanUnusedAttachments: () => vaultFs.scanUnusedAttachments(),
      onTrashUnusedAttachments: async () => {
        const result = await vaultFs.trashUnusedAttachments();
        if (result.trashedCount > 0) {
          core.mediaCache.invalidatePrefix("attachments");
          void core.vaultService.refreshTree().catch(() => {});
        }
        return result;
      },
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
      onRenameEntry: async (relativePath, newName) => {
        await handleRenameEntry(relativePath, newName);
      },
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
    inspector: {
      activeFilePath: activeNotePath,
      documentStore: core.documentStore,
      editorSessionStore: core.editorSessionStore,
      onChangeContent: (relativePath, nextContent) => {
        core.documentStore.updateContent(relativePath, nextContent);
      },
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
    const descriptor = tab ? core.viewRegistry.getView(tab.viewType) : undefined;
    if (!tab || !descriptor) {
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
        vaultBarShortcut={core.commandRegistry.getShortcut("vaultbar.open")}
        onOpenVaultBar={() => setVaultBarOpen(true)}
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

      <VaultBarModal
        open={vaultBarOpen}
        vault={vault}
        index={spotlightIndex}
        commands={registeredCommands}
        undoLabel={undoSnapshot.undoLabel}
        redoLabel={undoSnapshot.redoLabel}
        getEffectiveShortcut={(commandId) =>
          core.commandRegistry.getShortcut(commandId)
        }
        onOpenFile={(path, options) => {
          void handleOpenFile(path, options);
        }}
        onRevealFolder={handleRevealFolder}
        onExecuteCommand={(commandId) => {
          core.commandRegistry.execute(commandId);
        }}
        onNavigateToSetting={navigateToSetting}
        onClose={() => setVaultBarOpen(false)}
      />

      {undoSnapshot.lastNotification && (
        <div
          key={undoSnapshot.lastNotification.id}
          className={`undo-toast${
            undoSnapshot.lastNotification.kind === "error" ? " is-error" : ""
          }`}
          role="status"
          aria-live="polite"
        >
          {undoSnapshot.lastNotification.message}
        </div>
      )}
    </div>
  );
}
