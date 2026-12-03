import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PendingCreate } from "./components/FileTree";
import { StatusBar } from "./components/StatusBar";
import { TabBar, type TabDisplayMeta, type WorkspaceTab } from "./components/TabBar";
import { WelcomeView } from "./components/WelcomeView";
import {
  registerBuiltinSidebarViews,
  registerBuiltinViews,
  type MainViewHost,
  type SidebarViewHost,
} from "./core/builtinViews";
import { CommandRegistry } from "./core/commandRegistry";
import { DocumentStore } from "./core/documentStore";
import { EventBus, type VaultnEvents } from "./core/eventBus";
import { SidebarRegistry } from "./core/sidebarRegistry";
import { useStore } from "./core/store";
import { VaultService } from "./core/vaultService";
import { ViewRegistry } from "./core/viewRegistry";
import {
  closeTabInWorkspace,
  createInitialTabState,
  openTabInWorkspace,
  pruneDeletedTabs,
  pruneExpandedFolders,
  remapExpandedFolders,
  remapMovedTabs,
  selectTabInWorkspace,
  type TabWorkspaceState,
} from "./core/workspaceState";
import {
  ensureNoteExtension,
  isSameOrDescendantPath,
  joinRelativePath,
  remapRenamedPath,
  replaceBaseName,
} from "./lib/relativePath";
import { vaultFs } from "./lib/vaultFs";
import type { TreeNode, VaultInfo } from "./types/vault";

const STORAGE_SIDEBAR_OPEN = "vaultn.ui.sidebarOpen";
const STORAGE_RIGHT_PANEL_OPEN = "vaultn.ui.rightPanelOpen";

function readBoolStorage(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // Ignore storage access failures
  }
  return fallback;
}

function writeBoolStorage(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Ignore storage access failures
  }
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
}

function createCoreRuntime(): CoreRuntime {
  const eventBus = new EventBus<VaultnEvents>();
  const vaultService = new VaultService(vaultFs, eventBus);
  const documentStore = new DocumentStore(vaultService, eventBus);
  const commandRegistry = new CommandRegistry();
  const viewRegistry = new ViewRegistry<MainViewHost>();
  const sidebarRegistry = new SidebarRegistry<SidebarViewHost>();

  registerBuiltinViews(viewRegistry);
  registerBuiltinSidebarViews(sidebarRegistry);

  return {
    eventBus,
    vaultService,
    documentStore,
    commandRegistry,
    viewRegistry,
    sidebarRegistry,
  };
}

export default function App() {
  const core = useMemo(() => createCoreRuntime(), []);
  const documents = useStore(core.documentStore);

  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [tabState, setTabState] = useState<TabWorkspaceState>(() =>
    createInitialTabState(),
  );
  const [selectedFolderPath, setSelectedFolderPath] = useState<string | null>(null);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [pendingCreate, setPendingCreate] = useState<PendingCreate | null>(null);
  const [sidebarError, setSidebarError] = useState<string | null>(null);
  const [defaultNoteExtension, setDefaultNoteExtension] = useState<string>("md");

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    readBoolStorage(STORAGE_SIDEBAR_OPEN, true),
  );
  const [rightPanelOpen, setRightPanelOpen] = useState<boolean>(() =>
    readBoolStorage(STORAGE_RIGHT_PANEL_OPEN, false),
  );

  const tabStateRef = useRef<TabWorkspaceState>(tabState);
  tabStateRef.current = tabState;
  const nextTabSeqRef = useRef(1);
  const nextCreateIdRef = useRef(1);

  const refreshVaultData = useCallback(async () => {
    const [, vaultSettings] = await Promise.all([
      core.vaultService.refreshTree(),
      core.vaultService.readVaultSettings().catch(() => null),
    ]);
    setDefaultNoteExtension(vaultSettings?.defaultNoteExtension ?? "md");
  }, [core.vaultService]);

  useEffect(() => {
    core.documentStore.connect();
    const isFileBacked = (viewType: string) =>
      core.viewRegistry.isFileBacked(viewType);

    const unsubs = [
      core.eventBus.on("vault:opened", ({ vault: nextVault }) => {
        setSidebarError(null);
        setPendingCreate(null);
        setSelectedFolderPath(null);
        setExpandedFolders({});
        setVault(nextVault);
        setTabState(createInitialTabState());
        void refreshVaultData().catch((err) => {
          setSidebarError(formatError(err));
        });
      }),
      core.eventBus.on("vault:closed", () => {
        setSidebarError(null);
        setPendingCreate(null);
        setSelectedFolderPath(null);
        setExpandedFolders({});
        setVault(null);
        setTree([]);
        setTabState(createInitialTabState());
      }),
      core.eventBus.on("tree:refreshed", ({ tree: nextTree }) => {
        setTree(nextTree);
      }),
      core.eventBus.on("file:moved", ({ fromPath, toPath }) => {
        setTabState((prev) =>
          remapMovedTabs(prev, fromPath, toPath, isFileBacked),
        );
        setSelectedFolderPath((prev) =>
          prev ? remapRenamedPath(prev, fromPath, toPath) : null,
        );
        setExpandedFolders((prev) =>
          remapExpandedFolders(prev, fromPath, toPath),
        );
      }),
      core.eventBus.on("file:deleted", ({ relativePath }) => {
        setTabState((prev) =>
          pruneDeletedTabs(prev, relativePath, isFileBacked),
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
    };
  }, [core, refreshVaultData]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const keybindings = await vaultFs.readKeybindings().catch(() => null);
        if (cancelled) {
          return;
        }
        if (keybindings) {
          core.commandRegistry.setUserKeybindings(keybindings);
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
    writeBoolStorage(STORAGE_SIDEBAR_OPEN, sidebarOpen);
  }, [sidebarOpen]);

  useEffect(() => {
    writeBoolStorage(STORAGE_RIGHT_PANEL_OPEN, rightPanelOpen);
  }, [rightPanelOpen]);

  useEffect(() => {
    const unsubs = [
      core.commandRegistry.register({
        id: "file.save",
        title: "Save Active Note",
        category: "File",
        defaultShortcut: "Mod+KeyS",
        execute: () => {
          const { tabs: currentTabs, activeTabId: currentActiveId } =
            tabStateRef.current;
          const active = currentTabs.find((tab) => tab.id === currentActiveId);
          if (active && core.viewRegistry.isFileBacked(active.view.viewType)) {
            void core.documentStore.saveNow(active.view.resourceId);
          }
        },
      }),
      core.commandRegistry.register({
        id: "view.toggleSidebar",
        title: "Toggle Sidebar",
        category: "View",
        defaultShortcut: "Mod+KeyB",
        execute: () => {
          setSidebarOpen((prev) => !prev);
        },
      }),
      core.commandRegistry.register({
        id: "view.toggleRightPanel",
        title: "Toggle Right Panel",
        category: "View",
        defaultShortcut: "Mod+Backslash",
        execute: () => {
          setRightPanelOpen((prev) => !prev);
        },
      }),
    ];

    const onKeyDown = (event: KeyboardEvent) => {
      core.commandRegistry.handleKeyDown(event);
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [core]);

  const handleOpenVault = useCallback(async () => {
    setSidebarError(null);
    try {
      await core.documentStore.flushAll();
      await core.vaultService.pickAndOpenVault();
    } catch (err) {
      setSidebarError(formatError(err));
    }
  }, [core.documentStore, core.vaultService]);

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
      if (!core.viewRegistry.allowsMultiple("markdown")) {
        const existing = tabStateRef.current.tabs.find(
          (tab) =>
            tab.view.viewType === "markdown" &&
            tab.view.resourceId === relativePath,
        );
        if (existing) {
          setTabState((prev) => selectTabInWorkspace(prev, existing.id));
          await core.documentStore.open(relativePath);
          return;
        }
      }

      const newTab: WorkspaceTab = {
        id: `md:${relativePath}:${nextTabSeqRef.current++}`,
        view: { viewType: "markdown", resourceId: relativePath },
      };

      setTabState((prev) => openTabInWorkspace(prev, newTab));
      await core.documentStore.open(relativePath);
    },
    [core.documentStore, core.viewRegistry],
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      const currentTabs = tabStateRef.current.tabs;
      const closing = currentTabs.find((tab) => tab.id === tabId);
      if (!closing) {
        return;
      }

      const remaining = currentTabs.filter((tab) => tab.id !== tabId);
      setTabState((prev) => closeTabInWorkspace(prev, tabId));

      if (core.viewRegistry.isFileBacked(closing.view.viewType)) {
        const stillReferenced = remaining.some(
          (tab) =>
            core.viewRegistry.isFileBacked(tab.view.viewType) &&
            tab.view.resourceId === closing.view.resourceId,
        );
        if (!stillReferenced) {
          void core.documentStore.flushAndClose(closing.view.resourceId);
        }
      }
    },
    [core.documentStore, core.viewRegistry],
  );

  const handleStartCreate = useCallback(
    (kind: "note" | "folder") => {
      if (!vault) return;
      setSidebarError(null);
      if (!sidebarOpen) {
        setSidebarOpen(true);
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
    [selectedFolderPath, sidebarOpen, vault],
  );

  const handleSubmitCreate = useCallback(
    async (rawName: string) => {
      if (!pendingCreate) return;
      const createRequest = pendingCreate;
      setPendingCreate(null);
      setSidebarError(null);

      try {
        if (createRequest.kind === "note") {
          const finalName = ensureNoteExtension(rawName, defaultNoteExtension);
          const targetRelPath = joinRelativePath(
            createRequest.parentPath,
            finalName,
          );
          await core.vaultService.createNote(targetRelPath);
          await refreshVaultData();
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
          await refreshVaultData();
        }
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [
      core.vaultService,
      defaultNoteExtension,
      handleOpenFile,
      pendingCreate,
      refreshVaultData,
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
        await refreshVaultData();
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.vaultService, refreshVaultData],
  );

  const handleDeleteEntry = useCallback(
    async (relativePath: string) => {
      setSidebarError(null);
      try {
        await core.vaultService.deleteEntry(relativePath);
        await refreshVaultData();
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [core.vaultService, refreshVaultData],
  );

  const handleToggleFolder = useCallback((folderPath: string) => {
    setExpandedFolders((prev) => ({
      ...prev,
      [folderPath]: !prev[folderPath],
    }));
  }, []);

  const handleSelectTab = useCallback((tabId: string) => {
    setTabState((prev) => selectTabInWorkspace(prev, tabId));
  }, []);

  const { tabs, activeTabId } = tabState;
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
  const activeFilePath =
    activeTab && core.viewRegistry.isFileBacked(activeTab.view.viewType)
      ? activeTab.view.resourceId
      : null;
  const activeDocument = activeFilePath ? documents.get(activeFilePath) : undefined;

  const resolveTabMeta = useCallback(
    (tab: WorkspaceTab): TabDisplayMeta => {
      const descriptor = core.viewRegistry.getView(tab.view.viewType);
      const title = descriptor
        ? descriptor.title(tab.view.resourceId)
        : tab.view.resourceId;
      const isFileBacked = core.viewRegistry.isFileBacked(tab.view.viewType);
      const doc = isFileBacked ? documents.get(tab.view.resourceId) : undefined;
      const isDirty =
        doc !== undefined &&
        (doc.saveStatus === "dirty" || doc.saveStatus === "saving");

      return {
        title,
        tooltip: isFileBacked ? tab.view.resourceId : title,
        isDirty,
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
    onSaveNow: (relativePath) => {
      void core.documentStore.saveNow(relativePath);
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
    onDismissError: () => setSidebarError(null),
    onOpenVault: () => {
      void handleOpenVault();
    },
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
    onCloseRightPanel: () => setRightPanelOpen(false),
  };

  const leftSidebarView = core.sidebarRegistry.getSidebarViewsForSlot("left")[0];
  const rightSidebarView = core.sidebarRegistry.getSidebarViewsForSlot("right")[0];

  const renderMainContent = () => {
    if (!activeTab) {
      return (
        <WelcomeView
          vault={vault}
          onOpenVault={mainViewHost.onOpenVault}
          onNewNote={mainViewHost.onNewNote}
        />
      );
    }

    const descriptor = core.viewRegistry.getView(activeTab.view.viewType);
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
      view: activeTab.view,
      tabId: activeTab.id,
    });
  };

  return (
    <div className="app-shell">
      <div className="app-workspace">
        {sidebarOpen &&
          leftSidebarView &&
          leftSidebarView.render({ host: sidebarHost, slot: "left" })}

        <main className="main-area">
          <TabBar
            tabs={tabs}
            activeTabId={activeTabId}
            resolveMeta={resolveTabMeta}
            onSelectTab={handleSelectTab}
            onCloseTab={handleCloseTab}
          />
          {renderMainContent()}
        </main>

        {rightPanelOpen &&
          rightSidebarView &&
          rightSidebarView.render({ host: sidebarHost, slot: "right" })}
      </div>

      <StatusBar
        vault={vault}
        activeRelativePath={activeFilePath}
        saveStatus={activeDocument?.saveStatus ?? null}
        sidebarOpen={sidebarOpen}
        rightPanelOpen={rightPanelOpen}
        onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
        onToggleRightPanel={() => setRightPanelOpen((prev) => !prev)}
      />
    </div>
  );
}
