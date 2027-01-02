import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import type { AppLanguage } from "../types/vault";
import { de } from "./locales/de";
import { en, type TranslationDict, type TranslationKey } from "./locales/en";
import { es } from "./locales/es";
import { fr } from "./locales/fr";
import { it } from "./locales/it";
import { ru } from "./locales/ru";
import { tr } from "./locales/tr";
import {
  LANGUAGE_OPTIONS,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from "./types";

export { LANGUAGE_OPTIONS, SUPPORTED_LOCALES };
export type { SupportedLocale, TranslationKey };

export const LOCALE_DICTS: Record<SupportedLocale, TranslationDict> = {
  en,
  tr,
  es,
  ru,
  de,
  fr,
  it,
};

let activeLocale: SupportedLocale = "en";

function isSupportedLocale(raw: string): raw is SupportedLocale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(raw);
}

export function resolveLocale(
  setting: AppLanguage,
  navLanguages?: readonly string[],
): SupportedLocale {
  if (setting !== "auto" && isSupportedLocale(setting)) {
    return setting;
  }
  const candidates: readonly string[] =
    navLanguages ??
    (typeof navigator !== "undefined"
      ? navigator.languages && navigator.languages.length > 0
        ? navigator.languages
        : navigator.language
          ? [navigator.language]
          : []
      : []);

  for (const raw of candidates) {
    const base = raw.trim().toLowerCase().split(/[-_]/)[0] ?? "";
    if (isSupportedLocale(base)) {
      return base;
    }
  }
  return "en";
}

export function setActiveLocale(locale: SupportedLocale): void {
  activeLocale = locale;
  if (typeof document !== "undefined") {
    document.documentElement.lang = locale;
  }
}

export function getActiveLocale(): SupportedLocale {
  return activeLocale;
}

export function formatTranslation(
  locale: SupportedLocale,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const dict = LOCALE_DICTS[locale] ?? LOCALE_DICTS.en;
  let value = dict[key] ?? LOCALE_DICTS.en[key];
  if (params) {
    for (const [paramKey, paramValue] of Object.entries(params)) {
      value = value.split(`{${paramKey}}`).join(String(paramValue));
    }
  }
  return value;
}

export function t(
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  return formatTranslation(activeLocale, key, params);
}

interface I18nContextValue {
  locale: SupportedLocale;
  t: (
    key: TranslationKey,
    params?: Record<string, string | number>,
  ) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: "en",
  t: (key, params) => formatTranslation("en", key, params),
});

export function I18nProvider({
  language,
  children,
}: {
  language: AppLanguage;
  children: ReactNode;
}) {
  const locale = useMemo(() => resolveLocale(language), [language]);

  useEffect(() => {
    setActiveLocale(locale);
  }, [locale]);

  // Keep synchronous module helper in sync immediately during render for child widgets
  activeLocale = locale;

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      t: (key, params) => formatTranslation(locale, key, params),
    }),
    [locale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
