import { useMemo } from "react";
import { useI18n } from "../i18n";
import { parentRelativePath } from "../lib/relativePath";
import type {
  RecentVaultInfo,
  SpotlightFileEntry,
  VaultInfo,
} from "../types/vault";
import { CloseIcon, InktineLogo, SearchIcon, VaultIcon } from "./Icons";

interface WelcomeViewProps {
  vault: VaultInfo | null;
  recentVaults: RecentVaultInfo[];
  vaultFiles?: readonly SpotlightFileEntry[];
  onOpenVault: () => void;
  onCreateVault?: () => void;
  onOpenRecentVault: (id: string) => void;
  onRemoveRecentVault: (id: string) => void;
  onNewNote: () => void;
  onOpenVaultBar?: () => void;
  onOpenGraph?: () => void;
  onOpenSettings?: () => void;
  onOpenNote?: (relativePath: string) => void;
}

export function WelcomeView({
  vault,
  recentVaults,
  vaultFiles = [],
  onOpenVault,
  onCreateVault,
  onOpenRecentVault,
  onRemoveRecentVault,
  onNewNote,
  onOpenVaultBar,
  onOpenGraph,
  onOpenSettings,
  onOpenNote,
}: WelcomeViewProps) {
  const { t } = useI18n();
  const recentNotes = useMemo(() => {
    if (!vault || vaultFiles.length === 0) {
      return [];
    }
    return [...vaultFiles]
      .sort((a, b) => (b.modifiedMs ?? 0) - (a.modifiedMs ?? 0))
      .slice(0, 4);
  }, [vault, vaultFiles]);

  const noteCount = vaultFiles.length;

  return (
    <div className="welcome-view">
      <div className="welcome-hero">
        <div className="welcome-emblem" aria-hidden="true">
          <InktineLogo className="welcome-emblem-img" />
        </div>

        <div>
          <h1 className="welcome-title">{vault ? vault.name : "inktine"}</h1>
          <p className="welcome-subtitle">
            {vault
              ? t("welcome.vaultSubtitle", {
                  count: noteCount,
                  unit:
                    noteCount === 1
                      ? t("welcome.noteSingular")
                      : t("welcome.notePlural"),
                })
              : t("welcome.emptySubtitle")}
          </p>
        </div>

        {vault && onOpenVaultBar && (
          <button
            type="button"
            className="welcome-search-btn"
            onClick={onOpenVaultBar}
          >
            <SearchIcon />
            <span>{t("welcome.searchPlaceholder")}</span>
          </button>
        )}

        <div className="welcome-actions">
          {vault ? (
            <>
              <button
                type="button"
                className="btn btn-primary"
                onClick={onNewNote}
              >
                {t("welcome.newNote")}
              </button>
              {onOpenGraph && (
                <button type="button" className="btn" onClick={onOpenGraph}>
                  {t("welcome.graphView")}
                </button>
              )}
              {onOpenSettings && (
                <button type="button" className="btn" onClick={onOpenSettings}>
                  {t("welcome.settings")}
                </button>
              )}
            </>
          ) : (
            <>
              {onCreateVault && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onCreateVault}
                >
                  {t("welcome.createNewVault")}
                </button>
              )}
              <button
                type="button"
                className={onCreateVault ? "btn" : "btn btn-primary"}
                onClick={onOpenVault}
              >
                {t("welcome.openVaultFolder")}
              </button>
            </>
          )}
        </div>
      </div>

      {vault && recentNotes.length > 0 && onOpenNote && (
        <div className="welcome-section">
          <div className="welcome-section-heading">{t("welcome.recentNotes")}</div>
          <div className="welcome-notes-grid" role="list">
            {recentNotes.map((entry) => {
              const folder = parentRelativePath(entry.relativePath);
              const firstTag = entry.tags[0] ?? null;
              return (
                <button
                  key={entry.relativePath}
                  type="button"
                  role="listitem"
                  className="welcome-note-card"
                  title={entry.relativePath}
                  onClick={() => onOpenNote(entry.relativePath)}
                >
                  {firstTag ? (
                    <span className="welcome-note-tag">#{firstTag}</span>
                  ) : (
                    <span />
                  )}
                  <div>
                    <div className="welcome-note-title">{entry.name}</div>
                    {folder && (
                      <div className="welcome-note-folder">{folder}</div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!vault && recentVaults.length > 0 && (
        <div className="welcome-recent">
          <div className="welcome-recent-heading">{t("welcome.recentVaults")}</div>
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
    </div>
  );
}
