import {
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  BookmarkModal,
  type BookmarkModalTarget,
} from "./components/BookmarkModal";
import { CreateVaultModal } from "./components/CreateVaultModal";
import type { RevealTarget } from "./components/FileTree";
import { CloseIcon } from "./components/Icons";
import { InksyncCornerButton } from "./components/InksyncCornerButton";
import { MergeNoteModal } from "./components/MergeNoteModal";
import {
  PermanentDeleteModal,
  type PermanentDeleteRequest,
} from "./components/PermanentDeleteModal";
import { ResizeHandle } from "./components/ResizeHandle";
import { SidebarDock, type PanelDragState } from "./components/SidebarDock";
import { SidebarFooter } from "./components/SidebarFooter";
import { SplitLayout } from "./components/SplitLayout";
import { TabContextMenu } from "./components/TabContextMenu";
import { TitleBar } from "./components/TitleBar";
import { VaultBarModal } from "./components/VaultBarModal";
import { WelcomeView } from "./components/WelcomeView";
import { WindowResizeFrame } from "./components/WindowResizeFrame";
import { createCoreRuntime } from "./core/appRuntime";
import { DEFAULT_VAULT_BOOKMARKS, findBookmarkByPath } from "./core/bookmarks";
import type { MainViewHost, SidebarViewHost } from "./core/builtinViews";
import { moveSidebarPanel } from "./core/dragGuard";
import { listAllNoteFiles } from "./core/explorerUtils";
import type { PaneTab } from "./core/layoutTree";
import { resolveFileViewType } from "./core/mediaFiles";
import type { SidebarViewDescriptor } from "./core/sidebarRegistry";
import {
  buildNewNotePathForWikilink,
  resolveWikilinkTarget,
} from "./editor/wikilinks";
import { useAppPreferences } from "./hooks/useAppPreferences";
import { useBookmarkActions } from "./hooks/useBookmarkActions";
import { useFileActions } from "./hooks/useFileActions";
import { useGlobalCommands } from "./hooks/useGlobalCommands";
import { useInksync } from "./hooks/useInksync";
import { useVaultLifecycle } from "./hooks/useVaultLifecycle";
import { useWorkspaceLayout } from "./hooks/useWorkspaceLayout";
import { I18nProvider } from "./i18n";
import { formatError } from "./lib/errors";
import { isTauriRuntime } from "./lib/platform";
import { useEscapeKey } from "./lib/useEscapeKey";
import { vaultFs } from "./lib/vaultFs";
import type {
  TreeNode,
  UpdateCheckResult,
  VaultBookmarks,
  VaultInfo,
} from "./types/vault";

const LazySettingsView = lazy(() =>
  import("./components/SettingsView").then((mod) => ({
    default: mod.SettingsView,
  })),
);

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
  const [selectedFolderPath, setSelectedFolderPath] = useState<string | null>(
    null,
  );
  const [expandedFolders, setExpandedFolders] = useState<
    Record<string, boolean>
  >({});
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [revealTarget, setRevealTarget] = useState<RevealTarget | null>(null);
  const [mergeSourcePath, setMergeSourcePath] = useState<string | null>(null);
  const [permanentDeleteRequest, setPermanentDeleteRequest] =
    useState<PermanentDeleteRequest | null>(null);
  const [bookmarkModalTarget, setBookmarkModalTarget] =
    useState<BookmarkModalTarget | null>(null);
  const [vaultBarOpen, setVaultBarOpen] = useState(false);
  const [sidebarError, setSidebarError] = useState<string | null>(null);
  const [bookmarks, setBookmarks] = useState<VaultBookmarks>(
    DEFAULT_VAULT_BOOKMARKS,
  );
  const [activeLeftPanelId, setActiveLeftPanelId] = useState<string>("explorer");
  const [activeRightPanelId, setActiveRightPanelId] =
    useState<string>("inspector");
  const [activePanelDrag, setActivePanelDrag] = useState<PanelDragState | null>(
    null,
  );
  const [vaultBarInitialInput, setVaultBarInitialInput] = useState("");
  const [vaultBarInitialTag, setVaultBarInitialTag] = useState<string | null>(
    null,
  );
  const [settingsRoutingSuspended, setSettingsRoutingSuspended] =
    useState(false);
  const [createVaultModalOpen, setCreateVaultModalOpen] = useState(false);
  const [updateCheckResult, setUpdateCheckResult] =
    useState<UpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateCheckError, setUpdateCheckError] = useState(false);
  const startupUpdateCheckedRef = useRef(false);

  const vaultRef = useRef<VaultInfo | null>(vault);
  vaultRef.current = vault;

  const treeRef = useRef<TreeNode[]>(tree);
  treeRef.current = tree;

  const bookmarksRef = useRef<VaultBookmarks>(bookmarks);
  bookmarksRef.current = bookmarks;

  const {
    appSettings,
    setAppSettings,
    appSettingsRef,
    vaultSettings,
    setVaultSettings,
    vaultSettingsRef,
    vaultTheme,
    setVaultTheme,
    vaultThemeRef,
    snippets,
    setSnippets,
    snippetsRef,
    snippetsEmergencyDisabled,
    setSnippetsEmergencyDisabled,
    userKeybindings,
    setUserKeybindings,
    userKeybindingsRef,
    updateAppSettings,
    handleToggleSidebar,
    handleToggleRightPanel,
    handleSwapSidebars,
    handleCommitLeftWidth,
    handleCommitRightWidth,
    handleResetPanelWidths,
    handleAdjustZoom,
    handleUpdateVaultTheme,
    handleUpdateVaultSettings,
    handleReloadSnippets,
    handleEmergencyDisableSnippets,
    handleReenableSnippets,
    handleUpdateKeybinding,
  } = useAppPreferences({ core, vaultRef, setSidebarError });

  const {
    layoutRoot,
    layoutRootRef,
    focusedPaneIdRef,
    layoutLoadedRef,
    nextTabSeqRef,
    tabContextMenu,
    setTabContextMenu,
    settingNavTarget,
    settingsOpen,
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
    handleToggleSettings,
    handleCloseSettings,
    navigateToSetting,
    handleOpenGlobalGraph,
    handleOpenLocalGraph,
    handleCloseExternallyDeleted,
    handleSelectTab,
    resolveTabMeta,
  } = useWorkspaceLayout({
    core,
    vaultRef,
    erroredDocumentPaths,
    setSelectedFolderPath,
  });

  const {
    spotlightIndex,
    windowMaximized,
    setWindowMaximized,
    indexVersion,
    wikilinkCandidates,
    refreshSpotlightIndex,
    refreshSpotlightFileTags,
    handleOpenVault,
    handleCreateVault,
    handleOpenRecentVault,
    handleRemoveRecentVault,
    handleCloseVault,
  } = useVaultLifecycle({
    core,
    vaultRef,
    setVault,
    treeRef,
    setTree,
    bookmarksRef,
    setBookmarks,
    appSettingsRef,
    setAppSettings,
    vaultSettingsRef,
    setVaultSettings,
    vaultThemeRef,
    setVaultTheme,
    snippetsRef,
    setSnippets,
    setSnippetsEmergencyDisabled,
    userKeybindingsRef,
    setUserKeybindings,
    handleReloadSnippets,
    layoutRootRef,
    layoutLoadedRef,
    nextTabSeqRef,
    commitLayout,
    setTabContextMenu,
    setSidebarError,
    setRenamingPath,
    setRevealTarget,
    setMergeSourcePath,
    setPermanentDeleteRequest,
    setBookmarkModalTarget,
    setSelectedFolderPath,
    setExpandedFolders,
    setVaultBarOpen,
    lastUndoNotification: undoSnapshot.lastNotification,
    onAppSettingsLoaded: (loaded) => {
      if (
        startupUpdateCheckedRef.current ||
        !loaded.checkUpdatesOnStartup ||
        !isTauriRuntime()
      ) {
        return;
      }
      startupUpdateCheckedRef.current = true;
      void vaultFs
        .checkForUpdates()
        .then((res) => {
          setUpdateCheckResult(res);
        })
        .catch(() => {});
    },
  });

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
    [appSettingsRef, updateAppSettings],
  );

  const handleToggleVaultBar = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setVaultBarInitialInput("");
      setVaultBarInitialTag(null);
      setVaultBarOpen(next);
    },
    [],
  );

  const handleOpenFullTextSearch = useCallback(() => {
    setVaultBarInitialTag(null);
    setVaultBarInitialInput("?");
    setVaultBarOpen(true);
  }, []);

  const handleOpenVaultBarQuery = useCallback((initialInput: string) => {
    setVaultBarInitialTag(null);
    setVaultBarInitialInput(initialInput);
    setVaultBarOpen(true);
  }, []);

  const handleOpenTagInVaultBar = useCallback((tag: string) => {
    setVaultBarInitialInput("/");
    setVaultBarInitialTag(tag);
    setVaultBarOpen(true);
  }, []);

  const handleOpenLocalGraphForActive = useCallback(() => {
    if (!activeNotePath) {
      handleOpenGlobalGraph();
      return;
    }
    handleOpenLocalGraph(activeNotePath);
  }, [activeNotePath, handleOpenGlobalGraph, handleOpenLocalGraph]);

  const handleOpenCreateVault = useCallback(() => {
    setCreateVaultModalOpen(true);
  }, []);

  const handleOpenVaultAction = useCallback(() => {
    void handleOpenVault();
  }, [handleOpenVault]);

  const handleOpenInksyncSettings = useCallback(() => {
    navigateToSetting("inksync.connection");
  }, [navigateToSetting]);

  const {
    inksyncStatus,
    inksyncSyncing,
    inksyncError,
    inksyncSummary,
    inksyncHasPendingChanges,
    inksyncCountdownMinutes,
    handleRefreshInksyncStatus,
    handleSetupInksync,
    handleSyncNow,
    handleUpdateInksyncPreferences,
    handleForgetInksyncPassphrase,
    handleDisconnectInksync,
    markInksyncDirty,
  } = useInksync({
    core,
    vault,
    vaultRef,
    refreshSpotlightIndex,
    setBookmarks,
    setVaultSettings,
    handleReloadSnippets,
    onOpenInksyncSettings: handleOpenInksyncSettings,
  });

  const handleTriggerInksyncAction = useCallback(() => {
    if (!vaultRef.current) {
      return;
    }
    if (!inksyncStatus?.config.enabled) {
      handleOpenInksyncSettings();
      return;
    }
    void handleSyncNow();
  }, [handleOpenInksyncSettings, handleSyncNow, inksyncStatus]);

  const { registeredCommands, shortcutConflicts } = useGlobalCommands({
    core,
    layoutRootRef,
    focusedPaneIdRef,
    userKeybindings,
    setVaultBarOpen: handleToggleVaultBar,
    handleAdjustZoom,
    handleClosePane,
    handleCloseTab,
    handleEmergencyDisableSnippets,
    handleFocusPane,
    handleNavigateHistory,
    handleOpenSettings,
    handleOpenVault: handleOpenVaultAction,
    handleOpenCreateVault,
    handleOpenGlobalGraph,
    handleOpenLocalGraphForActive,
    handleOpenFullTextSearch,
    handleSyncVaultNow: handleTriggerInksyncAction,
    handleSplitPane,
    handleSwapSidebars,
    handleToggleRightPanel,
    handleToggleSidebar,
  });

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

  const {
    handleOpenFile,
    handleCreateSmartNote,
    handleCreateNewFolder,
    handleChangeSortOrder,
    handleToggleCollapseExpand,
    handleCollapseAll,
    handleSplitFile,
    handleRenameEntry,
    handleDuplicateNote,
    handleConfirmMergeNote,
    handleRevealInFileManager,
    handleTrashEntry,
    handleConfirmPermanentDelete,
    handleToggleFolder,
    handleExpandFolder,
    handleMoveEntry,
    handleRevealFolder,
    handleRevealFilePath,
    handleRevealActiveFile,
  } = useFileActions({
    core,
    vaultRef,
    treeRef,
    vaultSettingsRef,
    appSettingsRef,
    bookmarksRef,
    setBookmarks,
    layoutRootRef,
    focusedPaneIdRef,
    nextTabSeqRef,
    activeFilePath,
    commitLayout,
    flushActiveDocumentInPane,
    closeUnreferencedDocuments,
    splitPaneWithTab,
    updateAppSettings,
    handleUpdateVaultSettings,
    refreshSpotlightIndex,
    refreshSpotlightFileTags,
    focusSidebarPanelById,
    setSidebarError,
    setSelectedFolderPath,
    setExpandedFolders,
    setRenamingPath,
    setRevealTarget,
    setMergeSourcePath,
    setPermanentDeleteRequest,
  });

  const {
    handleRequestAddBookmark,
    handleRequestEditBookmark,
    handleSaveBookmark,
    handleRemoveBookmark,
    handleCreateBookmarkGroup,
    handleRenameBookmarkGroup,
    handleDeleteBookmarkGroup,
    handleReorderBookmarkNode,
    handleMoveBookmarkNode,
  } = useBookmarkActions({
    core,
    vaultRef,
    bookmarksRef,
    setBookmarks,
    setBookmarkModalTarget,
  });

  const allNoteFiles = useMemo(() => listAllNoteFiles(tree), [tree]);

  const handleCreateAndOpenWikilink = useCallback(
    async (rawTarget: string, sourcePath = "") => {
      if (!vaultRef.current) {
        return;
      }
      const nextPath = buildNewNotePathForWikilink(
        rawTarget,
        sourcePath,
        vaultSettingsRef.current.defaultNoteExtension,
      );
      if (!nextPath) {
        return;
      }
      try {
        const created = await core.vaultService.createNote(nextPath);
        await core.vaultService.refreshTree();
        await handleOpenFile(created.relativePath);
        core.undoManager.notify(`Created "${created.name}"`);
      } catch (err) {
        if (formatError(err) === "Target already exists") {
          await handleOpenFile(nextPath);
          return;
        }
        setSidebarError(formatError(err));
      }
    },
    [core.undoManager, core.vaultService, handleOpenFile, vaultSettingsRef],
  );

  const handleOpenWikilink = useCallback(
    (rawTarget: string, heading: string | null, sourcePath: string) => {
      if (!rawTarget.trim()) {
        if (heading) {
          core.editorSessionStore.scheduleReveal(sourcePath, {
            headingText: heading,
          });
        }
        return;
      }
      const resolved = resolveWikilinkTarget(
        rawTarget,
        sourcePath,
        wikilinkCandidates,
      );
      if (resolved) {
        if (heading) {
          core.editorSessionStore.scheduleReveal(resolved, {
            headingText: heading,
          });
        }
        void handleOpenFile(resolved);
        return;
      }
      void handleCreateAndOpenWikilink(rawTarget, sourcePath);
    },
    [
      core.editorSessionStore,
      handleCreateAndOpenWikilink,
      handleOpenFile,
      wikilinkCandidates,
    ],
  );

  const mainViewHost: MainViewHost = {
    vault,
    recentVaults: appSettings.recentVaults,
    vaultFiles: spotlightIndex.files,
    editorSettings: appSettings.editor,
    documentStore: core.documentStore,
    editorSessionStore: core.editorSessionStore,
    mediaCache: core.mediaCache,
    commandRegistry: core.commandRegistry,
    undoManager: core.undoManager,
    wikilinkCandidates,
    indexVersion,
    onOpenVault: () => {
      void handleOpenVault();
    },
    onCreateVault: handleOpenCreateVault,
    onOpenRecentVault: (id) => {
      void handleOpenRecentVault(id);
    },
    onRemoveRecentVault: (id) => {
      void handleRemoveRecentVault(id);
    },
    onNewNote: () => {
      void handleCreateSmartNote(selectedFolderPath);
    },
    onOpenVaultBar: () => {
      setVaultBarInitialInput("");
      setVaultBarInitialTag(null);
      setVaultBarOpen(true);
    },
    onOpenGraph: handleOpenGlobalGraph,
    onOpenSettings: handleOpenSettings,
    onOpenNoteFromGraph: (relativePath, options) => {
      void handleOpenFile(relativePath, options);
    },
    onCreateUnresolvedNote: (rawTarget, sourcePath) => {
      void handleCreateAndOpenWikilink(rawTarget, sourcePath ?? "");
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
      } else if (target.kind === "tag") {
        handleOpenTagInVaultBar(target.tag);
      } else if (target.kind === "wikilink") {
        handleOpenWikilink(target.rawTarget, target.heading, target.sourcePath);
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
      onSetCommandRoutingSuspended: (suspended) => {
        setSettingsRoutingSuspended(suspended);
        core.commandRegistry.setSuspended(suspended);
      },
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
          markInksyncDirty();
        }
        return result;
      },
      onEmergencyDisableSnippets: handleEmergencyDisableSnippets,
      onReenableSnippets: handleReenableSnippets,
      onUpdateKeybinding: handleUpdateKeybinding,
      inksyncStatus,
      inksyncSyncing,
      inksyncError,
      inksyncSummary,
      onRefreshInksyncStatus: handleRefreshInksyncStatus,
      onSetupInksync: handleSetupInksync,
      onSyncNowInksync: handleSyncNow,
      onUpdateInksyncPreferences: handleUpdateInksyncPreferences,
      onForgetInksyncPassphrase: handleForgetInksyncPassphrase,
      onDisconnectInksync: handleDisconnectInksync,
      onOpenInksyncConflictFile: (relativePath) => {
        handleCloseSettings();
        void handleOpenFile(relativePath);
      },
      updateCheckResult,
      checkingUpdates,
      updateCheckError,
      onCheckForUpdates: async () => {
        setCheckingUpdates(true);
        setUpdateCheckError(false);
        try {
          const res = await vaultFs.checkForUpdates();
          setUpdateCheckResult(res);
        } catch {
          setUpdateCheckError(true);
        } finally {
          setCheckingUpdates(false);
        }
      },
      onOpenReleaseUrl: (url) => {
        void vaultFs.openExternalUrl(url).catch(() => {});
      },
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
      onCreateVault: handleOpenCreateVault,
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
      vault,
      activeFilePath: activeNotePath,
      indexVersion,
      documentStore: core.documentStore,
      editorSessionStore: core.editorSessionStore,
      onChangeContent: (relativePath, nextContent) => {
        core.documentStore.updateContent(relativePath, nextContent);
      },
      onOpenMention: (relativePath, reveal, options) => {
        core.editorSessionStore.scheduleReveal(relativePath, {
          lineNumber: reveal.lineNumber,
          column: reveal.column,
        });
        void handleOpenFile(relativePath, options);
      },
      onOpenWikilink: handleOpenWikilink,
      onOpenLocalGraph: handleOpenLocalGraph,
      onOpenVaultBarQuery: handleOpenVaultBarQuery,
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

  const closeSettingsModal = useCallback(() => {
    setSettingsRoutingSuspended(false);
    core.commandRegistry.setSuspended(false);
    handleCloseSettings();
  }, [core.commandRegistry, handleCloseSettings]);

  useEscapeKey(
    settingsOpen && !vaultBarOpen && !settingsRoutingSuspended,
    closeSettingsModal,
  );

  const primaryFooter = (
    <SidebarFooter
      vault={vault}
      recentVaults={appSettings.recentVaults}
      settingsOpen={settingsOpen}
      graphOpen={activeTab?.viewType === "graph"}
      onOpenVault={() => {
        void handleOpenVault();
      }}
      onCreateVault={handleOpenCreateVault}
      onOpenRecentVault={(id) => {
        void handleOpenRecentVault(id);
      }}
      onCloseVault={() => {
        void handleCloseVault();
      }}
      onOpenGraph={handleOpenGlobalGraph}
      onOpenSettings={handleToggleSettings}
    />
  );

  const renderPaneContent = (tab: PaneTab | null) => {
    const descriptor = tab ? core.viewRegistry.getView(tab.viewType) : undefined;
    if (!tab || !descriptor) {
      return (
        <WelcomeView
          vault={vault}
          recentVaults={appSettings.recentVaults}
          vaultFiles={spotlightIndex.files}
          onOpenVault={mainViewHost.onOpenVault}
          onCreateVault={mainViewHost.onCreateVault}
          onOpenRecentVault={mainViewHost.onOpenRecentVault}
          onRemoveRecentVault={mainViewHost.onRemoveRecentVault}
          onNewNote={mainViewHost.onNewNote}
          onOpenVaultBar={mainViewHost.onOpenVaultBar}
          onOpenGraph={mainViewHost.onOpenGraph}
          onOpenSettings={mainViewHost.onOpenSettings}
          onOpenNote={(relativePath) => mainViewHost.onOpenNoteFromGraph(relativePath)}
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
    <I18nProvider language={appSettings.language}>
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
        onOpenVaultBar={() => {
          setVaultBarInitialInput("");
          setVaultBarInitialTag(null);
          setVaultBarOpen(true);
        }}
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

          {vault && !settingsOpen && (
            <InksyncCornerButton
              status={inksyncStatus}
              syncing={inksyncSyncing}
              errorMessage={inksyncError}
              hasPendingChanges={inksyncHasPendingChanges}
              countdownMinutes={inksyncCountdownMinutes}
              onSyncNow={handleTriggerInksyncAction}
              onOpenSettings={handleOpenInksyncSettings}
            />
          )}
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

      <CreateVaultModal
        open={createVaultModalOpen}
        onCreateVault={handleCreateVault}
        onClose={() => setCreateVaultModalOpen(false)}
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

      {settingsOpen && (
        <div
          className="modal-backdrop settings-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Settings"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              closeSettingsModal();
            }
          }}
        >
          <div className="modal-card settings-modal-card">
            <button
              type="button"
              className="icon-btn settings-modal-close"
              aria-label="Close Settings"
              title="Close (Esc)"
              onClick={closeSettingsModal}
            >
              <CloseIcon />
            </button>
            <Suspense
              fallback={
                <div className="editor-loading">Loading Settings...</div>
              }
            >
              <LazySettingsView {...mainViewHost.settingsProps} />
            </Suspense>
          </div>
        </div>
      )}

      <VaultBarModal
        open={vaultBarOpen}
        initialInput={vaultBarInitialInput}
        initialTag={vaultBarInitialTag}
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
        onOpenSearchMatch={(relativePath, reveal, options) => {
          core.editorSessionStore.scheduleReveal(relativePath, {
            lineNumber: reveal.lineNumber,
            column: reveal.column,
            offset: reveal.offset,
          });
          void handleOpenFile(relativePath, options);
        }}
        onRevealFolder={handleRevealFolder}
        onExecuteCommand={(commandId) => {
          core.commandRegistry.execute(commandId);
        }}
        onNavigateToSetting={navigateToSetting}
        onClose={() => {
          setVaultBarOpen(false);
          setVaultBarInitialInput("");
          setVaultBarInitialTag(null);
        }}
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
    </I18nProvider>
  );
}
