import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { OpenFileOptions, RevealTarget } from "../components/FileTree";
import type { PermanentDeleteRequest } from "../components/PermanentDeleteModal";
import { MAX_MERGE_UNDO_BYTES, type CoreRuntime } from "../core/appRuntime";
import {
  computeNewFolderName,
  computeSmartDatedNoteName,
  computeToggleCollapseExpand,
  getAncestorFolderPaths,
  getSiblingNamesInTree,
} from "../core/explorerUtils";
import {
  findLeaf,
  openTabInPane,
  resolveFocusedPaneId,
  selectTabInPane,
  type LayoutNode,
  type PaneTab,
  type SplitDirection,
} from "../core/layoutTree";
import { resolveFileViewType } from "../core/mediaFiles";
import { formatError } from "../lib/errors";
import { isMacOS } from "../lib/platform";
import {
  baseNameFromRelativePath,
  joinRelativePath,
  parentRelativePath,
  replaceBaseName,
} from "../lib/relativePath";
import { vaultFs } from "../lib/vaultFs";
import type {
  AppSettings,
  NodeKind,
  RewrittenWikilinkFile,
  SortOrder,
  TreeNode,
  VaultBookmarks,
  VaultInfo,
  VaultSettings,
} from "../types/vault";

export interface UseFileActionsParams {
  core: CoreRuntime;
  vaultRef: MutableRefObject<VaultInfo | null>;
  treeRef: MutableRefObject<TreeNode[]>;
  vaultSettingsRef: MutableRefObject<VaultSettings>;
  appSettingsRef: MutableRefObject<AppSettings>;
  bookmarksRef: MutableRefObject<VaultBookmarks>;
  setBookmarks: Dispatch<SetStateAction<VaultBookmarks>>;
  layoutRootRef: MutableRefObject<LayoutNode>;
  focusedPaneIdRef: MutableRefObject<string>;
  nextTabSeqRef: MutableRefObject<number>;
  activeFilePath: string | null;
  commitLayout: (
    nextRoot: LayoutNode,
    preferredFocusId?: string | null,
    options?: { persist?: boolean },
  ) => void;
  flushActiveDocumentInPane: (paneId?: string) => void;
  closeUnreferencedDocuments: (prevRoot: LayoutNode, nextRoot: LayoutNode) => void;
  splitPaneWithTab: (
    paneId: string,
    sourceTab: PaneTab | null,
    direction: SplitDirection,
  ) => void;
  updateAppSettings: (
    updater: (prev: AppSettings) => AppSettings,
    meta?: { label?: string; coalesceKey?: string; recordUndo?: boolean },
  ) => void;
  handleUpdateVaultSettings: (
    next: VaultSettings,
    meta?: { label?: string; recordUndo?: boolean },
  ) => Promise<void>;
  refreshSpotlightIndex: () => void;
  refreshSpotlightFileTags: (relativePath: string) => void;
  focusSidebarPanelById: (panelId: string) => void;
  setSidebarError: Dispatch<SetStateAction<string | null>>;
  setSelectedFolderPath: Dispatch<SetStateAction<string | null>>;
  setExpandedFolders: Dispatch<SetStateAction<Record<string, boolean>>>;
  setRenamingPath: Dispatch<SetStateAction<string | null>>;
  setRevealTarget: Dispatch<SetStateAction<RevealTarget | null>>;
  setMergeSourcePath: Dispatch<SetStateAction<string | null>>;
  setPermanentDeleteRequest: Dispatch<
    SetStateAction<PermanentDeleteRequest | null>
  >;
}

export function useFileActions({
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
}: UseFileActionsParams) {
  const revealSeqRef = useRef(1);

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
      focusedPaneIdRef,
      layoutRootRef,
      nextTabSeqRef,
      setSelectedFolderPath,
      setSidebarError,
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
        const siblings = [
          ...getSiblingNamesInTree(treeRef.current, parentPath),
        ];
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
    [
      appSettingsRef,
      core.vaultService,
      handleOpenFile,
      setExpandedFolders,
      setRenamingPath,
      setSelectedFolderPath,
      setSidebarError,
      treeRef,
      updateAppSettings,
      vaultRef,
      vaultSettingsRef,
    ],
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
    [handleUpdateVaultSettings, vaultSettingsRef],
  );

  const handleToggleCollapseExpand = useCallback(() => {
    setExpandedFolders((prev) =>
      computeToggleCollapseExpand(treeRef.current, prev),
    );
  }, [setExpandedFolders, treeRef]);

  const handleCollapseAll = useCallback(() => {
    setExpandedFolders({});
  }, [setExpandedFolders]);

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
    [focusedPaneIdRef, nextTabSeqRef, splitPaneWithTab],
  );

  const applyRewriteUndo = useCallback(
    async (files: readonly RewrittenWikilinkFile[]) => {
      for (const file of files) {
        if (file.previousContent !== undefined) {
          await core.documentStore.flush(file.relativePath);
          await core.vaultService.saveNote(
            file.relativePath,
            file.previousContent,
            null,
          );
          if (core.documentStore.get(file.relativePath)) {
            await core.documentStore.reload(file.relativePath);
          }
        }
      }
    },
    [core.documentStore, core.vaultService],
  );

  const reloadRewrittenDocs = useCallback(
    async (files: readonly RewrittenWikilinkFile[]) => {
      for (const file of files) {
        if (core.documentStore.get(file.relativePath)) {
          await core.documentStore.reload(file.relativePath);
        }
      }
    },
    [core.documentStore],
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
        let rewrite = await vaultFs
          .rewriteWikilinksForMove(relativePath, renamedTo)
          .catch(() => ({ updatedFiles: [], totalReplacements: 0 }));
        await reloadRewrittenDocs(rewrite.updatedFiles);
        await core.vaultService.refreshTree();
        if (rewrite.totalReplacements > 0) {
          core.undoManager.notify(
            `Updated ${rewrite.totalReplacements} link${rewrite.totalReplacements === 1 ? "" : "s"} in ${rewrite.updatedFiles.length} note${rewrite.updatedFiles.length === 1 ? "" : "s"}`,
          );
        }
        const fromLabel = baseNameFromRelativePath(relativePath);
        const toLabel = baseNameFromRelativePath(renamedTo);
        core.undoManager.pushStep({
          label: `Rename "${fromLabel}" to "${toLabel}"`,
          scope: "vault",
          undo: async () => {
            await core.documentStore.flushAll();
            await applyRewriteUndo(rewrite.updatedFiles);
            await core.vaultService.renameEntry(renamedTo, relativePath);
            await vaultFs
              .rewriteWikilinksForMove(renamedTo, relativePath)
              .catch(() => {});
            await core.vaultService.refreshTree();
          },
          redo: async () => {
            await core.documentStore.flushAll();
            await core.vaultService.renameEntry(relativePath, renamedTo);
            rewrite = await vaultFs
              .rewriteWikilinksForMove(relativePath, renamedTo)
              .catch(() => ({ updatedFiles: [], totalReplacements: 0 }));
            await reloadRewrittenDocs(rewrite.updatedFiles);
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
    [
      applyRewriteUndo,
      core.documentStore,
      core.undoManager,
      core.vaultService,
      reloadRewrittenDocs,
      setSidebarError,
    ],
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
        core.undoManager.notify(
          `Duplicated "${baseNameFromRelativePath(relativePath)}"`,
        );
        let trashedInfo: { relativePath: string; deletedAtSec: number } | null =
          null;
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
              duplicatedPath =
                await core.vaultService.duplicateNote(relativePath);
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
      setSidebarError,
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
          new TextEncoder().encode(preMergeTarget.content).length <=
          MAX_MERGE_UNDO_BYTES;
        let trashedSource = await core.vaultService.mergeNotes(
          sourcePath,
          targetPath,
        );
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
              await core.vaultService.saveNote(
                targetPath,
                originalTargetContent,
                null,
              );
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
              trashedSource = await core.vaultService.mergeNotes(
                sourcePath,
                targetPath,
              );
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
      bookmarksRef,
      core.bookmarksPersister,
      core.documentStore,
      core.undoManager,
      core.vaultService,
      handleOpenFile,
      refreshSpotlightIndex,
      setBookmarks,
      setMergeSourcePath,
      setSidebarError,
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
    [core.vaultService, setSidebarError],
  );

  const handleTrashEntry = useCallback(
    async (relativePath: string) => {
      setSidebarError(null);
      const prevBookmarks = bookmarksRef.current;
      try {
        await core.documentStore.flushAll();
        let trashed = await core.vaultService.trashEntry(relativePath);
        await core.vaultService.refreshTree();
        core.undoManager.notify(
          `Moved "${baseNameFromRelativePath(relativePath)}" to Trash`,
        );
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
              trashed = await core.vaultService.trashEntry(
                trashed.relativePath,
              );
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
      bookmarksRef,
      core.bookmarksPersister,
      core.documentStore,
      core.undoManager,
      core.vaultService,
      refreshSpotlightIndex,
      setBookmarks,
      setPermanentDeleteRequest,
      setSidebarError,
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
    [core.vaultService, setPermanentDeleteRequest, setSidebarError],
  );

  const handleToggleFolder = useCallback(
    (folderPath: string) => {
      setExpandedFolders((prev) => ({
        ...prev,
        [folderPath]: !prev[folderPath],
      }));
    },
    [setExpandedFolders],
  );

  const handleExpandFolder = useCallback(
    (folderPath: string) => {
      setExpandedFolders((prev) =>
        prev[folderPath] ? prev : { ...prev, [folderPath]: true },
      );
    },
    [setExpandedFolders],
  );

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
        let rewrite = await vaultFs
          .rewriteWikilinksForMove(sourcePath, movedPath)
          .catch(() => ({ updatedFiles: [], totalReplacements: 0 }));
        await reloadRewrittenDocs(rewrite.updatedFiles);
        if (targetDirPath) {
          setExpandedFolders((prev) =>
            prev[targetDirPath] ? prev : { ...prev, [targetDirPath]: true },
          );
        }
        await core.vaultService.refreshTree();
        if (rewrite.totalReplacements > 0) {
          core.undoManager.notify(
            `Updated ${rewrite.totalReplacements} link${rewrite.totalReplacements === 1 ? "" : "s"} in ${rewrite.updatedFiles.length} note${rewrite.updatedFiles.length === 1 ? "" : "s"}`,
          );
        }
        core.undoManager.pushStep({
          label: `Move "${baseNameFromRelativePath(sourcePath)}"`,
          scope: "vault",
          undo: async () => {
            await core.documentStore.flushAll();
            await applyRewriteUndo(rewrite.updatedFiles);
            await core.vaultService.moveEntry(movedPath, originalParentDir);
            await vaultFs
              .rewriteWikilinksForMove(movedPath, sourcePath)
              .catch(() => {});
            await core.vaultService.refreshTree();
          },
          redo: async () => {
            await core.documentStore.flushAll();
            await core.vaultService.moveEntry(sourcePath, targetDirPath);
            rewrite = await vaultFs
              .rewriteWikilinksForMove(sourcePath, movedPath)
              .catch(() => ({ updatedFiles: [], totalReplacements: 0 }));
            await reloadRewrittenDocs(rewrite.updatedFiles);
            await core.vaultService.refreshTree();
          },
        });
      } catch (err) {
        setSidebarError(formatError(err));
      }
    },
    [
      applyRewriteUndo,
      core.documentStore,
      core.undoManager,
      core.vaultService,
      reloadRewrittenDocs,
      setExpandedFolders,
      setSidebarError,
    ],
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
    [
      focusSidebarPanelById,
      setExpandedFolders,
      setRevealTarget,
      setSelectedFolderPath,
    ],
  );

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
    [
      focusSidebarPanelById,
      setExpandedFolders,
      setRevealTarget,
      setSelectedFolderPath,
    ],
  );

  const handleRevealActiveFile = useCallback(() => {
    if (!activeFilePath) {
      return;
    }
    handleRevealFilePath(activeFilePath);
  }, [activeFilePath, handleRevealFilePath]);

  return {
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
  };
}
