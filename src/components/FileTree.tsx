import { useEffect, useRef, useState } from "react";
import {
  AUTO_EXPAND_HOVER_MS,
  canDropExplorerEntry,
} from "../core/dragGuard";
import { isImageFile, isPdfFile } from "../core/mediaFiles";
import { isMacOS } from "../lib/platform";
import { usePointerDrag } from "../lib/usePointerDrag";
import type { TreeNode } from "../types/vault";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  ImageIcon,
  PdfIcon,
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

export function InlineNameForm({
  initialValue,
  placeholder,
  selectStemOnly = false,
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
                  } else if (
                    !e.repeat &&
                    ((e.key === "Delete" &&
                      !e.ctrlKey &&
                      !e.altKey &&
                      !e.metaKey &&
                      !e.shiftKey) ||
                      (isMacOS() &&
                        e.metaKey &&
                        !e.ctrlKey &&
                        !e.altKey &&
                        !e.shiftKey &&
                        e.key === "Backspace"))
                  ) {
                    e.preventDefault();
                    onTrashEntry(node.relativePath);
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
                  {isFolder ? (
                    <FolderIcon />
                  ) : isImageFile(node.relativePath) ? (
                    <ImageIcon />
                  ) : isPdfFile(node.relativePath) ? (
                    <PdfIcon />
                  ) : (
                    <FileIcon />
                  )}
                </span>
                <span className="tree-label" title={node.relativePath}>
                  {node.name}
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
  const [highlightedPath, setHighlightedPath] = useState<string | null>(null);
  const [dropTargetDir, setDropTargetDir] = useState<string | null>(null);

  const hoverExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverExpandDirRef = useRef<string | null>(null);

  const clearHoverExpandTimer = () => {
    if (hoverExpandTimerRef.current !== null) {
      clearTimeout(hoverExpandTimerRef.current);
      hoverExpandTimerRef.current = null;
    }
    hoverExpandDirRef.current = null;
  };

  const {
    draggingPayload: draggingNode,
    suppressClickRef,
    ghostRefCallback,
    startPointerDown: handleRowPointerDown,
    handlePointerMove: handleRowPointerMove,
    handlePointerUp: handleRowPointerUp,
  } = usePointerDrag<TreeNode, string | null, HTMLDivElement>({
    kind: "explorer-entry",
    getOwnerId: (node, pointerId) =>
      `explorer-entry:${node.relativePath}:${pointerId}`,
    initialTarget: null,
    onMove: (node, clientX, clientY) => {
      const hit = document.elementFromPoint(clientX, clientY);
      const dropZone = hit?.closest<HTMLElement>("[data-tree-drop-dir]");
      const rawTargetDir = dropZone?.dataset.treeDropDir;

      if (
        rawTargetDir !== undefined &&
        canDropExplorerEntry(node.relativePath, node.kind, rawTargetDir)
      ) {
        setDropTargetDir(rawTargetDir);
        props.onRootDropStateChange?.(rawTargetDir === "");

        // Auto-expand collapsed folder after ~500ms hover
        if (rawTargetDir !== "" && !props.expandedFolders[rawTargetDir]) {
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
        return rawTargetDir;
      }

      clearHoverExpandTimer();
      setDropTargetDir(null);
      props.onRootDropStateChange?.(false);
      return null;
    },
    onDrop: (node, targetDir) => {
      if (targetDir !== null) {
        void props.onMoveEntry(node.relativePath, targetDir);
      }
    },
    onCleanup: () => {
      clearHoverExpandTimer();
      setDropTargetDir(null);
      props.onRootDropStateChange?.(false);
    },
  });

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
        <div ref={ghostRefCallback} className="drag-ghost" aria-hidden="true">
          {draggingNode.kind === "folder" ? <FolderIcon /> : <FileIcon />}
          <span>{draggingNode.name}</span>
        </div>
      )}
    </div>
  );
}
