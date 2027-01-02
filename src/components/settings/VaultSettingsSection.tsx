import { useCallback, useEffect, useState } from "react";
import { validateExcludedFolderInput } from "../../core/explorerUtils";
import {
  DEFAULT_UNUSED_ATTACHMENT_GRACE_MINUTES,
  MAX_UNUSED_ATTACHMENT_GRACE_MINUTES,
} from "../../core/layoutSettings";
import { formatByteSize } from "../../core/mediaFiles";
import { useI18n, type TranslationKey } from "../../i18n";
import type {
  AppSettings,
  SortOrder,
  TrashUnusedAttachmentsResult,
  UnusedAttachmentsReport,
  VaultInfo,
  VaultSettings,
} from "../../types/vault";
import { CloseIcon } from "../Icons";
import {
  SettingResetButton,
  SettingRow,
  rowHighlightClass,
} from "./SettingsPrimitives";

const GRACE_PRESETS: readonly { value: number; labelKey: TranslationKey }[] = [
  { value: 0, labelKey: "settings.vault.graceImmediate" },
  { value: 5, labelKey: "settings.vault.grace5m" },
  { value: 15, labelKey: "settings.vault.grace15m" },
  { value: 60, labelKey: "settings.vault.grace1h" },
  { value: 1440, labelKey: "settings.vault.grace24h" },
];

function isGracePreset(minutes: number): boolean {
  return GRACE_PRESETS.some((preset) => preset.value === minutes);
}

export interface VaultSettingsSectionProps {
  vault: VaultInfo | null;
  appSettings: AppSettings;
  vaultSettings: VaultSettings;
  highlightedSettingId: string | null;
  onUpdateAppSettings: (
    updater: (prev: AppSettings) => AppSettings,
    meta?: { label?: string; coalesceKey?: string },
  ) => void;
  onUpdateVaultSettings: (
    next: VaultSettings,
    meta?: { label?: string },
  ) => Promise<void>;
  onOpenAttachmentsFolder: () => Promise<void>;
  onScanUnusedAttachments: () => Promise<UnusedAttachmentsReport>;
  onTrashUnusedAttachments: () => Promise<TrashUnusedAttachmentsResult>;
}

export function VaultSettingsSection({
  vault,
  appSettings,
  vaultSettings,
  highlightedSettingId,
  onUpdateAppSettings,
  onUpdateVaultSettings,
  onOpenAttachmentsFolder,
  onScanUnusedAttachments,
  onTrashUnusedAttachments,
}: VaultSettingsSectionProps) {
  const { t } = useI18n();
  const [unusedReport, setUnusedReport] =
    useState<UnusedAttachmentsReport | null>(null);
  const [attachmentsBusy, setAttachmentsBusy] = useState(false);
  const [attachmentsMessage, setAttachmentsMessage] = useState<string | null>(
    null,
  );
  const [attachmentsError, setAttachmentsError] = useState<string | null>(null);
  const [excludedInput, setExcludedInput] = useState("");
  const [excludedError, setExcludedError] = useState<string | null>(null);
  const [customGraceMode, setCustomGraceMode] = useState(
    () => !isGracePreset(appSettings.unusedAttachmentGraceMinutes),
  );
  const [customGraceInput, setCustomGraceInput] = useState(() =>
    String(appSettings.unusedAttachmentGraceMinutes),
  );

  useEffect(() => {
    setCustomGraceInput(String(appSettings.unusedAttachmentGraceMinutes));
    if (!isGracePreset(appSettings.unusedAttachmentGraceMinutes)) {
      setCustomGraceMode(true);
    }
  }, [appSettings.unusedAttachmentGraceMinutes]);

  useEffect(() => {
    setUnusedReport(null);
    setAttachmentsMessage(null);
    setAttachmentsError(null);
  }, [vault?.name]);

  const handleScanUnused = useCallback(async () => {
    setAttachmentsBusy(true);
    setAttachmentsError(null);
    setAttachmentsMessage(null);
    try {
      const report = await onScanUnusedAttachments();
      setUnusedReport(report);
      if (report.files.length === 0) {
        setAttachmentsMessage("No unused attachments found.");
      }
    } catch (err) {
      setAttachmentsError(err instanceof Error ? err.message : String(err));
    } finally {
      setAttachmentsBusy(false);
    }
  }, [onScanUnusedAttachments]);

  const handleTrashUnused = useCallback(async () => {
    setAttachmentsBusy(true);
    setAttachmentsError(null);
    setAttachmentsMessage(null);
    try {
      const result = await onTrashUnusedAttachments();
      setUnusedReport(null);
      if (result.trashedCount === 0) {
        setAttachmentsMessage("No unused attachments to clean.");
      } else {
        const suffix =
          result.failedCount > 0 ? ` (${result.failedCount} failed)` : "";
        setAttachmentsMessage(
          `Moved ${result.trashedCount} file${result.trashedCount === 1 ? "" : "s"} (${formatByteSize(result.freedBytes)}) to Trash${suffix}.`,
        );
      }
    } catch (err) {
      setAttachmentsError(err instanceof Error ? err.message : String(err));
    } finally {
      setAttachmentsBusy(false);
    }
  }, [onTrashUnusedAttachments]);

  const handleAddExcludedFolder = () => {
    const result = validateExcludedFolderInput(excludedInput);
    if (result.error || !result.value) {
      setExcludedError(result.error ?? "Invalid folder path.");
      return;
    }
    if (vaultSettings.excludedFolders.includes(result.value)) {
      setExcludedError(`"${result.value}" is already excluded.`);
      return;
    }
    setExcludedError(null);
    setExcludedInput("");
    void onUpdateVaultSettings(
      {
        ...vaultSettings,
        excludedFolders: [...vaultSettings.excludedFolders, result.value],
      },
      { label: `Exclude folder "${result.value}"` },
    );
  };

  const handleRemoveExcludedFolder = (folder: string) => {
    setExcludedError(null);
    void onUpdateVaultSettings(
      {
        ...vaultSettings,
        excludedFolders: vaultSettings.excludedFolders.filter(
          (item) => item !== folder,
        ),
      },
      { label: `Remove excluded folder "${folder}"` },
    );
  };

  return (
    <section className="settings-panel" aria-labelledby="settings-vault-title">
      <header className="settings-panel-header">
        <div>
          <h2 id="settings-vault-title" className="settings-panel-title">
            {t("settings.vault.title")}
          </h2>
          <p className="settings-panel-desc">{t("settings.vault.desc")}</p>
        </div>
      </header>

      {!vault ? (
        <div className="settings-empty">
          {t("settings.vault.openVaultHint")}
        </div>
      ) : (
        <div className="settings-group">
          <SettingRow
            settingId="vault.defaultNoteExtension"
            highlighted={highlightedSettingId === "vault.defaultNoteExtension"}
            label={t("settings.vault.defaultExt")}
            htmlFor="default-ext-select"
            hint={t("settings.vault.defaultExtHint")}
          >
            <select
              id="default-ext-select"
              className="settings-select"
              value={vaultSettings.defaultNoteExtension}
              onChange={(e) => {
                void onUpdateVaultSettings(
                  {
                    ...vaultSettings,
                    defaultNoteExtension: e.target.value,
                  },
                  { label: `Default extension (.${e.target.value})` },
                );
              }}
            >
              <option value="md">.md</option>
              <option value="markdown">.markdown</option>
              <option value="txt">.txt</option>
            </select>
            <SettingResetButton
              disabled={vaultSettings.defaultNoteExtension === "md"}
              label={t("settings.vault.defaultExt")}
              onClick={() => {
                void onUpdateVaultSettings(
                  { ...vaultSettings, defaultNoteExtension: "md" },
                  { label: "Reset Default Note Extension" },
                );
              }}
            />
          </SettingRow>

          <SettingRow
            settingId="vault.sortOrder"
            highlighted={highlightedSettingId === "vault.sortOrder"}
            label={t("settings.vault.sortOrder")}
            htmlFor="sort-order-select"
            hint={t("settings.vault.sortOrderHint")}
          >
            <select
              id="sort-order-select"
              className="settings-select"
              value={vaultSettings.sortOrder}
              onChange={(e) => {
                const nextOrder = e.target.value as SortOrder;
                void onUpdateVaultSettings(
                  {
                    ...vaultSettings,
                    sortOrder: nextOrder,
                  },
                  { label: "File tree sort order" },
                );
              }}
            >
              <option value="nameAsc">{t("settings.vault.sortNameAsc")}</option>
              <option value="nameDesc">{t("settings.vault.sortNameDesc")}</option>
              <option value="modifiedDesc">
                {t("settings.vault.sortModDesc")}
              </option>
              <option value="modifiedAsc">
                {t("settings.vault.sortModAsc")}
              </option>
            </select>
            <SettingResetButton
              disabled={vaultSettings.sortOrder === "nameAsc"}
              label={t("settings.vault.sortOrder")}
              onClick={() => {
                void onUpdateVaultSettings(
                  { ...vaultSettings, sortOrder: "nameAsc" },
                  { label: "Reset File Tree Sort Order" },
                );
              }}
            />
          </SettingRow>

          <SettingRow
            settingId="vault.showHiddenFiles"
            highlighted={highlightedSettingId === "vault.showHiddenFiles"}
            label={t("settings.vault.showHidden")}
            htmlFor="show-hidden-files-switch"
            hint={t("settings.vault.showHiddenHint")}
          >
            <button
              id="show-hidden-files-switch"
              type="button"
              role="switch"
              aria-checked={vaultSettings.showHiddenFiles}
              className="settings-switch"
              onClick={() => {
                void onUpdateVaultSettings(
                  {
                    ...vaultSettings,
                    showHiddenFiles: !vaultSettings.showHiddenFiles,
                  },
                  { label: "Toggle Show Hidden Files" },
                );
              }}
            />
            <SettingResetButton
              disabled={vaultSettings.showHiddenFiles === false}
              label={t("settings.vault.showHidden")}
              onClick={() => {
                void onUpdateVaultSettings(
                  { ...vaultSettings, showHiddenFiles: false },
                  { label: "Reset Show Hidden Files" },
                );
              }}
            />
          </SettingRow>

          <SettingRow
            settingId="vault.showAttachmentsFolder"
            highlighted={highlightedSettingId === "vault.showAttachmentsFolder"}
            label={t("settings.vault.showAttachments")}
            htmlFor="show-attachments-folder-switch"
            hint={t("settings.vault.showAttachmentsHint")}
          >
            <button
              id="show-attachments-folder-switch"
              type="button"
              role="switch"
              aria-checked={vaultSettings.showAttachmentsFolder}
              className="settings-switch"
              onClick={() => {
                void onUpdateVaultSettings(
                  {
                    ...vaultSettings,
                    showAttachmentsFolder: !vaultSettings.showAttachmentsFolder,
                  },
                  { label: "Toggle Show Attachments Folder" },
                );
              }}
            />
            <SettingResetButton
              disabled={vaultSettings.showAttachmentsFolder === false}
              label={t("settings.vault.showAttachments")}
              onClick={() => {
                void onUpdateVaultSettings(
                  { ...vaultSettings, showAttachmentsFolder: false },
                  { label: "Reset Show Attachments Folder" },
                );
              }}
            />
          </SettingRow>

          <SettingRow
            settingId="vault.attachmentsFolder"
            highlighted={highlightedSettingId === "vault.attachmentsFolder"}
            label={t("settings.vault.attachmentsFolder")}
            hint={t("settings.vault.attachmentsFolderHint")}
          >
            <button
              type="button"
              className="btn"
              disabled={attachmentsBusy}
              onClick={() => {
                setAttachmentsError(null);
                void onOpenAttachmentsFolder().catch((err) => {
                  setAttachmentsError(
                    err instanceof Error ? err.message : String(err),
                  );
                });
              }}
            >
              {t("settings.vault.openFolder")}
            </button>
          </SettingRow>

          <div
            data-setting-id="vault.cleanUnusedAttachments"
            className={`settings-row settings-row-stacked${rowHighlightClass(highlightedSettingId, "vault.cleanUnusedAttachments")}`}
          >
            <div className="settings-row-top">
              <div className="settings-row-info">
                <span className="settings-row-label">
                  {t("settings.vault.cleanUnused")}
                </span>
                <span className="settings-row-hint">
                  {t("settings.vault.cleanUnusedHint")}
                </span>
              </div>
              <div className="settings-control">
                <button
                  type="button"
                  className="btn"
                  disabled={attachmentsBusy}
                  onClick={() => {
                    void handleScanUnused();
                  }}
                >
                  {attachmentsBusy
                    ? t("settings.vault.scanning")
                    : t("settings.vault.scanUnused")}
                </button>
                {unusedReport && unusedReport.files.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={attachmentsBusy}
                    onClick={() => {
                      void handleTrashUnused();
                    }}
                  >
                    Move {unusedReport.files.length} to Trash (
                    {formatByteSize(unusedReport.totalBytes)})
                  </button>
                )}
              </div>
            </div>

            {attachmentsError && (
              <div className="settings-inline-error" role="alert">
                {attachmentsError}
              </div>
            )}

            {attachmentsMessage && (
              <div className="settings-row-hint">{attachmentsMessage}</div>
            )}

            {unusedReport && unusedReport.files.length > 0 && (
              <div
                className="settings-tag-list"
                role="list"
                aria-label="Unused attachments"
              >
                {unusedReport.files.slice(0, 12).map((item) => (
                  <span
                    key={item.relativePath}
                    className="settings-tag"
                    role="listitem"
                  >
                    <code className="settings-tag-label">
                      {item.relativePath.replace(/^attachments\//, "")} (
                      {formatByteSize(item.byteLength)})
                    </code>
                  </span>
                ))}
                {unusedReport.files.length > 12 && (
                  <span className="settings-tag" role="listitem">
                    <code className="settings-tag-label">
                      +{unusedReport.files.length - 12} more
                    </code>
                  </span>
                )}
              </div>
            )}
          </div>

          <SettingRow
            settingId="vault.autoTrashUnusedAttachments"
            highlighted={
              highlightedSettingId === "vault.autoTrashUnusedAttachments"
            }
            label={t("settings.vault.autoTrash")}
            htmlFor="vault-auto-trash-attachments"
            hint={t("settings.vault.autoTrashHint")}
          >
            <button
              id="vault-auto-trash-attachments"
              type="button"
              role="switch"
              aria-checked={appSettings.autoTrashUnusedAttachments}
              className="settings-switch"
              onClick={() =>
                onUpdateAppSettings(
                  (prev) => ({
                    ...prev,
                    autoTrashUnusedAttachments:
                      !prev.autoTrashUnusedAttachments,
                  }),
                  { label: "Auto-clean unused attachments" },
                )
              }
            />
            <SettingResetButton
              disabled={appSettings.autoTrashUnusedAttachments === true}
              label="Auto-Clean Unused Attachments"
              onClick={() =>
                onUpdateAppSettings(
                  (prev) => ({
                    ...prev,
                    autoTrashUnusedAttachments: true,
                  }),
                  { label: "Reset Auto-Clean Unused Attachments" },
                )
              }
            />
          </SettingRow>

          {appSettings.autoTrashUnusedAttachments && (
            <SettingRow
              settingId="vault.unusedAttachmentGraceMinutes"
              highlighted={
                highlightedSettingId === "vault.unusedAttachmentGraceMinutes"
              }
              label={t("settings.vault.graceWindow")}
              htmlFor="vault-attachment-grace-select"
              hint={t("settings.vault.graceWindowHint")}
            >
              <select
                id="vault-attachment-grace-select"
                className="settings-select"
                value={
                  customGraceMode
                    ? "custom"
                    : String(appSettings.unusedAttachmentGraceMinutes)
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "custom") {
                    setCustomGraceMode(true);
                    return;
                  }
                  const mins = Number.parseInt(val, 10);
                  if (Number.isFinite(mins)) {
                    setCustomGraceMode(false);
                    onUpdateAppSettings(
                      (prev) => ({
                        ...prev,
                        unusedAttachmentGraceMinutes: Math.min(
                          MAX_UNUSED_ATTACHMENT_GRACE_MINUTES,
                          Math.max(0, mins),
                        ),
                      }),
                      { label: "Attachment protection window" },
                    );
                  }
                }}
              >
                {GRACE_PRESETS.map((preset) => (
                  <option key={preset.value} value={String(preset.value)}>
                    {t(preset.labelKey)}
                  </option>
                ))}
                <option value="custom">{t("common.customMinutes")}</option>
              </select>
              {customGraceMode && (
                <input
                  type="number"
                  min={0}
                  max={MAX_UNUSED_ATTACHMENT_GRACE_MINUTES}
                  className="settings-input settings-input-compact"
                  aria-label="Custom protection minutes"
                  value={customGraceInput}
                  onChange={(e) => {
                    const nextRaw = e.target.value;
                    setCustomGraceInput(nextRaw);
                    const parsed = Number.parseInt(nextRaw, 10);
                    if (Number.isFinite(parsed)) {
                      onUpdateAppSettings(
                        (prev) => ({
                          ...prev,
                          unusedAttachmentGraceMinutes: Math.min(
                            MAX_UNUSED_ATTACHMENT_GRACE_MINUTES,
                            Math.max(0, parsed),
                          ),
                        }),
                        {
                          label: "Attachment protection window",
                          coalesceKey: "vault.unusedAttachmentGraceMinutes",
                        },
                      );
                    }
                  }}
                />
              )}
              <SettingResetButton
                disabled={
                  appSettings.unusedAttachmentGraceMinutes ===
                  DEFAULT_UNUSED_ATTACHMENT_GRACE_MINUTES
                }
                label="Attachment Protection Window"
                onClick={() => {
                  setCustomGraceMode(false);
                  onUpdateAppSettings(
                    (prev) => ({
                      ...prev,
                      unusedAttachmentGraceMinutes:
                        DEFAULT_UNUSED_ATTACHMENT_GRACE_MINUTES,
                    }),
                    { label: "Reset Attachment Protection Window" },
                  );
                }}
              />
            </SettingRow>
          )}

          <div
            data-setting-id="vault.excludedFolders"
            className={`settings-row settings-row-stacked${rowHighlightClass(highlightedSettingId, "vault.excludedFolders")}`}
          >
            <div className="settings-row-top">
              <div className="settings-row-info">
                <label
                  htmlFor="excluded-folders-input"
                  className="settings-row-label"
                >
                  {t("settings.vault.excludedFolders")}
                </label>
                <span className="settings-row-hint">
                  {t("settings.vault.excludedFoldersHint")}
                </span>
              </div>
              <div className="settings-control">
                <form
                  className="settings-control"
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAddExcludedFolder();
                  }}
                >
                  <input
                    id="excluded-folders-input"
                    type="text"
                    className="settings-input settings-input-mono"
                    value={excludedInput}
                    placeholder="node_modules"
                    onChange={(e) => {
                      setExcludedInput(e.target.value);
                      if (excludedError) {
                        setExcludedError(null);
                      }
                    }}
                  />
                  <button type="submit" className="btn">
                    {t("settings.vault.add")}
                  </button>
                </form>
                <SettingResetButton
                  disabled={vaultSettings.excludedFolders.length === 0}
                  label={t("settings.vault.excludedFolders")}
                  onClick={() => {
                    setExcludedError(null);
                    void onUpdateVaultSettings(
                      { ...vaultSettings, excludedFolders: [] },
                      { label: "Reset Excluded Folders" },
                    );
                  }}
                />
              </div>
            </div>

            {excludedError && (
              <div className="settings-inline-error" role="alert">
                {excludedError}
              </div>
            )}

            {vaultSettings.excludedFolders.length > 0 && (
              <div
                className="settings-tag-list"
                role="list"
                aria-label="Excluded folders"
              >
                {vaultSettings.excludedFolders.map((folder) => (
                  <span key={folder} className="settings-tag" role="listitem">
                    <code className="settings-tag-label">{folder}</code>
                    <button
                      type="button"
                      className="settings-tag-remove"
                      aria-label={`Remove excluded folder ${folder}`}
                      onClick={() => handleRemoveExcludedFolder(folder)}
                    >
                      <CloseIcon />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
