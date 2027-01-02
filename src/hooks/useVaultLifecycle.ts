import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { BookmarkModalTarget } from "../components/BookmarkModal";
import type { RevealTarget } from "../components/FileTree";
import type { PermanentDeleteRequest } from "../components/PermanentDeleteModal";
import { isInktineTabDrag } from "../components/TabBar";
import type { TabContextMenuState } from "../components/TabContextMenu";
import {
  DEFAULT_VAULT_SETTINGS,
  areEditorSettingsEqual,
  areKeybindingsEqual,
  areRecentVaultsEqual,
  areStringArraysEqual,
  areVaultThemesEqual,
  type CoreRuntime,
} from "../core/appRuntime";
import {
  DEFAULT_VAULT_BOOKMARKS,
  pruneBookmarksForDelete,
  remapBookmarksForMove,
} from "../core/bookmarks";
import {
  applyEditorSettingsToDocument,
  sanitizeEditorSettings,
} from "../core/editorSettings";
import { treeContainsFolder } from "../core/explorerUtils";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_ZOOM,
  applyAllPanelWidthCssVars,
} from "../core/layoutSettings";
import {
  collectTreeFilePaths,
  createInitialLayout,
  findMaxTabSequence,
  restoreLayout,
  syncTreeWithFileEvents,
  type LayoutNode,
} from "../core/layoutTree";
import {
  DEFAULT_VAULT_THEME,
  applyVaultThemeToDocument,
  sanitizeVaultTheme,
} from "../core/themeEngine";
import type { UndoNotification } from "../core/unifiedUndoManager";
import {
  EMPTY_SPOTLIGHT_INDEX,
  applyIndexEntryCreated,
  applyIndexEntryDeleted,
  applyIndexEntryMoved,
  applyIndexFileTagsUpdate,
} from "../core/vaultBarIndex";
import {
  pruneExpandedFolders,
  remapExpandedFolders,
} from "../core/workspaceState";
import { formatError } from "../lib/errors";
import { isSameOrDescendantPath, remapRenamedPath } from "../lib/relativePath";
import { vaultFs } from "../lib/vaultFs";
import {
  isWindowMaximized,
  subscribeWindowCloseRequested,
  subscribeWindowMaximized,
} from "../lib/windowControls";
import type {
  AppSettings,
  CssSnippet,
  KeybindingsMap,
  TreeNode,
  VaultBookmarks,
  VaultInfo,
  VaultSettings,
  VaultSpotlightIndex,
  VaultTheme,
  WikilinkCandidate,
} from "../types/vault";

export interface UseVaultLifecycleParams {
  core: CoreRuntime;
  vaultRef: MutableRefObject<VaultInfo | null>;
  setVault: Dispatch<SetStateAction<VaultInfo | null>>;
  treeRef: MutableRefObject<TreeNode[]>;
  setTree: Dispatch<SetStateAction<TreeNode[]>>;
  bookmarksRef: MutableRefObject<VaultBookmarks>;
  setBookmarks: Dispatch<SetStateAction<VaultBookmarks>>;
  appSettingsRef: MutableRefObject<AppSettings>;
  setAppSettings: Dispatch<SetStateAction<AppSettings>>;
  vaultSettingsRef: MutableRefObject<VaultSettings>;
  setVaultSettings: Dispatch<SetStateAction<VaultSettings>>;
  vaultThemeRef: MutableRefObject<VaultTheme>;
  setVaultTheme: Dispatch<SetStateAction<VaultTheme>>;
  snippetsRef: MutableRefObject<CssSnippet[]>;
  setSnippets: Dispatch<SetStateAction<CssSnippet[]>>;
  setSnippetsEmergencyDisabled: Dispatch<SetStateAction<boolean>>;
  userKeybindingsRef: MutableRefObject<KeybindingsMap>;
  setUserKeybindings: Dispatch<SetStateAction<KeybindingsMap>>;
  handleReloadSnippets: () => Promise<void>;
  layoutRootRef: MutableRefObject<LayoutNode>;
  layoutLoadedRef: MutableRefObject<boolean>;
  nextTabSeqRef: MutableRefObject<number>;
  commitLayout: (
    nextRoot: LayoutNode,
    preferredFocusId?: string | null,
    options?: { persist?: boolean },
  ) => void;
  setTabContextMenu: Dispatch<SetStateAction<TabContextMenuState | null>>;
  setSidebarError: Dispatch<SetStateAction<string | null>>;
  setRenamingPath: Dispatch<SetStateAction<string | null>>;
  setRevealTarget: Dispatch<SetStateAction<RevealTarget | null>>;
  setMergeSourcePath: Dispatch<SetStateAction<string | null>>;
  setPermanentDeleteRequest: Dispatch<
    SetStateAction<PermanentDeleteRequest | null>
  >;
  setBookmarkModalTarget: Dispatch<SetStateAction<BookmarkModalTarget | null>>;
  setSelectedFolderPath: Dispatch<SetStateAction<string | null>>;
  setExpandedFolders: Dispatch<SetStateAction<Record<string, boolean>>>;
  setVaultBarOpen: Dispatch<SetStateAction<boolean>>;
  lastUndoNotification: UndoNotification | null;
  onAppSettingsLoaded?: (settings: AppSettings) => void;
}

export function useVaultLifecycle({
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
  lastUndoNotification,
  onAppSettingsLoaded,
}: UseVaultLifecycleParams) {
  const onAppSettingsLoadedRef = useRef(onAppSettingsLoaded);
  onAppSettingsLoadedRef.current = onAppSettingsLoaded;
  const [spotlightIndex, setSpotlightIndex] = useState<VaultSpotlightIndex>(
    EMPTY_SPOTLIGHT_INDEX,
  );
  const [windowMaximized, setWindowMaximized] = useState<boolean>(false);
  const [indexVersion, setIndexVersion] = useState(0);
  const [wikilinkCandidates, setWikilinkCandidates] = useState<
    WikilinkCandidate[]
  >([]);

  const vaultLoadSeqRef = useRef(0);

  const bumpIndexVersion = useCallback(() => {
    setIndexVersion((v) => v + 1);
  }, []);

  const runAutoCleanUnusedAttachments = useCallback(async () => {
    if (
      !vaultRef.current ||
      !appSettingsRef.current.autoTrashUnusedAttachments
    ) {
      return;
    }
    const graceMinutes = appSettingsRef.current.unusedAttachmentGraceMinutes;
    await Promise.race([
      vaultFs.trashUnusedAttachments(graceMinutes).catch(() => {}),
      new Promise<void>((resolve) => {
        setTimeout(resolve, 2500);
      }),
    ]);
  }, [appSettingsRef, vaultRef]);

  const handleBeforeClose = useCallback(async () => {
    await Promise.all([
      core.documentStore.flushAll(),
      core.settingsPersister.flush(),
      core.themePersister.flush(),
      core.layoutPersister.flush(),
      core.bookmarksPersister.flush(),
      vaultFs.saveWindowState().catch(() => {}),
    ]);
    await runAutoCleanUnusedAttachments();
  }, [
    core.bookmarksPersister,
    core.documentStore,
    core.layoutPersister,
    core.settingsPersister,
    core.themePersister,
    runAutoCleanUnusedAttachments,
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
      bumpIndexVersion();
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
      bookmarksRef,
      commitLayout,
      core.snippetManager,
      core.vaultService,
      core.viewRegistry,
      layoutLoadedRef,
      nextTabSeqRef,
      setBookmarks,
      setSnippets,
      setVaultSettings,
      setVaultTheme,
      snippetsRef,
      vaultThemeRef,
    ],
  );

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
      if (!isInktineTabDrag(event.dataTransfer)) {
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
        setWikilinkCandidates([]);
        bumpIndexVersion();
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
          areStringArraysEqual(
            cur.leftSidebarPanels,
            settings.leftSidebarPanels,
          ) &&
          areStringArraysEqual(
            cur.rightSidebarPanels,
            settings.rightSidebarPanels,
          ) &&
          areRecentVaultsEqual(cur.recentVaults, settings.recentVaults) &&
          areKeybindingsEqual(cur.keybindings, settings.keybindings) &&
          areEditorSettingsEqual(cur.editor, settings.editor) &&
          cur.language === settings.language &&
          cur.autoTrashUnusedAttachments ===
            settings.autoTrashUnusedAttachments &&
          cur.unusedAttachmentGraceMinutes ===
            settings.unusedAttachmentGraceMinutes &&
          cur.checkUpdatesOnStartup === settings.checkUpdatesOnStartup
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
        bumpIndexVersion();
      }),
      core.eventBus.on("theme:changed", ({ theme }) => {
        // Ignore stale completions while a newer slider/theme update is queued.
        if (core.themePersister.hasQueued()) {
          return;
        }
        const next = sanitizeVaultTheme(theme);
        const cur = vaultThemeRef.current;
        if (areVaultThemesEqual(cur, next)) {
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
        bumpIndexVersion();
      }),
      core.eventBus.on("file:created", ({ node }) => {
        setSpotlightIndex((prev) => applyIndexEntryCreated(prev, node));
        bumpIndexVersion();
      }),
      core.eventBus.on("file:moved", ({ fromPath, toPath }) => {
        core.undoManager.remapResourcePaths(fromPath, toPath);
        setSpotlightIndex((prev) =>
          applyIndexEntryMoved(prev, fromPath, toPath),
        );
        bumpIndexVersion();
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
        bumpIndexVersion();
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
    appSettingsRef,
    bookmarksRef,
    commitLayout,
    core,
    layoutLoadedRef,
    layoutRootRef,
    refreshSpotlightFileTags,
    refreshSpotlightIndex,
    refreshVaultData,
    setAppSettings,
    setBookmarkModalTarget,
    setBookmarks,
    setExpandedFolders,
    setMergeSourcePath,
    setPermanentDeleteRequest,
    setRenamingPath,
    setRevealTarget,
    setSelectedFolderPath,
    setSidebarError,
    setSnippets,
    setSnippetsEmergencyDisabled,
    setTabContextMenu,
    setTree,
    setUserKeybindings,
    setVault,
    setVaultBarOpen,
    setVaultSettings,
    setVaultTheme,
    snippetsRef,
    treeRef,
    userKeybindingsRef,
    vaultRef,
    vaultSettingsRef,
    vaultThemeRef,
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
          core.commandRegistry.setUserKeybindings(
            normalizedSettings.keybindings,
          );
          userKeybindingsRef.current = normalizedSettings.keybindings;
          setUserKeybindings(normalizedSettings.keybindings);
          applyAllPanelWidthCssVars(normalizedSettings);
          if (normalizedSettings.zoomLevel !== DEFAULT_ZOOM) {
            void vaultFs
              .setWindowZoom(normalizedSettings.zoomLevel)
              .catch(() => {});
          }
          onAppSettingsLoadedRef.current?.(normalizedSettings);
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
  }, [
    appSettingsRef,
    core,
    setAppSettings,
    setSidebarError,
    setUserKeybindings,
    userKeybindingsRef,
  ]);

  useEffect(() => {
    if (!lastUndoNotification) {
      return;
    }
    const timer = setTimeout(() => {
      core.undoManager.clearNotification();
    }, 2000);
    return () => clearTimeout(timer);
  }, [core.undoManager, lastUndoNotification]);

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
        if (
          batch.treeChanged ||
          batch.modifiedFiles.length > 0 ||
          batch.deletedFiles.length > 0
        ) {
          bumpIndexVersion();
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
  }, [
    bookmarksRef,
    core,
    handleReloadSnippets,
    refreshSpotlightFileTags,
    refreshSpotlightIndex,
    setBookmarks,
    vaultRef,
  ]);

  useEffect(() => {
    if (!vaultRef.current) {
      setWikilinkCandidates([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void vaultFs
        .getWikilinkCandidates()
        .then((candidates) => {
          if (!cancelled) {
            setWikilinkCandidates(candidates);
          }
        })
        .catch(() => {});
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [indexVersion, vaultRef]);

  const flushBeforeVaultChange = useCallback(async () => {
    await Promise.all([
      core.documentStore.flushAll(),
      core.themePersister.flush(),
      core.layoutPersister.flush(),
      core.bookmarksPersister.flush(),
    ]);
    await runAutoCleanUnusedAttachments();
  }, [
    core.bookmarksPersister,
    core.documentStore,
    core.layoutPersister,
    core.themePersister,
    runAutoCleanUnusedAttachments,
  ]);

  const handleOpenVault = useCallback(async () => {
    setSidebarError(null);
    try {
      await flushBeforeVaultChange();
      await core.vaultService.pickAndOpenVault();
    } catch (err) {
      setSidebarError(formatError(err));
    }
  }, [core.vaultService, flushBeforeVaultChange, setSidebarError]);

  const handleCreateVault = useCallback(
    async (vaultName: string): Promise<boolean> => {
      setSidebarError(null);
      await flushBeforeVaultChange();
      const created = await core.vaultService.createAndOpenVault(vaultName);
      return created !== null;
    },
    [core.vaultService, flushBeforeVaultChange, setSidebarError],
  );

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
    [
      appSettingsRef,
      core.vaultService,
      flushBeforeVaultChange,
      setAppSettings,
      setSidebarError,
    ],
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
    [core.vaultService, setSidebarError],
  );

  const handleCloseVault = useCallback(async () => {
    setSidebarError(null);
    try {
      await flushBeforeVaultChange();
      await core.vaultService.closeVault();
    } catch (err) {
      setSidebarError(formatError(err));
    }
  }, [core.vaultService, flushBeforeVaultChange, setSidebarError]);

  return {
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
  };
}
