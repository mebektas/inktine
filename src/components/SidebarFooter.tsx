import { useCallback, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { modKeyLabel } from "../lib/platform";
import type { RecentVaultInfo, VaultInfo } from "../types/vault";
import {
  ContextMenu,
  type ContextMenuEntry,
  type ContextMenuState,
} from "./ContextMenu";
import { GraphIcon, SettingsIcon, VaultIcon } from "./Icons";

interface SidebarFooterProps {
  vault: VaultInfo | null;
  recentVaults: RecentVaultInfo[];
  settingsOpen: boolean;
  graphOpen: boolean;
  onOpenVault: () => void;
  onCreateVault: () => void;
  onOpenRecentVault: (id: string) => void;
  onCloseVault: () => void;
  onOpenGraph: () => void;
  onOpenSettings: () => void;
}

export function SidebarFooter({
  vault,
  recentVaults,
  settingsOpen,
  graphOpen,
  onOpenVault,
  onCreateVault,
  onOpenRecentVault,
  onCloseVault,
  onOpenGraph,
  onOpenSettings,
}: SidebarFooterProps) {
  const { t } = useI18n();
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
      label: t("sidebar.createNewVaultEllipsis"),
      onSelect: onCreateVault,
    });
    items.push({
      kind: "item",
      id: "open-vault-folder",
      label: t("sidebar.openVaultFolderEllipsis"),
      onSelect: onOpenVault,
    });
    if (vault) {
      items.push({
        kind: "item",
        id: "close-vault",
        label: t("sidebar.closeVault"),
        onSelect: onCloseVault,
      });
    }
    setMenu({
      id: "vault-switcher",
      x: rect.left,
      y: rect.top - 4,
      placement: "above",
      label: t("sidebar.switchVault"),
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
        title={
          vault
            ? `${t("sidebar.switchVault")} (${vault.name})`
            : t("welcome.openVaultFolder")
        }
      >
        <VaultIcon className="vault-switcher-icon" />
        <span className="vault-switcher-name">
          {vault ? vault.name : t("sidebar.openVault")}
        </span>
      </button>

      {vault && (
        <button
          type="button"
          className={`sidebar-footer-btn${graphOpen ? " is-active" : ""}`}
          aria-pressed={graphOpen}
          aria-label={t("welcome.graphView")}
          title={`${t("welcome.graphView")} (${mod}+Shift+G)`}
          onClick={onOpenGraph}
        >
          <GraphIcon />
        </button>
      )}

      <button
        type="button"
        className={`sidebar-footer-btn${settingsOpen ? " is-active" : ""}`}
        aria-pressed={settingsOpen}
        aria-label={t("welcome.settings")}
        title={`${t("welcome.settings")} (${mod}+,)`}
        onClick={onOpenSettings}
      >
        <SettingsIcon />
      </button>

      <ContextMenu menu={menu} onClose={closeMenu} />
    </div>
  );
}
