import { useState } from "react";
import {
  DEFAULT_VAULT_THEME,
  MAX_EDITOR_FONT_SIZE,
  MIN_EDITOR_FONT_SIZE,
  formatRgbString,
  hexToRgb,
  rgbToHex,
  sanitizeHexColor,
} from "../../core/themeEngine";
import type {
  CssSnippet,
  DarkSurface,
  ThemeMode,
  VaultInfo,
  VaultTheme,
} from "../../types/vault";
import { ShortcutBadges } from "../ShortcutBadges";
import {
  SettingResetButton,
  SettingRow,
  rowHighlightClass,
} from "./SettingsPrimitives";

const THEME_MODES: { value: ThemeMode; label: string }[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "system", label: "System" },
];

const DARK_SURFACES: { value: DarkSurface; label: string }[] = [
  { value: "classic", label: "Classic" },
  { value: "midnight", label: "Midnight" },
  { value: "slate", label: "Slate" },
];

const RGB_CHANNELS: readonly { key: "r" | "g" | "b"; label: string }[] = [
  { key: "r", label: "R" },
  { key: "g", label: "G" },
  { key: "b", label: "B" },
];

export interface AppearanceSettingsSectionProps {
  vault: VaultInfo | null;
  vaultTheme: VaultTheme;
  snippets: CssSnippet[];
  snippetsEmergencyDisabled: boolean;
  emergencySnippetShortcut: string;
  isMac: boolean;
  highlightedSettingId: string | null;
  onUpdateVaultTheme: (
    updater: (prev: VaultTheme) => VaultTheme,
    meta?: { label?: string; coalesceKey?: string },
  ) => void;
  onReloadSnippets: () => Promise<void>;
  onEmergencyDisableSnippets: () => void;
  onReenableSnippets: () => void;
}

export function AppearanceSettingsSection({
  vault,
  vaultTheme,
  snippets,
  snippetsEmergencyDisabled,
  emergencySnippetShortcut,
  isMac,
  highlightedSettingId,
  onUpdateVaultTheme,
  onReloadSnippets,
  onEmergencyDisableSnippets,
  onReenableSnippets,
}: AppearanceSettingsSectionProps) {
  const [reloadingSnippets, setReloadingSnippets] = useState(false);

  const enabledSet = new Set(vaultTheme.enabledSnippets);
  const currentHex = sanitizeHexColor(vaultTheme.accentColor);
  const currentRgb = hexToRgb(currentHex);

  const updateRgbChannel = (channel: "r" | "g" | "b", value: number) => {
    const nextHex = rgbToHex({ ...currentRgb, [channel]: value });
    onUpdateVaultTheme(
      (prev) => ({ ...prev, accentColor: nextHex }),
      { label: "Accent color", coalesceKey: "theme.accentColor" },
    );
  };

  const toggleSnippet = (name: string) => {
    onUpdateVaultTheme(
      (prev) => {
        const nextEnabled = prev.enabledSnippets.includes(name)
          ? prev.enabledSnippets.filter((item) => item !== name)
          : [...prev.enabledSnippets, name].sort();
        return { ...prev, enabledSnippets: nextEnabled };
      },
      { label: `Toggle CSS snippet ${name}` },
    );
  };

  const handleReloadSnippets = () => {
    setReloadingSnippets(true);
    void onReloadSnippets().finally(() => {
      setReloadingSnippets(false);
    });
  };

  return (
    <section
      className="settings-panel"
      aria-labelledby="settings-appearance-title"
    >
      <header className="settings-panel-header">
        <div>
          <h2 id="settings-appearance-title" className="settings-panel-title">
            Appearance
          </h2>
          <p className="settings-panel-desc">
            Per-vault theme, highlight color, typography, and CSS snippets saved in{" "}
            <code>.scription/theme.json</code>.
          </p>
        </div>
        {vault && (
          <div className="settings-panel-actions">
            <button
              type="button"
              className="btn"
              onClick={() =>
                onUpdateVaultTheme(
                  (prev) => ({
                    ...DEFAULT_VAULT_THEME,
                    enabledSnippets: prev.enabledSnippets,
                  }),
                  { label: "Reset Appearance theme" },
                )
              }
            >
              Reset Theme
            </button>
          </div>
        )}
      </header>

      {!vault ? (
        <div className="settings-empty">
          Open a vault to customize its theme and typography.
        </div>
      ) : (
        <div className="settings-group">
          <SettingRow
            settingId="appearance.mode"
            highlighted={highlightedSettingId === "appearance.mode"}
            label="Color Mode"
            hint="Switch between dark, light, or your OS preference."
          >
            <div
              className="settings-segmented"
              role="radiogroup"
              aria-label="Color Mode"
            >
              {THEME_MODES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={vaultTheme.mode === option.value}
                  className={`settings-segmented-btn${
                    vaultTheme.mode === option.value ? " is-active" : ""
                  }`}
                  onClick={() =>
                    onUpdateVaultTheme(
                      (prev) => ({ ...prev, mode: option.value }),
                      { label: `Color mode (${option.label})` },
                    )
                  }
                >
                  {option.label}
                </button>
              ))}
            </div>
            <SettingResetButton
              disabled={vaultTheme.mode === DEFAULT_VAULT_THEME.mode}
              label="Color Mode"
              onClick={() =>
                onUpdateVaultTheme(
                  (prev) => ({ ...prev, mode: DEFAULT_VAULT_THEME.mode }),
                  { label: "Reset Color Mode" },
                )
              }
            />
          </SettingRow>

          <SettingRow
            settingId="appearance.darkSurface"
            highlighted={highlightedSettingId === "appearance.darkSurface"}
            label="Dark Surface Tone"
            hint="Adjust dark mode surface contrast: Classic neutral gray, Midnight deep dark, or cool Slate."
          >
            <div
              className="settings-segmented"
              role="radiogroup"
              aria-label="Dark Surface Tone"
            >
              {DARK_SURFACES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={vaultTheme.darkSurface === option.value}
                  className={`settings-segmented-btn${
                    vaultTheme.darkSurface === option.value ? " is-active" : ""
                  }`}
                  onClick={() =>
                    onUpdateVaultTheme(
                      (prev) => ({
                        ...prev,
                        darkSurface: option.value,
                      }),
                      { label: `Dark surface (${option.label})` },
                    )
                  }
                >
                  {option.label}
                </button>
              ))}
            </div>
            <SettingResetButton
              disabled={
                vaultTheme.darkSurface === DEFAULT_VAULT_THEME.darkSurface
              }
              label="Dark Surface Tone"
              onClick={() =>
                onUpdateVaultTheme(
                  (prev) => ({
                    ...prev,
                    darkSurface: DEFAULT_VAULT_THEME.darkSurface,
                  }),
                  { label: "Reset Dark Surface Tone" },
                )
              }
            />
          </SettingRow>

          <SettingRow
            settingId="appearance.useCustomAccent"
            highlighted={highlightedSettingId === "appearance.useCustomAccent"}
            label="Theme Accent Color"
            htmlFor="custom-theme-color-switch"
            hint="Override the default accent color for buttons, active tabs, and focus outlines."
          >
            <span className="settings-accent-swatch" aria-hidden="true" />
            <button
              id="custom-theme-color-switch"
              type="button"
              role="switch"
              aria-checked={vaultTheme.useCustomAccent}
              className="settings-switch"
              onClick={() =>
                onUpdateVaultTheme(
                  (prev) => ({
                    ...prev,
                    useCustomAccent: !prev.useCustomAccent,
                  }),
                  { label: "Toggle custom accent color" },
                )
              }
            />
            <SettingResetButton
              disabled={
                vaultTheme.useCustomAccent ===
                DEFAULT_VAULT_THEME.useCustomAccent
              }
              label="Theme Accent Color"
              onClick={() =>
                onUpdateVaultTheme(
                  (prev) => ({
                    ...prev,
                    useCustomAccent: DEFAULT_VAULT_THEME.useCustomAccent,
                  }),
                  { label: "Reset Theme Accent Color" },
                )
              }
            />
          </SettingRow>

          {vaultTheme.useCustomAccent && (
            <div
              data-setting-id="appearance.accentColor"
              className={`settings-row settings-row-rgb${rowHighlightClass(highlightedSettingId, "appearance.accentColor")}`}
            >
              <div className="settings-row-info">
                <label
                  htmlFor="theme-color-picker"
                  className="settings-row-label"
                >
                  Accent Color (RGB)
                </label>
                <span className="settings-row-hint">
                  Pick a color or fine-tune Red, Green, and Blue channels (0 to 255).
                </span>
                <div className="settings-color-summary">
                  <input
                    id="theme-color-picker"
                    className="settings-color-picker"
                    type="color"
                    value={currentHex}
                    aria-label="Pick theme color"
                    onChange={(e) => {
                      const nextHex = sanitizeHexColor(e.target.value);
                      onUpdateVaultTheme(
                        (prev) => ({
                          ...prev,
                          accentColor: nextHex,
                        }),
                        {
                          label: `Accent color (${nextHex})`,
                          coalesceKey: "theme.accentColor",
                        },
                      );
                    }}
                  />
                  <code className="settings-rgb-code">
                    {formatRgbString(currentRgb)}
                  </code>
                  <code className="settings-rgb-code">{currentHex}</code>
                  <SettingResetButton
                    disabled={currentHex === DEFAULT_VAULT_THEME.accentColor}
                    label="Accent Color"
                    onClick={() =>
                      onUpdateVaultTheme(
                        (prev) => ({
                          ...prev,
                          accentColor: DEFAULT_VAULT_THEME.accentColor,
                        }),
                        { label: "Reset Accent Color" },
                      )
                    }
                  />
                </div>
              </div>

              <div className="settings-rgb-stack">
                {RGB_CHANNELS.map(({ key, label }) => (
                  <div key={key} className="settings-rgb-channel">
                    <label
                      htmlFor={`theme-rgb-${key}`}
                      className="settings-rgb-label"
                    >
                      {label}
                    </label>
                    <input
                      id={`theme-rgb-${key}`}
                      className="settings-slider"
                      type="range"
                      min={0}
                      max={255}
                      step={1}
                      value={currentRgb[key]}
                      onChange={(e) =>
                        updateRgbChannel(key, Number(e.target.value))
                      }
                    />
                    <span className="settings-value-readout">
                      {currentRgb[key]}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <SettingRow
            settingId="appearance.editorFontSize"
            highlighted={highlightedSettingId === "appearance.editorFontSize"}
            label="Editor Font Size"
            htmlFor="editor-font-slider"
            hint={`Font size for the Markdown editor (${MIN_EDITOR_FONT_SIZE}px to ${MAX_EDITOR_FONT_SIZE}px).`}
          >
            <div className="settings-slider-group">
              <input
                id="editor-font-slider"
                className="settings-slider"
                type="range"
                min={MIN_EDITOR_FONT_SIZE}
                max={MAX_EDITOR_FONT_SIZE}
                step={1}
                value={vaultTheme.editorFontSize}
                onChange={(e) => {
                  const nextSize = Number(e.target.value);
                  onUpdateVaultTheme(
                    (prev) => ({
                      ...prev,
                      editorFontSize: nextSize,
                    }),
                    {
                      label: `Editor font size (${nextSize}px)`,
                      coalesceKey: "theme.editorFontSize",
                    },
                  );
                }}
              />
              <span className="settings-value-readout">
                {vaultTheme.editorFontSize}px
              </span>
            </div>
            <SettingResetButton
              disabled={
                vaultTheme.editorFontSize === DEFAULT_VAULT_THEME.editorFontSize
              }
              label="Editor Font Size"
              onClick={() =>
                onUpdateVaultTheme(
                  (prev) => ({
                    ...prev,
                    editorFontSize: DEFAULT_VAULT_THEME.editorFontSize,
                  }),
                  { label: "Reset Editor Font Size" },
                )
              }
            />
          </SettingRow>
        </div>
      )}

      <div
        data-setting-id="appearance.cssSnippets"
        className={`settings-subsection${rowHighlightClass(highlightedSettingId, "appearance.cssSnippets")}`}
        aria-labelledby="settings-snippets-title"
      >
        <header className="settings-panel-header">
          <div>
            <h3
              id="settings-snippets-title"
              className="settings-subsection-title"
            >
              CSS Snippets
            </h3>
            <p className="settings-panel-desc">
              Place <code>.css</code> files inside{" "}
              <code>.scription/snippets/</code>. Quick disable shortcut:{" "}
              <ShortcutBadges
                shortcut={emergencySnippetShortcut}
                isMac={isMac}
              />
            </p>
          </div>
          {vault && (
            <div className="settings-panel-actions">
              <button
                type="button"
                className="btn"
                disabled={reloadingSnippets}
                onClick={handleReloadSnippets}
              >
                {reloadingSnippets ? "Reloading..." : "Reload"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={snippetsEmergencyDisabled || snippets.length === 0}
                onClick={onEmergencyDisableSnippets}
              >
                Disable All
              </button>
            </div>
          )}
        </header>

        {snippetsEmergencyDisabled && (
          <div
            className="settings-banner settings-banner-warning"
            role="alert"
          >
            <span>All CSS snippets are currently disabled.</span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onReenableSnippets}
            >
              Re-enable Snippets
            </button>
          </div>
        )}

        {!vault ? (
          <div className="settings-empty">
            Open a vault to inspect and toggle its CSS snippets.
          </div>
        ) : snippets.length === 0 ? (
          <div className="settings-empty">
            No CSS snippets found. Create a <code>.scription/snippets/</code>{" "}
            folder in your vault and add <code>.css</code> files, then click
            Reload.
          </div>
        ) : (
          <div className="settings-snippet-list">
            {snippets.map((snippet) => {
              const hasError = snippet.error !== null;
              const enabled =
                !hasError &&
                !snippetsEmergencyDisabled &&
                enabledSet.has(snippet.name);

              return (
                <div key={snippet.name} className="settings-row">
                  <div className="settings-row-info">
                    <span className="settings-row-label">{snippet.name}</span>
                    {hasError ? (
                      <span className="settings-snippet-error" role="alert">
                        {snippet.error}
                      </span>
                    ) : (
                      <span className="settings-row-hint">
                        {!enabledSet.has(snippet.name)
                          ? "Off by default (enable to apply)"
                          : snippetsEmergencyDisabled
                            ? "Suspended by emergency disable"
                            : "Active"}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={`Toggle snippet ${snippet.name}`}
                    disabled={hasError || snippetsEmergencyDisabled}
                    className="settings-switch"
                    onClick={() => toggleSnippet(snippet.name)}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
