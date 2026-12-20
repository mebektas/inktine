import type { ReactNode } from "react";
import { isTauriRuntime } from "../../lib/platform";
import { ResetIcon } from "../Icons";

export const APP_VERSION = __APP_VERSION__.replace(/\.0$/, "");

export function rowHighlightClass(
  highlightedSettingId: string | null,
  settingId: string,
): string {
  return highlightedSettingId === settingId ? " is-setting-highlighted" : "";
}

export function SettingRow({
  settingId,
  highlighted,
  label,
  htmlFor,
  hint,
  children,
}: {
  settingId: string;
  highlighted: boolean;
  label: string;
  htmlFor?: string;
  hint: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-setting-id={settingId}
      className={`settings-row${highlighted ? " is-setting-highlighted" : ""}`}
    >
      <div className="settings-row-info">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="settings-row-label">
            {label}
          </label>
        ) : (
          <span className="settings-row-label">{label}</span>
        )}
        <span className="settings-row-hint">{hint}</span>
      </div>
      <div className="settings-control">{children}</div>
    </div>
  );
}

export function SettingResetButton({
  disabled,
  label,
  onClick,
}: {
  disabled: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="icon-btn settings-reset-btn"
      disabled={disabled}
      title={disabled ? `${label} is at default` : `Reset ${label} to default`}
      aria-label={`Reset ${label} to default`}
      onClick={onClick}
    >
      <ResetIcon />
    </button>
  );
}

export function detectPlatformLabel(): string {
  if (typeof navigator === "undefined") {
    return "Desktop";
  }
  const source = `${navigator.platform} ${navigator.userAgent}`.toLowerCase();
  if (source.includes("mac")) return "macOS";
  if (source.includes("win")) return "Windows";
  if (source.includes("linux")) return "Linux";
  return "Desktop";
}

export function detectRuntimeLabel(): string {
  return isTauriRuntime() ? "Tauri Desktop Runtime" : "Web Preview Runtime";
}
