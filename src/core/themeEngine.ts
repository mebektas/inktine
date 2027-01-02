import type {
  DarkSurface,
  LightSurface,
  ThemeMode,
  VaultTheme,
} from "../types/vault";

export const DEFAULT_ACCENT_COLOR = "#3b82f6";
export const DEFAULT_EDITOR_FONT_SIZE = 15;
export const MIN_EDITOR_FONT_SIZE = 11;
export const MAX_EDITOR_FONT_SIZE = 28;

export type EffectiveThemeMode = "dark" | "light";

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export const DEFAULT_VAULT_THEME: VaultTheme = {
  mode: "system",
  darkSurface: "classic",
  lightSurface: "paper",
  useCustomAccent: false,
  accentColor: DEFAULT_ACCENT_COLOR,
  editorFontSize: DEFAULT_EDITOR_FONT_SIZE,
  enabledSnippets: [],
};

export interface ThemeColorTokens {
  accent: string;
  accentHover: string;
  accentMuted: string;
  accentText: string;
  borderFocus: string;
  textOnAccent: string;
}

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

export function sanitizeHexColor(raw: string): string {
  const trimmed = raw.trim();
  return HEX_COLOR_RE.test(trimmed)
    ? trimmed.toLowerCase()
    : DEFAULT_ACCENT_COLOR;
}

export function clampRgbChannel(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(255, Math.max(0, Math.round(value)));
}

export function hexToRgb(hex: string): RgbColor {
  const clean = sanitizeHexColor(hex);
  return {
    r: Number.parseInt(clean.slice(1, 3), 16),
    g: Number.parseInt(clean.slice(3, 5), 16),
    b: Number.parseInt(clean.slice(5, 7), 16),
  };
}

export function rgbToHex(rgb: RgbColor): string {
  const toHex = (channel: number) =>
    clampRgbChannel(channel).toString(16).padStart(2, "0");
  return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`;
}

export function formatRgbString(rgb: RgbColor): string {
  return `rgb(${clampRgbChannel(rgb.r)}, ${clampRgbChannel(rgb.g)}, ${clampRgbChannel(rgb.b)})`;
}

export function sanitizeEditorFontSize(size: number): number {
  if (!Number.isFinite(size)) {
    return DEFAULT_EDITOR_FONT_SIZE;
  }
  return Math.min(
    MAX_EDITOR_FONT_SIZE,
    Math.max(MIN_EDITOR_FONT_SIZE, Math.round(size)),
  );
}

export function sanitizeDarkSurface(raw: unknown): DarkSurface {
  if (
    raw === "midnight" ||
    raw === "slate" ||
    raw === "nord" ||
    raw === "gruvbox" ||
    raw === "forest"
  ) {
    return raw;
  }
  return "classic";
}

export function sanitizeLightSurface(raw: unknown): LightSurface {
  if (raw === "sepia") {
    return "sepia";
  }
  return "paper";
}

export function sanitizeVaultTheme(theme: VaultTheme): VaultTheme {
  const mode: ThemeMode =
    theme.mode === "light" || theme.mode === "system" ? theme.mode : "dark";
  const darkSurface = sanitizeDarkSurface(theme.darkSurface);
  const lightSurface = sanitizeLightSurface(theme.lightSurface);
  const uniqueEnabled = [...new Set(theme.enabledSnippets ?? [])]
    .filter((name) => name.length > 0 && name.toLowerCase().endsWith(".css"))
    .sort();

  return {
    mode,
    darkSurface,
    lightSurface,
    useCustomAccent: Boolean(theme.useCustomAccent),
    accentColor: sanitizeHexColor(theme.accentColor ?? DEFAULT_ACCENT_COLOR),
    editorFontSize: sanitizeEditorFontSize(theme.editorFontSize),
    enabledSnippets: uniqueEnabled,
  };
}

export function resolveEffectiveThemeMode(
  mode: ThemeMode,
  systemPrefersLight: boolean,
): EffectiveThemeMode {
  if (mode === "light") {
    return "light";
  }
  if (mode === "system") {
    return systemPrefersLight ? "light" : "dark";
  }
  return "dark";
}

function mixChannel(base: number, target: number, ratio: number): number {
  return clampRgbChannel(base + (target - base) * ratio);
}

function relativeLuminance({ r, g, b }: RgbColor): number {
  const linearize = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/**
 * Derive RGB theme highlight tokens and a WCAG-friendly foreground color so
 * buttons and pills stay readable regardless of the chosen RGB color.
 */
export function computeRgbThemeColorTokens(
  effectiveMode: EffectiveThemeMode,
  hexColor: string,
): ThemeColorTokens {
  const rgb = hexToRgb(hexColor);
  const target = effectiveMode === "light" ? 0 : 255;
  const hoverRgb: RgbColor = {
    r: mixChannel(rgb.r, target, 0.14),
    g: mixChannel(rgb.g, target, 0.14),
    b: mixChannel(rgb.b, target, 0.14),
  };
  const mutedAlpha = effectiveMode === "light" ? 0.14 : 0.18;
  const lum = relativeLuminance(rgb);
  const textOnAccent = lum > 0.42 ? "#111315" : "#ffffff";

  // Keep inline links and #tags legible even for deep dark accents (e.g. crimson on OLED black)
  // or very bright accents on light paper.
  let accentTextRgb = rgb;
  if (effectiveMode === "dark" && lum < 0.22) {
    accentTextRgb = {
      r: mixChannel(rgb.r, 255, 0.36),
      g: mixChannel(rgb.g, 255, 0.36),
      b: mixChannel(rgb.b, 255, 0.36),
    };
  } else if (effectiveMode === "light" && lum > 0.45) {
    accentTextRgb = {
      r: mixChannel(rgb.r, 0, 0.35),
      g: mixChannel(rgb.g, 0, 0.35),
      b: mixChannel(rgb.b, 0, 0.35),
    };
  }

  return {
    accent: formatRgbString(rgb),
    accentHover: formatRgbString(hoverRgb),
    accentMuted: `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${mutedAlpha})`,
    accentText: formatRgbString(accentTextRgb),
    borderFocus: formatRgbString(rgb),
    textOnAccent,
  };
}

function getSystemPrefersLight(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return !window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function watchSystemThemePreference(
  onChange: (prefersDark: boolean) => void,
): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const listener = (event: MediaQueryListEvent) => {
    onChange(event.matches);
  };
  media.addEventListener("change", listener);
  return () => {
    media.removeEventListener("change", listener);
  };
}

export function applyVaultThemeToDocument(
  theme: VaultTheme,
  systemPrefersLight: boolean = getSystemPrefersLight(),
): EffectiveThemeMode {
  const clean = sanitizeVaultTheme(theme);
  const effectiveMode = resolveEffectiveThemeMode(clean.mode, systemPrefersLight);

  if (typeof document === "undefined") {
    return effectiveMode;
  }

  const root = document.documentElement;
  root.dataset.theme = effectiveMode;
  root.dataset.darkSurface = clean.darkSurface;
  root.dataset.lightSurface = clean.lightSurface;
  root.style.setProperty("--editor-font-size", `${clean.editorFontSize}px`);

  if (clean.useCustomAccent) {
    const tokens = computeRgbThemeColorTokens(effectiveMode, clean.accentColor);
    root.style.setProperty("--accent", tokens.accent);
    root.style.setProperty("--accent-hover", tokens.accentHover);
    root.style.setProperty("--accent-muted", tokens.accentMuted);
    root.style.setProperty("--accent-text", tokens.accentText);
    root.style.setProperty("--border-focus", tokens.borderFocus);
    root.style.setProperty("--text-on-accent", tokens.textOnAccent);
  } else {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--accent-hover");
    root.style.removeProperty("--accent-muted");
    root.style.removeProperty("--accent-text");
    root.style.removeProperty("--border-focus");
    root.style.removeProperty("--text-on-accent");
  }

  return effectiveMode;
}

export interface AsyncPersister<T> {
  schedule: (value: T) => void;
  hasQueued: () => boolean;
  flush: () => Promise<void>;
}

/**
 * Serializes async persistence writes and coalesces rapid updates (such as
 * slider drags) so only the latest snapshot is written in order.
 */
export function createAsyncPersister<T>(
  write: (value: T) => Promise<T>,
  onError: (err: unknown) => void,
): AsyncPersister<T> {
  let inFlight: Promise<void> | null = null;
  let queued: T | null = null;

  const drain = async (): Promise<void> => {
    while (queued !== null) {
      const next = queued;
      queued = null;
      try {
        await write(next);
      } catch (err) {
        onError(err);
      }
    }
  };

  return {
    schedule(value: T): void {
      queued = value;
      if (inFlight !== null) {
        return;
      }
      inFlight = drain().finally(() => {
        inFlight = null;
        if (queued !== null) {
          this.schedule(queued);
        }
      });
    },
    hasQueued(): boolean {
      return queued !== null;
    },
    async flush(): Promise<void> {
      while (inFlight !== null) {
        await inFlight;
      }
    },
  };
}
