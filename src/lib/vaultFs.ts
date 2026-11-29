import { invoke } from "@tauri-apps/api/core";
import type { TreeNode, VaultInfo, VaultSettings } from "../types/vault";

export const vaultFs = {
  getAppState(): Promise<VaultInfo | null> {
    return invoke<VaultInfo | null>("get_app_state");
  },

  pickAndOpenVault(): Promise<VaultInfo | null> {
    return invoke<VaultInfo | null>("pick_and_open_vault");
  },

  closeVault(): Promise<void> {
    return invoke<void>("close_vault");
  },

  listVaultTree(): Promise<TreeNode[]> {
    return invoke<TreeNode[]>("list_vault_tree");
  },

  readNote(relativePath: string): Promise<string> {
    return invoke<string>("read_note", { relativePath });
  },

  writeNote(relativePath: string, content: string): Promise<void> {
    return invoke<void>("write_note", { relativePath, content });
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

  deleteEntry(relativePath: string): Promise<void> {
    return invoke<void>("delete_entry", { relativePath });
  },

  readVaultSettings(): Promise<VaultSettings> {
    return invoke<VaultSettings>("read_vault_settings");
  },

  writeVaultSettings(settings: VaultSettings): Promise<VaultSettings> {
    return invoke<VaultSettings>("write_vault_settings", { settings });
  },
};

export function joinRelativePath(parentPath: string | null, name: string): string {
  const cleanName = name.trim();
  if (!parentPath) {
    return cleanName;
  }
  return `${parentPath}/${cleanName}`;
}

export function parentRelativePath(relativePath: string): string | null {
  const idx = relativePath.lastIndexOf("/");
  if (idx <= 0) {
    return null;
  }
  return relativePath.slice(0, idx);
}

export function baseNameFromRelativePath(relativePath: string): string {
  const idx = relativePath.lastIndexOf("/");
  return idx === -1 ? relativePath : relativePath.slice(idx + 1);
}

export function replaceBaseName(relativePath: string, newName: string): string {
  const parent = parentRelativePath(relativePath);
  return joinRelativePath(parent, newName);
}

export function ensureNoteExtension(name: string, defaultExt = "md"): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.includes(".")) {
    return trimmed;
  }
  return `${trimmed}.${defaultExt}`;
}

export function isSameOrDescendantPath(targetPath: string, deletedPath: string): boolean {
  return targetPath === deletedPath || targetPath.startsWith(`${deletedPath}/`);
}

export function remapRenamedPath(
  candidatePath: string,
  oldPrefix: string,
  newPrefix: string,
): string {
  if (candidatePath === oldPrefix) {
    return newPrefix;
  }
  if (candidatePath.startsWith(`${oldPrefix}/`)) {
    return `${newPrefix}${candidatePath.slice(oldPrefix.length)}`;
  }
  return candidatePath;
}
