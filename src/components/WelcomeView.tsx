import { modKeyLabel } from "../lib/platform";
import type { RecentVaultInfo, VaultInfo } from "../types/vault";
import { CloseIcon, VaultIcon } from "./Icons";

interface WelcomeViewProps {
  vault: VaultInfo | null;
  recentVaults: RecentVaultInfo[];
  onOpenVault: () => void;
  onOpenRecentVault: (id: string) => void;
  onRemoveRecentVault: (id: string) => void;
  onNewNote: () => void;
}

export function WelcomeView({
  vault,
  recentVaults,
  onOpenVault,
  onOpenRecentVault,
  onRemoveRecentVault,
  onNewNote,
}: WelcomeViewProps) {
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

        {recentVaults.length > 0 && (
          <div className="welcome-recent">
            <div className="welcome-recent-heading">Recent Vaults</div>
            <div className="welcome-recent-list" role="list">
              {recentVaults.map((item) => (
                <div key={item.id} className="welcome-recent-row" role="listitem">
                  <button
                    type="button"
                    className="welcome-recent-btn"
                    onClick={() => onOpenRecentVault(item.id)}
                  >
                    <VaultIcon className="welcome-recent-icon" />
                    <span className="welcome-recent-name">{item.name}</span>
                    {item.parentHint && (
                      <span className="welcome-recent-hint">
                        {item.parentHint}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="icon-btn welcome-recent-remove"
                    aria-label={`Remove ${item.name} from recent vaults`}
                    title="Remove from recent vaults"
                    onClick={() => onRemoveRecentVault(item.id)}
                  >
                    <CloseIcon />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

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
