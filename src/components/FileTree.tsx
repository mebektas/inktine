import { useEffect, useRef, useState } from "react";
import {
  AUTO_EXPAND_HOVER_MS,
  canDropExplorerEntry,
  dragGuard,
  hasExceededDragThreshold,
} from "../core/dragGuard";
import type { TreeNode } from "../types/vault";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EditIcon,
  FileIcon,
  FolderIcon,
  TrashIcon,
} from "./Icons";

export interface OpenFileOptions {
  openInNewTab?: boolean;
}

export interface RevealTarget {
  id: number;
  path: string;
}

interface FileTreeProps {
  nodes: TreeNode[];
  activeFilePath: string | null;
  selectedFolderPath: string | null;
  expandedFolders: Record<string, boolean>;
  renamingPath: string | null;
  revealTarget: RevealTarget | null;
  onToggleFolder: (folderPath: string) => void;
  onExpandFolder: (folderPath: string) => void;
  onSelectFolder: (folderPath: string | null) => void;
  onOpenFile: (filePath: string, options?: OpenFileOptions) => void;
  onStartRename: (relativePath: string) => void;
  onCancelRename: () => void;
  onCommitRename: (relativePath: string, newName: string) => Promise<void>;
  onMoveEntry: (sourcePath: string, targetDirPath: string) => Promise<void>;
  onTrashEntry: (relativePath: string) => Promise<void>;
  onNodeContextMenu: (node: TreeNode, x: number, y: number) => void;
  onRootDropStateChange?: (isActive: boolean) => void;
}

interface InlineNameFormProps {
  initialValue: string;
  placeholder: string;
  selectStemOnly: boolean;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

export interface InlineNameHandlers {
  submit: (value: string) => void;
  cancel: () => void;
  blur: (value: string, initialValue: string) => void;
}

/**
 * Ensures an inline name form settles at most once across Enter, Escape, and
 * the blur event browsers fire when the input unmounts.
 */
export function createInlineNameHandlers(
  settledRef: { current: boolean },
  onSubmit: (value: string) => void,
  onCancel: () => void,
): InlineNameHandlers {
  return {
    submit(value: string): void {
      if (settledRef.current) {
        return;
      }
      settledRef.current = true;
      const trimmed = value.trim();
      if (!trimmed) {
        onCancel();
        return;
      }
      onSubmit(trimmed);
    },
    cancel(): void {
      if (settledRef.current) {
        return;
      }
      settledRef.current = true;
      onCancel();
    },
    blur(value: string, initialValue: string): void {
      if (settledRef.current) {
        return;
      }
      settledRef.current = true;
      const trimmed = value.trim();
      if (trimmed && trimmed !== initialValue) {
        onSubmit(trimmed);
      } else {
        onCancel();
      }
    },
  };
}

function InlineNameForm({
  initialValue,
  placeholder,
  selectStemOnly,
  onSubmit,
  onCancel,
}: InlineNameFormProps) {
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
    const dotIndex = selectStemOnly ? initialValue.lastIndexOf(".") : -1;
    if (dotIndex > 0) {
      input.setSelectionRange(0, dotIndex);
    } else {
      input.select();
    }
  }, [initialValue, selectStemOnly]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    handlers.submit(value);
  };

  return (
    <form className="tree-inline-form" onSubmit={handleSubmit}>
      <input
        ref={inputRef}
        className="tree-inline-input"
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            handlers.cancel();
          }
        }}
        onBlur={() => handlers.blur(value, initialValue)}
      />
    </form>
  );
}

interface TreeBranchProps {
  nodes: TreeNode[];
  activeFilePath: string | null;
  selectedFolderPath: string | null;
  expandedFolders: Record<string, boolean>;
  renamingPath: string | null;
  highlightedPath: string | null;
  draggingPath: string | null;
  dropTargetDir: string | null;
  suppressClickRef: { current: boolean };
  onToggleFolder: (folderPath: string) => void;
  onSelectFolder: (folderPath: string | null) => void;
  onOpenFile: (filePath: string, options?: OpenFileOptions) => void;
  onStartRename: (relativePath: string) => void;
  onCancelRename: () => void;
  onCommitRename: (relativePath: string, newName: string) => void;
  onTrashEntry: (relativePath: string) => void;
  onNodeContextMenu: (node: TreeNode, x: number, y: number) => void;
  onRowPointerDown: (node: TreeNode, event: React.PointerEvent<HTMLDivElement>) => void;
  onRowPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onRowPointerUp: (event: React.PointerEvent<HTMLDivElement>) => void;
}

function TreeBranch({
  nodes,
  activeFilePath,
  selectedFolderPath,
  expandedFolders,
  renamingPath,
  highlightedPath,
  draggingPath,
  dropTargetDir,
  suppressClickRef,
  onToggleFolder,
  onSelectFolder,
  onOpenFile,
  onStartRename,
  onCancelRename,
  onCommitRename,
  onTrashEntry,
  onNodeContextMenu,
  onRowPointerDown,
  onRowPointerMove,
  onRowPointerUp,
}: TreeBranchProps) {
  return (
    <>
      {nodes.map((node) => {
        const isFolder = node.kind === "folder";
        const isExpanded = isFolder && Boolean(expandedFolders[node.relativePath]);
        const isSelectedFolder = isFolder && selectedFolderPath === node.relativePath;
        const isActiveFile =
          !isFolder &&
          selectedFolderPath === null &&
          activeFilePath === node.relativePath;
        const isRenaming = renamingPath === node.relativePath;
        const isRevealed = highlightedPath === node.relativePath;
        const isDragging = draggingPath === node.relativePath;
        const isDropTarget = isFolder && dropTargetDir === node.relativePath;

        return (
          <div key={node.relativePath}>
            {isRenaming ? (
              <InlineNameForm
                initialValue={node.name}
                placeholder={node.name}
                selectStemOnly={!isFolder}
                onSubmit={(newName) => onCommitRename(node.relativePath, newName)}
                onCancel={onCancelRename}
              />
            ) : (
              <div
                data-tree-path={node.relativePath}
                data-tree-drop-dir={isFolder ? node.relativePath : undefined}
                className={`tree-row${isActiveFile ? " is-active-file" : ""}${
                  isSelectedFolder ? " is-selected" : ""
                }${isRevealed ? " is-revealed" : ""}${
                  isDragging ? " is-dragging" : ""
                }${isDropTarget ? " is-drop-target" : ""}`}
                role="treeitem"
                aria-expanded={isFolder ? isExpanded : undefined}
                aria-selected={isActiveFile || isSelectedFolder}
                tabIndex={0}
                onPointerDown={(e) => onRowPointerDown(node, e)}
                onPointerMove={onRowPointerMove}
                onPointerUp={onRowPointerUp}
                onPointerCancel={onRowPointerUp}
                onClick={(e) => {
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false;
                    return;
                  }
                  if (isFolder) {
                    onSelectFolder(node.relativePath);
                    onToggleFolder(node.relativePath);
                  } else {
                    onOpenFile(node.relativePath, {
                      openInNewTab: e.ctrlKey || e.metaKey,
                    });
                  }
                }}
                onMouseDown={(e) => {
                  if (!isFolder && e.button === 1) {
                    e.preventDefault();
                    onOpenFile(node.relativePath, { openInNewTab: true });
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onNodeContextMenu(node, e.clientX, e.clientY);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    if (isFolder) {
                      onSelectFolder(node.relativePath);
                      onToggleFolder(node.relativePath);
                    } else {
                      onOpenFile(node.relativePath, {
                        openInNewTab: e.ctrlKey || e.metaKey,
                      });
                    }
                  } else if (e.key === "F2") {
                    e.preventDefault();
                    onStartRename(node.relativePath);
                  }
                }}
              >
                <span className="tree-chevron">
                  {isFolder ? (
                    isExpanded ? (
                      <ChevronDownIcon />
                    ) : (
                      <ChevronRightIcon />
                    )
                  ) : null}
                </span>
                <span className="tree-icon">
                  {isFolder ? <FolderIcon /> : <FileIcon />}
                </span>
                <span className="tree-label" title={node.relativePath}>
                  {node.name}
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
                    title="Rename (F2)"
                    aria-label={`Rename ${node.name}`}
                    onClick={() => onStartRename(node.relativePath)}
                  >
                    <EditIcon />
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn-danger"
                    title="Move to Trash"
                    aria-label={`Move ${node.name} to Trash`}
                    onClick={() => onTrashEntry(node.relativePath)}
                  >
                    <TrashIcon />
                  </button>
                </span>
              </div>
            )}

            {isFolder && isExpanded && (
              <div
                className="tree-children"
                role="group"
                data-tree-drop-dir={node.relativePath}
              >
                <TreeBranch
                  nodes={node.children ?? []}
                  activeFilePath={activeFilePath}
                  selectedFolderPath={selectedFolderPath}
                  expandedFolders={expandedFolders}
                  renamingPath={renamingPath}
                  highlightedPath={highlightedPath}
                  draggingPath={draggingPath}
                  dropTargetDir={dropTargetDir}
                  suppressClickRef={suppressClickRef}
                  onToggleFolder={onToggleFolder}
                  onSelectFolder={onSelectFolder}
                  onOpenFile={onOpenFile}
                  onStartRename={onStartRename}
                  onCancelRename={onCancelRename}
                  onCommitRename={onCommitRename}
                  onTrashEntry={onTrashEntry}
                  onNodeContextMenu={onNodeContextMenu}
                  onRowPointerDown={onRowPointerDown}
                  onRowPointerMove={onRowPointerMove}
                  onRowPointerUp={onRowPointerUp}
                />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

export function FileTree(props: FileTreeProps) {
  const treeRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const ghostPosRef = useRef<{ x: number; y: number }>({ x: -9999, y: -9999 });
  const suppressClickRef = useRef(false);
  const expandedRef = useRef(props.expandedFolders);
  expandedRef.current = props.expandedFolders;
  const onRootDropStateChangeRef = useRef(props.onRootDropStateChange);
  onRootDropStateChangeRef.current = props.onRootDropStateChange;

  const [highlightedPath, setHighlightedPath] = useState<string | null>(null);
  const [draggingNode, setDraggingNode] = useState<TreeNode | null>(null);
  const [dropTargetDir, setDropTargetDir] = useState<string | null>(null);

  const hoverExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverExpandDirRef = useRef<string | null>(null);

  const dragSessionRef = useRef<{
    ownerId: string;
    pointerId: number;
    captureEl: HTMLDivElement;
    node: TreeNode;
    startX: number;
    startY: number;
    active: boolean;
    dropDir: string | null;
  } | null>(null);

  const clearHoverExpandTimer = () => {
    if (hoverExpandTimerRef.current !== null) {
      clearTimeout(hoverExpandTimerRef.current);
      hoverExpandTimerRef.current = null;
    }
    hoverExpandDirRef.current = null;
  };

  const cleanupDrag = () => {
    clearHoverExpandTimer();
    const session = dragSessionRef.current;
    if (!session) {
      return;
    }
    if (session.captureEl.hasPointerCapture(session.pointerId)) {
      session.captureEl.releasePointerCapture(session.pointerId);
    }
    dragGuard.release(session.ownerId);
    dragSessionRef.current = null;
    setDraggingNode(null);
    setDropTargetDir(null);
    onRootDropStateChangeRef.current?.(false);
    document.body.classList.remove("is-dragging-item");
  };

  const cleanupDragRef = useRef(cleanupDrag);
  cleanupDragRef.current = cleanupDrag;

  useEffect(() => {
    const onBlur = () => {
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
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerup", onWindowPointerEnd);
    window.addEventListener("pointercancel", onWindowPointerEnd);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerup", onWindowPointerEnd);
      window.removeEventListener("pointercancel", onWindowPointerEnd);
      clearHoverExpandTimer();
      if (dragSessionRef.current) {
        dragGuard.release(dragSessionRef.current.ownerId);
        dragSessionRef.current = null;
        document.body.classList.remove("is-dragging-item");
      }
    };
  }, []);

  useEffect(() => {
    const target = props.revealTarget;
    if (!target) {
      return;
    }
    setHighlightedPath(target.path);

    const frame = requestAnimationFrame(() => {
      const container = treeRef.current;
      if (!container) {
        return;
      }
      const rows = container.querySelectorAll<HTMLElement>("[data-tree-path]");
      for (const row of rows) {
        if (row.dataset.treePath === target.path) {
          row.scrollIntoView({ block: "nearest", behavior: "smooth" });
          break;
        }
      }
    });

    const timer = setTimeout(() => {
      setHighlightedPath((prev) => (prev === target.path ? null : prev));
    }, 1200);

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [props.revealTarget]);

  const handleRowPointerDown = (
    node: TreeNode,
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0 || dragGuard.isActive()) {
      return;
    }
    dragSessionRef.current = {
      ownerId: `explorer-entry:${node.relativePath}:${event.pointerId}`,
      pointerId: event.pointerId,
      captureEl: event.currentTarget,
      node,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      dropDir: null,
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
      if (!dragGuard.tryAcquire("explorer-entry", session.ownerId)) {
        dragSessionRef.current = null;
        return;
      }
      session.active = true;
      suppressClickRef.current = true;
      window.getSelection()?.removeAllRanges();
      session.captureEl.setPointerCapture(event.pointerId);
      document.body.classList.add("is-dragging-item");
      setDraggingNode(session.node);
    }

    const gx = Math.round(event.clientX + 12);
    const gy = Math.round(event.clientY + 12);
    ghostPosRef.current = { x: gx, y: gy };
    if (ghostRef.current) {
      ghostRef.current.style.setProperty("--drag-x", `${gx}px`);
      ghostRef.current.style.setProperty("--drag-y", `${gy}px`);
    }

    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const dropZone = hit?.closest<HTMLElement>("[data-tree-drop-dir]");
    const rawTargetDir = dropZone?.dataset.treeDropDir;

    if (
      rawTargetDir !== undefined &&
      canDropExplorerEntry(session.node.relativePath, session.node.kind, rawTargetDir)
    ) {
      session.dropDir = rawTargetDir;
      setDropTargetDir(rawTargetDir);
      props.onRootDropStateChange?.(rawTargetDir === "");

      // Auto-expand collapsed folder after ~500ms hover
      if (rawTargetDir !== "" && !expandedRef.current[rawTargetDir]) {
        if (hoverExpandDirRef.current !== rawTargetDir) {
          clearHoverExpandTimer();
          hoverExpandDirRef.current = rawTargetDir;
          hoverExpandTimerRef.current = setTimeout(() => {
            hoverExpandTimerRef.current = null;
            hoverExpandDirRef.current = null;
            props.onExpandFolder(rawTargetDir);
          }, AUTO_EXPAND_HOVER_MS);
        }
      } else {
        clearHoverExpandTimer();
      }
      return;
    }

    clearHoverExpandTimer();
    session.dropDir = null;
    setDropTargetDir(null);
    props.onRootDropStateChange?.(false);
  };

  const handleRowPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }
    const wasActive = session.active;
    const sourcePath = session.node.relativePath;
    const targetDir = session.dropDir;
    cleanupDrag();

    if (wasActive && targetDir !== null) {
      void props.onMoveEntry(sourcePath, targetDir);
    }
    if (wasActive) {
      requestAnimationFrame(() => {
        suppressClickRef.current = false;
      });
    }
  };

  const handleCommitRename = async (relativePath: string, newName: string) => {
    props.onCancelRename();
    await props.onCommitRename(relativePath, newName);
  };

  return (
    <div ref={treeRef} className="tree-root" role="tree" aria-label="Vault files">
      <TreeBranch
        nodes={props.nodes}
        activeFilePath={props.activeFilePath}
        selectedFolderPath={props.selectedFolderPath}
        expandedFolders={props.expandedFolders}
        renamingPath={props.renamingPath}
        highlightedPath={highlightedPath}
        draggingPath={draggingNode?.relativePath ?? null}
        dropTargetDir={dropTargetDir}
        suppressClickRef={suppressClickRef}
        onToggleFolder={props.onToggleFolder}
        onSelectFolder={props.onSelectFolder}
        onOpenFile={props.onOpenFile}
        onStartRename={props.onStartRename}
        onCancelRename={props.onCancelRename}
        onCommitRename={(path, name) => {
          void handleCommitRename(path, name);
        }}
        onTrashEntry={(path) => {
          void props.onTrashEntry(path);
        }}
        onNodeContextMenu={props.onNodeContextMenu}
        onRowPointerDown={handleRowPointerDown}
        onRowPointerMove={handleRowPointerMove}
        onRowPointerUp={handleRowPointerUp}
      />

      {draggingNode && (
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
          {draggingNode.kind === "folder" ? <FolderIcon /> : <FileIcon />}
          <span>{draggingNode.name}</span>
        </div>
      )}
    </div>
  );
}
