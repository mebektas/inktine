import { describe, expect, it } from "vitest";
import {
  DEFAULT_VAULT_BOOKMARKS,
  MAX_BOOKMARK_DEPTH,
  addOrUpdateBookmark,
  canMoveBookmarkNode,
  createBookmarkGroup,
  deleteBookmarkGroup,
  findBookmarkByPath,
  isBookmarked,
  listBookmarkGroups,
  moveBookmarkNodeToGroup,
  pruneBookmarksForDelete,
  remapBookmarksForMove,
  removeBookmark,
  renameBookmarkGroup,
  reorderBookmarkNode,
} from "../bookmarks";
import {
  DRAG_THRESHOLD_PX,
  DragGuard,
  canDropExplorerEntry,
  hasExceededDragThreshold,
  moveSidebarPanel,
} from "../dragGuard";

describe("bookmarks state transitions", () => {
  it("manages nested bookmark folders, edits, moves, remaps, and preserves empty groups on delete", () => {
    const g1 = createBookmarkGroup(DEFAULT_VAULT_BOOKMARKS, "Work", null);
    expect(g1.groupId).toBeTruthy();
    const workId = g1.groupId!;

    const g2 = createBookmarkGroup(g1.bookmarks, "Frontend", workId);
    expect(g2.groupId).toBeTruthy();
    const feId = g2.groupId!;

    let state = addOrUpdateBookmark(g2.bookmarks, {
      relativePath: "docs/a.md",
      kind: "file",
      title: "Architecture",
      parentGroupId: feId,
    });
    state = addOrUpdateBookmark(state, {
      relativePath: "docs",
      kind: "folder",
      parentGroupId: workId,
    });
    state = addOrUpdateBookmark(state, {
      relativePath: "root.md",
      kind: "file",
      parentGroupId: null,
    });

    expect(isBookmarked(state, "docs/a.md")).toBe(true);
    expect(findBookmarkByPath(state, "docs/a.md")).toEqual({
      item: { kind: "file", relativePath: "docs/a.md", title: "Architecture" },
      parentGroupId: feId,
    });

    const groups = listBookmarkGroups(state);
    expect(groups.map((g) => g.pathLabel)).toEqual(["Work", "Work / Frontend"]);

    // Reject dropping parent group into itself or its child group
    expect(canMoveBookmarkNode(state, `group:${workId}`, workId)).toBe(false);
    expect(canMoveBookmarkNode(state, `group:${workId}`, feId)).toBe(false);
    // Allow moving leaf into Work group and moving nested folder up to Root
    expect(canMoveBookmarkNode(state, "path:root.md", workId)).toBe(true);
    expect(canMoveBookmarkNode(state, `group:${feId}`, null)).toBe(true);

    // Move root.md up before Work folder
    state = reorderBookmarkNode(state, "path:root.md", -1);
    expect(state.items[0].kind).toBe("file");
    expect(state.items[1].kind).toBe("group");

    // Rename nested folder
    state = renameBookmarkGroup(state, feId, "UI");
    expect(listBookmarkGroups(state).map((g) => g.pathLabel)).toEqual([
      "Work",
      "Work / UI",
    ]);

    // Move root.md into Work / UI
    state = moveBookmarkNodeToGroup(state, "path:root.md", feId);
    expect(findBookmarkByPath(state, "root.md")?.parentGroupId).toBe(feId);

    // Remap folder prefix recursively when `docs` moves to `archive/docs`
    state = remapBookmarksForMove(state, "docs", "archive/docs");
    expect(findBookmarkByPath(state, "archive/docs/a.md")?.item.title).toBe(
      "Architecture",
    );
    expect(findBookmarkByPath(state, "archive/docs")?.parentGroupId).toBe(workId);

    // Prune deleted folder recursively while preserving user groups
    state = pruneBookmarksForDelete(state, "archive");
    expect(isBookmarked(state, "archive/docs/a.md")).toBe(false);
    expect(isBookmarked(state, "archive/docs")).toBe(false);
    expect(isBookmarked(state, "root.md")).toBe(true);
    expect(listBookmarkGroups(state).length).toBe(2);

    // Remove remaining leaf and delete group
    state = removeBookmark(state, "root.md");
    expect(isBookmarked(state, "root.md")).toBe(false);
    state = deleteBookmarkGroup(state, workId);
    expect(state.items).toEqual([]);
  });

  it("enforces maximum bookmark folder nesting depth", () => {
    let state = DEFAULT_VAULT_BOOKMARKS;
    let parentId: string | null = null;
    for (let i = 0; i < MAX_BOOKMARK_DEPTH; i += 1) {
      const created = createBookmarkGroup(state, `Level ${i}`, parentId);
      expect(created.groupId).toBeTruthy();
      state = created.bookmarks;
      parentId = created.groupId;
    }
    const overflow = createBookmarkGroup(state, "Too Deep", parentId);
    expect(overflow.groupId).toBeNull();
  });
});

describe("dragGuard and Pointer Events DnD validation", () => {
  it("enforces single active drag lock and 5px movement threshold", () => {
    const guard = new DragGuard();
    expect(guard.tryAcquire("explorer-entry", "owner-1")).toBe(true);
    expect(guard.tryAcquire("sidebar-panel", "owner-2")).toBe(false);
    expect(guard.isActive("explorer-entry")).toBe(true);
    expect(guard.isActive("sidebar-panel")).toBe(false);

    guard.release("owner-2"); // non-owner cannot release
    expect(guard.isActive()).toBe(true);

    guard.release("owner-1");
    expect(guard.isActive()).toBe(false);
    expect(guard.tryAcquire("sidebar-panel", "owner-2")).toBe(true);

    guard.forceRelease();
    expect(guard.isActive()).toBe(false);

    expect(hasExceededDragThreshold(10, 10, 13, 12)).toBe(false);
    expect(
      hasExceededDragThreshold(10, 10, 10 + DRAG_THRESHOLD_PX, 10),
    ).toBe(true);
  });

  it("rejects dropping Explorer entries onto self, descendants, or current parent", () => {
    // Valid file move to another folder or root
    expect(canDropExplorerEntry("notes/a.md", "file", "archive")).toBe(true);
    expect(canDropExplorerEntry("notes/a.md", "file", "")).toBe(true);
    expect(canDropExplorerEntry("a.md", "file", "notes")).toBe(true);

    // Invalid: already in target parent
    expect(canDropExplorerEntry("notes/a.md", "file", "notes")).toBe(false);
    expect(canDropExplorerEntry("a.md", "file", "")).toBe(false);

    // Invalid: folder dropped into itself or any descendant
    expect(canDropExplorerEntry("projects", "folder", "projects")).toBe(false);
    expect(
      canDropExplorerEntry("projects", "folder", "projects/sub/deep"),
    ).toBe(false);

    // Valid: folder dropped into sibling with similar prefix
    expect(canDropExplorerEntry("projects", "folder", "projects-archive")).toBe(
      true,
    );
  });

  it("reorders and moves sidebar panels cleanly between Left and Right docks", () => {
    const initialLeft = ["explorer", "bookmarks"];
    const initialRight = ["inspector"];

    // Reorder within left
    const reordered = moveSidebarPanel(
      initialLeft,
      initialRight,
      "bookmarks",
      "left",
      0,
    );
    expect(reordered.left).toEqual(["bookmarks", "explorer"]);
    expect(reordered.right).toEqual(["inspector"]);

    // Move Bookmarks from Left to Right at index 0
    const movedRight = moveSidebarPanel(
      reordered.left,
      reordered.right,
      "bookmarks",
      "right",
      0,
    );
    expect(movedRight.left).toEqual(["explorer"]);
    expect(movedRight.right).toEqual(["bookmarks", "inspector"]);

    // Move Inspector from Right to Left at end
    const movedLeft = moveSidebarPanel(
      movedRight.left,
      movedRight.right,
      "inspector",
      "left",
    );
    expect(movedLeft.left).toEqual(["explorer", "inspector"]);
    expect(movedLeft.right).toEqual(["bookmarks"]);
  });
});
