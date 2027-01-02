import { describe, expect, it } from "vitest";
import {
  LOCALE_DICTS,
  SUPPORTED_LOCALES,
  formatTranslation,
  resolveLocale,
} from "../../i18n";

describe("7-language i18n dictionary and locale resolver", () => {
  it("contains complete, non-empty translations for all 7 supported locales", () => {
    const enKeys = Object.keys(LOCALE_DICTS.en).sort();
    expect(SUPPORTED_LOCALES).toEqual(["en", "tr", "es", "ru", "de", "fr", "it"]);

    for (const locale of SUPPORTED_LOCALES) {
      const dict = LOCALE_DICTS[locale];
      expect(Object.keys(dict).sort()).toEqual(enKeys);
      for (const [key, value] of Object.entries(dict)) {
        expect(value.trim().length, `${locale}.${key} should be non-empty`).toBeGreaterThan(0);
      }
    }
  });

  it("resolves OS locales cleanly and falls back to English", () => {
    expect(resolveLocale("auto", ["tr-TR", "en-US"])).toBe("tr");
    expect(resolveLocale("auto", ["ru-RU"])).toBe("ru");
    expect(resolveLocale("auto", ["es-MX"])).toBe("es");
    expect(resolveLocale("auto", ["de-AT"])).toBe("de");
    expect(resolveLocale("auto", ["fr-CA"])).toBe("fr");
    expect(resolveLocale("auto", ["it-IT"])).toBe("it");
    expect(resolveLocale("auto", ["ja-JP", "zh-CN"])).toBe("en");
    expect(resolveLocale("auto", [])).toBe("en");
    expect(resolveLocale("tr", ["en-US"])).toBe("tr");
    expect(resolveLocale("de", ["tr-TR"])).toBe("de");
  });

  it("interpolates named placeholders cleanly across locales", () => {
    expect(
      formatTranslation("tr", "settings.about.version", { version: "1.0" }),
    ).toBe("Sürüm 1.0");
    expect(
      formatTranslation("ru", "settings.general.resetPanelWidths", { width: 260 }),
    ).toBe("Сбросить на 260px");
  });
});
