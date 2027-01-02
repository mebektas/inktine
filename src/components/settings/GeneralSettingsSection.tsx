import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_PANEL_WIDTH,
  DEFAULT_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  formatZoomPercent,
} from "../../core/layoutSettings";
import { LANGUAGE_OPTIONS, useI18n } from "../../i18n";
import type { AppLanguage, AppSettings } from "../../types/vault";
import { SettingResetButton, SettingRow } from "./SettingsPrimitives";

export interface GeneralSettingsSectionProps {
  appSettings: AppSettings;
  highlightedSettingId: string | null;
  onAdjustZoom: (action: "in" | "out" | "reset") => void;
  onToggleSidebar: () => void;
  onToggleRightPanel: () => void;
  onSwapSidebars: () => void;
  onResetPanelWidths: () => void;
  onUpdateAppSettings: (
    updater: (prev: AppSettings) => AppSettings,
    meta?: { label?: string; coalesceKey?: string },
  ) => void;
}

export function GeneralSettingsSection({
  appSettings,
  highlightedSettingId,
  onAdjustZoom,
  onToggleSidebar,
  onToggleRightPanel,
  onSwapSidebars,
  onResetPanelWidths,
  onUpdateAppSettings,
}: GeneralSettingsSectionProps) {
  const { locale, t } = useI18n();

  return (
    <section className="settings-panel" aria-labelledby="settings-general-title">
      <header className="settings-panel-header">
        <div>
          <h2 id="settings-general-title" className="settings-panel-title">
            {t("settings.general.title")}
          </h2>
          <p className="settings-panel-desc">{t("settings.general.desc")}</p>
        </div>
      </header>

      <div className="settings-group">
        <SettingRow
          settingId="general.language"
          highlighted={highlightedSettingId === "general.language"}
          label={t("settings.general.language")}
          htmlFor="general-language-select"
          hint={t("settings.general.languageHint")}
        >
          <select
            id="general-language-select"
            className="settings-select"
            value={locale}
            onChange={(e) => {
              const nextLang = e.target.value as AppLanguage;
              onUpdateAppSettings(
                (prev) => ({ ...prev, language: nextLang }),
                { label: `Language (${nextLang})` },
              );
            }}
          >
            {LANGUAGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.nativeLabel}
              </option>
            ))}
          </select>
          <SettingResetButton
            disabled={locale === "en"}
            label={t("settings.general.language")}
            onClick={() =>
              onUpdateAppSettings(
                (prev) => ({
                  ...prev,
                  language: "en",
                }),
                { label: "Reset Language" },
              )
            }
          />
        </SettingRow>

        <SettingRow
          settingId="general.zoomLevel"
          highlighted={highlightedSettingId === "general.zoomLevel"}
          label={t("settings.general.windowZoom")}
          hint={t("settings.general.windowZoomHint", {
            min: formatZoomPercent(MIN_ZOOM),
            max: formatZoomPercent(MAX_ZOOM),
          })}
        >
          <button
            type="button"
            className="btn btn-icon-square"
            disabled={appSettings.zoomLevel <= MIN_ZOOM}
            onClick={() => onAdjustZoom("out")}
            aria-label="Zoom out"
          >
            -
          </button>
          <span className="settings-zoom-readout">
            {formatZoomPercent(appSettings.zoomLevel)}
          </span>
          <button
            type="button"
            className="btn btn-icon-square"
            disabled={appSettings.zoomLevel >= MAX_ZOOM}
            onClick={() => onAdjustZoom("in")}
            aria-label="Zoom in"
          >
            +
          </button>
          <SettingResetButton
            disabled={appSettings.zoomLevel === DEFAULT_ZOOM}
            label={t("settings.general.windowZoom")}
            onClick={() => onAdjustZoom("reset")}
          />
        </SettingRow>

        {(
          [
            {
              key: "swapSidebars",
              settingId: "general.swapSidebars",
              switchId: "swap-sidebars-switch",
              label: t("settings.general.swapSidebars"),
              hint: t("settings.general.swapSidebarsHint"),
              onToggle: onSwapSidebars,
            },
            {
              key: "sidebarOpen",
              settingId: "general.sidebarOpen",
              switchId: "show-sidebar-switch",
              label: t("settings.general.sidebarOpen"),
              hint: t("settings.general.sidebarOpenHint"),
              onToggle: onToggleSidebar,
            },
            {
              key: "rightPanelOpen",
              settingId: "general.rightPanelOpen",
              switchId: "show-right-panel-switch",
              label: t("settings.general.rightPanelOpen"),
              hint: t("settings.general.rightPanelOpenHint"),
              onToggle: onToggleRightPanel,
            },
          ] as const
        ).map((item) => (
          <SettingRow
            key={item.key}
            settingId={item.settingId}
            highlighted={highlightedSettingId === item.settingId}
            label={item.label}
            htmlFor={item.switchId}
            hint={item.hint}
          >
            <button
              id={item.switchId}
              type="button"
              role="switch"
              aria-checked={appSettings[item.key]}
              className="settings-switch"
              onClick={item.onToggle}
            />
            <SettingResetButton
              disabled={appSettings[item.key] === DEFAULT_APP_SETTINGS[item.key]}
              label={item.label}
              onClick={() =>
                onUpdateAppSettings(
                  (prev) => ({
                    ...prev,
                    [item.key]: DEFAULT_APP_SETTINGS[item.key],
                  }),
                  { label: `Reset ${item.label}` },
                )
              }
            />
          </SettingRow>
        ))}

        <SettingRow
          settingId="general.panelWidths"
          highlighted={highlightedSettingId === "general.panelWidths"}
          label={t("settings.general.panelWidths")}
          hint={t("settings.general.panelWidthsHint", {
            left: appSettings.leftSidebarWidth,
            right: appSettings.rightPanelWidth,
          })}
        >
          <button
            type="button"
            className="btn"
            disabled={
              appSettings.leftSidebarWidth === DEFAULT_PANEL_WIDTH &&
              appSettings.rightPanelWidth === DEFAULT_PANEL_WIDTH
            }
            onClick={onResetPanelWidths}
          >
            {t("settings.general.resetPanelWidths", {
              width: DEFAULT_PANEL_WIDTH,
            })}
          </button>
          <SettingResetButton
            disabled={
              appSettings.leftSidebarWidth === DEFAULT_PANEL_WIDTH &&
              appSettings.rightPanelWidth === DEFAULT_PANEL_WIDTH
            }
            label={t("settings.general.panelWidths")}
            onClick={onResetPanelWidths}
          />
        </SettingRow>
      </div>
    </section>
  );
}
