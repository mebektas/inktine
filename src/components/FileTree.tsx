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

export interface PendingCreate {
  id: number;
  kind: "note" | "folder";
  parentPath: string | null;
}

export interface OpenFileOptions {
  openInNewTab?: boolean;
}

interface FileTreeProps {
  nodes: TreeNode[];
  activeFilePath: string | null;
  selectedFolderPath: string | null;
  expandedFolders: Record<string, boolean>;
  pendingCreate: PendingCreate | null;
  onToggleFolder: (folderPath: string) => void;
  onSelectFolder: (folderPath: string | null) => void;
  onOpenFile: (filePath: string, options?: OpenFileOptions) => void;
  onSubmitCreate: (name: string) => void;
  onCancelCreate: () => void;
  onRenameEntry: (relativePath: string, newName: string) => Promise<void>;
  onDeleteEntry: (relativePath: string) => Promise<void>;
}

interface InlineNameFormProps {
  initialValue: string;
  placeholder: string;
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
    input.focus();
    const dotIndex = initialValue.lastIndexOf(".");
    if (dotIndex > 0) {
      input.setSelectionRange(0, dotIndex);
    } else {
      input.select();
    }
  }, [initialValue]);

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
  parentPath: string | null;
  activeFilePath: string | null;
  selectedFolderPath: string | null;
  expandedFolders: Record<string, boolean>;
  pendingCreate: PendingCreate | null;
  renamingPath: string | null;
  confirmDeletePath: string | null;
  onToggleFolder: (folderPath: string) => void;
  onSelectFolder: (folderPath: string | null) => void;
  onOpenFile: (filePath: string, options?: OpenFileOptions) => void;
  onSubmitCreate: (name: string) => void;
  onCancelCreate: () => void;
  onStartRename: (relativePath: string) => void;
  onCancelRename: () => void;
  onCommitRename: (relativePath: string, newName: string) => void;
  onRequestDelete: (relativePath: string) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (relativePath: string) => void;
}

function TreeBranch({
  nodes,
  parentPath,
  activeFilePath,
  selectedFolderPath,
  expandedFolders,
  pendingCreate,
  renamingPath,
  confirmDeletePath,
  onToggleFolder,
  onSelectFolder,
  onOpenFile,
  onSubmitCreate,
  onCancelCreate,
  onStartRename,
  onCancelRename,
  onCommitRename,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: TreeBranchProps) {
  const showCreateHere =
    pendingCreate !== null && pendingCreate.parentPath === parentPath;

  return (
    <>
      {showCreateHere && (
        <InlineNameForm
          key={pendingCreate.id}
          initialValue=""
          placeholder={
            pendingCreate.kind === "note" ? "note-name.md" : "folder-name"
          }
          onSubmit={onSubmitCreate}
          onCancel={onCancelCreate}
        />
      )}

      {nodes.map((node) => {
        const isFolder = node.kind === "folder";
        const isExpanded = isFolder && Boolean(expandedFolders[node.relativePath]);
        const isSelectedFolder = isFolder && selectedFolderPath === node.relativePath;
        const isActiveFile =
          !isFolder &&
          selectedFolderPath === null &&
          activeFilePath === node.relativePath;
        const isRenaming = renamingPath === node.relativePath;
        const isConfirmingDelete = confirmDeletePath === node.relativePath;

        return (
          <div key={node.relativePath}>
            {isRenaming ? (
              <InlineNameForm
                initialValue={node.name}
                placeholder={node.name}
                onSubmit={(newName) => onCommitRename(node.relativePath, newName)}
                onCancel={onCancelRename}
              />
            ) : (
              <div
                className={`tree-row${isActiveFile ? " is-active-file" : ""}${
                  isSelectedFolder ? " is-selected" : ""
                }`}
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
                    title="Rename"
                    aria-label={`Rename ${node.name}`}
                    onClick={() => onStartRename(node.relativePath)}
                  >
                    <EditIcon />
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn-danger"
                    title="Delete"
                    aria-label={`Delete ${node.name}`}
                    onClick={() => onRequestDelete(node.relativePath)}
                  >
                    <TrashIcon />
                  </button>
                </span>
              </div>
            )}

            {isConfirmingDelete && (
              <div className="tree-confirm-bar">
                <span>Delete "{node.name}"?</span>
                <div className="tree-confirm-actions">
                  <button
                    type="button"
                    className="btn btn-xs btn-danger"
                    onClick={() => onConfirmDelete(node.relativePath)}
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={onCancelDelete}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {isFolder && isExpanded && (
              <div className="tree-children" role="group">
                <TreeBranch
                  nodes={node.children ?? []}
                  parentPath={node.relativePath}
                  activeFilePath={activeFilePath}
                  selectedFolderPath={selectedFolderPath}
                  expandedFolders={expandedFolders}
                  pendingCreate={pendingCreate}
                  renamingPath={renamingPath}
                  confirmDeletePath={confirmDeletePath}
                  onToggleFolder={onToggleFolder}
                  onSelectFolder={onSelectFolder}
                  onOpenFile={onOpenFile}
                  onSubmitCreate={onSubmitCreate}
                  onCancelCreate={onCancelCreate}
                  onStartRename={onStartRename}
                  onCancelRename={onCancelRename}
                  onCommitRename={onCommitRename}
                  onRequestDelete={onRequestDelete}
                  onCancelDelete={onCancelDelete}
                  onConfirmDelete={onConfirmDelete}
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
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  const handleCommitRename = async (relativePath: string, newName: string) => {
    setRenamingPath(null);
    await props.onRenameEntry(relativePath, newName);
  };

  const handleConfirmDelete = async (relativePath: string) => {
    setConfirmDeletePath(null);
    await props.onDeleteEntry(relativePath);
  };

  return (
    <div className="tree-root" role="tree" aria-label="Vault files">
      <TreeBranch
        nodes={props.nodes}
        parentPath={null}
        activeFilePath={props.activeFilePath}
        selectedFolderPath={props.selectedFolderPath}
        expandedFolders={props.expandedFolders}
        pendingCreate={props.pendingCreate}
        renamingPath={renamingPath}
        confirmDeletePath={confirmDeletePath}
        onToggleFolder={props.onToggleFolder}
        onSelectFolder={props.onSelectFolder}
        onOpenFile={props.onOpenFile}
        onSubmitCreate={props.onSubmitCreate}
        onCancelCreate={props.onCancelCreate}
        onStartRename={(path) => {
          setConfirmDeletePath(null);
          setRenamingPath(path);
        }}
        onCancelRename={() => setRenamingPath(null)}
        onCommitRename={(path, name) => {
          void handleCommitRename(path, name);
        }}
        onRequestDelete={(path) => {
          setRenamingPath(null);
          setConfirmDeletePath(path);
        }}
        onCancelDelete={() => setConfirmDeletePath(null)}
        onConfirmDelete={(path) => {
          void handleConfirmDelete(path);
        }}
      />
    </div>
  );
}
