import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_PANEL_WIDTH,
  DEFAULT_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  formatZoomPercent,
} from "../../core/layoutSettings";
import type { AppSettings } from "../../types/vault";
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
  return (
    <section className="settings-panel" aria-labelledby="settings-general-title">
      <header className="settings-panel-header">
        <div>
          <h2 id="settings-general-title" className="settings-panel-title">
            General
          </h2>
          <p className="settings-panel-desc">
            Global window and layout preferences saved in your app config directory.
          </p>
        </div>
      </header>

      <div className="settings-group">
        <SettingRow
          settingId="general.zoomLevel"
          highlighted={highlightedSettingId === "general.zoomLevel"}
          label="Window Zoom"
          hint={`Scale the entire interface (${formatZoomPercent(MIN_ZOOM)} to ${formatZoomPercent(MAX_ZOOM)}).`}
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
            label="Window Zoom"
            onClick={() => onAdjustZoom("reset")}
          />
        </SettingRow>

        {(
          [
            {
              key: "swapSidebars",
              settingId: "general.swapSidebars",
              switchId: "swap-sidebars-switch",
              label: "Swap Sidebars",
              hint: "Place the primary sidebar on the right and secondary sidebar on the left.",
              onToggle: onSwapSidebars,
            },
            {
              key: "sidebarOpen",
              settingId: "general.sidebarOpen",
              switchId: "show-sidebar-switch",
              label: "Primary Sidebar Visible",
              hint: "Show or hide the primary sidebar dock.",
              onToggle: onToggleSidebar,
            },
            {
              key: "rightPanelOpen",
              settingId: "general.rightPanelOpen",
              switchId: "show-right-panel-switch",
              label: "Secondary Sidebar Visible",
              hint: "Show or hide the secondary sidebar dock.",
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
          label="Panel Widths"
          hint={`Primary: ${appSettings.leftSidebarWidth}px, Secondary: ${appSettings.rightPanelWidth}px.`}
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
            Reset to {DEFAULT_PANEL_WIDTH}px
          </button>
          <SettingResetButton
            disabled={
              appSettings.leftSidebarWidth === DEFAULT_PANEL_WIDTH &&
              appSettings.rightPanelWidth === DEFAULT_PANEL_WIDTH
            }
            label="Panel Widths"
            onClick={onResetPanelWidths}
          />
        </SettingRow>
      </div>
    </section>
  );
}
