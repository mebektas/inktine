import { useI18n } from "../../i18n";
import type { VaultInfo } from "../../types/vault";
import { InktineLogo } from "../Icons";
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
  const { t } = useI18n();

  return (
    <section
      data-setting-id="about.info"
      className={`settings-panel${rowHighlightClass(highlightedSettingId, "about.info")}`}
      aria-labelledby="settings-about-title"
    >
      <header className="settings-panel-header">
        <div>
          <h2 id="settings-about-title" className="settings-panel-title">
            {t("settings.about.title")}
          </h2>
          <p className="settings-panel-desc">{t("settings.about.desc")}</p>
        </div>
      </header>

      <div className="about-card">
        <div className="about-card-header">
          <span className="about-brand-badge">
            <InktineLogo className="about-brand-icon" />
          </span>
          <div className="about-brand-text">
            <div className="about-brand-name">inktine</div>
            <div className="about-brand-version">
              {t("settings.about.version", { version: APP_VERSION })}
            </div>
          </div>
        </div>

        <div className="about-principles">
          <div className="about-info-row">
            <span className="about-info-label">
              {t("settings.about.architecture")}
            </span>
            <span className="about-info-value">
              {t("settings.about.architectureValue")}
            </span>
          </div>
          <div className="about-info-row">
            <span className="about-info-label">
              {t("settings.about.privacy")}
            </span>
            <span className="about-info-value">
              {t("settings.about.privacyValue")}
            </span>
          </div>
          <div className="about-info-row">
            <span className="about-info-label">
              {t("settings.about.runtime")}
            </span>
            <span className="about-info-value">
              {detectRuntimeLabel()} ({detectPlatformLabel()})
            </span>
          </div>
          <div className="about-info-row">
            <span className="about-info-label">
              {t("settings.about.activeVault")}
            </span>
            <span className="about-info-value">
              {vault ? vault.name : t("settings.about.noVaultOpen")}
            </span>
          </div>
          <div className="about-info-row">
            <span className="about-info-label">
              {t("settings.about.emergencyCss")}
            </span>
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
