import { modKeyLabel } from "../lib/platform";
import type { InksyncStatus } from "../types/vault";
import { CheckIcon, LockIcon, SyncIcon } from "./Icons";

interface InksyncCornerButtonProps {
  status: InksyncStatus | null;
  syncing: boolean;
  errorMessage: string | null;
  hasPendingChanges: boolean;
  countdownMinutes: number | null;
  onSyncNow: () => void;
  onOpenSettings: () => void;
}

export function InksyncCornerButton({
  status,
  syncing,
  errorMessage,
  hasPendingChanges,
  countdownMinutes,
  onSyncNow,
  onOpenSettings,
}: InksyncCornerButtonProps) {
  const mod = modKeyLabel();
  const enabled = Boolean(status?.config.enabled);
  const locked = Boolean(enabled && !status?.hasSavedPassphrase);
  const hasError = Boolean(
    enabled && (errorMessage || status?.config.lastError),
  );
  const gitMissing = Boolean(status && !status.gitAvailable);
  const isSynced = Boolean(
    enabled && !syncing && !locked && !hasError && !hasPendingChanges && !gitMissing,
  );
  const showCountdown = Boolean(
    enabled &&
      !syncing &&
      !locked &&
      !hasError &&
      hasPendingChanges &&
      countdownMinutes !== null &&
      countdownMinutes > 0,
  );

  let title = "Set up Inksync encrypted Git sync";
  let stateClass = " is-setup";

  if (gitMissing) {
    title = "Git not found (click to open Inksync settings)";
    stateClass = " is-muted";
  } else if (syncing) {
    title = "Inksync: encrypting and synchronizing...";
    stateClass = " is-syncing";
  } else if (locked) {
    title = "Inksync locked (click to unlock)";
    stateClass = " is-locked";
  } else if (hasError) {
    title = `Inksync failed (click to retry, right-click for settings, ${mod}+Shift+S)`;
    stateClass = " is-error";
  } else if (showCountdown) {
    title = `Auto-sync in ~${countdownMinutes} min · Click to sync now (${mod}+Shift+S) · Right-click for settings`;
    stateClass = " is-pending";
  } else if (enabled && hasPendingChanges) {
    title = `Unsynced changes · Click to sync now (${mod}+Shift+S) · Right-click for settings`;
    stateClass = " is-pending";
  } else if (isSynced) {
    title = `Synced with remote · Click to sync now (${mod}+Shift+S) · Right-click for settings`;
    stateClass = " is-synced";
  }

  return (
    <button
      type="button"
      className={`inksync-corner-btn${stateClass}`}
      aria-label={title}
      title={title}
      disabled={syncing}
      onClick={() => {
        if (!enabled || locked || gitMissing) {
          onOpenSettings();
          return;
        }
        onSyncNow();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenSettings();
      }}
    >
      {locked ? (
        <LockIcon className="inksync-corner-icon" />
      ) : isSynced ? (
        <CheckIcon className="inksync-corner-icon" />
      ) : (
        <SyncIcon
          className={`inksync-corner-icon${syncing ? " inksync-spin" : ""}`}
        />
      )}
      {showCountdown && (
        <span className="inksync-corner-countdown">{countdownMinutes}</span>
      )}
    </button>
  );
}
