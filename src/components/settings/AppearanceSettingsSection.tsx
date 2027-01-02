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
import { useI18n } from "../../i18n";
import type {
  CssSnippet,
  DarkSurface,
  LightSurface,
  VaultInfo,
  VaultTheme,
} from "../../types/vault";
import { ShortcutBadges } from "../ShortcutBadges";
import {
  SettingResetButton,
  SettingRow,
  rowHighlightClass,
} from "./SettingsPrimitives";

const DARK_THEMES: readonly { value: DarkSurface; label: string }[] = [
  { value: "classic", label: "Classic" },
  { value: "midnight", label: "Midnight" },
  { value: "slate", label: "Slate" },
  { value: "nord", label: "Nord" },
  { value: "gruvbox", label: "Gruvbox" },
  { value: "forest", label: "Forest" },
];

const LIGHT_THEMES: readonly { value: LightSurface; label: string }[] = [
  { value: "paper", label: "Paper Light" },
  { value: "sepia", label: "Sepia" },
];

function encodeThemeSelectValue(theme: VaultTheme): string {
  if (theme.mode === "system") {
    return "system";
  }
  if (theme.mode === "light") {
    return `light:${theme.lightSurface}`;
  }
  return `dark:${theme.darkSurface}`;
}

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
  const { t } = useI18n();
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
            {t("settings.appearance.title")}
          </h2>
          <p className="settings-panel-desc">{t("settings.appearance.desc")}</p>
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
              {t("settings.appearance.resetTheme")}
            </button>
          </div>
        )}
      </header>

      {!vault ? (
        <div className="settings-empty">
          {t("settings.appearance.openVaultHint")}
        </div>
      ) : (
        <div className="settings-group">
          <SettingRow
            settingId="appearance.theme"
            highlighted={
              highlightedSettingId === "appearance.theme" ||
              highlightedSettingId === "appearance.mode" ||
              highlightedSettingId === "appearance.darkSurface" ||
              highlightedSettingId === "appearance.lightSurface"
            }
            label={t("settings.appearance.colorMode")}
            htmlFor="appearance-theme-select"
            hint={t("settings.appearance.colorModeHint")}
          >
            <select
              id="appearance-theme-select"
              className="settings-select"
              value={encodeThemeSelectValue(vaultTheme)}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === "system") {
                  onUpdateVaultTheme(
                    (prev) => ({
                      ...prev,
                      mode: "system",
                      darkSurface: "classic",
                      lightSurface: "paper",
                    }),
                    { label: "Theme (System)" },
                  );
                  return;
                }
                if (raw.startsWith("dark:")) {
                  const darkSurface = raw.slice(5) as DarkSurface;
                  onUpdateVaultTheme(
                    (prev) => ({
                      ...prev,
                      mode: "dark",
                      darkSurface,
                    }),
                    { label: `Theme (${darkSurface})` },
                  );
                  return;
                }
                if (raw.startsWith("light:")) {
                  const lightSurface = raw.slice(6) as LightSurface;
                  onUpdateVaultTheme(
                    (prev) => ({
                      ...prev,
                      mode: "light",
                      lightSurface,
                    }),
                    { label: `Theme (${lightSurface})` },
                  );
                }
              }}
            >
              <option value="system">
                {t("settings.appearance.modeSystem")} (Classic / Paper Light)
              </option>
              <optgroup label={t("settings.appearance.modeDark")}>
                {DARK_THEMES.map((option) => (
                  <option key={option.value} value={`dark:${option.value}`}>
                    {option.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t("settings.appearance.modeLight")}>
                {LIGHT_THEMES.map((option) => (
                  <option key={option.value} value={`light:${option.value}`}>
                    {option.label}
                  </option>
                ))}
              </optgroup>
            </select>
            <SettingResetButton
              disabled={
                vaultTheme.mode === DEFAULT_VAULT_THEME.mode &&
                vaultTheme.darkSurface === DEFAULT_VAULT_THEME.darkSurface &&
                vaultTheme.lightSurface === DEFAULT_VAULT_THEME.lightSurface
              }
              label={t("settings.appearance.colorMode")}
              onClick={() =>
                onUpdateVaultTheme(
                  (prev) => ({
                    ...prev,
                    mode: DEFAULT_VAULT_THEME.mode,
                    darkSurface: DEFAULT_VAULT_THEME.darkSurface,
                    lightSurface: DEFAULT_VAULT_THEME.lightSurface,
                  }),
                  { label: "Reset Theme" },
                )
              }
            />
          </SettingRow>

          <SettingRow
            settingId="appearance.useCustomAccent"
            highlighted={highlightedSettingId === "appearance.useCustomAccent"}
            label={t("settings.appearance.customAccent")}
            htmlFor="custom-theme-color-switch"
            hint={t("settings.appearance.customAccentHint")}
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
              label={t("settings.appearance.customAccent")}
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
                  {t("settings.appearance.accentRgb")}
                </label>
                <span className="settings-row-hint">
                  {t("settings.appearance.accentRgbHint")}
                </span>
                <div className="settings-color-summary">
                  <input
                    id="theme-color-picker"
                    className="settings-color-picker"
                    type="color"
                    value={currentHex}
                    aria-label={t("settings.appearance.accentRgb")}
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
                    label={t("settings.appearance.accentRgb")}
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
            label={t("settings.appearance.editorFontSize")}
            htmlFor="editor-font-slider"
            hint={t("settings.appearance.editorFontSizeHint", {
              min: MIN_EDITOR_FONT_SIZE,
              max: MAX_EDITOR_FONT_SIZE,
            })}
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
              label={t("settings.appearance.editorFontSize")}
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
              {t("settings.appearance.snippetsTitle")}
            </h3>
            <p className="settings-panel-desc">
              <code>.inktine/snippets/*.css</code> ·{" "}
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
                {reloadingSnippets
                  ? t("settings.appearance.snippetsReloading")
                  : t("settings.appearance.snippetsReload")}
              </button>
              <button
                type="button"
                className="btn"
                disabled={snippetsEmergencyDisabled || snippets.length === 0}
                onClick={onEmergencyDisableSnippets}
              >
                {t("settings.appearance.snippetsDisableAll")}
              </button>
            </div>
          )}
        </header>

        {snippetsEmergencyDisabled && (
          <div
            className="settings-banner settings-banner-warning"
            role="alert"
          >
            <span>{t("settings.appearance.snippetsDisabledBanner")}</span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onReenableSnippets}
            >
              {t("settings.appearance.snippetsReenable")}
            </button>
          </div>
        )}

        {!vault ? (
          <div className="settings-empty">
            {t("settings.appearance.snippetsEmptyVault")}
          </div>
        ) : snippets.length === 0 ? (
          <div className="settings-empty">
            {t("settings.appearance.snippetsEmpty")}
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
                          ? t("settings.appearance.snippetOff")
                          : snippetsEmergencyDisabled
                            ? t("settings.appearance.snippetSuspended")
                            : t("settings.appearance.snippetActive")}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={snippet.name}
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
