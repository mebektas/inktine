import { DEFAULT_ZOOM, formatZoomPercent } from "../core/layoutSettings";
import { modKeyLabel } from "../lib/platform";
import type { SaveStatus, VaultInfo } from "../types/vault";

interface StatusBarProps {
  vault: VaultInfo | null;
  activeRelativePath: string | null;
  saveStatus: SaveStatus | null;
  sidebarOpen: boolean;
  rightPanelOpen: boolean;
  zoomLevel: number;
  onToggleSidebar: () => void;
  onToggleRightPanel: () => void;
  onResetZoom: () => void;
}

function formatSaveLabel(status: SaveStatus | null): string {
  switch (status) {
    case "saved":
      return "Saved";
    case "dirty":
      return "Unsaved";
    case "saving":
      return "Saving...";
    case "error":
      return "Save Error";
    default:
      return "Ready";
  }
}

export function StatusBar({
  vault,
  activeRelativePath,
  saveStatus,
  sidebarOpen,
  rightPanelOpen,
  zoomLevel,
  onToggleSidebar,
  onToggleRightPanel,
  onResetZoom,
}: StatusBarProps) {
  const mod = modKeyLabel();
  const dotClass =
    saveStatus === "saved"
      ? "is-saved"
      : saveStatus === "dirty"
        ? "is-dirty"
        : saveStatus === "saving"
          ? "is-saving"
          : saveStatus === "error"
            ? "is-error"
            : "";

  return (
    <footer className="statusbar" role="status">
      <div className="statusbar-group">
        <button
          type="button"
          className="statusbar-toggle"
          onClick={onToggleSidebar}
          aria-pressed={sidebarOpen}
          title={`Toggle Sidebar (${mod}+B)`}
        >
          {sidebarOpen ? "Hide Sidebar" : "Show Sidebar"}
        </button>

        <span className="statusbar-item" title={vault ? vault.name : "No vault"}>
          Vault: {vault ? vault.name : "None"}
        </span>

        {activeRelativePath && (
          <span className="statusbar-item" title={activeRelativePath}>
            {activeRelativePath}
          </span>
        )}
      </div>

      <div className="statusbar-group">
        {zoomLevel !== DEFAULT_ZOOM && (
          <button
            type="button"
            className="statusbar-toggle"
            onClick={onResetZoom}
            title={`Reset Zoom (${mod}+0)`}
            aria-label={`Zoom ${formatZoomPercent(zoomLevel)}, click to reset`}
          >
            {formatZoomPercent(zoomLevel)}
          </button>
        )}

        {activeRelativePath && (
          <span className="statusbar-item">
            {dotClass && <span className={`status-dot ${dotClass}`} />}
            <span>{formatSaveLabel(saveStatus)}</span>
          </span>
        )}

        <button
          type="button"
          className="statusbar-toggle"
          onClick={onToggleRightPanel}
          aria-pressed={rightPanelOpen}
          title={`Toggle Right Panel (${mod}+\\)`}
        >
          {rightPanelOpen ? "Hide Panel" : "Show Panel"}
        </button>
      </div>
    </footer>
  );
}
