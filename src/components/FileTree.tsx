import { useEffect, useRef, useState } from "react";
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
  onSelectFolder: (folderPath: string | null) => void;
  onOpenFile: (filePath: string, options?: OpenFileOptions) => void;
  onStartRename: (relativePath: string) => void;
  onCancelRename: () => void;
  onCommitRename: (relativePath: string, newName: string) => Promise<void>;
  onTrashEntry: (relativePath: string) => Promise<void>;
  onNodeContextMenu: (node: TreeNode, x: number, y: number) => void;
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
  onToggleFolder: (folderPath: string) => void;
  onSelectFolder: (folderPath: string | null) => void;
  onOpenFile: (filePath: string, options?: OpenFileOptions) => void;
  onStartRename: (relativePath: string) => void;
  onCancelRename: () => void;
  onCommitRename: (relativePath: string, newName: string) => void;
  onTrashEntry: (relativePath: string) => void;
  onNodeContextMenu: (node: TreeNode, x: number, y: number) => void;
}

function TreeBranch({
  nodes,
  activeFilePath,
  selectedFolderPath,
  expandedFolders,
  renamingPath,
  highlightedPath,
  onToggleFolder,
  onSelectFolder,
  onOpenFile,
  onStartRename,
  onCancelRename,
  onCommitRename,
  onTrashEntry,
  onNodeContextMenu,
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
                className={`tree-row${isActiveFile ? " is-active-file" : ""}${
                  isSelectedFolder ? " is-selected" : ""
                }${isRevealed ? " is-revealed" : ""}`}
                role="treeitem"
                aria-expanded={isFolder ? isExpanded : undefined}
                aria-selected={isActiveFile || isSelectedFolder}
                tabIndex={0}
                onClick={(e) => {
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
              <div className="tree-children" role="group">
                <TreeBranch
                  nodes={node.children ?? []}
                  activeFilePath={activeFilePath}
                  selectedFolderPath={selectedFolderPath}
                  expandedFolders={expandedFolders}
                  renamingPath={renamingPath}
                  highlightedPath={highlightedPath}
                  onToggleFolder={onToggleFolder}
                  onSelectFolder={onSelectFolder}
                  onOpenFile={onOpenFile}
                  onStartRename={onStartRename}
                  onCancelRename={onCancelRename}
                  onCommitRename={onCommitRename}
                  onTrashEntry={onTrashEntry}
                  onNodeContextMenu={onNodeContextMenu}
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
      />
    </div>
  );
}
