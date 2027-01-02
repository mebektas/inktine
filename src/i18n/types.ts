export type SupportedLocale = "en" | "tr" | "es" | "ru" | "de" | "fr" | "it";

export interface LanguageOption {
  value: SupportedLocale;
  nativeLabel: string;
}

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = [
  "en",
  "tr",
  "es",
  "ru",
  "de",
  "fr",
  "it",
];

export const LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  { value: "en", nativeLabel: "English" },
  { value: "tr", nativeLabel: "Türkçe" },
  { value: "es", nativeLabel: "Español" },
  { value: "ru", nativeLabel: "Русский" },
  { value: "de", nativeLabel: "Deutsch" },
  { value: "fr", nativeLabel: "Français" },
  { value: "it", nativeLabel: "Italiano" },
];
