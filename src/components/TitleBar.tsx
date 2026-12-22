import { formatShortcutTokens } from "../core/commandRegistry";
import { DEFAULT_ZOOM, formatZoomPercent } from "../core/layoutSettings";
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
  ScriptionLogo,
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
  const mod = modKeyLabel();
  const isMac = isMacOS();
  const vaultBarTokens = formatShortcutTokens(vaultBarShortcut, isMac);

  const titleLabel = activeFilePath
    ? baseNameFromRelativePath(activeFilePath)
    : vault
      ? vault.name
      : "scription";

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
          title="scription"
          aria-label="scription"
          data-tauri-drag-region
        >
          <ScriptionLogo className="titlebar-brand-icon" />
        </span>

        <div className="titlebar-layout-controls" role="group" aria-label="Explorer controls">
          <button
            type="button"
            className={`titlebar-tool-btn${sidebarOpen ? " is-active" : ""}`}
            aria-pressed={sidebarOpen}
            aria-label="Toggle Explorer Sidebar"
            title={`Toggle Explorer (${mod}+Shift+B)`}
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
              ? `Open Vaultbar (${vaultBarTokens.join("+")})`
              : "Open Vaultbar"
          }
          aria-label="Open Vaultbar"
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
              title={`Reset Zoom (${mod}+0)`}
              aria-label={`Zoom ${formatZoomPercent(zoomLevel)}, click to reset`}
            >
              {formatZoomPercent(zoomLevel)}
            </button>
          )}
          <button
            type="button"
            className={`titlebar-tool-btn${rightPanelOpen ? " is-active" : ""}`}
            aria-pressed={rightPanelOpen}
            aria-label="Toggle Inspector Panel"
            title={`Toggle Inspector (${mod}+\\)`}
            onClick={onToggleRightPanel}
          >
            <SidebarRightIcon />
          </button>
        </div>

        <div className="titlebar-window-controls" aria-label="Window controls">
          <button
            type="button"
            className="window-ctrl-btn"
            aria-label="Minimize window"
            title="Minimize"
            onClick={() => {
              void minimizeWindow().catch(() => {});
            }}
          >
            <WindowMinimizeIcon />
          </button>

          <button
            type="button"
            className="window-ctrl-btn"
            aria-label={maximized ? "Restore window" : "Maximize window"}
            title={maximized ? "Restore" : "Maximize"}
            onClick={handleToggleMaximize}
          >
            {maximized ? <WindowRestoreIcon /> : <WindowMaximizeIcon />}
          </button>

          <button
            type="button"
            className="window-ctrl-btn window-ctrl-close"
            aria-label="Close window"
            title="Close"
            onClick={handleClose}
          >
            <WindowCloseIcon />
          </button>
        </div>
      </div>
    </header>
  );
}
