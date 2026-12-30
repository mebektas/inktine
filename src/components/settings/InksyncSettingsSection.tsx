import { useEffect, useState } from "react";
import { formatError } from "../../lib/errors";
import type {
  InksyncAuthMode,
  InksyncPreferencesPatch,
  InksyncRunResult,
  InksyncSetupRequest,
  InksyncStatus,
  VaultInfo,
} from "../../types/vault";
import { LockIcon, SyncIcon } from "../Icons";
import { SettingRow, rowHighlightClass } from "./SettingsPrimitives";

export interface InksyncSettingsSectionProps {
  vault: VaultInfo | null;
  status: InksyncStatus | null;
  syncing: boolean;
  errorMessage: string | null;
  lastSummary: string | null;
  highlightedSettingId: string | null;
  onRefreshStatus: () => Promise<InksyncStatus | null>;
  onSetupInksync: (request: InksyncSetupRequest) => Promise<InksyncRunResult>;
  onSyncNow: (options?: {
    passphrase?: string | null;
    rememberPassphrase?: boolean | null;
  }) => Promise<InksyncRunResult | null>;
  onUpdatePreferences: (
    patch: InksyncPreferencesPatch,
  ) => Promise<InksyncStatus>;
  onForgetPassphrase: () => Promise<InksyncStatus>;
  onDisconnect: () => Promise<InksyncStatus>;
  onOpenConflictFile: (relativePath: string) => void;
}

const INTERVAL_PRESETS = [0, 1, 5, 10, 15, 30] as const;
const MAX_CUSTOM_INTERVAL_MINUTES = 1440;

function isIntervalPreset(minutes: number): boolean {
  return (INTERVAL_PRESETS as readonly number[]).includes(minutes);
}

function clampCustomInterval(raw: string): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 1;
  }
  return Math.min(parsed, MAX_CUSTOM_INTERVAL_MINUTES);
}

function formatSyncTimestamp(ms?: number): string {
  if (!ms) {
    return "Never synced yet";
  }
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }
  return date.toLocaleString();
}

export function InksyncSettingsSection({
  vault,
  status,
  syncing,
  errorMessage,
  lastSummary,
  highlightedSettingId,
  onRefreshStatus,
  onSetupInksync,
  onSyncNow,
  onUpdatePreferences,
  onForgetPassphrase,
  onDisconnect,
  onOpenConflictFile,
}: InksyncSettingsSectionProps) {
  // Setup form state (for unconnected vaults)
  const [remoteUrl, setRemoteUrl] = useState("");
  const [branch, setBranch] = useState("main");
  const [authMode, setAuthMode] = useState<InksyncAuthMode>("system");
  const [httpsToken, setHttpsToken] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [rememberPassphrase, setRememberPassphrase] = useState(true);
  const [autoSyncOnOpen, setAutoSyncOnOpen] = useState(true);
  const [autoSyncInterval, setAutoSyncInterval] = useState<number>(5);
  const [setupCustomMode, setSetupCustomMode] = useState(false);
  const [setupCustomMinutes, setSetupCustomMinutes] = useState("2");
  const [backupAck, setBackupAck] = useState(false);

  // Connected state controls
  const [unlockPassphrase, setUnlockPassphrase] = useState("");
  const [unlockRemember, setUnlockRemember] = useState(true);
  const [deviceName, setDeviceName] = useState("");
  const [newToken, setNewToken] = useState("");
  const [prefsCustomMode, setPrefsCustomMode] = useState(false);
  const [prefsCustomMinutes, setPrefsCustomMinutes] = useState("2");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [savingPrefs, setSavingPrefs] = useState(false);

  useEffect(() => {
    if (vault && !status) {
      void onRefreshStatus();
    }
  }, [onRefreshStatus, status, vault]);

  const statusDeviceName = status?.config.deviceName;
  const statusAuthMode = status?.config.authMode;
  const statusAutoSyncOnOpen = status?.config.autoSyncOnOpen;
  const statusIntervalMinutes = status?.config.autoSyncIntervalMinutes;

  useEffect(() => {
    if (statusDeviceName !== undefined) {
      setDeviceName(statusDeviceName);
    }
  }, [statusDeviceName]);

  useEffect(() => {
    if (statusAuthMode !== undefined) {
      setAuthMode(statusAuthMode);
    }
  }, [statusAuthMode]);

  useEffect(() => {
    if (statusAutoSyncOnOpen !== undefined) {
      setAutoSyncOnOpen(statusAutoSyncOnOpen);
    }
  }, [statusAutoSyncOnOpen]);

  useEffect(() => {
    if (statusIntervalMinutes === undefined) {
      return;
    }
    setAutoSyncInterval(statusIntervalMinutes);
    const isCustom = !isIntervalPreset(statusIntervalMinutes);
    setPrefsCustomMode(isCustom);
    if (isCustom) {
      setPrefsCustomMinutes(String(statusIntervalMinutes));
    }
  }, [statusIntervalMinutes]);

  const activeError = localError ?? errorMessage ?? status?.config.lastError ?? null;

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!remoteUrl.trim()) {
      setLocalError("Enter a private Git repository URL.");
      return;
    }
    if (passphrase.length < 8) {
      setLocalError("Encryption passphrase must be at least 8 characters.");
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setLocalError("Passphrase confirmation does not match.");
      return;
    }
    if (!backupAck) {
      setLocalError(
        "Confirm that you have backed up your encryption passphrase before continuing.",
      );
      return;
    }
    if (authMode === "httpsToken" && !httpsToken.trim()) {
      setLocalError("Enter a Personal Access Token for HTTPS authentication.");
      return;
    }

    try {
      await onSetupInksync({
        remoteUrl: remoteUrl.trim(),
        branch: branch.trim() || "main",
        authMode,
        httpsToken: authMode === "httpsToken" ? httpsToken.trim() : null,
        passphrase,
        rememberPassphrase,
        autoSyncOnOpen,
        autoSyncIntervalMinutes: setupCustomMode
          ? clampCustomInterval(setupCustomMinutes)
          : autoSyncInterval,
        deviceName: null,
      });
      setPassphrase("");
      setConfirmPassphrase("");
      setHttpsToken("");
      setBackupAck(false);
    } catch (err) {
      setLocalError(formatError(err));
    }
  };

  const handleUnlockAndSync = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!unlockPassphrase.trim()) {
      setLocalError("Enter your encryption passphrase to unlock Inksync.");
      return;
    }
    const res = await onSyncNow({
      passphrase: unlockPassphrase,
      rememberPassphrase: unlockRemember,
    });
    if (res) {
      setUnlockPassphrase("");
    }
  };

  const handleSavePreferences = async (
    overrides?: Partial<InksyncPreferencesPatch>,
  ) => {
    if (!status) {
      return;
    }
    setLocalError(null);
    setSavingPrefs(true);
    try {
      await onUpdatePreferences({
        autoSyncOnOpen: overrides?.autoSyncOnOpen ?? status.config.autoSyncOnOpen,
        autoSyncIntervalMinutes:
          overrides?.autoSyncIntervalMinutes ??
          status.config.autoSyncIntervalMinutes,
        deviceName: overrides?.deviceName ?? deviceName,
        authMode: overrides?.authMode ?? status.config.authMode,
        httpsToken: overrides?.httpsToken ?? null,
      });
      if (overrides?.httpsToken) {
        setNewToken("");
      }
    } catch (err) {
      setLocalError(formatError(err));
    } finally {
      setSavingPrefs(false);
    }
  };

  return (
    <section className="settings-panel" aria-label="Inksync settings">
      <header className="settings-panel-header">
        <div>
          <h2 className="settings-panel-title">Inksync</h2>
          <p className="settings-panel-desc">
            Zero-knowledge client-side encrypted Git sync. Filenames and note
            contents are encrypted locally with XChaCha20-Poly1305 and Argon2id
            before touching your remote repository.
          </p>
        </div>
        {vault && status?.config.enabled && status.gitAvailable && (
          <div className="settings-panel-actions">
            <button
              type="button"
              className="btn btn-primary inksync-action-btn"
              disabled={syncing || !status.hasSavedPassphrase}
              onClick={() => {
                setLocalError(null);
                void onSyncNow();
              }}
            >
              <SyncIcon className={syncing ? "inksync-spin" : undefined} />
              <span>{syncing ? "Syncing..." : "Sync Now"}</span>
            </button>
          </div>
        )}
      </header>

      {!vault ? (
        <div className="settings-empty">
          Open or create a vault to configure Inksync encrypted Git sync.
        </div>
      ) : !status ? (
        <div className="settings-empty">Checking Git and Inksync status...</div>
      ) : !status.gitAvailable ? (
        <div className="inksync-banner is-error" role="alert">
          <strong>Git not found on this device.</strong> Install Git and restart
          inktine to use Inksync. Your local notes continue to work offline as
          usual.
        </div>
      ) : !status.config.enabled ? (
        <form
          className={`inksync-setup-card${rowHighlightClass(
            highlightedSettingId,
            "inksync.connection",
          )}`}
          data-setting-id="inksync.connection"
          onSubmit={(e) => {
            void handleConnectSubmit(e);
          }}
        >
          <div className="inksync-card-head">
            <div className="inksync-card-title-row">
              <LockIcon className="inksync-lock-icon" />
              <h3 className="settings-subsection-title">
                Initialize or Connect Encrypted Repository
              </h3>
            </div>
            <p className="settings-row-hint">
              Point to an empty private Git repo to start syncing this vault, or
              point to an existing Inksync repo with your passphrase to pull
              your notes onto this device.
            </p>
          </div>

          {activeError && (
            <div className="inksync-banner is-error" role="alert">
              {activeError}
            </div>
          )}

          <div className="inksync-form-grid">
            <div className="inksync-field inksync-field-wide">
              <label htmlFor="inksync-remote-url" className="inksync-label">
                Private Git Repository URL
              </label>
              <input
                id="inksync-remote-url"
                type="text"
                className="settings-text-input inksync-input"
                placeholder="https://github.com/you/private-notes.git or git@github.com:you/private-notes.git"
                value={remoteUrl}
                disabled={syncing}
                onChange={(e) => setRemoteUrl(e.target.value)}
              />
            </div>

            <div className="inksync-field">
              <label htmlFor="inksync-branch" className="inksync-label">
                Branch
              </label>
              <input
                id="inksync-branch"
                type="text"
                className="settings-text-input inksync-input"
                value={branch}
                disabled={syncing}
                onChange={(e) => setBranch(e.target.value)}
              />
            </div>

            <div className="inksync-field">
              <label htmlFor="inksync-auth-mode" className="inksync-label">
                Git Authentication
              </label>
              <select
                id="inksync-auth-mode"
                className="settings-select inksync-input"
                value={authMode}
                disabled={syncing}
                onChange={(e) =>
                  setAuthMode(e.target.value as InksyncAuthMode)
                }
              >
                <option value="system">System SSH / Git Credential Helper</option>
                <option value="httpsToken">HTTPS Personal Access Token</option>
              </select>
            </div>

            {authMode === "httpsToken" && (
              <div className="inksync-field inksync-field-wide">
                <label htmlFor="inksync-pat" className="inksync-label">
                  Personal Access Token (stored in OS Keyring)
                </label>
                <input
                  id="inksync-pat"
                  type="password"
                  autoComplete="off"
                  className="settings-text-input inksync-input"
                  placeholder="github_pat_... (never written to plaintext config)"
                  value={httpsToken}
                  disabled={syncing}
                  onChange={(e) => setHttpsToken(e.target.value)}
                />
              </div>
            )}

            <div className="inksync-field">
              <label htmlFor="inksync-passphrase" className="inksync-label">
                Encryption Passphrase (min 8 chars)
              </label>
              <input
                id="inksync-passphrase"
                type="password"
                autoComplete="new-password"
                className="settings-text-input inksync-input"
                placeholder="Choose or enter your vault passphrase"
                value={passphrase}
                disabled={syncing}
                onChange={(e) => setPassphrase(e.target.value)}
              />
            </div>

            <div className="inksync-field">
              <label
                htmlFor="inksync-passphrase-confirm"
                className="inksync-label"
              >
                Confirm Passphrase
              </label>
              <input
                id="inksync-passphrase-confirm"
                type="password"
                autoComplete="new-password"
                className="settings-text-input inksync-input"
                placeholder="Re-enter encryption passphrase"
                value={confirmPassphrase}
                disabled={syncing}
                onChange={(e) => setConfirmPassphrase(e.target.value)}
              />
            </div>

            <div className="inksync-field">
              <label htmlFor="inksync-init-interval" className="inksync-label">
                Auto-Sync Delay After Edit
              </label>
              <div className="inksync-interval-control">
                <select
                  id="inksync-init-interval"
                  className="settings-select inksync-input"
                  value={setupCustomMode ? "custom" : String(autoSyncInterval)}
                  disabled={syncing}
                  onChange={(e) => {
                    if (e.target.value === "custom") {
                      setSetupCustomMode(true);
                      return;
                    }
                    setSetupCustomMode(false);
                    setAutoSyncInterval(Number(e.target.value));
                  }}
                >
                  <option value="0">Manual only</option>
                  <option value="1">1 minute</option>
                  <option value="5">5 minutes</option>
                  <option value="10">10 minutes</option>
                  <option value="15">15 minutes</option>
                  <option value="30">30 minutes</option>
                  <option value="custom">Custom...</option>
                </select>
                {setupCustomMode && (
                  <div className="inksync-custom-minutes">
                    <input
                      type="number"
                      min={1}
                      max={MAX_CUSTOM_INTERVAL_MINUTES}
                      className="settings-text-input inksync-custom-input"
                      aria-label="Custom sync delay in minutes"
                      value={setupCustomMinutes}
                      disabled={syncing}
                      onChange={(e) => setSetupCustomMinutes(e.target.value)}
                    />
                    <span className="inksync-unit">min</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="inksync-checkbox-stack">
            <label className="inksync-checkbox-row">
              <input
                type="checkbox"
                checked={autoSyncOnOpen}
                disabled={syncing}
                onChange={(e) => setAutoSyncOnOpen(e.target.checked)}
              />
              <span>Automatically sync when this vault opens</span>
            </label>

            <label className="inksync-checkbox-row">
              <input
                type="checkbox"
                checked={rememberPassphrase}
                disabled={syncing}
                onChange={(e) => setRememberPassphrase(e.target.checked)}
              />
              <span>
                Remember encryption passphrase in OS Keyring on this device
              </span>
            </label>

            <label className="inksync-checkbox-row">
              <input
                type="checkbox"
                checked={backupAck}
                disabled={syncing}
                onChange={(e) => setBackupAck(e.target.checked)}
              />
              <span>
                I understand that Inksync is zero-knowledge: if I lose this
                passphrase, remote encrypted data cannot be recovered.
              </span>
            </label>
          </div>

          <div className="inksync-form-footer">
            <span className="settings-row-hint">
              {status.gitVersion ?? "Git ready"} · Shadow repo stays isolated in{" "}
              <code>.inktine/inksync-repo/</code>
            </span>
            <button
              type="submit"
              className="btn btn-primary inksync-action-btn"
              disabled={syncing}
            >
              <SyncIcon className={syncing ? "inksync-spin" : undefined} />
              <span>{syncing ? "Encrypting & Syncing..." : "Connect & Sync"}</span>
            </button>
          </div>
        </form>
      ) : (
        <>
          <div
            data-setting-id="inksync.connection"
            className={`inksync-status-card${rowHighlightClass(
              highlightedSettingId,
              "inksync.connection",
            )}`}
          >
            <div className="inksync-status-grid">
              <div className="inksync-status-item">
                <span className="inksync-status-label">Remote Repository</span>
                <code className="inksync-status-code">
                  {status.config.remoteUrl}
                </code>
              </div>
              <div className="inksync-status-item">
                <span className="inksync-status-label">Branch</span>
                <span className="inksync-status-value">
                  {status.config.branch}
                </span>
              </div>
              <div className="inksync-status-item">
                <span className="inksync-status-label">Last Synced</span>
                <span className="inksync-status-value">
                  {formatSyncTimestamp(status.config.lastSyncedAtMs)}
                </span>
              </div>
              <div className="inksync-status-item">
                <span className="inksync-status-label">Encryption Key</span>
                <span
                  className={`inksync-pill${
                    status.hasSavedPassphrase ? " is-unlocked" : " is-locked"
                  }`}
                >
                  {status.hasSavedPassphrase
                    ? "Unlocked (OS Keyring / Session)"
                    : "Locked (Passphrase required)"}
                </span>
              </div>
            </div>

            {lastSummary && !activeError && (
              <div className="inksync-banner is-info">{lastSummary}</div>
            )}

            {activeError && (
              <div className="inksync-banner is-error" role="alert">
                {activeError}
              </div>
            )}

            {!status.hasSavedPassphrase && (
              <form
                className="inksync-unlock-row"
                onSubmit={(e) => {
                  void handleUnlockAndSync(e);
                }}
              >
                <input
                  type="password"
                  autoComplete="current-password"
                  className="settings-text-input inksync-input"
                  placeholder="Enter encryption passphrase to unlock and sync"
                  value={unlockPassphrase}
                  disabled={syncing}
                  onChange={(e) => setUnlockPassphrase(e.target.value)}
                />
                <label className="inksync-checkbox-inline">
                  <input
                    type="checkbox"
                    checked={unlockRemember}
                    disabled={syncing}
                    onChange={(e) => setUnlockRemember(e.target.checked)}
                  />
                  <span>Remember</span>
                </label>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={syncing}
                >
                  {syncing ? "Unlocking..." : "Unlock & Sync"}
                </button>
              </form>
            )}
          </div>

          {status.config.lastConflicts.length > 0 && (
            <div className="inksync-conflicts-card">
              <div className="inksync-card-title-row">
                <h3 className="settings-subsection-title">
                  Saved Sync Conflict Copies ({status.config.lastConflicts.length})
                </h3>
              </div>
              <p className="settings-row-hint">
                Both versions were preserved with zero data loss. Open any
                conflict copy to review or merge it.
              </p>
              <div className="inksync-conflict-list" role="list">
                {status.config.lastConflicts.map((item) => (
                  <div
                    key={`${item.conflictCopyPath}-${item.detectedAtMs}`}
                    role="listitem"
                    className="inksync-conflict-row"
                  >
                    <div className="settings-row-info">
                      <span className="settings-row-label">
                        {item.conflictCopyPath}
                      </span>
                      <span className="settings-row-hint">
                        Original: {item.relativePath}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => onOpenConflictFile(item.conflictCopyPath)}
                    >
                      Open Copy
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="settings-group">
            <SettingRow
              settingId="inksync.autoSync"
              highlighted={highlightedSettingId === "inksync.autoSync"}
              label="Sync on Vault Open"
              hint="Automatically pull and push encrypted changes whenever this vault is opened."
            >
              <button
                type="button"
                role="switch"
                aria-checked={status.config.autoSyncOnOpen}
                className={`toggle-btn${
                  status.config.autoSyncOnOpen ? " is-on" : ""
                }`}
                disabled={savingPrefs}
                onClick={() => {
                  void handleSavePreferences({
                    autoSyncOnOpen: !status.config.autoSyncOnOpen,
                  });
                }}
              >
                <span className="toggle-thumb" />
              </button>
            </SettingRow>

            <SettingRow
              settingId="inksync.interval"
              highlighted={false}
              label="Auto-Sync Delay After Edit"
              htmlFor="inksync-interval-select"
              hint="Countdown starts after each local save and resets while you keep editing. Only modified files are re-encrypted."
            >
              <div className="inksync-interval-control">
                <select
                  id="inksync-interval-select"
                  className="settings-select"
                  value={
                    prefsCustomMode
                      ? "custom"
                      : String(status.config.autoSyncIntervalMinutes)
                  }
                  disabled={savingPrefs}
                  onChange={(e) => {
                    if (e.target.value === "custom") {
                      setPrefsCustomMode(true);
                      const fallback =
                        status.config.autoSyncIntervalMinutes > 0
                          ? status.config.autoSyncIntervalMinutes
                          : 2;
                      setPrefsCustomMinutes(String(fallback));
                      return;
                    }
                    setPrefsCustomMode(false);
                    void handleSavePreferences({
                      autoSyncIntervalMinutes: Number(e.target.value),
                    });
                  }}
                >
                  <option value="0">Manual only</option>
                  <option value="1">1 minute</option>
                  <option value="5">5 minutes</option>
                  <option value="10">10 minutes</option>
                  <option value="15">15 minutes</option>
                  <option value="30">30 minutes</option>
                  <option value="custom">Custom...</option>
                </select>
                {prefsCustomMode && (
                  <div className="inksync-custom-minutes">
                    <input
                      type="number"
                      min={1}
                      max={MAX_CUSTOM_INTERVAL_MINUTES}
                      className="settings-text-input inksync-custom-input"
                      aria-label="Custom sync delay in minutes"
                      value={prefsCustomMinutes}
                      disabled={savingPrefs}
                      onChange={(e) => setPrefsCustomMinutes(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          const mins = clampCustomInterval(prefsCustomMinutes);
                          setPrefsCustomMinutes(String(mins));
                          void handleSavePreferences({
                            autoSyncIntervalMinutes: mins,
                          });
                        }
                      }}
                    />
                    <span className="inksync-unit">min</span>
                    <button
                      type="button"
                      className="btn"
                      disabled={savingPrefs}
                      onClick={() => {
                        const mins = clampCustomInterval(prefsCustomMinutes);
                        setPrefsCustomMinutes(String(mins));
                        void handleSavePreferences({
                          autoSyncIntervalMinutes: mins,
                        });
                      }}
                    >
                      Apply
                    </button>
                  </div>
                )}
              </div>
            </SettingRow>

            <SettingRow
              settingId="inksync.device"
              highlighted={false}
              label="Device Name"
              htmlFor="inksync-device-name"
              hint="Local label identifying this machine in your vault config."
            >
              <input
                id="inksync-device-name"
                type="text"
                className="settings-text-input"
                value={deviceName}
                disabled={savingPrefs}
                onChange={(e) => setDeviceName(e.target.value)}
                onBlur={() => {
                  if (
                    deviceName.trim() &&
                    deviceName.trim() !== status.config.deviceName
                  ) {
                    void handleSavePreferences({
                      deviceName: deviceName.trim(),
                    });
                  }
                }}
              />
            </SettingRow>

            {status.config.authMode === "httpsToken" && (
              <SettingRow
                settingId="inksync.token"
                highlighted={false}
                label="HTTPS Personal Access Token"
                htmlFor="inksync-update-token"
                hint={
                  status.hasSavedToken
                    ? "Token saved in OS Keyring. Enter a new value only to rotate it."
                    : "Token missing from OS Keyring. Enter your PAT to re-authorize pushes."
                }
              >
                <div className="inksync-inline-control">
                  <input
                    id="inksync-update-token"
                    type="password"
                    autoComplete="off"
                    className="settings-text-input"
                    placeholder="New PAT..."
                    value={newToken}
                    disabled={savingPrefs}
                    onChange={(e) => setNewToken(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn"
                    disabled={savingPrefs || !newToken.trim()}
                    onClick={() => {
                      void handleSavePreferences({
                        httpsToken: newToken.trim(),
                      });
                    }}
                  >
                    Save
                  </button>
                </div>
              </SettingRow>
            )}
          </div>

          <div
            data-setting-id="inksync.security"
            className={`settings-group${rowHighlightClass(
              highlightedSettingId,
              "inksync.security",
            )}`}
          >
            <SettingRow
              settingId="inksync.forgetPassphrase"
              highlighted={false}
              label="Forget Saved Passphrase"
              hint="Clears the passphrase from OS Keyring and session memory. You will be prompted before the next sync."
            >
              <button
                type="button"
                className="btn"
                disabled={syncing || !status.hasSavedPassphrase}
                onClick={() => {
                  void onForgetPassphrase();
                }}
              >
                Lock & Forget
              </button>
            </SettingRow>

            <SettingRow
              settingId="inksync.disconnect"
              highlighted={false}
              label="Disconnect Inksync"
              hint="Removes .inktine/inksync-repo/ and OS Keyring secrets. Your local Markdown notes and remote Git history stay untouched."
            >
              {confirmDisconnect ? (
                <div className="inksync-inline-control">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setConfirmDisconnect(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={syncing}
                    onClick={() => {
                      setConfirmDisconnect(false);
                      void onDisconnect();
                    }}
                  >
                    Confirm Disconnect
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={syncing}
                  onClick={() => setConfirmDisconnect(true)}
                >
                  Disconnect
                </button>
              )}
            </SettingRow>
          </div>
        </>
      )}
    </section>
  );
}
