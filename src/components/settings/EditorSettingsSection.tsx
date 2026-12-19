import { useCallback } from "react";
import {
  DEFAULT_EDITOR_LINE_HEIGHT,
  DEFAULT_EDITOR_SETTINGS,
  MAX_EDITOR_LINE_HEIGHT,
  MIN_EDITOR_LINE_HEIGHT,
} from "../../core/editorSettings";
import type { AppSettings, EditorSettings } from "../../types/vault";
import { SettingResetButton, SettingRow } from "./SettingsPrimitives";

const TAB_SIZE_OPTIONS: readonly number[] = [2, 4, 8];

export interface EditorSettingsSectionProps {
  editor: EditorSettings;
  systemFonts: string[];
  highlightedSettingId: string | null;
  onUpdateAppSettings: (
    updater: (prev: AppSettings) => AppSettings,
    meta?: { label?: string; coalesceKey?: string },
  ) => void;
}

export function EditorSettingsSection({
  editor,
  systemFonts,
  highlightedSettingId,
  onUpdateAppSettings,
}: EditorSettingsSectionProps) {
  const updateEditorSetting = useCallback(
    <K extends keyof EditorSettings>(
      key: K,
      value: EditorSettings[K],
      meta: { label: string; coalesceKey?: string },
    ) => {
      onUpdateAppSettings(
        (prev) => ({
          ...prev,
          editor: {
            ...prev.editor,
            [key]: value,
          },
        }),
        meta,
      );
    },
    [onUpdateAppSettings],
  );

  return (
    <section className="settings-panel" aria-labelledby="settings-editor-title">
      <header className="settings-panel-header">
        <div>
          <h2 id="settings-editor-title" className="settings-panel-title">
            Editor
          </h2>
          <p className="settings-panel-desc">
            Typography, layout width, indentation, and typing behavior across all vaults.
          </p>
        </div>
        <div className="settings-panel-actions">
          <button
            type="button"
            className="btn"
            onClick={() =>
              onUpdateAppSettings(
                (prev) => ({
                  ...prev,
                  editor: { ...DEFAULT_EDITOR_SETTINGS },
                }),
                { label: "Reset Editor settings" },
              )
            }
          >
            Reset Editor
          </button>
        </div>
      </header>

      <div className="settings-group">
        <SettingRow
          settingId="editor.fontFamily"
          highlighted={highlightedSettingId === "editor.fontFamily"}
          label="Font Family"
          htmlFor="editor-font-family-select"
          hint="Choose any installed system font for notes, or use the default interface font."
        >
          <select
            id="editor-font-family-select"
            className="settings-select"
            value={editor.fontFamily}
            onChange={(e) => {
              const nextFont = e.target.value;
              updateEditorSetting("fontFamily", nextFont, {
                label: nextFont
                  ? `Editor font (${nextFont})`
                  : "Editor font (System Default)",
              });
            }}
          >
            <option value="">System Default</option>
            {editor.fontFamily && !systemFonts.includes(editor.fontFamily) && (
              <option value={editor.fontFamily}>{editor.fontFamily}</option>
            )}
            {systemFonts.map((font) => (
              <option key={font} value={font}>
                {font}
              </option>
            ))}
          </select>
          <SettingResetButton
            disabled={editor.fontFamily === DEFAULT_EDITOR_SETTINGS.fontFamily}
            label="Font Family"
            onClick={() =>
              updateEditorSetting(
                "fontFamily",
                DEFAULT_EDITOR_SETTINGS.fontFamily,
                { label: "Reset Editor Font Family" },
              )
            }
          />
        </SettingRow>

        <SettingRow
          settingId="editor.readableLineWidth"
          highlighted={highlightedSettingId === "editor.readableLineWidth"}
          label="Readable Line Width"
          htmlFor="editor-readable-width-switch"
          hint="Center notes in a 760px reading column instead of spanning the full pane."
        >
          <button
            id="editor-readable-width-switch"
            type="button"
            role="switch"
            aria-checked={editor.readableLineWidth}
            className="settings-switch"
            onClick={() => {
              const next = !editor.readableLineWidth;
              updateEditorSetting("readableLineWidth", next, {
                label: next
                  ? "Enable Readable Line Width"
                  : "Disable Readable Line Width",
              });
            }}
          >
            <span className="settings-switch-thumb" />
          </button>
          <SettingResetButton
            disabled={
              editor.readableLineWidth ===
              DEFAULT_EDITOR_SETTINGS.readableLineWidth
            }
            label="Readable Line Width"
            onClick={() =>
              updateEditorSetting(
                "readableLineWidth",
                DEFAULT_EDITOR_SETTINGS.readableLineWidth,
                { label: "Reset Readable Line Width" },
              )
            }
          />
        </SettingRow>

        <SettingRow
          settingId="editor.lineHeight"
          highlighted={highlightedSettingId === "editor.lineHeight"}
          label="Line Height"
          htmlFor="editor-line-height-slider"
          hint={`Vertical spacing between lines (${MIN_EDITOR_LINE_HEIGHT.toFixed(1)} to ${MAX_EDITOR_LINE_HEIGHT.toFixed(1)}).`}
        >
          <div className="settings-slider-group">
            <input
              id="editor-line-height-slider"
              className="settings-slider"
              type="range"
              min={MIN_EDITOR_LINE_HEIGHT}
              max={MAX_EDITOR_LINE_HEIGHT}
              step={0.05}
              value={editor.lineHeight}
              onChange={(e) => {
                const nextVal = Number(e.target.value);
                updateEditorSetting("lineHeight", nextVal, {
                  label: `Editor line height (${nextVal.toFixed(2)})`,
                  coalesceKey: "editor.lineHeight",
                });
              }}
            />
            <span className="settings-value-readout">
              {editor.lineHeight.toFixed(2)}
            </span>
          </div>
          <SettingResetButton
            disabled={editor.lineHeight === DEFAULT_EDITOR_LINE_HEIGHT}
            label="Line Height"
            onClick={() =>
              updateEditorSetting("lineHeight", DEFAULT_EDITOR_LINE_HEIGHT, {
                label: "Reset Line Height",
              })
            }
          />
        </SettingRow>

        <SettingRow
          settingId="editor.tabSize"
          highlighted={highlightedSettingId === "editor.tabSize"}
          label="Tab Size"
          hint="Spaces inserted per indentation level when pressing Tab."
        >
          <div
            className="settings-segmented"
            role="radiogroup"
            aria-label="Tab Size"
          >
            {TAB_SIZE_OPTIONS.map((size) => (
              <button
                key={size}
                type="button"
                role="radio"
                aria-checked={editor.tabSize === size}
                className={`settings-segmented-btn${
                  editor.tabSize === size ? " is-active" : ""
                }`}
                onClick={() =>
                  updateEditorSetting("tabSize", size, {
                    label: `Tab size (${size} spaces)`,
                  })
                }
              >
                {size}
              </button>
            ))}
          </div>
          <SettingResetButton
            disabled={editor.tabSize === DEFAULT_EDITOR_SETTINGS.tabSize}
            label="Tab Size"
            onClick={() =>
              updateEditorSetting("tabSize", DEFAULT_EDITOR_SETTINGS.tabSize, {
                label: "Reset Tab Size",
              })
            }
          />
        </SettingRow>

        <SettingRow
          settingId="editor.autoPairBrackets"
          highlighted={highlightedSettingId === "editor.autoPairBrackets"}
          label="Auto-Pair Brackets"
          htmlFor="editor-autopair-switch"
          hint="Automatically close (), [], {}, quotes, and backticks while typing."
        >
          <button
            id="editor-autopair-switch"
            type="button"
            role="switch"
            aria-checked={editor.autoPairBrackets}
            className="settings-switch"
            onClick={() => {
              const next = !editor.autoPairBrackets;
              updateEditorSetting("autoPairBrackets", next, {
                label: next
                  ? "Enable Auto-Pair Brackets"
                  : "Disable Auto-Pair Brackets",
              });
            }}
          >
            <span className="settings-switch-thumb" />
          </button>
          <SettingResetButton
            disabled={
              editor.autoPairBrackets ===
              DEFAULT_EDITOR_SETTINGS.autoPairBrackets
            }
            label="Auto-Pair Brackets"
            onClick={() =>
              updateEditorSetting(
                "autoPairBrackets",
                DEFAULT_EDITOR_SETTINGS.autoPairBrackets,
                { label: "Reset Auto-Pair Brackets" },
              )
            }
          />
        </SettingRow>

        <SettingRow
          settingId="editor.wrapSelection"
          highlighted={highlightedSettingId === "editor.wrapSelection"}
          label="Wrap Selection on Typing"
          htmlFor="editor-wrap-selection-switch"
          hint="Surround selected text when typing *, ~, =, `, $, quotes, or brackets."
        >
          <button
            id="editor-wrap-selection-switch"
            type="button"
            role="switch"
            aria-checked={editor.wrapSelection}
            className="settings-switch"
            onClick={() => {
              const next = !editor.wrapSelection;
              updateEditorSetting("wrapSelection", next, {
                label: next
                  ? "Enable Selection Wrapping"
                  : "Disable Selection Wrapping",
              });
            }}
          >
            <span className="settings-switch-thumb" />
          </button>
          <SettingResetButton
            disabled={
              editor.wrapSelection === DEFAULT_EDITOR_SETTINGS.wrapSelection
            }
            label="Wrap Selection on Typing"
            onClick={() =>
              updateEditorSetting(
                "wrapSelection",
                DEFAULT_EDITOR_SETTINGS.wrapSelection,
                { label: "Reset Selection Wrapping" },
              )
            }
          />
        </SettingRow>

        <SettingRow
          settingId="editor.showInlineTitle"
          highlighted={highlightedSettingId === "editor.showInlineTitle"}
          label="Inline Note Title"
          htmlFor="editor-inline-title-switch"
          hint="Display an editable file-name title header at the top of each note."
        >
          <button
            id="editor-inline-title-switch"
            type="button"
            role="switch"
            aria-checked={editor.showInlineTitle}
            className="settings-switch"
            onClick={() => {
              const next = !editor.showInlineTitle;
              updateEditorSetting("showInlineTitle", next, {
                label: next
                  ? "Show Inline Note Title"
                  : "Hide Inline Note Title",
              });
            }}
          >
            <span className="settings-switch-thumb" />
          </button>
          <SettingResetButton
            disabled={
              editor.showInlineTitle === DEFAULT_EDITOR_SETTINGS.showInlineTitle
            }
            label="Inline Note Title"
            onClick={() =>
              updateEditorSetting(
                "showInlineTitle",
                DEFAULT_EDITOR_SETTINGS.showInlineTitle,
                { label: "Reset Inline Note Title" },
              )
            }
          />
        </SettingRow>
      </div>
    </section>
  );
}
