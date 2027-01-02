import { useI18n } from "../i18n";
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
  const { t } = useI18n();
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

  let title = t("inksync.corner.setup");
  let stateClass = " is-setup";

  if (gitMissing) {
    title = t("inksync.corner.gitMissing");
    stateClass = " is-muted";
  } else if (syncing) {
    title = t("inksync.corner.syncing");
    stateClass = " is-syncing";
  } else if (locked) {
    title = t("inksync.corner.locked");
    stateClass = " is-locked";
  } else if (hasError) {
    title = t("inksync.corner.error", { mod });
    stateClass = " is-error";
  } else if (showCountdown) {
    title = t("inksync.corner.countdown", {
      minutes: countdownMinutes ?? 0,
      mod,
    });
    stateClass = " is-pending";
  } else if (enabled && hasPendingChanges) {
    title = t("inksync.corner.pending", { mod });
    stateClass = " is-pending";
  } else if (isSynced) {
    title = t("inksync.corner.synced", { mod });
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
