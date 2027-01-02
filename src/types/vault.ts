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

export type AppLanguage =
  | "auto"
  | "en"
  | "tr"
  | "es"
  | "ru"
  | "de"
  | "fr"
  | "it";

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
  language: AppLanguage;
  autoTrashUnusedAttachments: boolean;
  unusedAttachmentGraceMinutes: number;
  checkUpdatesOnStartup: boolean;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
}

export type ThemeMode = "dark" | "light" | "system";
export type DarkSurface =
  | "classic"
  | "midnight"
  | "slate"
  | "nord"
  | "gruvbox"
  | "forest";
export type LightSurface = "paper" | "sepia";

/** Per-vault appearance (`.inktine/theme.json`). */
export interface VaultTheme {
  mode: ThemeMode;
  darkSurface: DarkSurface;
  lightSurface: LightSurface;
  useCustomAccent: boolean;
  accentColor: string;
  editorFontSize: number;
  enabledSnippets: string[];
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

/** Per-vault split layout stored in `.inktine/layout.json`. */
export interface VaultLayout {
  version: number;
  root: PersistedLayoutNode;
  focusedPaneId: string;
}

export interface VaultSearchQuery {
  query: string;
  caseSensitive?: boolean;
  useRegex?: boolean;
  pathFilter?: string | null;
  tagFilter?: string | null;
  maxResults?: number;
}

export interface SearchLineMatch {
  lineNumber: number;
  lineText: string;
  matchStart: number;
  matchEnd: number;
  offset: number;
}

export interface SearchFileResult {
  relativePath: string;
  name: string;
  matches: SearchLineMatch[];
  totalMatches: number;
}

export interface VaultSearchResponse {
  files: SearchFileResult[];
  totalFiles: number;
  totalMatches: number;
  truncated: boolean;
}

export interface BacklinkItem {
  sourcePath: string;
  sourceName: string;
  lineNumber: number;
  lineText: string;
  rawLink: string;
  heading?: string;
}

export interface UnlinkedMentionItem {
  sourcePath: string;
  sourceName: string;
  lineNumber: number;
  lineText: string;
  matchStart: number;
  matchEnd: number;
}

export interface OutgoingLinkItem {
  rawTarget: string;
  resolvedPath?: string;
  heading?: string;
  alias?: string;
  lineNumber: number;
}

export interface NoteBacklinksResponse {
  linked: BacklinkItem[];
  unlinked: UnlinkedMentionItem[];
  outgoing: OutgoingLinkItem[];
}

export interface TagCountEntry {
  tag: string;
  count: number;
  files: string[];
}

export interface WikilinkCandidate {
  relativePath: string;
  stem: string;
  headings: string[];
}

export interface GraphNode {
  id: string;
  label: string;
  exists: boolean;
  degree: number;
  tags: string[];
  isCenter: boolean;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface VaultGraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface RewrittenWikilinkFile {
  relativePath: string;
  replacements: number;
  previousContent?: string;
  updatedContent?: string;
}

export interface WikilinkRewriteResult {
  updatedFiles: RewrittenWikilinkFile[];
  totalReplacements: number;
}

export type InksyncAuthMode = "system" | "httpsToken";

export interface InksyncConflictEntry {
  relativePath: string;
  conflictCopyPath: string;
  detectedAtMs: number;
}

export interface InksyncConfig {
  enabled: boolean;
  remoteUrl: string;
  branch: string;
  authMode: InksyncAuthMode;
  autoSyncOnOpen: boolean;
  autoSyncIntervalMinutes: number;
  deviceName: string;
  rememberPassphrase: boolean;
  lastSyncedAtMs?: number;
  lastSyncedCommit?: string;
  lastError?: string;
  lastConflicts: InksyncConflictEntry[];
}

export interface InksyncStatus {
  gitAvailable: boolean;
  gitVersion?: string;
  config: InksyncConfig;
  hasSavedPassphrase: boolean;
  hasSavedToken: boolean;
}

export interface InksyncSetupRequest {
  remoteUrl: string;
  branch: string;
  authMode: InksyncAuthMode;
  httpsToken: string | null;
  passphrase: string;
  rememberPassphrase: boolean;
  autoSyncOnOpen: boolean;
  autoSyncIntervalMinutes: number;
  deviceName: string | null;
}

export interface InksyncPreferencesPatch {
  autoSyncOnOpen: boolean;
  autoSyncIntervalMinutes: number;
  deviceName: string;
  authMode: InksyncAuthMode;
  httpsToken: string | null;
}

export interface InksyncRunResult {
  status: InksyncStatus;
  pushed: boolean;
  pulledFiles: string[];
  pushedFiles: string[];
  deletedLocalFiles: string[];
  deletedRemoteFiles: string[];
  conflicts: InksyncConflictEntry[];
  bookmarksChanged: boolean;
  snippetsChanged: boolean;
  vaultSettingsChanged: boolean;
  totalSyncedFiles: number;
  initializedRemote: boolean;
}
