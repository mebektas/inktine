import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PendingCreate } from "./components/FileTree";
import { ResizeHandle } from "./components/ResizeHandle";
import { SplitLayout } from "./components/SplitLayout";
import type { TabDisplayMeta } from "./components/TabBar";
import { TitleBar } from "./components/TitleBar";
import { WelcomeView } from "./components/WelcomeView";
import { WindowResizeFrame } from "./components/WindowResizeFrame";
import {
  registerBuiltinSidebarViews,
  registerBuiltinViews,
  type MainViewHost,
  type SidebarViewHost,
} from "./core/builtinViews";
import { CommandRegistry } from "./core/commandRegistry";
import { DocumentStore } from "./core/documentStore";
import { EventBus, type VaultnEvents } from "./core/eventBus";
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
  closePane,
  closeTabInPane,
  createInitialLayout,
  findLeaf,
  findNextLeafId,
  findTabByViewType,
  isResourceReferencedInTree,
  listLeaves,
  openTabInPane,
  resizeSplitDivider,
  resolveFocusedPaneId,
  selectTabInPane,
  splitPane,
  syncTreeWithFileEvents,
  type LayoutNode,
  type PaneTab,
  type SplitDirection,
} from "./core/layoutTree";
import { SidebarRegistry } from "./core/sidebarRegistry";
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
  ensureNoteExtension,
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
  TreeNode,
  VaultInfo,
  VaultSettings,
  VaultTheme,
} from "./types/vault";

const DEFAULT_VAULT_SETTINGS: VaultSettings = {
  defaultNoteExtension: "md",
  sortOrder: "foldersFirst",
  showHiddenFiles: false,
};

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
  const [selectedFolderPath, setSelectedFolderPath] = useState<string | null>(null);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [pendingCreate, setPendingCreate] = useState<PendingCreate | null>(null);
  const [sidebarError, setSidebarError] = useState<string | null>(null);
  const [vaultSettings, setVaultSettings] = useState<VaultSettings>(
    DEFAULT_VAULT_SETTINGS,
  );
  const [vaultTheme, setVaultTheme] = useState<VaultTheme>(DEFAULT_VAULT_THEME);
  const [snippets, setSnippets] = useState<CssSnippet[]>([]);
  const [snippetsEmergencyDisabled, setSnippetsEmergencyDisabled] =
    useState<boolean>(false);
  const [userKeybindings, setUserKeybindings] = useState<KeybindingsMap>({});
  const [windowMaximized, setWindowMaximized] = useState<boolean>(false);

  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);

  const vaultRef = useRef<VaultInfo | null>(vault);
  vaultRef.current = vault;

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
  const nextTabSeqRef = useRef(1);
  const nextCreateIdRef = useRef(1);

  const commitLayout = useCallback(
    (nextRoot: LayoutNode, preferredFocusId?: string | null) => {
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
    },
    [],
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
    updateAppSettings((prev) => ({ ...prev, sidebarOpen: !prev.sidebarOpen }));
  }, [updateAppSettings]);

  const handleToggleRightPanel = useCallback(() => {
    updateAppSettings((prev) => ({
      ...prev,
      rightPanelOpen: !prev.rightPanelOpen,
    }));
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
    ]);
  }, [core.documentStore, core.settingsPersister, core.themePersister]);

  const refreshVaultData = useCallback(async () => {
    const loadSeq = ++vaultLoadSeqRef.current;
    const [, loadedSettings, loadedTheme, loadedSnippets] = await Promise.all([
      core.vaultService.refreshTree(),
      core.vaultService.readVaultSettings().catch(() => null),
      core.vaultService.readVaultTheme().catch(() => null),
      core.vaultService.listCssSnippets().catch(() => [] as CssSnippet[]),
    ]);
    if (vaultLoadSeqRef.current !== loadSeq) {
      return;
    }
    setVaultSettings(loadedSettings ?? DEFAULT_VAULT_SETTINGS);
    const theme = sanitizeVaultTheme(loadedTheme ?? DEFAULT_VAULT_THEME);
    vaultThemeRef.current = theme;
    setVaultTheme(theme);
    applyVaultThemeToDocument(theme);
    snippetsRef.current = loadedSnippets;
    setSnippets(loadedSnippets);
    core.snippetManager.apply(loadedSnippets, theme.disabledSnippets);
  }, [core.snippetManager, core.vaultService]);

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
    window.addEventListener("blur", onWindowBlur);

    return () => {
      active = false;
      window.removeEventListener("blur", onWindowBlur);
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
        setSidebarError(null);
        setPendingCreate(null);
        setSelectedFolderPath(null);
        setExpandedFolders({});
        setSnippetsEmergencyDisabled(false);
        core.snippetManager.clear();
        setVault(nextVault);
        commitLayout(createInitialLayout(), "pane-1");
        void refreshVaultData().catch((err) => {
          setSidebarError(formatError(err));
        });
      }),
      core.eventBus.on("vault:closed", () => {
        vaultLoadSeqRef.current += 1;
        setSidebarError(null);
        setPendingCreate(null);
        setSelectedFolderPath(null);
        setExpandedFolders({});
        setVaultSettings(DEFAULT_VAULT_SETTINGS);
        vaultThemeRef.current = DEFAULT_VAULT_THEME;
        setVaultTheme(DEFAULT_VAULT_THEME);
        applyVaultThemeToDocument(DEFAULT_VAULT_THEME);
        snippetsRef.current = [];
        setSnippets([]);
        setSnippetsEmergencyDisabled(false);
        core.snippetManager.clear();
        setVault(null);
        setTree([]);
        commitLayout(createInitialLayout(), "pane-1");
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
          cur.rightPanelWidth === settings.rightPanelWidth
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
        setTree(nextTree);
      }),
      core.eventBus.on("file:moved", ({ fromPath, toPath }) => {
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
        setExpandedFolders((prev) =>
          remapExpandedFolders(prev, fromPath, toPath),
        );
      }),
      core.eventBus.on("file:deleted", ({ relativePath }) => {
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
        setExpandedFolders((prev) => pruneExpandedFolders(prev, relativePath));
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
    },
    [flushActiveDocumentInPane],
  );

  const handleSplitPane = useCallback(
    (paneId: string, direction: SplitDirection) => {
      const targetId = resolveFocusedPaneId(layoutRootRef.current, paneId);
      const sourceLeaf = findLeaf(layoutRootRef.current, targetId);
      if (!sourceLeaf) {
        return;
      }
      flushActiveDocumentInPane(targetId);

      const activeTab =
        sourceLeaf.tabs.find((tab) => tab.id === sourceLeaf.activeTabId) ??
        null;
      const initialTab: PaneTab =
        activeTab && core.viewRegistry.isFileBacked(activeTab.viewType)
          ? {
              id: `md:${activeTab.resourceId}:${nextTabSeqRef.current++}`,
              viewType: activeTab.viewType,
              resourceId: activeTab.resourceId,
              title: activeTab.title,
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
    },
    [commitLayout, core.viewRegistry, flushActiveDocumentInPane],
  );

  const handleCloseTab = useCallback(
    (paneId: string, tabId: string) => {
      const leaf = findLeaf(layoutRootRef.current, paneId);
      const closing = leaf?.tabs.find((tab) => tab.id === tabId);
      if (!closing) {
        return;
      }

      const nextRoot = closeTabInPane(layoutRootRef.current, paneId, tabId);
      commitLayout(nextRoot);

      const isFileBacked = (viewType: string) =>
        core.viewRegistry.isFileBacked(viewType);
      if (
        isFileBacked(closing.viewType) &&
        !isResourceReferencedInTree(nextRoot, closing.resourceId, isFileBacked)
      ) {
        void core.documentStore.flushAndClose(closing.resourceId);
      }
    },
    [commitLayout, core.documentStore, core.viewRegistry],
  );

  const handleClosePane = useCallback(
    (paneId: string) => {
      const leaf = findLeaf(layoutRootRef.current, paneId);
      if (!leaf) {
        return;
      }

      const isFileBacked = (viewType: string) =>
        core.viewRegistry.isFileBacked(viewType);
      const candidateResources = [
        ...new Set(
          leaf.tabs
            .filter((tab) => isFileBacked(tab.viewType))
            .map((tab) => tab.resourceId),
        ),
      ];

      const nextRoot = closePane(layoutRootRef.current, paneId);
      commitLayout(nextRoot);

      for (const resourceId of candidateResources) {
        if (!isResourceReferencedInTree(nextRoot, resourceId, isFileBacked)) {
          void core.documentStore.flushAndClose(resourceId);
        }
      }
    },
    [commitLayout, core.documentStore, core.viewRegistry],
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
            handleCloseTab(leaf.id, leaf.activeTabId);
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
    handleOpenSettings,
    handleSplitPane,
    handleSwapSidebars,
    handleToggleRightPanel,
    handleToggleSidebar,
  ]);

  const handleOpenVault = useCallback(async () => {
    setSidebarError(null);
    try {
      await Promise.all([
        core.documentStore.flushAll(),
        core.themePersister.flush(),
      ]);
      await core.vaultService.pickAndOpenVault();
    } catch (err) {
      setSidebarError(formatError(err));
    }
  }, [core.documentStore, core.themePersister, core.vaultService]);

  const handleRefreshTree = useCallback(async () => {
    if (!vault) return;
    setSidebarError(null);
    try {
      await refreshVaultData();
    } catch (err) {
      setSidebarError(formatError(err));
    }
  }, [refreshVaultData, vault]);

  const handleOpenFile = useCallback(
    async (relativePath: string) => {
      setSidebarError(null);
      setSelectedFolderPath(null);

      const targetPaneId = resolveFocusedPaneId(
        layoutRootRef.current,
        focusedPaneIdRef.current,
      );
      const targetLeaf = findLeaf(layoutRootRef.current, targetPaneId);
      const existingInPane = targetLeaf?.tabs.find(
        (tab) => tab.viewType === "markdown" && tab.resourceId === relativePath,
      );

      if (existingInPane) {
        if (targetLeaf && targetLeaf.activeTabId !== existingInPane.id) {
          flushActiveDocumentInPane(targetPaneId);
        }
        const nextRoot = selectTabInPane(
          layoutRootRef.current,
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

      const nextRoot = openTabInPane(
        layoutRootRef.current,
        targetPaneId,
        newTab,
      );
      commitLayout(nextRoot, targetPaneId);
      await core.documentStore.open(relativePath);
    },
    [commitLayout, core.documentStore, flushActiveDocumentInPane],
  );

  const handleStartCreate = useCallback(
    (kind: "note" | "folder") => {
      if (!vault) return;
      setSidebarError(null);
      if (!appSettingsRef.current.sidebarOpen) {
        updateAppSettings((prev) => ({ ...prev, sidebarOpen: true }));
      }
      if (selectedFolderPath) {
        setExpandedFolders((prev) => ({
          ...prev,
          [selectedFolderPath]: true,
        }));
      }
      setPendingCreate({
        id: nextCreateIdRef.current++,
        kind,
        parentPath: selectedFolderPath,
      });
    },
    [selectedFolderPath, updateAppSettings, vault],
  );

  const handleSubmitCreate = useCallback(
    async (rawName: string) => {
      if (!pendingCreate) return;
      const createRequest = pendingCreate;
      setPendingCreate(null);
      setSidebarError(null);

      try {
        if (createRequest.kind === "note") {
          const finalName = ensureNoteExtension(
            rawName,
            vaultSettings.defaultNoteExtension,
          );
          const targetRelPath = joinRelativePath(
            createRequest.parentPath,
            finalName,
          );
          await core.vaultService.createNote(targetRelPath);
          await core.vaultService.refreshTree();
          await handleOpenFile(targetRelPath);
        } else {
          const targetRelPath = joinRelativePath(
            createRequest.parentPath,
            rawName,
          );
          await core.vaultService.createFolder(targetRelPath);
          setExpandedFolders((prev) => ({
            ...prev,
            [targetRelPath]: true,
          }));
          setSelectedFolderPath(targetRelPath);
          await core.vaultService.refreshTree();
        }
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [
      core.vaultService,
      handleOpenFile,
      pendingCreate,
      vaultSettings.defaultNoteExtension,
    ],
  );

  const handleRenameEntry = useCallback(
    async (relativePath: string, newName: string) => {
      setSidebarError(null);
      const nextRelativePath = replaceBaseName(relativePath, newName);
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

  const handleDeleteEntry = useCallback(
    async (relativePath: string) => {
      setSidebarError(null);
      try {
        await core.vaultService.deleteEntry(relativePath);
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

  const handleSelectTab = useCallback(
    (paneId: string, tabId: string) => {
      setSelectedFolderPath(null);
      const leaf = findLeaf(layoutRootRef.current, paneId);
      if (leaf && leaf.activeTabId !== tabId) {
        flushActiveDocumentInPane(paneId);
      }
      const nextRoot = selectTabInPane(layoutRootRef.current, paneId, tabId);
      commitLayout(nextRoot, paneId);
    },
    [commitLayout, flushActiveDocumentInPane],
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
    getDocument: (relativePath) => documents.get(relativePath),
    onOpenVault: () => {
      void handleOpenVault();
    },
    onNewNote: () => handleStartCreate("note"),
    onChangeContent: (relativePath, nextContent) => {
      core.documentStore.updateContent(relativePath, nextContent);
    },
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
    vault,
    tree,
    activeFilePath,
    selectedFolderPath,
    expandedFolders,
    pendingCreate,
    errorMessage: sidebarError,
    settingsOpen: activeTab?.viewType === "settings",
    onDismissError: () => setSidebarError(null),
    onOpenVault: () => {
      void handleOpenVault();
    },
    onOpenSettings: handleOpenSettings,
    onRefreshTree: () => {
      void handleRefreshTree();
    },
    onStartCreate: handleStartCreate,
    onSubmitCreate: (name) => {
      void handleSubmitCreate(name);
    },
    onCancelCreate: () => setPendingCreate(null),
    onToggleFolder: handleToggleFolder,
    onSelectFolder: setSelectedFolderPath,
    onOpenFile: (path) => {
      void handleOpenFile(path);
    },
    onRenameEntry: handleRenameEntry,
    onDeleteEntry: handleDeleteEntry,
  };

  const leftSidebarView = core.sidebarRegistry.getSidebarViewsForSlot("left")[0];
  const rightSidebarView = core.sidebarRegistry.getSidebarViewsForSlot("right")[0];

  const renderPaneContent = (tab: PaneTab | null) => {
    if (!tab) {
      return (
        <WelcomeView
          vault={vault}
          onOpenVault={mainViewHost.onOpenVault}
          onNewNote={mainViewHost.onNewNote}
        />
      );
    }

    const descriptor = core.viewRegistry.getView(tab.viewType);
    if (!descriptor) {
      return (
        <WelcomeView
          vault={vault}
          onOpenVault={mainViewHost.onOpenVault}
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

  const renderPhysicalLeftPanel = () => {
    if (!appSettings.swapSidebars) {
      if (!appSettings.sidebarOpen || !leftSidebarView) {
        return null;
      }
      return (
        <>
          {leftSidebarView.render({ host: sidebarHost, slot: "left" })}
          <ResizeHandle
            label="Resize Explorer sidebar"
            physicalSide="left"
            cssVarName="--sidebar-width"
            currentWidth={appSettings.leftSidebarWidth}
            onCommitWidth={handleCommitLeftWidth}
          />
        </>
      );
    }

    if (!appSettings.rightPanelOpen || !rightSidebarView) {
      return null;
    }
    return (
      <>
        {rightSidebarView.render({ host: sidebarHost, slot: "left" })}
        <ResizeHandle
          label="Resize Inspector panel"
          physicalSide="left"
          cssVarName="--right-panel-width"
          currentWidth={appSettings.rightPanelWidth}
          onCommitWidth={handleCommitRightWidth}
        />
      </>
    );
  };

  const renderPhysicalRightPanel = () => {
    if (!appSettings.swapSidebars) {
      if (!appSettings.rightPanelOpen || !rightSidebarView) {
        return null;
      }
      return (
        <>
          <ResizeHandle
            label="Resize Inspector panel"
            physicalSide="right"
            cssVarName="--right-panel-width"
            currentWidth={appSettings.rightPanelWidth}
            onCommitWidth={handleCommitRightWidth}
          />
          {rightSidebarView.render({ host: sidebarHost, slot: "right" })}
        </>
      );
    }

    if (!appSettings.sidebarOpen || !leftSidebarView) {
      return null;
    }
    return (
      <>
        <ResizeHandle
          label="Resize Explorer sidebar"
          physicalSide="right"
          cssVarName="--sidebar-width"
          currentWidth={appSettings.leftSidebarWidth}
          onCommitWidth={handleCommitLeftWidth}
        />
        {leftSidebarView.render({ host: sidebarHost, slot: "right" })}
      </>
    );
  };

  return (
    <div className={`app-shell${windowMaximized ? " is-maximized" : ""}`}>
      <WindowResizeFrame disabled={windowMaximized} />
      <TitleBar
        vault={vault}
        activeFilePath={activeFilePath}
        sidebarOpen={appSettings.sidebarOpen}
        rightPanelOpen={appSettings.rightPanelOpen}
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
            onSplitPane={handleSplitPane}
            onResizeSplitDivider={handleResizeSplitDivider}
          />
        </main>

        {renderPhysicalRightPanel()}
      </div>
    </div>
  );
}
