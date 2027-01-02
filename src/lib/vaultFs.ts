import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppSettings,
  ConsumeDroppedAttachmentsResult,
  CssSnippet,
  InksyncPreferencesPatch,
  InksyncRunResult,
  InksyncSetupRequest,
  InksyncStatus,
  NoteBacklinksResponse,
  NoteFileContent,
  OsDragStatePayload,
  OsFileDropPayload,
  TagCountEntry,
  TrashUnusedAttachmentsResult,
  TrashedEntryInfo,
  TreeNode,
  UnusedAttachmentsReport,
  UpdateCheckResult,
  VaultBookmarks,
  VaultFsChangeBatch,
  VaultGraphData,
  VaultInfo,
  VaultLayout,
  VaultSearchQuery,
  VaultSearchResponse,
  VaultSettings,
  VaultSpotlightIndex,
  VaultTheme,
  WikilinkCandidate,
  WikilinkRewriteResult,
  WriteNoteResult,
} from "../types/vault";

function hasTauriInternals(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window
  );
}

/** Single IPC surface for all filesystem and settings access. */
export const vaultFs = {
  getAppState(): Promise<VaultInfo | null> {
    return invoke<VaultInfo | null>("get_app_state");
  },

  pickAndOpenVault(): Promise<VaultInfo | null> {
    return invoke<VaultInfo | null>("pick_and_open_vault");
  },

  createAndOpenVault(vaultName: string): Promise<VaultInfo | null> {
    return invoke<VaultInfo | null>("create_and_open_vault", { vaultName });
  },

  openRecentVault(id: string): Promise<VaultInfo> {
    return invoke<VaultInfo>("open_recent_vault", { id });
  },

  removeRecentVault(id: string): Promise<AppSettings> {
    return invoke<AppSettings>("remove_recent_vault", { id });
  },

  closeVault(): Promise<void> {
    return invoke<void>("close_vault");
  },

  listVaultTree(): Promise<TreeNode[]> {
    return invoke<TreeNode[]>("list_vault_tree");
  },

  readNote(relativePath: string): Promise<NoteFileContent> {
    return invoke<NoteFileContent>("read_note", { relativePath });
  },

  writeNote(
    relativePath: string,
    content: string,
    expectedHash?: string | null,
  ): Promise<WriteNoteResult> {
    return invoke<WriteNoteResult>("write_note", {
      relativePath,
      content,
      expectedHash: expectedHash ?? null,
    });
  },

  recreateNote(
    relativePath: string,
    content: string,
  ): Promise<WriteNoteResult> {
    return invoke<WriteNoteResult>("recreate_note", { relativePath, content });
  },

  saveAttachment(fileName: string, data: Uint8Array): Promise<string> {
    return invoke<string>("save_attachment", {
      fileName,
      data: Array.from(data),
    });
  },

  consumeDroppedAttachments(dropId: string): Promise<ConsumeDroppedAttachmentsResult> {
    return invoke<ConsumeDroppedAttachmentsResult>("consume_dropped_attachments", {
      dropId,
    });
  },

  importClipboardFiles(): Promise<ConsumeDroppedAttachmentsResult> {
    return invoke<ConsumeDroppedAttachmentsResult>("import_clipboard_files");
  },

  readBinaryFile(relativePath: string): Promise<ArrayBuffer> {
    return invoke<ArrayBuffer>("read_binary_file", { relativePath });
  },

  openAttachmentsFolder(): Promise<void> {
    return invoke<void>("open_attachments_folder");
  },

  scanUnusedAttachments(
    minAgeMinutes?: number,
  ): Promise<UnusedAttachmentsReport> {
    return invoke<UnusedAttachmentsReport>("scan_unused_attachments", {
      minAgeMinutes: minAgeMinutes ?? null,
    });
  },

  trashUnusedAttachments(
    minAgeMinutes?: number,
  ): Promise<TrashUnusedAttachmentsResult> {
    return invoke<TrashUnusedAttachmentsResult>("trash_unused_attachments", {
      minAgeMinutes: minAgeMinutes ?? null,
    });
  },

  createNote(relativePath: string): Promise<TreeNode> {
    return invoke<TreeNode>("create_note", { relativePath });
  },

  createFolder(relativePath: string): Promise<TreeNode> {
    return invoke<TreeNode>("create_folder", { relativePath });
  },

  renameEntry(fromRelativePath: string, toRelativePath: string): Promise<string> {
    return invoke<string>("rename_entry", { fromRelativePath, toRelativePath });
  },

  moveEntry(sourceRelPath: string, targetDirRelPath: string): Promise<string> {
    return invoke<string>("move_entry", { sourceRelPath, targetDirRelPath });
  },

  trashEntry(relPath: string): Promise<TrashedEntryInfo> {
    return invoke<TrashedEntryInfo>("trash_entry", { relPath });
  },

  restoreTrashedEntry(relPath: string, deletedAtSec: number): Promise<string> {
    return invoke<string>("restore_trashed_entry", { relPath, deletedAtSec });
  },

  deleteEntryPermanently(relPath: string): Promise<void> {
    return invoke<void>("delete_entry_permanently", { relPath });
  },

  duplicateNote(relPath: string): Promise<string> {
    return invoke<string>("duplicate_note", { relPath });
  },

  mergeNotes(sourceRelPath: string, targetRelPath: string): Promise<TrashedEntryInfo> {
    return invoke<TrashedEntryInfo>("merge_notes", { sourceRelPath, targetRelPath });
  },

  revealInFileManager(relPath: string): Promise<void> {
    return invoke<void>("reveal_in_file_manager", { relPath });
  },

  getEntryAbsolutePath(relPath: string): Promise<string> {
    return invoke<string>("get_entry_absolute_path", { relPath });
  },

  openExternalUrl(url: string): Promise<void> {
    return invoke<void>("open_external_url", { url });
  },

  checkForUpdates(): Promise<UpdateCheckResult> {
    return invoke<UpdateCheckResult>("check_for_updates");
  },

  readVaultSettings(): Promise<VaultSettings> {
    return invoke<VaultSettings>("read_vault_settings");
  },

  writeVaultSettings(settings: VaultSettings): Promise<VaultSettings> {
    return invoke<VaultSettings>("write_vault_settings", { settings });
  },

  readAppSettings(): Promise<AppSettings> {
    return invoke<AppSettings>("read_app_settings");
  },

  writeAppSettings(settings: AppSettings): Promise<AppSettings> {
    return invoke<AppSettings>("write_app_settings", { settings });
  },

  setWindowZoom(zoom: number): Promise<number> {
    return invoke<number>("set_window_zoom", { zoom });
  },

  saveWindowState(): Promise<void> {
    return invoke<void>("save_window_state");
  },

  readVaultTheme(): Promise<VaultTheme> {
    return invoke<VaultTheme>("read_vault_theme");
  },

  writeVaultTheme(theme: VaultTheme): Promise<VaultTheme> {
    return invoke<VaultTheme>("write_vault_theme", { theme });
  },

  readVaultLayout(): Promise<VaultLayout> {
    return invoke<VaultLayout>("read_vault_layout");
  },

  writeVaultLayout(layout: VaultLayout): Promise<VaultLayout> {
    return invoke<VaultLayout>("write_vault_layout", { layout });
  },

  loadBookmarks(): Promise<VaultBookmarks> {
    return invoke<VaultBookmarks>("load_bookmarks");
  },

  saveBookmarks(bookmarks: VaultBookmarks): Promise<VaultBookmarks> {
    return invoke<VaultBookmarks>("save_bookmarks", { bookmarks });
  },

  listCssSnippets(): Promise<CssSnippet[]> {
    return invoke<CssSnippet[]>("list_css_snippets");
  },

  listSystemFonts(): Promise<string[]> {
    return invoke<string[]>("list_system_fonts");
  },

  scanVaultSpotlightIndex(): Promise<VaultSpotlightIndex> {
    return invoke<VaultSpotlightIndex>("scan_vault_spotlight_index");
  },

  scanSpotlightFileTags(relativePath: string): Promise<string[]> {
    return invoke<string[]>("scan_spotlight_file_tags", { relativePath });
  },

  searchVault(query: VaultSearchQuery): Promise<VaultSearchResponse> {
    return invoke<VaultSearchResponse>("search_vault", { query });
  },

  getNoteBacklinks(
    relativePath: string,
    includeUnlinked = false,
  ): Promise<NoteBacklinksResponse> {
    return invoke<NoteBacklinksResponse>("get_note_backlinks", {
      relativePath,
      includeUnlinked,
    });
  },

  getVaultTags(): Promise<TagCountEntry[]> {
    return invoke<TagCountEntry[]>("get_vault_tags");
  },

  getWikilinkCandidates(): Promise<WikilinkCandidate[]> {
    return invoke<WikilinkCandidate[]>("get_wikilink_candidates");
  },

  getVaultGraph(options: {
    centerPath?: string | null;
    depth?: number;
    includeOrphans?: boolean;
    tagFilter?: string | null;
    queryFilter?: string | null;
  } = {}): Promise<VaultGraphData> {
    return invoke<VaultGraphData>("get_vault_graph", {
      centerPath: options.centerPath ?? null,
      depth: options.depth ?? 1,
      includeOrphans: options.includeOrphans ?? true,
      tagFilter: options.tagFilter ?? null,
      queryFilter: options.queryFilter ?? null,
    });
  },

  rewriteWikilinksForMove(
    fromRelativePath: string,
    toRelativePath: string,
  ): Promise<WikilinkRewriteResult> {
    return invoke<WikilinkRewriteResult>("rewrite_wikilinks_for_move", {
      fromRelativePath,
      toRelativePath,
    });
  },

  getInksyncStatus(): Promise<InksyncStatus> {
    return invoke<InksyncStatus>("get_inksync_status");
  },

  setupAndSyncInksync(request: InksyncSetupRequest): Promise<InksyncRunResult> {
    return invoke<InksyncRunResult>("setup_and_sync_inksync", { request });
  },

  syncNowInksync(options?: {
    passphrase?: string | null;
    rememberPassphrase?: boolean | null;
  }): Promise<InksyncRunResult> {
    return invoke<InksyncRunResult>("sync_now_inksync", {
      passphrase: options?.passphrase ?? null,
      rememberPassphrase: options?.rememberPassphrase ?? null,
    });
  },

  updateInksyncPreferences(
    patch: InksyncPreferencesPatch,
  ): Promise<InksyncStatus> {
    return invoke<InksyncStatus>("update_inksync_preferences", { patch });
  },

  forgetInksyncPassphrase(): Promise<InksyncStatus> {
    return invoke<InksyncStatus>("forget_inksync_passphrase");
  },

  disconnectInksync(): Promise<InksyncStatus> {
    return invoke<InksyncStatus>("disconnect_inksync");
  },

  async subscribeVaultFsChanged(
    onBatch: (batch: VaultFsChangeBatch) => void,
  ): Promise<() => void> {
    if (!hasTauriInternals()) {
      return () => {};
    }
    try {
      return await listen<VaultFsChangeBatch>("vault:fs-changed", (event) => {
        onBatch(event.payload);
      });
    } catch {
      return () => {};
    }
  },

  async subscribeOsDragState(
    onDragState: (payload: OsDragStatePayload) => void,
  ): Promise<() => void> {
    if (!hasTauriInternals()) {
      return () => {};
    }
    try {
      return await listen<OsDragStatePayload>("inktine://os-drag-state", (event) => {
        onDragState(event.payload);
      });
    } catch {
      return () => {};
    }
  },

  async subscribeOsFileDrop(
    onDrop: (payload: OsFileDropPayload) => void,
  ): Promise<() => void> {
    if (!hasTauriInternals()) {
      return () => {};
    }
    try {
      return await listen<OsFileDropPayload>("inktine://os-file-drop", (event) => {
        onDrop(event.payload);
      });
    } catch {
      return () => {};
    }
  },
};

export type VaultFsApi = typeof vaultFs;
