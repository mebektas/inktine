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

export interface NoteFileContent {
  content: string;
  hash: string;
  modifiedMs?: number;
}

export interface WriteNoteResult {
  hash: string;
  modifiedMs?: number;
  conflict: boolean;
}

export interface TrashedEntryInfo {
  relativePath: string;
  deletedAtSec: number;
}

export interface SpotlightFileEntry {
  relativePath: string;
  name: string;
  modifiedMs?: number;
  tags: string[];
}

export interface VaultSpotlightIndex {
  files: SpotlightFileEntry[];
  folders: string[];
}

export interface VaultFsChangeBatch {
  treeChanged: boolean;
  modifiedFiles: string[];
  deletedFiles: string[];
  bookmarksChanged: boolean;
  snippetsChanged: boolean;
}

export interface BookmarkLeafItem {
  kind: NodeKind;
  relativePath: string;
  title?: string;
}

export interface BookmarkGroupItem {
  kind: "group";
  id: string;
  title: string;
  items: BookmarkItem[];
}

export type BookmarkItem = BookmarkLeafItem | BookmarkGroupItem;

export interface VaultBookmarks {
  version: number;
  items: BookmarkItem[];
}

export type SortOrder = "nameAsc" | "nameDesc" | "modifiedDesc" | "modifiedAsc";

export interface UnusedAttachmentInfo {
  relativePath: string;
  byteLength: number;
}

export interface UnusedAttachmentsReport {
  files: UnusedAttachmentInfo[];
  totalBytes: number;
}

export interface TrashUnusedAttachmentsResult {
  trashedCount: number;
  freedBytes: number;
  failedCount: number;
}

export interface OsDragStatePayload {
  active: boolean;
  x: number;
  y: number;
}

export interface OsFileDropPayload {
  dropId: string;
  x: number;
  y: number;
  fileCount: number;
}

export interface ConsumeDroppedAttachmentsResult {
  savedPaths: string[];
  errors: string[];
}

export interface VaultSettings {
  defaultNoteExtension: string;
  sortOrder: SortOrder;
  showHiddenFiles: boolean;
  showAttachmentsFolder: boolean;
  excludedFolders: string[];
}

export interface RecentVaultInfo {
  id: string;
  name: string;
  parentHint: string;
}

export interface EditorSettings {
  fontFamily: string;
  readableLineWidth: boolean;
  lineHeight: number;
  tabSize: number;
  autoPairBrackets: boolean;
  wrapSelection: boolean;
  showInlineTitle: boolean;
}

/** Global settings (`app_config_dir/settings.json`). Absolute vault paths never cross IPC. */
export interface AppSettings {
  zoomLevel: number;
  swapSidebars: boolean;
  sidebarOpen: boolean;
  rightPanelOpen: boolean;
  leftSidebarWidth: number;
  rightPanelWidth: number;
  leftSidebarPanels: string[];
  rightSidebarPanels: string[];
  recentVaults: RecentVaultInfo[];
  keybindings: KeybindingsMap;
  editor: EditorSettings;
}

export type ThemeMode = "dark" | "light" | "system";
export type DarkSurface = "classic" | "midnight" | "slate";

/** Per-vault appearance (`.vaultn/theme.json`). */
export interface VaultTheme {
  mode: ThemeMode;
  darkSurface: DarkSurface;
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

export type ExternalConflictKind = "modified" | "deleted";

export interface DocumentState {
  relativePath: string;
  content: string;
  savedContent: string;
  lastKnownHash: string | null;
  lastKnownMtime: number | null;
  externalConflict: ExternalConflictKind | null;
  isLoading: boolean;
  /** A note that failed to load must never be written back (it would truncate the file). */
  loadFailed: boolean;
  saveStatus: SaveStatus;
  errorMessage: string | null;
}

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
