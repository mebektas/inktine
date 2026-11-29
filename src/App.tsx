import { useCallback, useEffect, useRef, useState } from "react";
import { EditorPane } from "./components/EditorPane";
import type { PendingCreate } from "./components/FileTree";
import { RightPanel } from "./components/RightPanel";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { TabBar } from "./components/TabBar";
import { WelcomeView } from "./components/WelcomeView";
import { isModPressed } from "./lib/platform";
import {
  baseNameFromRelativePath,
  ensureNoteExtension,
  isSameOrDescendantPath,
  joinRelativePath,
  remapRenamedPath,
  replaceBaseName,
  vaultFs,
} from "./lib/vaultFs";
import type {
  AppTab,
  MarkdownTab,
  TreeNode,
  VaultInfo,
  WelcomeTab,
} from "./types/vault";

const STORAGE_SIDEBAR_OPEN = "vaultn.ui.sidebarOpen";
const STORAGE_RIGHT_PANEL_OPEN = "vaultn.ui.rightPanelOpen";
const AUTOSAVE_DELAY_MS = 800;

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

function createWelcomeTab(): WelcomeTab {
  return {
    id: "welcome",
    kind: "welcome",
    title: "Welcome",
  };
}

function formatError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return "Unexpected operation error";
}

export default function App() {
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [tabs, setTabs] = useState<AppTab[]>(() => [createWelcomeTab()]);
  const [activeTabId, setActiveTabId] = useState<string | null>("welcome");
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

  const tabsRef = useRef<AppTab[]>(tabs);
  tabsRef.current = tabs;

  const saveTimersRef = useRef<Map<string, number>>(new Map());

  const clearAllSaveTimers = useCallback(() => {
    for (const timerId of saveTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    saveTimersRef.current.clear();
  }, []);

  const clearTabSaveTimer = useCallback((tabId: string) => {
    const timerId = saveTimersRef.current.get(tabId);
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
      saveTimersRef.current.delete(tabId);
    }
  }, []);

  const refreshVaultData = useCallback(async () => {
    const [nextTree, vaultSettings] = await Promise.all([
      vaultFs.listVaultTree(),
      vaultFs.readVaultSettings().catch(() => null),
    ]);
    setTree(nextTree);
    if (vaultSettings?.defaultNoteExtension) {
      setDefaultNoteExtension(vaultSettings.defaultNoteExtension);
    } else {
      setDefaultNoteExtension("md");
    }
  }, []);

  const loadOpenedVault = useCallback(
    async (nextVault: VaultInfo | null) => {
      clearAllSaveTimers();
      setSidebarError(null);
      setPendingCreate(null);
      setSelectedFolderPath(null);
      setExpandedFolders({});
      setVault(nextVault);

      if (!nextVault) {
        setTree([]);
        setTabs([createWelcomeTab()]);
        setActiveTabId("welcome");
        return;
      }

      try {
        await refreshVaultData();
        setTabs([createWelcomeTab()]);
        setActiveTabId("welcome");
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [clearAllSaveTimers, refreshVaultData],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const initialVault = await vaultFs.getAppState();
        if (!cancelled && initialVault) {
          await loadOpenedVault(initialVault);
        }
      } catch (err) {
        if (!cancelled) {
          setSidebarError(formatError(err));
        }
      }
    })();

    return () => {
      cancelled = true;
      clearAllSaveTimers();
    };
  }, [clearAllSaveTimers, loadOpenedVault]);

  useEffect(() => {
    writeBoolStorage(STORAGE_SIDEBAR_OPEN, sidebarOpen);
  }, [sidebarOpen]);

  useEffect(() => {
    writeBoolStorage(STORAGE_RIGHT_PANEL_OPEN, rightPanelOpen);
  }, [rightPanelOpen]);

  const handleOpenVault = useCallback(async () => {
    setSidebarError(null);
    try {
      const picked = await vaultFs.pickAndOpenVault();
      if (picked) {
        await loadOpenedVault(picked);
      }
    } catch (err) {
      setSidebarError(formatError(err));
    }
  }, [loadOpenedVault]);

  const handleRefreshTree = useCallback(async () => {
    if (!vault) return;
    setSidebarError(null);
    try {
      await refreshVaultData();
    } catch (err) {
      setSidebarError(formatError(err));
    }
  }, [refreshVaultData, vault]);

  const saveTabNow = useCallback(
    async (tabId: string) => {
      clearTabSaveTimer(tabId);
      const target = tabsRef.current.find(
        (t): t is MarkdownTab => t.id === tabId && t.kind === "markdown",
      );
      if (!target || target.isLoading) {
        return;
      }

      const contentSnapshot = target.content;
      const pathSnapshot = target.relativePath;

      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === tabId && tab.kind === "markdown"
            ? { ...tab, saveStatus: "saving", errorMessage: null }
            : tab,
        ),
      );

      try {
        await vaultFs.writeNote(pathSnapshot, contentSnapshot);
        setTabs((prev) =>
          prev.map((tab) => {
            if (tab.id !== tabId || tab.kind !== "markdown") {
              return tab;
            }
            const unchangedSinceWrite = tab.content === contentSnapshot;
            return {
              ...tab,
              savedContent: contentSnapshot,
              saveStatus: unchangedSinceWrite ? "saved" : "dirty",
              errorMessage: null,
            };
          }),
        );
      } catch (err) {
        const msg = formatError(err);
        setTabs((prev) =>
          prev.map((tab) =>
            tab.id === tabId && tab.kind === "markdown"
              ? { ...tab, saveStatus: "error", errorMessage: msg }
              : tab,
          ),
        );
      }
    },
    [clearTabSaveTimer],
  );

  const handleOpenFile = useCallback(async (relativePath: string) => {
    setSidebarError(null);
    const existing = tabsRef.current.find(
      (t): t is MarkdownTab =>
        t.kind === "markdown" && t.relativePath === relativePath,
    );
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }

    const newId = `md:${relativePath}:${Date.now()}`;
    const placeholder: MarkdownTab = {
      id: newId,
      kind: "markdown",
      title: baseNameFromRelativePath(relativePath),
      relativePath,
      content: "",
      savedContent: "",
      isLoading: true,
      saveStatus: "saved",
      errorMessage: null,
    };

    setTabs((prev) => [...prev.filter((t) => t.kind !== "welcome"), placeholder]);
    setActiveTabId(newId);

    try {
      const content = await vaultFs.readNote(relativePath);
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === newId && tab.kind === "markdown"
            ? {
                ...tab,
                content,
                savedContent: content,
                isLoading: false,
                saveStatus: "saved",
              }
            : tab,
        ),
      );
    } catch (err) {
      const msg = formatError(err);
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === newId && tab.kind === "markdown"
            ? {
                ...tab,
                isLoading: false,
                saveStatus: "error",
                errorMessage: msg,
              }
            : tab,
        ),
      );
    }
  }, []);

  const handleChangeTabContent = useCallback(
    (tabId: string, nextContent: string) => {
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== tabId || tab.kind !== "markdown") {
            return tab;
          }
          const isDirty = nextContent !== tab.savedContent;
          return {
            ...tab,
            content: nextContent,
            saveStatus: isDirty ? "dirty" : "saved",
            errorMessage: null,
          };
        }),
      );

      clearTabSaveTimer(tabId);
      const timerId = window.setTimeout(() => {
        void saveTabNow(tabId);
      }, AUTOSAVE_DELAY_MS);
      saveTimersRef.current.set(tabId, timerId);
    },
    [clearTabSaveTimer, saveTabNow],
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      clearTabSaveTimer(tabId);
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        const remaining = prev.filter((t) => t.id !== tabId);

        setActiveTabId((currentActive) => {
          if (currentActive !== tabId) {
            return currentActive;
          }
          if (remaining.length === 0) {
            return null;
          }
          const nextIndex = Math.min(idx, remaining.length - 1);
          return remaining[nextIndex].id;
        });

        return remaining;
      });
    },
    [clearTabSaveTimer],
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
          await vaultFs.createNote(targetRelPath);
          await refreshVaultData();
          await handleOpenFile(targetRelPath);
        } else {
          const targetRelPath = joinRelativePath(
            createRequest.parentPath,
            rawName,
          );
          await vaultFs.createFolder(targetRelPath);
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
    [defaultNoteExtension, handleOpenFile, pendingCreate, refreshVaultData],
  );

  const handleRenameEntry = useCallback(
    async (relativePath: string, newName: string) => {
      setSidebarError(null);
      const nextRelativePath = replaceBaseName(relativePath, newName);
      if (nextRelativePath === relativePath) {
        return;
      }

      try {
        const canonicalRelPath = await vaultFs.renameEntry(
          relativePath,
          nextRelativePath,
        );
        setTabs((prev) =>
          prev.map((tab) => {
            if (tab.kind !== "markdown") {
              return tab;
            }
            const remapped = remapRenamedPath(
              tab.relativePath,
              relativePath,
              canonicalRelPath,
            );
            if (remapped === tab.relativePath) {
              return tab;
            }
            return {
              ...tab,
              relativePath: remapped,
              title: baseNameFromRelativePath(remapped),
            };
          }),
        );
        if (selectedFolderPath) {
          setSelectedFolderPath(
            remapRenamedPath(selectedFolderPath, relativePath, canonicalRelPath),
          );
        }
        await refreshVaultData();
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [refreshVaultData, selectedFolderPath],
  );

  const handleDeleteEntry = useCallback(
    async (relativePath: string) => {
      setSidebarError(null);
      try {
        await vaultFs.deleteEntry(relativePath);

        const removedTabIds = tabsRef.current
          .filter(
            (tab): tab is MarkdownTab =>
              tab.kind === "markdown" &&
              isSameOrDescendantPath(tab.relativePath, relativePath),
          )
          .map((tab) => tab.id);

        for (const id of removedTabIds) {
          clearTabSaveTimer(id);
        }

        if (removedTabIds.length > 0) {
          setTabs((prev) => {
            const remaining = prev.filter((tab) => !removedTabIds.includes(tab.id));
            setActiveTabId((current) => {
              if (current && !removedTabIds.includes(current)) {
                return current;
              }
              return remaining.length > 0 ? remaining[0].id : null;
            });
            return remaining;
          });
        }

        if (
          selectedFolderPath &&
          isSameOrDescendantPath(selectedFolderPath, relativePath)
        ) {
          setSelectedFolderPath(null);
        }

        await refreshVaultData();
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [clearTabSaveTimer, refreshVaultData, selectedFolderPath],
  );

  const handleToggleFolder = useCallback((folderPath: string) => {
    setExpandedFolders((prev) => ({
      ...prev,
      [folderPath]: !prev[folderPath],
    }));
  }, []);

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
  const activeMarkdownTab =
    activeTab && activeTab.kind === "markdown" ? activeTab : null;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isModPressed(event)) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        if (activeMarkdownTab) {
          void saveTabNow(activeMarkdownTab.id);
        }
      } else if (key === "b") {
        event.preventDefault();
        setSidebarOpen((prev) => !prev);
      } else if (event.key === "\\") {
        event.preventDefault();
        setRightPanelOpen((prev) => !prev);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeMarkdownTab, saveTabNow]);

  const renderMainContent = () => {
    if (!activeTab) {
      return (
        <WelcomeView
          vault={vault}
          onOpenVault={() => {
            void handleOpenVault();
          }}
          onNewNote={() => handleStartCreate("note")}
        />
      );
    }

    switch (activeTab.kind) {
      case "welcome":
        return (
          <WelcomeView
            vault={vault}
            onOpenVault={() => {
              void handleOpenVault();
            }}
            onNewNote={() => handleStartCreate("note")}
          />
        );
      case "markdown":
        return (
          <EditorPane
            tab={activeTab}
            onChangeContent={handleChangeTabContent}
            onSaveNow={(tabId) => {
              void saveTabNow(tabId);
            }}
          />
        );
    }
  };

  return (
    <div className="app-shell">
      <div className="app-workspace">
        {sidebarOpen && (
          <Sidebar
            vault={vault}
            tree={tree}
            activeFilePath={activeMarkdownTab?.relativePath ?? null}
            selectedFolderPath={selectedFolderPath}
            expandedFolders={expandedFolders}
            pendingCreate={pendingCreate}
            errorMessage={sidebarError}
            onDismissError={() => setSidebarError(null)}
            onOpenVault={() => {
              void handleOpenVault();
            }}
            onRefreshTree={() => {
              void handleRefreshTree();
            }}
            onStartCreate={handleStartCreate}
            onSubmitCreate={(name) => {
              void handleSubmitCreate(name);
            }}
            onCancelCreate={() => setPendingCreate(null)}
            onToggleFolder={handleToggleFolder}
            onSelectFolder={setSelectedFolderPath}
            onOpenFile={(path) => {
              void handleOpenFile(path);
            }}
            onRenameEntry={handleRenameEntry}
            onDeleteEntry={handleDeleteEntry}
          />
        )}

        <main className="main-area">
          <TabBar
            tabs={tabs}
            activeTabId={activeTabId}
            onSelectTab={setActiveTabId}
            onCloseTab={handleCloseTab}
          />
          {renderMainContent()}
        </main>

        {rightPanelOpen && (
          <RightPanel onClose={() => setRightPanelOpen(false)} />
        )}
      </div>

      <StatusBar
        vault={vault}
        activeRelativePath={activeMarkdownTab?.relativePath ?? null}
        saveStatus={activeMarkdownTab?.saveStatus ?? null}
        sidebarOpen={sidebarOpen}
        rightPanelOpen={rightPanelOpen}
        onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
        onToggleRightPanel={() => setRightPanelOpen((prev) => !prev)}
      />
    </div>
  );
}
