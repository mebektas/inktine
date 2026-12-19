import {
  useCallback,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { BookmarkModalTarget } from "../components/BookmarkModal";
import type { CoreRuntime } from "../core/appRuntime";
import {
  addOrUpdateBookmark,
  createBookmarkGroup,
  deleteBookmarkGroup,
  findBookmarkByPath,
  moveBookmarkNodeToGroup,
  removeBookmark,
  renameBookmarkGroup,
  reorderBookmarkNode,
} from "../core/bookmarks";
import { baseNameFromRelativePath } from "../lib/relativePath";
import type { NodeKind, VaultBookmarks, VaultInfo } from "../types/vault";

export interface UseBookmarkActionsParams {
  core: CoreRuntime;
  vaultRef: MutableRefObject<VaultInfo | null>;
  bookmarksRef: MutableRefObject<VaultBookmarks>;
  setBookmarks: Dispatch<SetStateAction<VaultBookmarks>>;
  setBookmarkModalTarget: Dispatch<SetStateAction<BookmarkModalTarget | null>>;
}

export function useBookmarkActions({
  core,
  vaultRef,
  bookmarksRef,
  setBookmarks,
  setBookmarkModalTarget,
}: UseBookmarkActionsParams) {
  const applyBookmarksImmediate = useCallback(
    (next: VaultBookmarks) => {
      bookmarksRef.current = next;
      setBookmarks(next);
      core.bookmarksPersister.schedule(next);
    },
    [bookmarksRef, core.bookmarksPersister, setBookmarks],
  );

  const updateBookmarks = useCallback(
    (
      updater: (prev: VaultBookmarks) => VaultBookmarks,
      label = "Bookmarks",
    ) => {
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
    [applyBookmarksImmediate, bookmarksRef, core.undoManager, vaultRef],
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
    [bookmarksRef, setBookmarkModalTarget],
  );

  const handleRequestEditBookmark = useCallback(
    (relativePath: string) => {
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
    },
    [bookmarksRef, setBookmarkModalTarget],
  );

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
    [setBookmarkModalTarget, updateBookmarks],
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
    [applyBookmarksImmediate, bookmarksRef, core.undoManager, vaultRef],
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

  return {
    handleRequestAddBookmark,
    handleRequestEditBookmark,
    handleSaveBookmark,
    handleRemoveBookmark,
    handleCreateBookmarkGroup,
    handleRenameBookmarkGroup,
    handleDeleteBookmarkGroup,
    handleReorderBookmarkNode,
    handleMoveBookmarkNode,
  };
}
