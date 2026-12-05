import type { VaultFsApi } from "../lib/vaultFs";
import type {
  AppSettings,
  CssSnippet,
  TreeNode,
  VaultInfo,
  VaultLayout,
  VaultSettings,
  VaultTheme,
} from "../types/vault";
import type { VaultnEventBus } from "./eventBus";

/**
 * Single mutation gateway for vault operations.
 * Every write/state change flows through `vaultFs` and broadcasts on `eventBus`.
 */
export class VaultService {
  constructor(
    private readonly fs: VaultFsApi,
    private readonly eventBus: VaultnEventBus,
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

  async closeVault(): Promise<void> {
    await this.fs.closeVault();
    this.eventBus.emit("vault:closed", {});
  }

  async refreshTree(): Promise<TreeNode[]> {
    const tree = await this.fs.listVaultTree();
    this.eventBus.emit("tree:refreshed", { tree });
    return tree;
  }

  readNote(relativePath: string): Promise<string> {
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

  async saveNote(relativePath: string, content: string): Promise<void> {
    await this.fs.writeNote(relativePath, content);
    this.eventBus.emit("file:saved", { relativePath, content });
  }

  async renameEntry(fromPath: string, toPath: string): Promise<string> {
    const canonicalToPath = await this.fs.renameEntry(fromPath, toPath);
    this.eventBus.emit("file:moved", { fromPath, toPath: canonicalToPath });
    return canonicalToPath;
  }

  async deleteEntry(relativePath: string): Promise<void> {
    await this.fs.deleteEntry(relativePath);
    this.eventBus.emit("file:deleted", { relativePath });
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

  listCssSnippets(): Promise<CssSnippet[]> {
    return this.fs.listCssSnippets();
  }
}
