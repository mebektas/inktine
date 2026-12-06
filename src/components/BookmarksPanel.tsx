import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MAX_BOOKMARK_DEPTH,
  canMoveBookmarkNode,
  getBookmarkGroupDepth,
  getBookmarkNodeKey,
  listBookmarkGroups,
} from "../core/bookmarks";
import {
  AUTO_EXPAND_HOVER_MS,
  dragGuard,
  hasExceededDragThreshold,
} from "../core/dragGuard";
import { baseNameFromRelativePath, parentRelativePath } from "../lib/relativePath";
import type {
  BookmarkGroupItem,
  BookmarkItem,
  BookmarkLeafItem,
  VaultBookmarks,
  VaultInfo,
} from "../types/vault";
import {
  ContextMenu,
  type ContextMenuEntry,
  type ContextMenuState,
} from "./ContextMenu";
import { createInlineNameHandlers, type OpenFileOptions } from "./FileTree";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  CollapseAllIcon,
  EditIcon,
  ExpandAllIcon,
  FileIcon,
  FolderIcon,
  NewFolderIcon,
  TrashIcon,
} from "./Icons";

export interface BookmarksPanelProps {
  vault: VaultInfo | null;
  bookmarks: VaultBookmarks;
  activeFilePath: string | null;
  onOpenFile: (filePath: string, options?: OpenFileOptions) => void;
  onRevealFolder: (folderPath: string) => void;
  onEditBookmark: (relativePath: string) => void;
  onRemoveBookmark: (relativePath: string) => void;
  onCreateGroup: (title: string, parentGroupId: string | null) => string | null;
  onRenameGroup: (groupId: string, nextTitle: string) => void;
  onDeleteGroup: (groupId: string) => void;
  onReorderBookmarkNode: (nodeKey: string, direction: -1 | 1) => void;
  onMoveBookmarkNode: (nodeKey: string, targetGroupId: string | null) => void;
}

interface InlineFolderInputProps {
  initialValue: string;
  placeholder: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

function InlineFolderInput({
  initialValue,
  placeholder,
  onSubmit,
  onCancel,
}: InlineFolderInputProps) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const settledRef = useRef(false);
  const handlers = createInlineNameHandlers(settledRef, onSubmit, onCancel);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    input.scrollIntoView({ block: "nearest" });
    input.focus();
    input.select();
  }, []);

  return (
    <form
      className="tree-inline-form"
      onSubmit={(event) => {
        event.preventDefault();
        handlers.submit(value);
      }}
    >
      <input
        ref={inputRef}
        type="text"
        className="tree-inline-input"
        value={value}
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => handlers.blur(value, initialValue)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            handlers.cancel();
          }
        }}
      />
    </form>
  );
}

interface BookmarkBranchProps {
  items: readonly BookmarkItem[];
  activeFilePath: string | null;
  expandedGroups: Record<string, boolean>;
  renamingGroupId: string | null;
  creatingInGroupId: string | null;
  draggingKey: string | null;
  dropTargetGroupId: string | null;
  suppressClickRef: React.MutableRefObject<boolean>;
  onToggleGroup: (groupId: string) => void;
  onStartRenameGroup: (groupId: string) => void;
  onCancelRenameGroup: () => void;
  onCommitRenameGroup: (groupId: string, nextTitle: string) => void;
  onSubmitNewGroup: (title: string, parentGroupId: string | null) => void;
  onCancelNewGroup: () => void;
  onOpenFile: (filePath: string, options?: OpenFileOptions) => void;
  onRevealFolder: (folderPath: string) => void;
  onEditBookmark: (relativePath: string) => void;
  onRemoveBookmark: (relativePath: string) => void;
  onDeleteGroup: (groupId: string) => void;
  onItemContextMenu: (
    item: BookmarkItem,
    index: number,
    siblingCount: number,
    x: number,
    y: number,
  ) => void;
  onRowPointerDown: (
    item: BookmarkItem,
    label: string,
    event: React.PointerEvent<HTMLDivElement>,
  ) => void;
  onRowPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onRowPointerUp: (event: React.PointerEvent<HTMLDivElement>) => void;
}

function BookmarkBranch({
  items,
  activeFilePath,
  expandedGroups,
  renamingGroupId,
  creatingInGroupId,
  draggingKey,
  dropTargetGroupId,
  suppressClickRef,
  onToggleGroup,
  onStartRenameGroup,
  onCancelRenameGroup,
  onCommitRenameGroup,
  onSubmitNewGroup,
  onCancelNewGroup,
  onOpenFile,
  onRevealFolder,
  onEditBookmark,
  onRemoveBookmark,
  onDeleteGroup,
  onItemContextMenu,
  onRowPointerDown,
  onRowPointerMove,
  onRowPointerUp,
}: BookmarkBranchProps) {
  return (
    <>
      {items.map((item, idx) => {
        const nodeKey = getBookmarkNodeKey(item);
        const isDragging = draggingKey === nodeKey;

        if (item.kind === "group") {
          const isExpanded = Boolean(expandedGroups[item.id]);
          const isRenaming = renamingGroupId === item.id;
          const isDropTarget = dropTargetGroupId === item.id;

          return (
            <div key={nodeKey}>
              {isRenaming ? (
                <InlineFolderInput
                  initialValue={item.title}
                  placeholder="Folder name"
                  onSubmit={(nextTitle) => onCommitRenameGroup(item.id, nextTitle)}
                  onCancel={onCancelRenameGroup}
                />
              ) : (
                <div
                  data-bookmark-drop-group={item.id}
                  role="treeitem"
                  aria-expanded={isExpanded}
                  className={`tree-row bookmark-group-row${
                    isDragging ? " is-dragging" : ""
                  }${isDropTarget ? " is-drop-target" : ""}`}
                  tabIndex={0}
                  title={item.title}
                  onPointerDown={(e) => onRowPointerDown(item, item.title, e)}
                  onPointerMove={onRowPointerMove}
                  onPointerUp={onRowPointerUp}
                  onPointerCancel={onRowPointerUp}
                  onClick={() => {
                    if (suppressClickRef.current) {
                      suppressClickRef.current = false;
                      return;
                    }
                    onToggleGroup(item.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onItemContextMenu(item, idx, items.length, e.clientX, e.clientY);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onToggleGroup(item.id);
                    } else if (e.key === "F2") {
                      e.preventDefault();
                      onStartRenameGroup(item.id);
                    }
                  }}
                >
                  <span className="tree-chevron">
                    {isExpanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
                  </span>
                  <span className="tree-icon">
                    <FolderIcon />
                  </span>
                  <span className="tree-label">{item.title}</span>
                  {item.items.length > 0 && (
                    <span className="bookmark-group-count">{item.items.length}</span>
                  )}

                  <span
                    className="tree-row-actions"
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="icon-btn"
                      title="Rename Folder (F2)"
                      aria-label={`Rename folder ${item.title}`}
                      onClick={() => onStartRenameGroup(item.id)}
                    >
                      <EditIcon />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn-danger"
                      title="Delete Folder"
                      aria-label={`Delete folder ${item.title}`}
                      onClick={() => onDeleteGroup(item.id)}
                    >
                      <TrashIcon />
                    </button>
                  </span>
                </div>
              )}

              {isExpanded && (
                <div
                  className="tree-children"
                  role="group"
                  data-bookmark-drop-group={item.id}
                >
                  {creatingInGroupId === item.id && (
                    <InlineFolderInput
                      initialValue=""
                      placeholder="New subfolder name"
                      onSubmit={(title) => onSubmitNewGroup(title, item.id)}
                      onCancel={onCancelNewGroup}
                    />
                  )}
                  {item.items.length === 0 && creatingInGroupId !== item.id ? (
                    <div className="bookmark-group-empty">Empty folder</div>
                  ) : (
                    <BookmarkBranch
                      items={item.items}
                      activeFilePath={activeFilePath}
                      expandedGroups={expandedGroups}
                      renamingGroupId={renamingGroupId}
                      creatingInGroupId={creatingInGroupId}
                      draggingKey={draggingKey}
                      dropTargetGroupId={dropTargetGroupId}
                      suppressClickRef={suppressClickRef}
                      onToggleGroup={onToggleGroup}
                      onStartRenameGroup={onStartRenameGroup}
                      onCancelRenameGroup={onCancelRenameGroup}
                      onCommitRenameGroup={onCommitRenameGroup}
                      onSubmitNewGroup={onSubmitNewGroup}
                      onCancelNewGroup={onCancelNewGroup}
                      onOpenFile={onOpenFile}
                      onRevealFolder={onRevealFolder}
                      onEditBookmark={onEditBookmark}
                      onRemoveBookmark={onRemoveBookmark}
                      onDeleteGroup={onDeleteGroup}
                      onItemContextMenu={onItemContextMenu}
                      onRowPointerDown={onRowPointerDown}
                      onRowPointerMove={onRowPointerMove}
                      onRowPointerUp={onRowPointerUp}
                    />
                  )}
                </div>
              )}
            </div>
          );
        }

        const defaultName = baseNameFromRelativePath(item.relativePath);
        const displayName = item.title ?? defaultName;
        const parent = parentRelativePath(item.relativePath);
        const subline = item.title ? item.relativePath : parent;
        const isFolder = item.kind === "folder";
        const isActive = !isFolder && activeFilePath === item.relativePath;

        return (
          <div
            key={nodeKey}
            role="treeitem"
            aria-selected={isActive}
            className={`bookmark-row${isActive ? " is-active-file" : ""}${
              isDragging ? " is-dragging" : ""
            }`}
            tabIndex={0}
            title={item.relativePath}
            onPointerDown={(e) => onRowPointerDown(item, displayName, e)}
            onPointerMove={onRowPointerMove}
            onPointerUp={onRowPointerUp}
            onPointerCancel={onRowPointerUp}
            onClick={(e) => {
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              if (isFolder) {
                onRevealFolder(item.relativePath);
              } else {
                onOpenFile(item.relativePath, {
                  openInNewTab: e.ctrlKey || e.metaKey,
                });
              }
            }}
            onMouseDown={(e) => {
              if (!isFolder && e.button === 1) {
                e.preventDefault();
                onOpenFile(item.relativePath, { openInNewTab: true });
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onItemContextMenu(item, idx, items.length, e.clientX, e.clientY);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (isFolder) {
                  onRevealFolder(item.relativePath);
                } else {
                  onOpenFile(item.relativePath, {
                    openInNewTab: e.ctrlKey || e.metaKey,
                  });
                }
              }
            }}
          >
            <span className="tree-icon">
              {isFolder ? <FolderIcon /> : <FileIcon />}
            </span>
            <span className="bookmark-info">
              <span className="bookmark-name">{displayName}</span>
              {subline && <span className="bookmark-parent">{subline}</span>}
            </span>

            <span
              className="tree-row-actions"
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="icon-btn"
                title="Edit Bookmark"
                aria-label={`Edit bookmark ${displayName}`}
                onClick={() => onEditBookmark(item.relativePath)}
              >
                <EditIcon />
              </button>
              <button
                type="button"
                className="icon-btn icon-btn-danger"
                title="Remove Bookmark"
                aria-label={`Remove ${displayName} from bookmarks`}
                onClick={() => onRemoveBookmark(item.relativePath)}
              >
                <CloseIcon />
              </button>
            </span>
          </div>
        );
      })}
    </>
  );
}

export function BookmarksPanel({
  vault,
  bookmarks,
  activeFilePath,
  onOpenFile,
  onRevealFolder,
  onEditBookmark,
  onRemoveBookmark,
  onCreateGroup,
  onRenameGroup,
  onDeleteGroup,
  onReorderBookmarkNode,
  onMoveBookmarkNode,
}: BookmarksPanelProps) {
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [creatingTargetGroupId, setCreatingTargetGroupId] = useState<
    string | null | undefined
  >(undefined);

  const [draggingItem, setDraggingItem] = useState<{
    key: string;
    label: string;
    kind: BookmarkItem["kind"];
  } | null>(null);
  const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);
  const [isRootDropTarget, setIsRootDropTarget] = useState(false);

  const ghostRef = useRef<HTMLDivElement | null>(null);
  const ghostPosRef = useRef<{ x: number; y: number }>({ x: -9999, y: -9999 });
  const suppressClickRef = useRef(false);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverGroupRef = useRef<string | null>(null);
  const bookmarksRef = useRef(bookmarks);
  bookmarksRef.current = bookmarks;
  const expandedGroupsRef = useRef(expandedGroups);
  expandedGroupsRef.current = expandedGroups;

  const dragSessionRef = useRef<{
    ownerId: string;
    pointerId: number;
    captureEl: HTMLDivElement;
    nodeKey: string;
    label: string;
    kind: BookmarkItem["kind"];
    startX: number;
    startY: number;
    active: boolean;
    targetGroupId: string | null | undefined;
  } | null>(null);

  const closeMenu = useCallback(() => setContextMenu(null), []);

  useEffect(() => {
    setExpandedGroups({});
    setRenamingGroupId(null);
    setCreatingTargetGroupId(undefined);
    setContextMenu(null);
  }, [vault?.name]);

  const allGroups = useMemo(() => listBookmarkGroups(bookmarks), [bookmarks]);
  const hasAnyGroups = allGroups.length > 0;
  const allGroupsExpanded =
    hasAnyGroups && allGroups.every((g) => Boolean(expandedGroups[g.id]));

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    hoverGroupRef.current = null;
  }, []);

  const cleanupDrag = useCallback(() => {
    const session = dragSessionRef.current;
    if (!session) {
      return;
    }
    clearHoverTimer();
    if (session.captureEl.hasPointerCapture(session.pointerId)) {
      session.captureEl.releasePointerCapture(session.pointerId);
    }
    dragGuard.release(session.ownerId);
    dragSessionRef.current = null;
    setDraggingItem(null);
    setDropTargetGroupId(null);
    setIsRootDropTarget(false);
    document.body.classList.remove("is-dragging-item");
  }, [clearHoverTimer]);

  const cleanupDragRef = useRef(cleanupDrag);
  cleanupDragRef.current = cleanupDrag;

  useEffect(() => {
    const onCancelGlobal = () => {
      if (dragSessionRef.current?.active) {
        cleanupDragRef.current();
      } else {
        dragSessionRef.current = null;
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && dragSessionRef.current) {
        event.preventDefault();
        cleanupDragRef.current();
      }
    };
    const onWindowPointerEnd = (event: PointerEvent) => {
      const session = dragSessionRef.current;
      if (session && session.pointerId === event.pointerId) {
        cleanupDragRef.current();
      }
    };
    window.addEventListener("blur", onCancelGlobal);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerup", onWindowPointerEnd);
    window.addEventListener("pointercancel", onWindowPointerEnd);
    return () => {
      window.removeEventListener("blur", onCancelGlobal);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerup", onWindowPointerEnd);
      window.removeEventListener("pointercancel", onWindowPointerEnd);
      clearHoverTimer();
      if (dragSessionRef.current) {
        dragGuard.release(dragSessionRef.current.ownerId);
        dragSessionRef.current = null;
        document.body.classList.remove("is-dragging-item");
      }
    };
  }, [clearHoverTimer]);

  const handleToggleGroup = useCallback((groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }, []);

  const handleToggleExpandAll = () => {
    if (allGroupsExpanded) {
      setExpandedGroups({});
    } else {
      const next: Record<string, boolean> = {};
      for (const group of allGroups) {
        next[group.id] = true;
      }
      setExpandedGroups(next);
    }
  };

  const handleStartNewFolder = (parentGroupId: string | null) => {
    setRenamingGroupId(null);
    if (parentGroupId !== null) {
      setExpandedGroups((prev) => ({ ...prev, [parentGroupId]: true }));
    }
    setCreatingTargetGroupId(parentGroupId);
  };

  const handleSubmitNewFolder = (title: string, parentGroupId: string | null) => {
    setCreatingTargetGroupId(undefined);
    const createdId = onCreateGroup(title, parentGroupId);
    if (createdId) {
      setExpandedGroups((prev) => ({
        ...prev,
        ...(parentGroupId ? { [parentGroupId]: true } : {}),
        [createdId]: true,
      }));
    }
  };

  const openLeafContextMenu = (
    item: BookmarkLeafItem,
    index: number,
    siblingCount: number,
    x: number,
    y: number,
  ) => {
    const nodeKey = getBookmarkNodeKey(item);
    const displayName = item.title ?? baseNameFromRelativePath(item.relativePath);
    const items: ContextMenuEntry[] = [];

    if (item.kind === "file") {
      items.push({
        kind: "item",
        id: "open-new-tab",
        label: "Open in New Tab",
        onSelect: () => onOpenFile(item.relativePath, { openInNewTab: true }),
      });
    } else {
      items.push({
        kind: "item",
        id: "reveal-folder",
        label: "Reveal in Explorer",
        onSelect: () => onRevealFolder(item.relativePath),
      });
    }

    items.push({
      kind: "item",
      id: "edit-bookmark",
      label: "Edit Bookmark...",
      onSelect: () => onEditBookmark(item.relativePath),
    });

    items.push({ kind: "separator", id: "sep-order" });
    items.push({
      kind: "item",
      id: "move-up",
      label: "Move Up",
      disabled: index === 0,
      onSelect: () => onReorderBookmarkNode(nodeKey, -1),
    });
    items.push({
      kind: "item",
      id: "move-down",
      label: "Move Down",
      disabled: index >= siblingCount - 1,
      onSelect: () => onReorderBookmarkNode(nodeKey, 1),
    });

    items.push({ kind: "separator", id: "sep-remove" });
    items.push({
      kind: "item",
      id: "remove-bookmark",
      label: "Remove Bookmark",
      danger: true,
      onSelect: () => onRemoveBookmark(item.relativePath),
    });

    setContextMenu({
      x,
      y,
      label: `Bookmark actions for ${displayName}`,
      items,
    });
  };

  const openGroupContextMenu = (
    group: BookmarkGroupItem,
    index: number,
    siblingCount: number,
    x: number,
    y: number,
  ) => {
    const nodeKey = getBookmarkNodeKey(group);
    const depth = getBookmarkGroupDepth(bookmarks, group.id);
    const canNest = depth > 0 && depth < MAX_BOOKMARK_DEPTH;

    const items: ContextMenuEntry[] = [
      {
        kind: "item",
        id: "new-subfolder",
        label: "New Subfolder",
        disabled: !canNest,
        onSelect: () => handleStartNewFolder(group.id),
      },
      {
        kind: "item",
        id: "rename-folder",
        label: "Rename Folder",
        onSelect: () => {
          setCreatingTargetGroupId(undefined);
          setRenamingGroupId(group.id);
        },
      },
      { kind: "separator", id: "sep-group-order" },
      {
        kind: "item",
        id: "move-group-up",
        label: "Move Up",
        disabled: index === 0,
        onSelect: () => onReorderBookmarkNode(nodeKey, -1),
      },
      {
        kind: "item",
        id: "move-group-down",
        label: "Move Down",
        disabled: index >= siblingCount - 1,
        onSelect: () => onReorderBookmarkNode(nodeKey, 1),
      },
      { kind: "separator", id: "sep-group-delete" },
      {
        kind: "item",
        id: "delete-folder",
        label: "Delete Folder",
        danger: true,
        onSelect: () => onDeleteGroup(group.id),
      },
    ];

    setContextMenu({
      x,
      y,
      label: `Bookmark folder actions for ${group.title}`,
      items,
    });
  };

  const handleItemContextMenu = (
    item: BookmarkItem,
    index: number,
    siblingCount: number,
    x: number,
    y: number,
  ) => {
    if (item.kind === "group") {
      openGroupContextMenu(item, index, siblingCount, x, y);
    } else {
      openLeafContextMenu(item, index, siblingCount, x, y);
    }
  };

  const handleRowPointerDown = (
    item: BookmarkItem,
    label: string,
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0 || dragGuard.isActive()) {
      return;
    }
    const nodeKey = getBookmarkNodeKey(item);
    dragSessionRef.current = {
      ownerId: `bookmark:${nodeKey}:${event.pointerId}`,
      pointerId: event.pointerId,
      captureEl: event.currentTarget,
      nodeKey,
      label,
      kind: item.kind,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      targetGroupId: undefined,
    };
  };

  const handleRowPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }

    if (!session.active) {
      if (
        !hasExceededDragThreshold(
          session.startX,
          session.startY,
          event.clientX,
          event.clientY,
        )
      ) {
        return;
      }
      if (!dragGuard.tryAcquire("bookmark", session.ownerId)) {
        dragSessionRef.current = null;
        return;
      }
      session.active = true;
      suppressClickRef.current = true;
      window.getSelection()?.removeAllRanges();
      session.captureEl.setPointerCapture(event.pointerId);
      document.body.classList.add("is-dragging-item");
      setDraggingItem({
        key: session.nodeKey,
        label: session.label,
        kind: session.kind,
      });
    }

    const gx = Math.round(event.clientX + 12);
    const gy = Math.round(event.clientY + 12);
    ghostPosRef.current = { x: gx, y: gy };
    if (ghostRef.current) {
      ghostRef.current.style.setProperty("--drag-x", `${gx}px`);
      ghostRef.current.style.setProperty("--drag-y", `${gy}px`);
    }

    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const dropZone = hit?.closest<HTMLElement>("[data-bookmark-drop-group]");
    const rawGroup = dropZone?.dataset.bookmarkDropGroup;

    let validTarget: string | null | undefined = undefined;
    if (rawGroup !== undefined) {
      const candidateGroupId = rawGroup === "" ? null : rawGroup;
      if (canMoveBookmarkNode(bookmarksRef.current, session.nodeKey, candidateGroupId)) {
        validTarget = candidateGroupId;
      }
    }

    session.targetGroupId = validTarget;
    setDropTargetGroupId(typeof validTarget === "string" ? validTarget : null);
    setIsRootDropTarget(validTarget === null);

    if (typeof validTarget === "string" && !expandedGroupsRef.current[validTarget]) {
      if (hoverGroupRef.current !== validTarget) {
        clearHoverTimer();
        hoverGroupRef.current = validTarget;
        hoverTimerRef.current = setTimeout(() => {
          setExpandedGroups((prev) => ({ ...prev, [validTarget]: true }));
          hoverTimerRef.current = null;
        }, AUTO_EXPAND_HOVER_MS);
      }
    } else {
      clearHoverTimer();
    }
  };

  const handleRowPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }

    if (!session.active) {
      dragSessionRef.current = null;
      return;
    }

    const { nodeKey, targetGroupId } = session;
    const shouldMove = event.type !== "pointercancel" && targetGroupId !== undefined;
    cleanupDrag();

    if (shouldMove) {
      if (targetGroupId !== null) {
        setExpandedGroups((prev) => ({ ...prev, [targetGroupId]: true }));
      }
      onMoveBookmarkNode(nodeKey, targetGroupId);
    }
  };

  return (
    <div className="bookmarks-pane" aria-label="Bookmarks">
      <div className="explorer-toolbar">
        <div className="sidebar-actions">
          <button
            type="button"
            className="icon-btn"
            disabled={!vault}
            title="New Bookmark Folder"
            aria-label="New Bookmark Folder"
            onClick={() => handleStartNewFolder(null)}
          >
            <NewFolderIcon />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!vault || !hasAnyGroups}
            title={allGroupsExpanded ? "Collapse All Folders" : "Expand All Folders"}
            aria-label={allGroupsExpanded ? "Collapse All Folders" : "Expand All Folders"}
            onClick={handleToggleExpandAll}
          >
            {allGroupsExpanded ? <CollapseAllIcon /> : <ExpandAllIcon />}
          </button>
        </div>
      </div>

      <div
        className={`sidebar-content${isRootDropTarget ? " is-root-drop-target" : ""}`}
        data-bookmark-drop-group=""
      >
        {!vault ? (
          <div className="sidebar-empty">
            <span>Open a vault to manage bookmarks.</span>
          </div>
        ) : bookmarks.items.length === 0 && creatingTargetGroupId === undefined ? (
          <div className="sidebar-empty">
            <span>
              No bookmarks yet. Right-click any note or folder in Explorer and choose Bookmark, or create a folder above.
            </span>
          </div>
        ) : (
          <div className="bookmarks-list" role="tree" aria-label="Bookmarked items">
            {creatingTargetGroupId === null && (
              <InlineFolderInput
                initialValue=""
                placeholder="New folder name"
                onSubmit={(title) => handleSubmitNewFolder(title, null)}
                onCancel={() => setCreatingTargetGroupId(undefined)}
              />
            )}

            <BookmarkBranch
              items={bookmarks.items}
              activeFilePath={activeFilePath}
              expandedGroups={expandedGroups}
              renamingGroupId={renamingGroupId}
              creatingInGroupId={creatingTargetGroupId ?? null}
              draggingKey={draggingItem?.key ?? null}
              dropTargetGroupId={dropTargetGroupId}
              suppressClickRef={suppressClickRef}
              onToggleGroup={handleToggleGroup}
              onStartRenameGroup={(id) => {
                setCreatingTargetGroupId(undefined);
                setRenamingGroupId(id);
              }}
              onCancelRenameGroup={() => setRenamingGroupId(null)}
              onCommitRenameGroup={(id, nextTitle) => {
                setRenamingGroupId(null);
                onRenameGroup(id, nextTitle);
              }}
              onSubmitNewGroup={handleSubmitNewFolder}
              onCancelNewGroup={() => setCreatingTargetGroupId(undefined)}
              onOpenFile={onOpenFile}
              onRevealFolder={onRevealFolder}
              onEditBookmark={onEditBookmark}
              onRemoveBookmark={onRemoveBookmark}
              onDeleteGroup={onDeleteGroup}
              onItemContextMenu={handleItemContextMenu}
              onRowPointerDown={handleRowPointerDown}
              onRowPointerMove={handleRowPointerMove}
              onRowPointerUp={handleRowPointerUp}
            />
          </div>
        )}
      </div>

      {draggingItem && (
        <div
          ref={(el) => {
            ghostRef.current = el;
            if (el) {
              el.style.setProperty("--drag-x", `${ghostPosRef.current.x}px`);
              el.style.setProperty("--drag-y", `${ghostPosRef.current.y}px`);
            }
          }}
          className="drag-ghost"
          aria-hidden="true"
        >
          <span className="drag-ghost-icon">
            {draggingItem.kind === "file" ? <FileIcon /> : <FolderIcon />}
          </span>
          <span className="drag-ghost-label">{draggingItem.label}</span>
        </div>
      )}

      <ContextMenu menu={contextMenu} onClose={closeMenu} />
    </div>
  );
}
