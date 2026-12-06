export interface VaultInfo {
  name: string;
}

export type NodeKind = "folder" | "file";

export interface TreeNode {
  name: string;
  relativePath: string;
  kind: NodeKind;
  modifiedMs?: number;
  children?: TreeNode[];
}

export type SortOrder = "nameAsc" | "nameDesc" | "modifiedDesc" | "modifiedAsc";

export interface VaultSettings {
  defaultNoteExtension: string;
  sortOrder: SortOrder;
  showHiddenFiles: boolean;
  excludedFolders: string[];
}

export interface RecentVaultInfo {
  id: string;
  name: string;
  parentHint: string;
}

/** Global settings (`app_config_dir/settings.json`). Absolute vault paths never cross IPC. */
export interface AppSettings {
  zoomLevel: number;
  swapSidebars: boolean;
  sidebarOpen: boolean;
  rightPanelOpen: boolean;
  leftSidebarWidth: number;
  rightPanelWidth: number;
  recentVaults: RecentVaultInfo[];
}

export type ThemeMode = "dark" | "light" | "system";

/** Per-vault appearance (`.vaultn/theme.json`). */
export interface VaultTheme {
  mode: ThemeMode;
  useCustomAccent: boolean;
  accentColor: string;
  editorFontSize: number;
  disabledSnippets: string[];
}

export interface CssSnippet {
  name: string;
  content: string;
  error: string | null;
}

/** Command id -> shortcut (e.g. `"file.save": "Mod+KeyS"`). */
export type KeybindingsMap = Record<string, string>;

export type SaveStatus = "saved" | "dirty" | "saving" | "error";

export interface DocumentState {
  relativePath: string;
  content: string;
  savedContent: string;
  isLoading: boolean;
  /** A note that failed to load must never be written back (it would truncate the file). */
  loadFailed: boolean;
  saveStatus: SaveStatus;
  errorMessage: string | null;
}

export type BuiltinViewType = "welcome" | "markdown" | "settings";

export type PersistedSplitDirection = "horizontal" | "vertical";

export interface PersistedPaneTab {
  id: string;
  viewType: string;
  resourceId: string;
  title: string;
  pinned?: boolean;
}

export type PersistedLayoutNode =
  | {
      kind: "leaf";
      id: string;
      tabs: PersistedPaneTab[];
      activeTabId: string | null;
    }
  | {
      kind: "split";
      id: string;
      direction: PersistedSplitDirection;
      sizes: number[];
      children: PersistedLayoutNode[];
    };

/** Per-vault split layout stored in `.vaultn/layout.json`. */
export interface VaultLayout {
  version: number;
  root: PersistedLayoutNode;
  focusedPaneId: string;
}
