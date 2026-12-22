import type { VaultFsApi } from "../lib/vaultFs";
import type {
  AppSettings,
  CssSnippet,
  NoteFileContent,
  TrashedEntryInfo,
  TreeNode,
  VaultBookmarks,
  VaultInfo,
  VaultLayout,
  VaultSettings,
  VaultSpotlightIndex,
  VaultTheme,
  WriteNoteResult,
} from "../types/vault";
import type { ScriptionEventBus } from "./eventBus";

/**
 * Single mutation gateway for vault operations.
 * Every write/state change flows through `vaultFs` and broadcasts on `eventBus`.
 */
export class VaultService {
  constructor(
    private readonly fs: VaultFsApi,
    private readonly eventBus: ScriptionEventBus,
  ) {}

  async openVault(): Promise<VaultInfo | null> {
    const vault = await this.fs.getAppState();
    if (vault) {
      this.eventBus.emit("vault:opened", { vault });
    }
    return vault;
  }

  async pickAndOpenVault(): Promise<VaultInfo | null> {
    const vault = await this.fs.pickAndOpenVault();
    if (vault) {
      this.eventBus.emit("vault:opened", { vault });
    }
    return vault;
  }

  async createAndOpenVault(vaultName: string): Promise<VaultInfo | null> {
    const vault = await this.fs.createAndOpenVault(vaultName);
    if (vault) {
      this.eventBus.emit("vault:opened", { vault });
    }
    return vault;
  }

  async openRecentVault(id: string): Promise<VaultInfo> {
    const vault = await this.fs.openRecentVault(id);
    this.eventBus.emit("vault:opened", { vault });
    return vault;
  }

  async removeRecentVault(id: string): Promise<AppSettings> {
    const settings = await this.fs.removeRecentVault(id);
    this.eventBus.emit("settings:app-changed", { settings });
    return settings;
  }

  async closeVault(): Promise<void> {
    await this.fs.closeVault();
    this.eventBus.emit("vault:closed", {});
  }

  async refreshTree(): Promise<TreeNode[]> {
    const tree = await this.fs.listVaultTree();
    this.eventBus.emit("tree:refreshed", { tree });
    return tree;
  }

  readNote(relativePath: string): Promise<NoteFileContent> {
    return this.fs.readNote(relativePath);
  }

  async createNote(relativePath: string): Promise<TreeNode> {
    const node = await this.fs.createNote(relativePath);
    this.eventBus.emit("file:created", { node });
    return node;
  }

  async createFolder(relativePath: string): Promise<TreeNode> {
    const node = await this.fs.createFolder(relativePath);
    this.eventBus.emit("file:created", { node });
    return node;
  }

  async saveNote(
    relativePath: string,
    content: string,
    expectedHash?: string | null,
  ): Promise<WriteNoteResult> {
    const result = await this.fs.writeNote(relativePath, content, expectedHash);
    if (!result.conflict) {
      this.eventBus.emit("file:saved", { relativePath, content });
    }
    return result;
  }

  async recreateNote(
    relativePath: string,
    content: string,
  ): Promise<WriteNoteResult> {
    const result = await this.fs.recreateNote(relativePath, content);
    this.eventBus.emit("file:saved", { relativePath, content });
    return result;
  }

  async renameEntry(fromPath: string, toPath: string): Promise<string> {
    const canonicalToPath = await this.fs.renameEntry(fromPath, toPath);
    this.eventBus.emit("file:moved", { fromPath, toPath: canonicalToPath });
    return canonicalToPath;
  }

  async moveEntry(sourceRelPath: string, targetDirRelPath: string): Promise<string> {
    const newPath = await this.fs.moveEntry(sourceRelPath, targetDirRelPath);
    this.eventBus.emit("file:moved", { fromPath: sourceRelPath, toPath: newPath });
    return newPath;
  }

  async trashEntry(relPath: string): Promise<TrashedEntryInfo> {
    const info = await this.fs.trashEntry(relPath);
    const resolvedPath = info?.relativePath ?? relPath;
    this.eventBus.emit("file:deleted", { relativePath: resolvedPath });
    return info ?? { relativePath: resolvedPath, deletedAtSec: Math.floor(Date.now() / 1000) };
  }

  async restoreTrashedEntry(relPath: string, deletedAtSec: number): Promise<string> {
    return this.fs.restoreTrashedEntry(relPath, deletedAtSec);
  }

  async deleteEntryPermanently(relPath: string): Promise<void> {
    await this.fs.deleteEntryPermanently(relPath);
    this.eventBus.emit("file:deleted", { relativePath: relPath });
  }

  duplicateNote(relPath: string): Promise<string> {
    return this.fs.duplicateNote(relPath);
  }

  async mergeNotes(sourceRelPath: string, targetRelPath: string): Promise<TrashedEntryInfo> {
    const info = await this.fs.mergeNotes(sourceRelPath, targetRelPath);
    const resolvedPath = info?.relativePath ?? sourceRelPath;
    this.eventBus.emit("file:deleted", { relativePath: resolvedPath });
    return info ?? { relativePath: resolvedPath, deletedAtSec: Math.floor(Date.now() / 1000) };
  }

  revealInFileManager(relPath: string): Promise<void> {
    return this.fs.revealInFileManager(relPath);
  }

  readVaultSettings(): Promise<VaultSettings> {
    return this.fs.readVaultSettings();
  }

  async writeVaultSettings(settings: VaultSettings): Promise<VaultSettings> {
    const saved = await this.fs.writeVaultSettings(settings);
    this.eventBus.emit("settings:vault-changed", { settings: saved });
    return saved;
  }

  readAppSettings(): Promise<AppSettings> {
    return this.fs.readAppSettings();
  }

  async writeAppSettings(settings: AppSettings): Promise<AppSettings> {
    const saved = await this.fs.writeAppSettings(settings);
    this.eventBus.emit("settings:app-changed", { settings: saved });
    return saved;
  }

  readVaultTheme(): Promise<VaultTheme> {
    return this.fs.readVaultTheme();
  }

  async writeVaultTheme(theme: VaultTheme): Promise<VaultTheme> {
    const saved = await this.fs.writeVaultTheme(theme);
    this.eventBus.emit("theme:changed", { theme: saved });
    return saved;
  }

  readVaultLayout(): Promise<VaultLayout> {
    return this.fs.readVaultLayout();
  }

  writeVaultLayout(layout: VaultLayout): Promise<VaultLayout> {
    return this.fs.writeVaultLayout(layout);
  }

  loadBookmarks(): Promise<VaultBookmarks> {
    return this.fs.loadBookmarks();
  }

  async saveBookmarks(bookmarks: VaultBookmarks): Promise<VaultBookmarks> {
    const saved = await this.fs.saveBookmarks(bookmarks);
    this.eventBus.emit("bookmarks:changed", { bookmarks: saved });
    return saved;
  }

  listCssSnippets(): Promise<CssSnippet[]> {
    return this.fs.listCssSnippets();
  }

  listSystemFonts(): Promise<string[]> {
    return this.fs.listSystemFonts();
  }

  scanVaultSpotlightIndex(): Promise<VaultSpotlightIndex> {
    return this.fs.scanVaultSpotlightIndex();
  }

  scanSpotlightFileTags(relativePath: string): Promise<string[]> {
    return this.fs.scanSpotlightFileTags(relativePath);
  }
}
