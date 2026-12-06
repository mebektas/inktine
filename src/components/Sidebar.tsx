import { useCallback, useRef, useState } from "react";
import { hasAnyExpandedFolder, hasAnyFolder } from "../core/explorerUtils";
import type { SplitDirection } from "../core/layoutTree";
import { modKeyLabel } from "../lib/platform";
import type {
  RecentVaultInfo,
  SortOrder,
  TreeNode,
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
  SettingsIcon,
  SortIcon,
  VaultIcon,
} from "./Icons";

const SORT_OPTIONS: { value: SortOrder; label: string }[] = [
  { value: "nameAsc", label: "Name (A-Z)" },
  { value: "nameDesc", label: "Name (Z-A)" },
  { value: "modifiedDesc", label: "Modified (Newest)" },
  { value: "modifiedAsc", label: "Modified (Oldest)" },
];

export interface SidebarProps {
  vault: VaultInfo | null;
  recentVaults: RecentVaultInfo[];
  tree: TreeNode[];
  sortOrder: SortOrder;
  activeFilePath: string | null;
  selectedFolderPath: string | null;
  expandedFolders: Record<string, boolean>;
  renamingPath: string | null;
  revealTarget: RevealTarget | null;
  errorMessage: string | null;
  settingsOpen: boolean;
  onDismissError: () => void;
  onOpenVault: () => void;
  onOpenRecentVault: (id: string) => void;
  onCloseVault: () => void;
  onOpenSettings: () => void;
  onCreateSmartNote: (parentPath: string | null) => void;
  onCreateNewFolder: (parentPath: string | null) => void;
  onChangeSortOrder: (order: SortOrder) => void;
  onToggleCollapseExpand: () => void;
  onCollapseAll: () => void;
  onRevealActiveFile: () => void;
  onToggleFolder: (folderPath: string) => void;
  onSelectFolder: (folderPath: string | null) => void;
  onOpenFile: (filePath: string, options?: OpenFileOptions) => void;
  onSplitFile: (filePath: string, direction: SplitDirection) => void;
  onStartRename: (relativePath: string) => void;
  onCancelRename: () => void;
  onRenameEntry: (relativePath: string, newName: string) => Promise<void>;
  onDuplicateNote: (relativePath: string) => void;
  onRequestMergeNote: (relativePath: string) => void;
  onRevealInFileManager: (relativePath: string) => void;
  onTrashEntry: (relativePath: string) => Promise<void>;
}

export function Sidebar({
  vault,
  recentVaults,
  tree,
  sortOrder,
  activeFilePath,
  selectedFolderPath,
  expandedFolders,
  renamingPath,
  revealTarget,
  errorMessage,
  settingsOpen,
  onDismissError,
  onOpenVault,
  onOpenRecentVault,
  onCloseVault,
  onOpenSettings,
  onCreateSmartNote,
  onCreateNewFolder,
  onChangeSortOrder,
  onToggleCollapseExpand,
  onCollapseAll,
  onRevealActiveFile,
  onToggleFolder,
  onSelectFolder,
  onOpenFile,
  onSplitFile,
  onStartRename,
  onCancelRename,
  onRenameEntry,
  onDuplicateNote,
  onRequestMergeNote,
  onRevealInFileManager,
  onTrashEntry,
}: SidebarProps) {
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const skipTriggerClickRef = useRef<string | null>(null);
  const mod = modKeyLabel();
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

  const openVaultSwitcherMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (skipTriggerClickRef.current === "vault-switcher") {
      skipTriggerClickRef.current = null;
      return;
    }
    if (recentVaults.length === 0) {
      onOpenVault();
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const items: ContextMenuEntry[] = recentVaults.map((item) => ({
      kind: "item",
      id: `recent-${item.id}`,
      label: item.parentHint ? `${item.name} (${item.parentHint})` : item.name,
      onSelect: () => onOpenRecentVault(item.id),
    }));
    items.push({ kind: "separator", id: "sep-vault-actions" });
    items.push({
      kind: "item",
      id: "open-vault-folder",
      label: "Open Vault Folder...",
      onSelect: onOpenVault,
    });
    if (vault) {
      items.push({
        kind: "item",
        id: "close-vault",
        label: "Close Vault",
        onSelect: onCloseVault,
      });
    }
    setContextMenu({
      id: "vault-switcher",
      x: rect.left,
      y: rect.top - 4,
      placement: "above",
      label: "Switch vault",
      items,
    });
  };

  const handleNodeContextMenu = useCallback(
    (node: TreeNode, x: number, y: number) => {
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
      expandedFolders,
      onCreateNewFolder,
      onCreateSmartNote,
      onDuplicateNote,
      onOpenFile,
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
    <aside className="sidebar" aria-label="Vault Explorer">
      <div className="sidebar-header">
        <span className="sidebar-header-title">Explorer</span>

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
        className="sidebar-content"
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
            onSelectFolder={onSelectFolder}
            onOpenFile={onOpenFile}
            onStartRename={onStartRename}
            onCancelRename={onCancelRename}
            onCommitRename={onRenameEntry}
            onTrashEntry={onTrashEntry}
            onNodeContextMenu={handleNodeContextMenu}
          />
        )}
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className="vault-switcher"
          onMouseDown={() => handleTriggerMouseDown("vault-switcher")}
          onClick={openVaultSwitcherMenu}
          title={vault ? `Switch vault (${vault.name})` : "Open Vault Folder"}
        >
          <VaultIcon className="vault-switcher-icon" />
          <span className="vault-switcher-name">
            {vault ? vault.name : "Open Vault..."}
          </span>
        </button>

        <button
          type="button"
          className={`sidebar-footer-btn${settingsOpen ? " is-active" : ""}`}
          aria-pressed={settingsOpen}
          aria-label="Open Settings"
          title={`Settings (${mod}+,)`}
          onClick={onOpenSettings}
        >
          <SettingsIcon />
        </button>
      </div>

      <ContextMenu menu={contextMenu} onClose={closeMenu} />
    </aside>
  );
}
