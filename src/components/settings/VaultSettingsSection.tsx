import { useCallback, useEffect, useState } from "react";
import { validateExcludedFolderInput } from "../../core/explorerUtils";
import { formatByteSize } from "../../core/mediaFiles";
import type {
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

export interface VaultSettingsSectionProps {
  vault: VaultInfo | null;
  vaultSettings: VaultSettings;
  highlightedSettingId: string | null;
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
  vaultSettings,
  highlightedSettingId,
  onUpdateVaultSettings,
  onOpenAttachmentsFolder,
  onScanUnusedAttachments,
  onTrashUnusedAttachments,
}: VaultSettingsSectionProps) {
  const [unusedReport, setUnusedReport] =
    useState<UnusedAttachmentsReport | null>(null);
  const [attachmentsBusy, setAttachmentsBusy] = useState(false);
  const [attachmentsMessage, setAttachmentsMessage] = useState<string | null>(
    null,
  );
  const [attachmentsError, setAttachmentsError] = useState<string | null>(null);
  const [excludedInput, setExcludedInput] = useState("");
  const [excludedError, setExcludedError] = useState<string | null>(null);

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
            Vault Settings
          </h2>
          <p className="settings-panel-desc">
            Stored per vault inside <code>.scription/settings.json</code>.
          </p>
        </div>
      </header>

      {!vault ? (
        <div className="settings-empty">
          Open a vault to configure its note extension, sort order, and excluded
          folders.
        </div>
      ) : (
        <div className="settings-group">
          <SettingRow
            settingId="vault.defaultNoteExtension"
            highlighted={highlightedSettingId === "vault.defaultNoteExtension"}
            label="Default Note Extension"
            htmlFor="default-ext-select"
            hint="Extension appended when creating a note without one."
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
              label="Default Note Extension"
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
            label="File Tree Sort Order"
            htmlFor="sort-order-select"
            hint="Controls how files and folders are ordered in the Explorer."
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
              <option value="nameAsc">Name (A-Z)</option>
              <option value="nameDesc">Name (Z-A)</option>
              <option value="modifiedDesc">Modified (Newest)</option>
              <option value="modifiedAsc">Modified (Oldest)</option>
            </select>
            <SettingResetButton
              disabled={vaultSettings.sortOrder === "nameAsc"}
              label="File Tree Sort Order"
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
            label="Show Hidden Files"
            htmlFor="show-hidden-files-switch"
            hint={
              <>
                Show dotfiles and hidden folders in Explorer. The internal{" "}
                <code>.scription</code> directory always stays hidden.
              </>
            }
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
              label="Show Hidden Files"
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
            label="Show Attachments Folder"
            htmlFor="show-attachments-folder-switch"
            hint={
              <>
                Show the vault <code>attachments</code> folder in Explorer. Kept
                hidden by default to keep your note tree clean.
              </>
            }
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
              label="Show Attachments Folder"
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
            label="Attachments Folder"
            hint={
              <>
                Pasted and dropped images and PDFs are stored in{" "}
                <code>attachments/</code>. Open it directly in your file
                manager.
              </>
            }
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
              Open Folder
            </button>
          </SettingRow>

          <div
            data-setting-id="vault.cleanUnusedAttachments"
            className={`settings-row settings-row-stacked${rowHighlightClass(highlightedSettingId, "vault.cleanUnusedAttachments")}`}
          >
            <div className="settings-row-top">
              <div className="settings-row-info">
                <span className="settings-row-label">
                  Clean Unused Attachments
                </span>
                <span className="settings-row-hint">
                  Find files in <code>attachments/</code> not referenced by any
                  note and move them safely to Trash.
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
                  {attachmentsBusy ? "Scanning..." : "Scan Unused"}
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
                  Excluded Folders
                </label>
                <span className="settings-row-hint">
                  Folder names or relative paths hidden from Explorer, watcher,
                  and Vaultbar (e.g. <code>node_modules</code> or{" "}
                  <code>archive/drafts</code>).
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
                    placeholder="e.g. node_modules"
                    onChange={(e) => {
                      setExcludedInput(e.target.value);
                      if (excludedError) {
                        setExcludedError(null);
                      }
                    }}
                  />
                  <button type="submit" className="btn">
                    Add
                  </button>
                </form>
                <SettingResetButton
                  disabled={vaultSettings.excludedFolders.length === 0}
                  label="Excluded Folders"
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
