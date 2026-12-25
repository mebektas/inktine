import { useCallback, useRef, useState } from "react";
import { modKeyLabel } from "../lib/platform";
import type { RecentVaultInfo, VaultInfo } from "../types/vault";
import {
  ContextMenu,
  type ContextMenuEntry,
  type ContextMenuState,
} from "./ContextMenu";
import { GraphIcon, SettingsIcon, SyncIcon, VaultIcon } from "./Icons";

interface SidebarFooterProps {
  vault: VaultInfo | null;
  recentVaults: RecentVaultInfo[];
  settingsOpen: boolean;
  graphOpen: boolean;
  inksyncEnabled: boolean;
  inksyncSyncing: boolean;
  inksyncHasError: boolean;
  inksyncLocked: boolean;
  onOpenVault: () => void;
  onCreateVault: () => void;
  onOpenRecentVault: (id: string) => void;
  onCloseVault: () => void;
  onOpenGraph: () => void;
  onSyncNow: () => void;
  onOpenSettings: () => void;
}

export function SidebarFooter({
  vault,
  recentVaults,
  settingsOpen,
  graphOpen,
  inksyncEnabled,
  inksyncSyncing,
  inksyncHasError,
  inksyncLocked,
  onOpenVault,
  onCreateVault,
  onOpenRecentVault,
  onCloseVault,
  onOpenGraph,
  onSyncNow,
  onOpenSettings,
}: SidebarFooterProps) {
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const skipTriggerRef = useRef(false);
  const mod = modKeyLabel();

  const closeMenu = useCallback(() => setMenu(null), []);

  const openVaultSwitcherMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (skipTriggerRef.current) {
      skipTriggerRef.current = false;
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const items: ContextMenuEntry[] = recentVaults.map((item) => ({
      kind: "item",
      id: `recent-${item.id}`,
      label: item.parentHint ? `${item.name} (${item.parentHint})` : item.name,
      onSelect: () => onOpenRecentVault(item.id),
    }));
    if (recentVaults.length > 0) {
      items.push({ kind: "separator", id: "sep-vault-actions" });
    }
    items.push({
      kind: "item",
      id: "create-new-vault",
      label: "Create New Vault...",
      onSelect: onCreateVault,
    });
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
    setMenu({
      id: "vault-switcher",
      x: rect.left,
      y: rect.top - 4,
      placement: "above",
      label: "Switch vault",
      items,
    });
  };

  return (
    <div className="sidebar-footer">
      <button
        type="button"
        className="vault-switcher"
        onMouseDown={() => {
          if (menu !== null) {
            skipTriggerRef.current = true;
          }
        }}
        onClick={openVaultSwitcherMenu}
        title={vault ? `Switch vault (${vault.name})` : "Open Vault Folder"}
      >
        <VaultIcon className="vault-switcher-icon" />
        <span className="vault-switcher-name">
          {vault ? vault.name : "Open Vault..."}
        </span>
      </button>

      {vault && inksyncEnabled && (
        <button
          type="button"
          className={`sidebar-footer-btn${inksyncHasError ? " is-error" : ""}`}
          aria-label={
            inksyncSyncing
              ? "Inksync in progress"
              : inksyncLocked
                ? "Unlock Inksync in Settings"
                : "Inksync: Sync Vault Now"
          }
          title={
            inksyncSyncing
              ? "Inksync: Syncing..."
              : inksyncLocked
                ? "Inksync locked (click to unlock)"
                : inksyncHasError
                  ? `Inksync failed (click to retry, ${mod}+Shift+S)`
                  : `Inksync: Sync Vault Now (${mod}+Shift+S)`
          }
          disabled={inksyncSyncing}
          onClick={onSyncNow}
        >
          <SyncIcon className={inksyncSyncing ? "inksync-spin" : undefined} />
        </button>
      )}

      {vault && (
        <button
          type="button"
          className={`sidebar-footer-btn${graphOpen ? " is-active" : ""}`}
          aria-pressed={graphOpen}
          aria-label="Open Graph View"
          title={`Graph View (${mod}+Shift+G)`}
          onClick={onOpenGraph}
        >
          <GraphIcon />
        </button>
      )}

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

      <ContextMenu menu={menu} onClose={closeMenu} />
    </div>
  );
}
