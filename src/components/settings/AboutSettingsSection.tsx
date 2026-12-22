import type { VaultInfo } from "../../types/vault";
import { ScriptionLogo } from "../Icons";
import { ShortcutBadges } from "../ShortcutBadges";
import {
  APP_VERSION,
  detectPlatformLabel,
  detectRuntimeLabel,
  rowHighlightClass,
} from "./SettingsPrimitives";

export interface AboutSettingsSectionProps {
  vault: VaultInfo | null;
  emergencySnippetShortcut: string;
  isMac: boolean;
  highlightedSettingId: string | null;
}

export function AboutSettingsSection({
  vault,
  emergencySnippetShortcut,
  isMac,
  highlightedSettingId,
}: AboutSettingsSectionProps) {
  return (
    <section
      data-setting-id="about.info"
      className={`settings-panel${rowHighlightClass(highlightedSettingId, "about.info")}`}
      aria-labelledby="settings-about-title"
    >
      <header className="settings-panel-header">
        <div>
          <h2 id="settings-about-title" className="settings-panel-title">
            About scription
          </h2>
          <p className="settings-panel-desc">
            Local-first Markdown workspace engineered for speed, privacy, and
            plain-file durability.
          </p>
        </div>
      </header>

      <div className="about-card">
        <div className="about-card-header">
          <span className="about-brand-badge">
            <ScriptionLogo className="about-brand-icon" />
          </span>
          <div className="about-brand-text">
            <div className="about-brand-name">scription</div>
            <div className="about-brand-version">Version {APP_VERSION}</div>
          </div>
        </div>

        <div className="about-principles">
          <div className="about-info-row">
            <span className="about-info-label">Architecture</span>
            <span className="about-info-value">
              Local-first plain Markdown files on your disk with Rust filesystem
              safety
            </span>
          </div>
          <div className="about-info-row">
            <span className="about-info-label">Privacy &amp; Telemetry</span>
            <span className="about-info-value">
              Zero telemetry, zero analytics, zero background network calls
            </span>
          </div>
          <div className="about-info-row">
            <span className="about-info-label">Runtime</span>
            <span className="about-info-value">
              {detectRuntimeLabel()} ({detectPlatformLabel()})
            </span>
          </div>
          <div className="about-info-row">
            <span className="about-info-label">Active Vault</span>
            <span className="about-info-value">
              {vault ? vault.name : "No vault open"}
            </span>
          </div>
          <div className="about-info-row">
            <span className="about-info-label">Emergency CSS Disable</span>
            <span className="about-info-value">
              <ShortcutBadges
                shortcut={emergencySnippetShortcut}
                isMac={isMac}
              />
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
