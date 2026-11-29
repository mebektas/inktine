import { modKeyLabel } from "../lib/platform";
import type { VaultInfo } from "../types/vault";

interface WelcomeViewProps {
  vault: VaultInfo | null;
  onOpenVault: () => void;
  onNewNote: () => void;
}

export function WelcomeView({ vault, onOpenVault, onNewNote }: WelcomeViewProps) {
  const mod = modKeyLabel();

  return (
    <div className="welcome-view">
      <div className="welcome-box">
        <h1 className="welcome-title">vaultn</h1>
        <p className="welcome-subtitle">
          {vault
            ? `Active vault: ${vault.name}. Select a note from the sidebar or create a new one.`
            : "Local-first Markdown workspace. Open a folder to begin."}
        </p>

        <div className="welcome-actions">
          {vault ? (
            <>
              <button
                type="button"
                className="btn btn-primary"
                onClick={onNewNote}
              >
                New Note
              </button>
              <button type="button" className="btn" onClick={onOpenVault}>
                Switch Vault
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onOpenVault}
            >
              Open Vault Folder
            </button>
          )}
        </div>

        <div className="welcome-hints">
          <span>
            <span className="kbd">{mod}+S</span> Save active note
          </span>
          <span>
            <span className="kbd">{mod}+B</span> Toggle sidebar
          </span>
          <span>
            <span className="kbd">{mod}+\</span> Toggle right panel
          </span>
        </div>
      </div>
    </div>
  );
}
