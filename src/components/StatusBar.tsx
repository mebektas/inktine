import type { SaveStatus, VaultInfo } from "../types/vault";

interface StatusBarProps {
  vault: VaultInfo | null;
  activeRelativePath: string | null;
  saveStatus: SaveStatus | null;
  sidebarOpen: boolean;
  rightPanelOpen: boolean;
  onToggleSidebar: () => void;
  onToggleRightPanel: () => void;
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
  onToggleSidebar,
  onToggleRightPanel,
}: StatusBarProps) {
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
          title="Toggle Sidebar"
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
          title="Toggle Right Panel"
        >
          {rightPanelOpen ? "Hide Panel" : "Show Panel"}
        </button>
      </div>
    </footer>
  );
}
