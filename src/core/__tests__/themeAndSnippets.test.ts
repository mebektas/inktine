import { describe, expect, it, vi } from "vitest";
import type { CssSnippet, VaultTheme } from "../../types/vault";
import {
  areEditorSettingsEqual,
  areVaultThemesEqual,
} from "../appRuntime";
import { DEFAULT_EDITOR_SETTINGS } from "../editorSettings";
import { EventBus, type InktineEvents } from "../eventBus";
import { SnippetManager, selectActiveSnippets } from "../snippetManager";
import {
  DEFAULT_ACCENT_COLOR,
  DEFAULT_VAULT_THEME,
  MAX_EDITOR_FONT_SIZE,
  MIN_EDITOR_FONT_SIZE,
  computeRgbThemeColorTokens,
  createAsyncPersister,
  formatRgbString,
  hexToRgb,
  resolveEffectiveThemeMode,
  rgbToHex,
  sanitizeHexColor,
  sanitizeVaultTheme,
  watchSystemThemePreference,
} from "../themeEngine";

describe("RGB themeEngine", () => {
  it("sanitizes hex colors, converts RGB <-> hex, and rejects untrusted values", () => {
    expect(sanitizeHexColor("  #1A88E0 ")).toBe("#1a88e0");
    expect(sanitizeHexColor("not-a-color")).toBe(DEFAULT_ACCENT_COLOR);
    expect(sanitizeHexColor("#fff; } body { display: none;")).toBe(DEFAULT_ACCENT_COLOR);

    expect(hexToRgb("#0078d4")).toEqual({ r: 0, g: 120, b: 212 });
    expect(rgbToHex({ r: 255, g: 107, b: 53 })).toBe("#ff6b35");
    expect(rgbToHex({ r: 999, g: -10, b: 12.6 })).toBe("#ff000d");
    expect(formatRgbString({ r: 0, g: 120, b: 212 })).toBe("rgb(0, 120, 212)");

    const clean = sanitizeVaultTheme({
      mode: "light",
      darkSurface: "nord",
      lightSurface: "sepia",
      useCustomAccent: true,
      accentColor: "#FF6B35",
      editorFontSize: 99,
      enabledSnippets: ["b.css", "a.css", "b.css", "not-css.txt", ""],
    });
    expect(clean.darkSurface).toBe("nord");
    expect(clean.lightSurface).toBe("sepia");
    expect(clean.accentColor).toBe("#ff6b35");
    expect(clean.editorFontSize).toBe(MAX_EDITOR_FONT_SIZE);
    expect(clean.enabledSnippets).toEqual(["a.css", "b.css"]);

    const clamped = sanitizeVaultTheme({
      ...DEFAULT_VAULT_THEME,
      accentColor: "bad",
      editorFontSize: 2,
    });
    expect(clamped.accentColor).toBe(DEFAULT_ACCENT_COLOR);
    expect(clamped.editorFontSize).toBe(MIN_EDITOR_FONT_SIZE);
  });

  it("derives readable RGB hover, muted, and contrast-safe foreground tokens", () => {
    expect(resolveEffectiveThemeMode("dark", true)).toBe("dark");
    expect(resolveEffectiveThemeMode("light", false)).toBe("light");
    expect(resolveEffectiveThemeMode("system", true)).toBe("light");
    expect(resolveEffectiveThemeMode("system", false)).toBe("dark");

    const darkBlue = computeRgbThemeColorTokens("dark", "#0078d4");
    expect(darkBlue.accent).toBe("rgb(0, 120, 212)");
    expect(darkBlue.accentMuted).toBe("rgba(0, 120, 212, 0.18)");
    expect(darkBlue.accentHover).not.toBe(darkBlue.accent);
    expect(darkBlue.textOnAccent).toBe("#ffffff");

    // Bright yellow automatically gets dark foreground text for readability.
    const brightYellow = computeRgbThemeColorTokens("dark", "#ffdc3c");
    expect(brightYellow.textOnAccent).toBe("#111315");

    // Deep crimson on dark mode keeps exact accent while lifting accentText for contrast.
    const deepCrimson = computeRgbThemeColorTokens("dark", "#ad0003");
    expect(deepCrimson.accent).toBe("rgb(173, 0, 3)");
    expect(deepCrimson.accentText).not.toBe(deepCrimson.accent);
  });

  it("listens to prefers-color-scheme: dark changes and cleans up listener", () => {
    const listeners: ((event: MediaQueryListEvent) => void)[] = [];
    const addEventListener = vi.fn(
      (_type: string, cb: (event: MediaQueryListEvent) => void) => {
        listeners.push(cb);
      },
    );
    const removeEventListener = vi.fn();
    const matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener,
      removeEventListener,
    });

    vi.stubGlobal("window", { matchMedia });
    try {
      const seen: boolean[] = [];
      const stop = watchSystemThemePreference((prefersDark) => {
        seen.push(prefersDark);
      });

      expect(matchMedia).toHaveBeenCalledWith("(prefers-color-scheme: dark)");
      expect(addEventListener).toHaveBeenCalledTimes(1);

      for (const listener of listeners) {
        listener({ matches: false } as MediaQueryListEvent);
        listener({ matches: true } as MediaQueryListEvent);
      }
      expect(seen).toEqual([false, true]);

      stop();
      expect(removeEventListener).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("coalesces rapid slider theme writes in strict order", async () => {
    let releaseFirst!: () => void;
    const saved: VaultTheme[] = [];
    const write = vi.fn().mockImplementation((theme: VaultTheme) => {
      saved.push(theme);
      if (saved.length === 1) {
        return new Promise<VaultTheme>((resolve) => {
          releaseFirst = () => resolve(theme);
        });
      }
      return Promise.resolve(theme);
    });
    const onError = vi.fn();
    const persister = createAsyncPersister(write, onError);

    const t1: VaultTheme = { ...DEFAULT_VAULT_THEME, accentColor: "#112233" };
    const t2: VaultTheme = { ...DEFAULT_VAULT_THEME, accentColor: "#445566" };
    const t3: VaultTheme = { ...DEFAULT_VAULT_THEME, accentColor: "#778899" };

    persister.schedule(t1);
    persister.schedule(t2);
    persister.schedule(t3);
    expect(persister.hasQueued()).toBe(true);

    releaseFirst();
    await persister.flush();
    expect(persister.hasQueued()).toBe(false);

    expect(saved).toEqual([t1, t3]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("detects darkSurface and editor setting changes in equality helpers", () => {
    expect(
      areVaultThemesEqual(DEFAULT_VAULT_THEME, { ...DEFAULT_VAULT_THEME }),
    ).toBe(true);
    expect(
      areVaultThemesEqual(DEFAULT_VAULT_THEME, {
        ...DEFAULT_VAULT_THEME,
        darkSurface: "midnight",
      }),
    ).toBe(false);
    expect(
      areVaultThemesEqual(DEFAULT_VAULT_THEME, {
        ...DEFAULT_VAULT_THEME,
        darkSurface: "gruvbox",
      }),
    ).toBe(false);
    expect(
      areVaultThemesEqual(DEFAULT_VAULT_THEME, {
        ...DEFAULT_VAULT_THEME,
        darkSurface: "forest",
      }),
    ).toBe(false);
    expect(
      areVaultThemesEqual(DEFAULT_VAULT_THEME, {
        ...DEFAULT_VAULT_THEME,
        lightSurface: "sepia",
      }),
    ).toBe(false);

    expect(
      areEditorSettingsEqual(DEFAULT_EDITOR_SETTINGS, {
        ...DEFAULT_EDITOR_SETTINGS,
      }),
    ).toBe(true);
    expect(
      areEditorSettingsEqual(DEFAULT_EDITOR_SETTINGS, {
        ...DEFAULT_EDITOR_SETTINGS,
        showInlineTitle: !DEFAULT_EDITOR_SETTINGS.showInlineTitle,
      }),
    ).toBe(false);
  });
});

describe("SnippetManager & active snippet selection", () => {
  const sampleSnippets: CssSnippet[] = [
    { name: "a.css", content: "body { color: red; }", error: null },
    { name: "b.css", content: ".editor { padding: 8px; }", error: null },
    { name: "broken.css", content: "", error: "File is not valid UTF-8" },
  ];

  it("applies only explicitly opted-in non-errored snippets, and returns none during emergency disable", () => {
    expect(selectActiveSnippets(sampleSnippets, [], false)).toEqual([]);
    expect(
      selectActiveSnippets(sampleSnippets, ["a.css", "broken.css"], false).map(
        (s) => s.name,
      ),
    ).toEqual(["a.css"]);
    expect(selectActiveSnippets(sampleSnippets, ["a.css"], true)).toEqual([]);
  });

  it("emits snippets:emergency-disabled and supports re-enabling and clearing", () => {
    const bus = new EventBus<InktineEvents>();
    const onEmergency = vi.fn();
    bus.on("snippets:emergency-disabled", onEmergency);

    const manager = new SnippetManager(bus);
    manager.apply(sampleSnippets, []);
    expect(manager.isEmergencyDisabled()).toBe(false);

    manager.emergencyDisable();
    expect(manager.isEmergencyDisabled()).toBe(true);
    expect(onEmergency).toHaveBeenCalledTimes(1);

    manager.resetEmergencyDisable();
    expect(manager.isEmergencyDisabled()).toBe(false);

    manager.emergencyDisable();
    manager.clear();
    expect(manager.isEmergencyDisabled()).toBe(false);
  });

  it("removes all injected <style> nodes from document.head on clear and emergencyDisable", () => {
    interface FakeStyleNode {
      attrs: Record<string, string>;
      textContent: string;
      remove: () => void;
    }

    const headNodes: FakeStyleNode[] = [];
    const fakeDocument = {
      createElement: () => {
        const node: FakeStyleNode = {
          attrs: {},
          textContent: "",
          remove() {
            const idx = headNodes.indexOf(node);
            if (idx !== -1) headNodes.splice(idx, 1);
          },
        };
        return {
          setAttribute(key: string, value: string) {
            node.attrs[key] = value;
          },
          set textContent(value: string) {
            node.textContent = value;
          },
          get textContent() {
            return node.textContent;
          },
          __node: node,
        };
      },
      head: {
        appendChild(el: { __node: FakeStyleNode }) {
          headNodes.push(el.__node);
        },
        querySelectorAll() {
          return [...headNodes];
        },
      },
    };

    vi.stubGlobal("document", fakeDocument);
    try {
      const bus = new EventBus<InktineEvents>();
      const manager = new SnippetManager(bus);

      manager.apply(sampleSnippets, []);
      expect(headNodes).toHaveLength(0);

      manager.apply(sampleSnippets, ["a.css", "b.css"]);
      expect(headNodes.map((n) => n.attrs["data-inktine-snippet"])).toEqual([
        "a.css",
        "b.css",
      ]);

      manager.clear();
      expect(headNodes).toHaveLength(0);

      manager.apply(sampleSnippets, ["a.css"]);
      expect(headNodes.map((n) => n.attrs["data-inktine-snippet"])).toEqual([
        "a.css",
      ]);

      manager.emergencyDisable();
      expect(headNodes).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
