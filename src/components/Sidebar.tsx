import { modKeyLabel } from "../lib/platform";
import type { TreeNode, VaultInfo } from "../types/vault";
import {
  FileTree,
  type OpenFileOptions,
  type PendingCreate,
} from "./FileTree";
import {
  CloseIcon,
  NewFileIcon,
  NewFolderIcon,
  RefreshIcon,
  SettingsIcon,
  VaultIcon,
} from "./Icons";

interface SidebarProps {
  vault: VaultInfo | null;
  tree: TreeNode[];
  activeFilePath: string | null;
  selectedFolderPath: string | null;
  expandedFolders: Record<string, boolean>;
  pendingCreate: PendingCreate | null;
  errorMessage: string | null;
  settingsOpen: boolean;
  onDismissError: () => void;
  onOpenVault: () => void;
  onOpenSettings: () => void;
  onRefreshTree: () => void;
  onStartCreate: (kind: "note" | "folder") => void;
  onSubmitCreate: (name: string) => void;
  onCancelCreate: () => void;
  onToggleFolder: (folderPath: string) => void;
  onSelectFolder: (folderPath: string | null) => void;
  onOpenFile: (filePath: string, options?: OpenFileOptions) => void;
  onRenameEntry: (relativePath: string, newName: string) => Promise<void>;
  onDeleteEntry: (relativePath: string) => Promise<void>;
}

export function Sidebar({
  vault,
  tree,
  activeFilePath,
  selectedFolderPath,
  expandedFolders,
  pendingCreate,
  errorMessage,
  settingsOpen,
  onDismissError,
  onOpenVault,
  onOpenSettings,
  onRefreshTree,
  onStartCreate,
  onSubmitCreate,
  onCancelCreate,
  onToggleFolder,
  onSelectFolder,
  onOpenFile,
  onRenameEntry,
  onDeleteEntry,
}: SidebarProps) {
  const mod = modKeyLabel();

  return (
    <aside className="sidebar" aria-label="Vault Explorer">
      <div className="sidebar-header">
        <span className="sidebar-header-title">Explorer</span>

        <div className="sidebar-actions">
          <button
            type="button"
            className="icon-btn"
            disabled={!vault}
            onClick={() => onStartCreate("note")}
            title="New Note"
            aria-label="New Note"
          >
            <NewFileIcon />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!vault}
            onClick={() => onStartCreate("folder")}
            title="New Folder"
            aria-label="New Folder"
          >
            <NewFolderIcon />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!vault}
            onClick={onRefreshTree}
            title="Refresh"
            aria-label="Refresh Explorer"
          >
            <RefreshIcon />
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
        ) : tree.length === 0 && !pendingCreate ? (
          <div className="sidebar-empty">
            <span>This vault is empty.</span>
            <button
              type="button"
              className="btn"
              onClick={() => onStartCreate("note")}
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
            pendingCreate={pendingCreate}
            onToggleFolder={onToggleFolder}
            onSelectFolder={onSelectFolder}
            onOpenFile={onOpenFile}
            onSubmitCreate={onSubmitCreate}
            onCancelCreate={onCancelCreate}
            onRenameEntry={onRenameEntry}
            onDeleteEntry={onDeleteEntry}
          />
        )}
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          className="vault-switcher"
          onClick={onOpenVault}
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
    </aside>
  );
}
