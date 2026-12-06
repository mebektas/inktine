import { useCallback, useRef, useState } from "react";
import { isBookmarked } from "../core/bookmarks";
import { hasAnyExpandedFolder, hasAnyFolder } from "../core/explorerUtils";
import type { SplitDirection } from "../core/layoutTree";
import type {
  NodeKind,
  SortOrder,
  TreeNode,
  VaultBookmarks,
  VaultInfo,
} from "../types/vault";
import {
  ContextMenu,
  type ContextMenuEntry,
  type ContextMenuState,
} from "./ContextMenu";
import {
  FileTree,
  type OpenFileOptions,
  type RevealTarget,
} from "./FileTree";
import {
  CloseIcon,
  CollapseAllIcon,
  ExpandAllIcon,
  NewFileIcon,
  NewFolderIcon,
  RevealFileIcon,
  SortIcon,
} from "./Icons";

const SORT_OPTIONS: { value: SortOrder; label: string }[] = [
  { value: "nameAsc", label: "Name (A-Z)" },
  { value: "nameDesc", label: "Name (Z-A)" },
  { value: "modifiedDesc", label: "Modified (Newest)" },
  { value: "modifiedAsc", label: "Modified (Oldest)" },
];

export interface SidebarProps {
  vault: VaultInfo | null;
  tree: TreeNode[];
  bookmarks: VaultBookmarks;
  sortOrder: SortOrder;
  activeFilePath: string | null;
  selectedFolderPath: string | null;
  expandedFolders: Record<string, boolean>;
  renamingPath: string | null;
  revealTarget: RevealTarget | null;
  errorMessage: string | null;
  onDismissError: () => void;
  onOpenVault: () => void;
  onCreateSmartNote: (parentPath: string | null) => void;
  onCreateNewFolder: (parentPath: string | null) => void;
  onChangeSortOrder: (order: SortOrder) => void;
  onToggleCollapseExpand: () => void;
  onCollapseAll: () => void;
  onRevealActiveFile: () => void;
  onToggleFolder: (folderPath: string) => void;
  onExpandFolder: (folderPath: string) => void;
  onSelectFolder: (folderPath: string | null) => void;
  onOpenFile: (filePath: string, options?: OpenFileOptions) => void;
  onSplitFile: (filePath: string, direction: SplitDirection) => void;
  onStartRename: (relativePath: string) => void;
  onCancelRename: () => void;
  onRenameEntry: (relativePath: string, newName: string) => Promise<void>;
  onMoveEntry: (sourcePath: string, targetDirPath: string) => Promise<void>;
  onRequestAddBookmark: (relativePath: string, kind: NodeKind) => void;
  onRequestEditBookmark: (relativePath: string) => void;
  onRemoveBookmark: (relativePath: string) => void;
  onDuplicateNote: (relativePath: string) => void;
  onRequestMergeNote: (relativePath: string) => void;
  onRevealInFileManager: (relativePath: string) => void;
  onTrashEntry: (relativePath: string) => Promise<void>;
}

export function Sidebar({
  vault,
  tree,
  bookmarks,
  sortOrder,
  activeFilePath,
  selectedFolderPath,
  expandedFolders,
  renamingPath,
  revealTarget,
  errorMessage,
  onDismissError,
  onOpenVault,
  onCreateSmartNote,
  onCreateNewFolder,
  onChangeSortOrder,
  onToggleCollapseExpand,
  onCollapseAll,
  onRevealActiveFile,
  onToggleFolder,
  onExpandFolder,
  onSelectFolder,
  onOpenFile,
  onSplitFile,
  onStartRename,
  onCancelRename,
  onRenameEntry,
  onMoveEntry,
  onRequestAddBookmark,
  onRequestEditBookmark,
  onRemoveBookmark,
  onDuplicateNote,
  onRequestMergeNote,
  onRevealInFileManager,
  onTrashEntry,
}: SidebarProps) {
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [rootDropActive, setRootDropActive] = useState(false);
  const skipTriggerClickRef = useRef<string | null>(null);
  const hasFolders = hasAnyFolder(tree);
  const hasExpanded = hasAnyExpandedFolder(tree, expandedFolders);

  const closeMenu = useCallback(() => setContextMenu(null), []);

  const handleTriggerMouseDown = (menuId: string) => {
    if (contextMenu?.id === menuId) {
      skipTriggerClickRef.current = menuId;
    }
  };

  const openSortMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (skipTriggerClickRef.current === "sort") {
      skipTriggerClickRef.current = null;
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const items: ContextMenuEntry[] = SORT_OPTIONS.map((opt) => ({
      kind: "item",
      id: `sort-${opt.value}`,
      label: opt.label,
      checked: sortOrder === opt.value,
      onSelect: () => onChangeSortOrder(opt.value),
    }));
    setContextMenu({
      id: "sort",
      x: rect.left,
      y: rect.bottom + 4,
      placement: "below",
      label: "Sort order",
      items,
    });
  };

  const handleNodeContextMenu = useCallback(
    (node: TreeNode, x: number, y: number) => {
      const bookmarked = isBookmarked(bookmarks, node.relativePath);
      if (node.kind === "file") {
        const items: ContextMenuEntry[] = [
          {
            kind: "item",
            id: "open-new-tab",
            label: "Open in New Tab",
            onSelect: () => onOpenFile(node.relativePath, { openInNewTab: true }),
          },
          {
            kind: "item",
            id: "split-right",
            label: "Split Right",
            onSelect: () => onSplitFile(node.relativePath, "horizontal"),
          },
          {
            kind: "item",
            id: "split-down",
            label: "Split Down",
            onSelect: () => onSplitFile(node.relativePath, "vertical"),
          },
          { kind: "separator", id: "sep-edit" },
          ...(bookmarked
            ? ([
                {
                  kind: "item",
                  id: "bookmark-edit",
                  label: "Edit Bookmark...",
                  onSelect: () => onRequestEditBookmark(node.relativePath),
                },
                {
                  kind: "item",
                  id: "bookmark-remove",
                  label: "Remove Bookmark",
                  onSelect: () => onRemoveBookmark(node.relativePath),
                },
              ] as ContextMenuEntry[])
            : ([
                {
                  kind: "item",
                  id: "bookmark-add",
                  label: "Bookmark...",
                  onSelect: () => onRequestAddBookmark(node.relativePath, "file"),
                },
              ] as ContextMenuEntry[])),
          {
            kind: "item",
            id: "rename",
            label: "Rename",
            shortcut: "F2",
            onSelect: () => onStartRename(node.relativePath),
          },
          {
            kind: "item",
            id: "duplicate",
            label: "Duplicate",
            onSelect: () => onDuplicateNote(node.relativePath),
          },
          {
            kind: "item",
            id: "merge",
            label: "Merge with Note...",
            onSelect: () => onRequestMergeNote(node.relativePath),
          },
          { kind: "separator", id: "sep-fs" },
          {
            kind: "item",
            id: "reveal-fm",
            label: "Reveal in File Manager",
            onSelect: () => onRevealInFileManager(node.relativePath),
          },
          {
            kind: "item",
            id: "trash",
            label: "Move to Trash",
            danger: true,
            onSelect: () => {
              void onTrashEntry(node.relativePath);
            },
          },
        ];
        setContextMenu({
          x,
          y,
          label: `Actions for ${node.name}`,
          items,
        });
        return;
      }

      const isExpanded = Boolean(expandedFolders[node.relativePath]);
      const items: ContextMenuEntry[] = [
        {
          kind: "item",
          id: "folder-new-note",
          label: "New Note",
          onSelect: () => onCreateSmartNote(node.relativePath),
        },
        {
          kind: "item",
          id: "folder-new-folder",
          label: "New Folder",
          onSelect: () => onCreateNewFolder(node.relativePath),
        },
        { kind: "separator", id: "sep-folder-edit" },
        ...(bookmarked
          ? ([
              {
                kind: "item",
                id: "folder-bookmark-edit",
                label: "Edit Bookmark...",
                onSelect: () => onRequestEditBookmark(node.relativePath),
              },
              {
                kind: "item",
                id: "folder-bookmark-remove",
                label: "Remove Bookmark",
                onSelect: () => onRemoveBookmark(node.relativePath),
              },
            ] as ContextMenuEntry[])
          : ([
              {
                kind: "item",
                id: "folder-bookmark-add",
                label: "Bookmark...",
                onSelect: () => onRequestAddBookmark(node.relativePath, "folder"),
              },
            ] as ContextMenuEntry[])),
        {
          kind: "item",
          id: "folder-rename",
          label: "Rename",
          shortcut: "F2",
          onSelect: () => onStartRename(node.relativePath),
        },
        {
          kind: "item",
          id: "folder-toggle",
          label: isExpanded ? "Collapse" : "Expand",
          onSelect: () => onToggleFolder(node.relativePath),
        },
        { kind: "separator", id: "sep-folder-fs" },
        {
          kind: "item",
          id: "folder-reveal",
          label: "Reveal in File Manager",
          onSelect: () => onRevealInFileManager(node.relativePath),
        },
        {
          kind: "item",
          id: "folder-trash",
          label: "Move to Trash",
          danger: true,
          onSelect: () => {
            void onTrashEntry(node.relativePath);
          },
        },
      ];
      setContextMenu({
        x,
        y,
        label: `Actions for folder ${node.name}`,
        items,
      });
    },
    [
      bookmarks,
      expandedFolders,
      onCreateNewFolder,
      onCreateSmartNote,
      onDuplicateNote,
      onOpenFile,
      onRemoveBookmark,
      onRequestAddBookmark,
      onRequestEditBookmark,
      onRequestMergeNote,
      onRevealInFileManager,
      onSplitFile,
      onStartRename,
      onToggleFolder,
      onTrashEntry,
    ],
  );

  const handleEmptySpaceContextMenu = (
    event: React.MouseEvent<HTMLDivElement>,
  ) => {
    if (!vault) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const items: ContextMenuEntry[] = [
      {
        kind: "item",
        id: "root-new-note",
        label: "New Note",
        onSelect: () => onCreateSmartNote(null),
      },
      {
        kind: "item",
        id: "root-new-folder",
        label: "New Folder",
        onSelect: () => onCreateNewFolder(null),
      },
      { kind: "separator", id: "sep-empty-actions" },
      {
        kind: "item",
        id: "root-collapse-all",
        label: "Collapse All",
        disabled: !hasExpanded,
        onSelect: onCollapseAll,
      },
      {
        kind: "item",
        id: "root-reveal-vault",
        label: "Reveal Vault in File Manager",
        onSelect: () => onRevealInFileManager(""),
      },
    ];
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      label: "Vault explorer actions",
      items,
    });
  };

  return (
    <div className="sidebar-pane" aria-label="Vault Explorer">
      <div className="explorer-toolbar">
        <div className="sidebar-actions">
          <button
            type="button"
            className="icon-btn"
            disabled={!vault}
            onClick={() => onCreateSmartNote(selectedFolderPath)}
            title="New Note"
            aria-label="New Note"
          >
            <NewFileIcon />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!vault}
            onClick={() => onCreateNewFolder(selectedFolderPath)}
            title="New Folder"
            aria-label="New Folder"
          >
            <NewFolderIcon />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!vault}
            onMouseDown={() => handleTriggerMouseDown("sort")}
            onClick={openSortMenu}
            title="Sort Order"
            aria-label="Sort Order"
          >
            <SortIcon />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!vault || !hasFolders}
            onClick={onToggleCollapseExpand}
            title={hasExpanded ? "Collapse All" : "Expand All"}
            aria-label={hasExpanded ? "Collapse All" : "Expand All"}
          >
            {hasExpanded ? <CollapseAllIcon /> : <ExpandAllIcon />}
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!vault || !activeFilePath}
            onClick={onRevealActiveFile}
            title="Reveal Active File"
            aria-label="Reveal Active File"
          >
            <RevealFileIcon />
          </button>
        </div>
      </div>

      {errorMessage && (
        <div className="sidebar-banner-error" role="alert">
          <span>{errorMessage}</span>
          <button
            type="button"
            className="icon-btn"
            onClick={onDismissError}
            aria-label="Dismiss error"
          >
            <CloseIcon />
          </button>
        </div>
      )}

      <div
        className={`sidebar-content${rootDropActive ? " is-root-drop-target" : ""}`}
        data-tree-drop-dir=""
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            onSelectFolder(null);
          }
        }}
        onContextMenu={handleEmptySpaceContextMenu}
      >
        {!vault ? (
          <div className="sidebar-empty">
            <span>No vault open. Select a local folder to store and edit Markdown notes.</span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onOpenVault}
            >
              Open Vault Folder
            </button>
          </div>
        ) : tree.length === 0 ? (
          <div className="sidebar-empty">
            <span>This vault is empty.</span>
            <button
              type="button"
              className="btn"
              onClick={() => onCreateSmartNote(null)}
            >
              Create First Note
            </button>
          </div>
        ) : (
          <FileTree
            nodes={tree}
            activeFilePath={activeFilePath}
            selectedFolderPath={selectedFolderPath}
            expandedFolders={expandedFolders}
            renamingPath={renamingPath}
            revealTarget={revealTarget}
            onToggleFolder={onToggleFolder}
            onExpandFolder={onExpandFolder}
            onSelectFolder={onSelectFolder}
            onOpenFile={onOpenFile}
            onStartRename={onStartRename}
            onCancelRename={onCancelRename}
            onCommitRename={onRenameEntry}
            onMoveEntry={onMoveEntry}
            onTrashEntry={onTrashEntry}
            onNodeContextMenu={handleNodeContextMenu}
            onRootDropStateChange={setRootDropActive}
          />
        )}
      </div>

      <ContextMenu menu={contextMenu} onClose={closeMenu} />
    </div>
  );
}
