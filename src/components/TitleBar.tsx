import { formatShortcutTokens } from "../core/commandRegistry";
import { DEFAULT_ZOOM, formatZoomPercent } from "../core/layoutSettings";
import { useI18n } from "../i18n";
import { isMacOS, modKeyLabel } from "../lib/platform";
import { baseNameFromRelativePath } from "../lib/relativePath";
import {
  closeWindow,
  isWindowMaximized,
  minimizeWindow,
  toggleMaximizeWindow,
} from "../lib/windowControls";
import type { VaultInfo } from "../types/vault";
import {
  InktineLogo,
  SearchIcon,
  SidebarLeftIcon,
  SidebarRightIcon,
  WindowCloseIcon,
  WindowMaximizeIcon,
  WindowMinimizeIcon,
  WindowRestoreIcon,
} from "./Icons";

interface TitleBarProps {
  vault: VaultInfo | null;
  activeFilePath: string | null;
  sidebarOpen: boolean;
  rightPanelOpen: boolean;
  zoomLevel: number;
  maximized: boolean;
  vaultBarShortcut: string | null;
  onOpenVaultBar: () => void;
  onMaximizedChange: (maximized: boolean) => void;
  onToggleSidebar: () => void;
  onToggleRightPanel: () => void;
  onResetZoom: () => void;
}

export function TitleBar({
  vault,
  activeFilePath,
  sidebarOpen,
  rightPanelOpen,
  zoomLevel,
  maximized,
  vaultBarShortcut,
  onOpenVaultBar,
  onMaximizedChange,
  onToggleSidebar,
  onToggleRightPanel,
  onResetZoom,
}: TitleBarProps) {
  const { t } = useI18n();
  const mod = modKeyLabel();
  const isMac = isMacOS();
  const vaultBarTokens = formatShortcutTokens(vaultBarShortcut, isMac);

  const titleLabel = activeFilePath
    ? baseNameFromRelativePath(activeFilePath)
    : vault
      ? vault.name
      : "inktine";

  const handleClose = () => {
    void closeWindow().catch(() => {});
  };

  const handleToggleMaximize = () => {
    void toggleMaximizeWindow()
      .then(() => isWindowMaximized())
      .then(onMaximizedChange)
      .catch(() => {});
  };

  return (
    <header className="titlebar" role="banner" data-tauri-drag-region>
      <div className="titlebar-section titlebar-left" data-tauri-drag-region>
        <span
          className="titlebar-brand"
          title="inktine"
          aria-label="inktine"
          data-tauri-drag-region
        >
          <InktineLogo className="titlebar-brand-icon" />
        </span>

        <div className="titlebar-layout-controls" role="group" aria-label="Explorer controls">
          <button
            type="button"
            className={`titlebar-tool-btn${sidebarOpen ? " is-active" : ""}`}
            aria-pressed={sidebarOpen}
            aria-label={t("titlebar.toggleExplorer")}
            title={`${t("titlebar.toggleExplorer")} (${mod}+Shift+B)`}
            onClick={onToggleSidebar}
          >
            <SidebarLeftIcon />
          </button>
        </div>
      </div>

      <div className="titlebar-drag-center" data-tauri-drag-region>
        <button
          type="button"
          className="titlebar-vaultbar-trigger"
          onClick={onOpenVaultBar}
          title={
            vaultBarTokens.length > 0
              ? `${t("titlebar.openInkbar")} (${vaultBarTokens.join("+")})`
              : t("titlebar.openInkbar")
          }
          aria-label={t("titlebar.openInkbar")}
        >
          <SearchIcon className="titlebar-vaultbar-icon" />
          <span className="titlebar-vaultbar-label">{titleLabel}</span>
        </button>
      </div>

      <div className="titlebar-section titlebar-right" data-tauri-drag-region>
        <div className="titlebar-right-tools" role="group" aria-label="Inspector controls">
          {zoomLevel !== DEFAULT_ZOOM && (
            <button
              type="button"
              className="titlebar-zoom-btn"
              onClick={onResetZoom}
              title={`${t("titlebar.resetZoom")} (${mod}+0)`}
              aria-label={`${t("titlebar.resetZoom")} (${formatZoomPercent(zoomLevel)})`}
            >
              {formatZoomPercent(zoomLevel)}
            </button>
          )}
          <button
            type="button"
            className={`titlebar-tool-btn${rightPanelOpen ? " is-active" : ""}`}
            aria-pressed={rightPanelOpen}
            aria-label={t("titlebar.toggleInspector")}
            title={`${t("titlebar.toggleInspector")} (${mod}+\\)`}
            onClick={onToggleRightPanel}
          >
            <SidebarRightIcon />
          </button>
        </div>

        <div className="titlebar-window-controls" aria-label="Window controls">
          <button
            type="button"
            className="window-ctrl-btn"
            aria-label={t("titlebar.minimize")}
            title={t("titlebar.minimize")}
            onClick={() => {
              void minimizeWindow().catch(() => {});
            }}
          >
            <WindowMinimizeIcon />
          </button>

          <button
            type="button"
            className="window-ctrl-btn"
            aria-label={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
            title={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
            onClick={handleToggleMaximize}
          >
            {maximized ? <WindowRestoreIcon /> : <WindowMaximizeIcon />}
          </button>

          <button
            type="button"
            className="window-ctrl-btn window-ctrl-close"
            aria-label={t("titlebar.close")}
            title={t("titlebar.close")}
            onClick={handleClose}
          >
            <WindowCloseIcon />
          </button>
        </div>
      </div>
    </header>
  );
}
