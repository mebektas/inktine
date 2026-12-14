import type { EditorSettings } from "../types/vault";

export const DEFAULT_EDITOR_LINE_HEIGHT = 1.7;
export const MIN_EDITOR_LINE_HEIGHT = 1.2;
export const MAX_EDITOR_LINE_HEIGHT = 2.2;

export const DEFAULT_EDITOR_TAB_SIZE = 2;
export const MIN_EDITOR_TAB_SIZE = 2;
export const MAX_EDITOR_TAB_SIZE = 8;

const MAX_FONT_FAMILY_CHARS = 120;
const UNSAFE_FONT_CHAR_RE = /[;{}'"\\<>]/;

export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  fontFamily: "",
  readableLineWidth: true,
  lineHeight: DEFAULT_EDITOR_LINE_HEIGHT,
  tabSize: DEFAULT_EDITOR_TAB_SIZE,
  autoPairBrackets: true,
  wrapSelection: true,
  showInlineTitle: true,
};

export function sanitizeEditorFontFamily(raw: string): string {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_FONT_FAMILY_CHARS ||
    UNSAFE_FONT_CHAR_RE.test(trimmed)
  ) {
    return "";
  }
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 32 || code === 127) {
      return "";
    }
  }
  return trimmed;
}

export function sanitizeEditorLineHeight(raw: number): number {
  if (!Number.isFinite(raw)) {
    return DEFAULT_EDITOR_LINE_HEIGHT;
  }
  const clamped = Math.min(
    MAX_EDITOR_LINE_HEIGHT,
    Math.max(MIN_EDITOR_LINE_HEIGHT, raw),
  );
  return Math.round(clamped * 100) / 100;
}

export function sanitizeEditorTabSize(raw: number): number {
  if (!Number.isFinite(raw)) {
    return DEFAULT_EDITOR_TAB_SIZE;
  }
  return Math.min(
    MAX_EDITOR_TAB_SIZE,
    Math.max(MIN_EDITOR_TAB_SIZE, Math.round(raw)),
  );
}

export function sanitizeEditorSettings(
  raw: Partial<EditorSettings> | undefined,
): EditorSettings {
  if (!raw) {
    return { ...DEFAULT_EDITOR_SETTINGS };
  }
  return {
    fontFamily: sanitizeEditorFontFamily(raw.fontFamily ?? ""),
    readableLineWidth:
      raw.readableLineWidth ?? DEFAULT_EDITOR_SETTINGS.readableLineWidth,
    lineHeight: sanitizeEditorLineHeight(
      raw.lineHeight ?? DEFAULT_EDITOR_LINE_HEIGHT,
    ),
    tabSize: sanitizeEditorTabSize(raw.tabSize ?? DEFAULT_EDITOR_TAB_SIZE),
    autoPairBrackets:
      raw.autoPairBrackets ?? DEFAULT_EDITOR_SETTINGS.autoPairBrackets,
    wrapSelection: raw.wrapSelection ?? DEFAULT_EDITOR_SETTINGS.wrapSelection,
    showInlineTitle:
      raw.showInlineTitle ?? DEFAULT_EDITOR_SETTINGS.showInlineTitle,
  };
}

export function applyEditorSettingsToDocument(settings: EditorSettings): void {
  if (typeof document === "undefined") {
    return;
  }
  const clean = sanitizeEditorSettings(settings);
  const root = document.documentElement;
  if (clean.fontFamily) {
    root.style.setProperty(
      "--editor-font-family",
      `"${clean.fontFamily}", var(--font-sans)`,
    );
  } else {
    root.style.removeProperty("--editor-font-family");
  }
  root.style.setProperty("--editor-line-height", String(clean.lineHeight));
  root.dataset.readableWidth = clean.readableLineWidth ? "true" : "false";
}
