import { useEffect, useMemo, useRef, useState } from "react";
import {
  UNBOUND_SHORTCUT,
  captureShortcutFromKeyEvent,
  formatShortcutTokens,
  type CommandDescriptor,
  type ShortcutConflict,
} from "../core/commandRegistry";
import { validateExcludedFolderInput } from "../core/explorerUtils";
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_PANEL_WIDTH,
  DEFAULT_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  formatZoomPercent,
} from "../core/layoutSettings";
import {
  SETTINGS_SECTIONS,
  filterSettingsCatalog,
  findSettingById,
  type SettingsSectionId,
} from "../core/settingsCatalog";
import {
  DEFAULT_VAULT_THEME,
  MAX_EDITOR_FONT_SIZE,
  MIN_EDITOR_FONT_SIZE,
  formatRgbString,
  hexToRgb,
  rgbToHex,
  sanitizeHexColor,
} from "../core/themeEngine";
import { isMacOS } from "../lib/platform";
import type {
  AppSettings,
  CssSnippet,
  KeybindingsMap,
  SortOrder,
  ThemeMode,
  VaultInfo,
  VaultSettings,
  VaultTheme,
} from "../types/vault";
import { CloseIcon, ResetIcon, SearchIcon, VaultIcon } from "./Icons";

export interface SettingNavigationTarget {
  id: number;
  settingId: string;
}

export interface SettingsViewProps {
  vault: VaultInfo | null;
  appSettings: AppSettings;
  vaultSettings: VaultSettings;
  vaultTheme: VaultTheme;
  snippets: CssSnippet[];
  snippetsEmergencyDisabled: boolean;
  commands: CommandDescriptor[];
  userKeybindings: KeybindingsMap;
  shortcutConflicts: ShortcutConflict[];
  navigationTarget: SettingNavigationTarget | null;
  getEffectiveShortcut: (commandId: string) => string | null;
  findConflictingCommands: (
    shortcut: string,
    excludeCommandId: string,
  ) => CommandDescriptor[];
  onSetCommandRoutingSuspended: (suspended: boolean) => void;
  onUpdateVaultTheme: (
    updater: (prev: VaultTheme) => VaultTheme,
    meta?: { label?: string; coalesceKey?: string },
  ) => void;
  onUpdateVaultSettings: (
    next: VaultSettings,
    meta?: { label?: string },
  ) => Promise<void>;
  onUpdateAppSettings: (
    updater: (prev: AppSettings) => AppSettings,
    meta?: { label?: string; coalesceKey?: string },
  ) => void;
  onToggleSidebar: () => void;
  onToggleRightPanel: () => void;
  onSwapSidebars: () => void;
  onResetPanelWidths: () => void;
  onAdjustZoom: (action: "in" | "out" | "reset") => void;
  onReloadSnippets: () => Promise<void>;
  onEmergencyDisableSnippets: () => void;
  onReenableSnippets: () => void;
  onUpdateKeybinding: (
    commandId: string,
    shortcut: string | null,
    reassignConflictIds?: string[],
  ) => void;
}

interface PendingConflictPrompt {
  commandId: string;
  canonicalShortcut: string;
  conflicts: CommandDescriptor[];
}

const APP_VERSION = "0.2.5";

const THEME_MODES: { value: ThemeMode; label: string }[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "system", label: "System" },
];

function ShortcutBadges({
  shortcut,
  isMac,
  emptyLabel = "Unbound",
}: {
  shortcut: string | null;
  isMac: boolean;
  emptyLabel?: string;
}) {
  const tokens = formatShortcutTokens(shortcut, isMac);
  if (tokens.length === 0) {
    return <span className="kbd-empty">{emptyLabel}</span>;
  }
  return (
    <span className="kbd-group">
      {tokens.map((token, idx) => (
        <span key={`${token}-${idx}`} className="kbd-part">
          {idx > 0 && <span className="kbd-plus">+</span>}
          <kbd className="kbd">{token}</kbd>
        </span>
      ))}
    </span>
  );
}

function SettingResetButton({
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

function detectPlatformLabel(): string {
  if (typeof navigator === "undefined") {
    return "Desktop";
  }
  const source = `${navigator.platform} ${navigator.userAgent}`.toLowerCase();
  if (source.includes("mac")) return "macOS";
  if (source.includes("win")) return "Windows";
  if (source.includes("linux")) return "Linux";
  return "Desktop";
}

function detectRuntimeLabel(): string {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    return "Tauri Desktop Runtime";
  }
  return "Web Preview Runtime";
}

export function SettingsView({
  vault,
  appSettings,
  vaultSettings,
  vaultTheme,
  snippets,
  snippetsEmergencyDisabled,
  commands,
  userKeybindings,
  shortcutConflicts,
  navigationTarget,
  getEffectiveShortcut,
  findConflictingCommands,
  onSetCommandRoutingSuspended,
  onUpdateVaultTheme,
  onUpdateVaultSettings,
  onUpdateAppSettings,
  onToggleSidebar,
  onToggleRightPanel,
  onSwapSidebars,
  onResetPanelWidths,
  onAdjustZoom,
  onReloadSnippets,
  onEmergencyDisableSnippets,
  onReenableSnippets,
  onUpdateKeybinding,
}: SettingsViewProps) {
  const [section, setSection] = useState<SettingsSectionId>("general");
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedSettingId, setHighlightedSettingId] = useState<string | null>(
    null,
  );
  const [recordingCommandId, setRecordingCommandId] = useState<string | null>(null);
  const [liveModifierTokens, setLiveModifierTokens] = useState<string[]>([]);
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const [pendingConflict, setPendingConflict] =
    useState<PendingConflictPrompt | null>(null);
  const [hotkeyFilter, setHotkeyFilter] = useState("");
  const [reloadingSnippets, setReloadingSnippets] = useState(false);
  const [excludedInput, setExcludedInput] = useState("");
  const [excludedError, setExcludedError] = useState<string | null>(null);

  const contentRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMac = isMacOS();

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);
  const disabledSet = new Set(vaultTheme.disabledSnippets);
  const conflictedIds = new Set(
    shortcutConflicts.flatMap((conflict) => conflict.commandIds),
  );
  const currentHex = sanitizeHexColor(vaultTheme.accentColor);
  const currentRgb = hexToRgb(currentHex);

  const emergencySnippetShortcut =
    getEffectiveShortcut("snippets.emergencyDisable") ?? "Mod+Shift+Alt+KeyC";

  // Jump to and highlight a specific setting when triggered via `navigateToSetting`
  // (e.g. from Vaultbar `,` mode or global settings search).
  useEffect(() => {
    if (!navigationTarget) {
      return;
    }
    const entry = findSettingById(navigationTarget.settingId);
    if (!entry) {
      return;
    }
    setSearchQuery("");
    setSection(entry.section);
    setHighlightedSettingId(entry.settingId);

    const frame = requestAnimationFrame(() => {
      const container = contentRef.current;
      if (!container) {
        return;
      }
      const targetEl = container.querySelector<HTMLElement>(
        `[data-setting-id="${entry.settingId}"]`,
      );
      targetEl?.scrollIntoView({ behavior: "smooth", block: "center" });
    });

    const timer = setTimeout(() => {
      setHighlightedSettingId((prev) =>
        prev === entry.settingId ? null : prev,
      );
    }, 1500);

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [navigationTarget]);

  // Suspend global command shortcuts while recording a hotkey so pressed keys
  // never trigger unrelated actions.
  useEffect(() => {
    if (!recordingCommandId) {
      onSetCommandRoutingSuspended(false);
      return;
    }

    onSetCommandRoutingSuspended(true);
    setLiveModifierTokens([]);

    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();

      const captured = captureShortcutFromKeyEvent(event, isMac);
      if (captured.kind === "cancel") {
        setRecordingCommandId(null);
        setLiveModifierTokens([]);
        setShortcutError(null);
        setPendingConflict(null);
        return;
      }
      if (captured.kind === "modifiers") {
        setLiveModifierTokens(captured.tokens);
        return;
      }
      if (captured.kind === "invalid") {
        setLiveModifierTokens([]);
        setShortcutError(captured.message);
        return;
      }

      setLiveModifierTokens([]);
      setShortcutError(null);
      const conflicts = findConflictingCommands(
        captured.canonical,
        recordingCommandId,
      );
      if (conflicts.length > 0) {
        setPendingConflict({
          commandId: recordingCommandId,
          canonicalShortcut: captured.canonical,
          conflicts,
        });
        setRecordingCommandId(null);
        return;
      }

      setRecordingCommandId(null);
      setPendingConflict(null);
      onUpdateKeybinding(recordingCommandId, captured.canonical);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const tokens: string[] = [];
      if (isMac) {
        if (event.ctrlKey) tokens.push("Ctrl");
        if (event.altKey) tokens.push("Option");
        if (event.shiftKey) tokens.push("Shift");
        if (event.metaKey) tokens.push("\u2318");
      } else {
        if (event.ctrlKey) tokens.push("Ctrl");
        if (event.metaKey) tokens.push("Super");
        if (event.altKey) tokens.push("Alt");
        if (event.shiftKey) tokens.push("Shift");
      }
      setLiveModifierTokens(tokens);
    };

    const onBlur = () => {
      setRecordingCommandId(null);
      setLiveModifierTokens([]);
    };

    const onMouseDownOutside = (event: MouseEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest(".hotkey-capture-btn")
      ) {
        return;
      }
      setRecordingCommandId(null);
      setLiveModifierTokens([]);
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("mousedown", onMouseDownOutside, true);

    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("mousedown", onMouseDownOutside, true);
      onSetCommandRoutingSuspended(false);
    };
  }, [
    findConflictingCommands,
    isMac,
    onSetCommandRoutingSuspended,
    onUpdateKeybinding,
    recordingCommandId,
  ]);

  const searchResults = useMemo(
    () => (searchQuery.trim() ? filterSettingsCatalog(searchQuery) : []),
    [searchQuery],
  );

  const filteredCommands = useMemo(() => {
    const needle = hotkeyFilter.trim().toLowerCase();
    if (!needle) {
      return commands;
    }
    return commands.filter((cmd) => {
      const shortcutText = formatShortcutTokens(
        getEffectiveShortcut(cmd.id),
        isMac,
      )
        .join(" ")
        .toLowerCase();
      return (
        cmd.title.toLowerCase().includes(needle) ||
        cmd.category.toLowerCase().includes(needle) ||
        cmd.id.toLowerCase().includes(needle) ||
        shortcutText.includes(needle)
      );
    });
  }, [commands, getEffectiveShortcut, hotkeyFilter, isMac]);

  const updateRgbChannel = (channel: "r" | "g" | "b", value: number) => {
    const nextHex = rgbToHex({ ...currentRgb, [channel]: value });
    onUpdateVaultTheme(
      (prev) => ({ ...prev, accentColor: nextHex }),
      { label: "Accent color", coalesceKey: "theme.accentColor" },
    );
  };

  const toggleSnippet = (name: string) => {
    onUpdateVaultTheme(
      (prev) => {
        const nextDisabled = prev.disabledSnippets.includes(name)
          ? prev.disabledSnippets.filter((item) => item !== name)
          : [...prev.disabledSnippets, name].sort();
        return { ...prev, disabledSnippets: nextDisabled };
      },
      { label: `Toggle CSS snippet ${name}` },
    );
  };

  const handleReloadSnippets = () => {
    setReloadingSnippets(true);
    void onReloadSnippets().finally(() => {
      setReloadingSnippets(false);
    });
  };

  const handleAddExcludedFolder = () => {
    const result = validateExcludedFolderInput(excludedInput);
    if (result.error || !result.value) {
      setExcludedError(result.error ?? "Invalid folder path.");
      return;
    }
    if (vaultSettings.excludedFolders.includes(result.value)) {
      setExcludedError(`"${result.value}" is already excluded.`);
      return;
    }
    setExcludedError(null);
    setExcludedInput("");
    void onUpdateVaultSettings(
      {
        ...vaultSettings,
        excludedFolders: [...vaultSettings.excludedFolders, result.value],
      },
      { label: `Exclude folder "${result.value}"` },
    );
  };

  const handleRemoveExcludedFolder = (folder: string) => {
    setExcludedError(null);
    void onUpdateVaultSettings(
      {
        ...vaultSettings,
        excludedFolders: vaultSettings.excludedFolders.filter(
          (item) => item !== folder,
        ),
      },
      { label: `Remove excluded folder "${folder}"` },
    );
  };

  const jumpToCatalogEntry = (settingId: string) => {
    const entry = findSettingById(settingId);
    if (!entry) {
      return;
    }
    if (highlightTimerRef.current !== null) {
      clearTimeout(highlightTimerRef.current);
    }
    setSearchQuery("");
    setSection(entry.section);
    setHighlightedSettingId(entry.settingId);
    requestAnimationFrame(() => {
      const el = contentRef.current?.querySelector<HTMLElement>(
        `[data-setting-id="${entry.settingId}"]`,
      );
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedSettingId((prev) =>
        prev === entry.settingId ? null : prev,
      );
    }, 1500);
  };

  const rowHighlightClass = (settingId: string): string =>
    highlightedSettingId === settingId ? " is-setting-highlighted" : "";

  const isSearching = searchQuery.trim().length > 0;

  return (
    <div className="settings-view">
      <nav className="settings-nav" aria-label="Settings categories">
        <div className="settings-nav-heading">Settings</div>
        <div className="settings-search-box">
          <SearchIcon className="settings-search-icon" />
          <input
            type="text"
            className="settings-search-input"
            value={searchQuery}
            placeholder="Search settings..."
            aria-label="Search settings"
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && searchQuery) {
                e.preventDefault();
                setSearchQuery("");
              }
            }}
          />
          {searchQuery && (
            <button
              type="button"
              className="icon-btn settings-search-clear"
              aria-label="Clear settings search"
              onClick={() => setSearchQuery("")}
            >
              <CloseIcon />
            </button>
          )}
        </div>

        {SETTINGS_SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`settings-nav-item${
              !isSearching && section === item.id ? " is-active" : ""
            }`}
            onClick={() => {
              setSearchQuery("");
              setSection(item.id);
            }}
          >
            <span>{item.label}</span>
            {item.id === "appearance" && snippetsEmergencyDisabled && (
              <span className="settings-nav-badge">Off</span>
            )}
            {item.id === "hotkeys" && shortcutConflicts.length > 0 && (
              <span className="settings-nav-badge">{shortcutConflicts.length}</span>
            )}
          </button>
        ))}
      </nav>

      <div ref={contentRef} className="settings-content">
        {isSearching ? (
          <section className="settings-panel" aria-label="Settings search results">
            <header className="settings-panel-header">
              <div>
                <h2 className="settings-panel-title">Search Results</h2>
                <p className="settings-panel-desc">
                  Showing {searchResults.length} matching setting
                  {searchResults.length === 1 ? "" : "s"} for &ldquo;{searchQuery.trim()}&rdquo;.
                </p>
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => setSearchQuery("")}
              >
                Clear Search
              </button>
            </header>

            {searchResults.length === 0 ? (
              <div className="settings-empty">
                No settings matched &ldquo;{searchQuery.trim()}&rdquo;.
              </div>
            ) : (
              <div className="settings-search-results" role="list">
                {searchResults.map((entry) => (
                  <button
                    key={entry.settingId}
                    type="button"
                    role="listitem"
                    className="settings-search-card"
                    onClick={() => jumpToCatalogEntry(entry.settingId)}
                  >
                    <div className="settings-row-info">
                      <span className="settings-row-label">{entry.title}</span>
                      <span className="settings-row-hint">{entry.description}</span>
                    </div>
                    <span className="settings-section-pill">{entry.sectionLabel}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : (
          <>
            {section === "general" && (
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
                  <div
                    data-setting-id="general.zoomLevel"
                    className={`settings-row${rowHighlightClass("general.zoomLevel")}`}
                  >
                    <div className="settings-row-info">
                      <span className="settings-row-label">Window Zoom</span>
                      <span className="settings-row-hint">
                        Scale the entire interface ({formatZoomPercent(MIN_ZOOM)} to {formatZoomPercent(MAX_ZOOM)}).
                      </span>
                    </div>
                    <div className="settings-control">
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
                    </div>
                  </div>

                  <div
                    data-setting-id="general.swapSidebars"
                    className={`settings-row${rowHighlightClass("general.swapSidebars")}`}
                  >
                    <div className="settings-row-info">
                      <label htmlFor="swap-sidebars-switch" className="settings-row-label">
                        Swap Sidebars
                      </label>
                      <span className="settings-row-hint">
                        Place the primary sidebar on the right and secondary sidebar on the left.
                      </span>
                    </div>
                    <div className="settings-control">
                      <button
                        id="swap-sidebars-switch"
                        type="button"
                        role="switch"
                        aria-checked={appSettings.swapSidebars}
                        className="settings-switch"
                        onClick={onSwapSidebars}
                      />
                      <SettingResetButton
                        disabled={appSettings.swapSidebars === DEFAULT_APP_SETTINGS.swapSidebars}
                        label="Swap Sidebars"
                        onClick={() =>
                          onUpdateAppSettings(
                            (prev) => ({
                              ...prev,
                              swapSidebars: DEFAULT_APP_SETTINGS.swapSidebars,
                            }),
                            { label: "Reset Swap Sidebars" },
                          )
                        }
                      />
                    </div>
                  </div>

                  <div
                    data-setting-id="general.sidebarOpen"
                    className={`settings-row${rowHighlightClass("general.sidebarOpen")}`}
                  >
                    <div className="settings-row-info">
                      <label htmlFor="show-sidebar-switch" className="settings-row-label">
                        Primary Sidebar Visible
                      </label>
                      <span className="settings-row-hint">
                        Show or hide the primary sidebar dock.
                      </span>
                    </div>
                    <div className="settings-control">
                      <button
                        id="show-sidebar-switch"
                        type="button"
                        role="switch"
                        aria-checked={appSettings.sidebarOpen}
                        className="settings-switch"
                        onClick={onToggleSidebar}
                      />
                      <SettingResetButton
                        disabled={appSettings.sidebarOpen === DEFAULT_APP_SETTINGS.sidebarOpen}
                        label="Primary Sidebar Visible"
                        onClick={() =>
                          onUpdateAppSettings(
                            (prev) => ({
                              ...prev,
                              sidebarOpen: DEFAULT_APP_SETTINGS.sidebarOpen,
                            }),
                            { label: "Reset Primary Sidebar Visible" },
                          )
                        }
                      />
                    </div>
                  </div>

                  <div
                    data-setting-id="general.rightPanelOpen"
                    className={`settings-row${rowHighlightClass("general.rightPanelOpen")}`}
                  >
                    <div className="settings-row-info">
                      <label htmlFor="show-right-panel-switch" className="settings-row-label">
                        Secondary Sidebar Visible
                      </label>
                      <span className="settings-row-hint">
                        Show or hide the secondary sidebar dock.
                      </span>
                    </div>
                    <div className="settings-control">
                      <button
                        id="show-right-panel-switch"
                        type="button"
                        role="switch"
                        aria-checked={appSettings.rightPanelOpen}
                        className="settings-switch"
                        onClick={onToggleRightPanel}
                      />
                      <SettingResetButton
                        disabled={appSettings.rightPanelOpen === DEFAULT_APP_SETTINGS.rightPanelOpen}
                        label="Secondary Sidebar Visible"
                        onClick={() =>
                          onUpdateAppSettings(
                            (prev) => ({
                              ...prev,
                              rightPanelOpen: DEFAULT_APP_SETTINGS.rightPanelOpen,
                            }),
                            { label: "Reset Secondary Sidebar Visible" },
                          )
                        }
                      />
                    </div>
                  </div>

                  <div
                    data-setting-id="general.panelWidths"
                    className={`settings-row${rowHighlightClass("general.panelWidths")}`}
                  >
                    <div className="settings-row-info">
                      <span className="settings-row-label">Panel Widths</span>
                      <span className="settings-row-hint">
                        Primary: {appSettings.leftSidebarWidth}px, Secondary: {appSettings.rightPanelWidth}px.
                      </span>
                    </div>
                    <div className="settings-control">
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
                    </div>
                  </div>
                </div>
              </section>
            )}

            {section === "appearance" && (
              <section className="settings-panel" aria-labelledby="settings-appearance-title">
                <header className="settings-panel-header">
                  <div>
                    <h2 id="settings-appearance-title" className="settings-panel-title">
                      Appearance
                    </h2>
                    <p className="settings-panel-desc">
                      Per-vault theme, highlight color, typography, and CSS snippets saved in <code>.vaultn/theme.json</code>.
                    </p>
                  </div>
                  {vault && (
                    <div className="settings-panel-actions">
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          onUpdateVaultTheme(
                            (prev) => ({
                              ...DEFAULT_VAULT_THEME,
                              disabledSnippets: prev.disabledSnippets,
                            }),
                            { label: "Reset Appearance theme" },
                          )
                        }
                      >
                        Reset Theme
                      </button>
                    </div>
                  )}
                </header>

                {!vault ? (
                  <div className="settings-empty">
                    Open a vault to customize its theme and typography.
                  </div>
                ) : (
                  <div className="settings-group">
                    <div
                      data-setting-id="appearance.mode"
                      className={`settings-row${rowHighlightClass("appearance.mode")}`}
                    >
                      <div className="settings-row-info">
                        <span className="settings-row-label">Color Mode</span>
                        <span className="settings-row-hint">
                          Switch between dark, light, or your OS preference.
                        </span>
                      </div>
                      <div className="settings-control">
                        <div className="settings-segmented" role="radiogroup" aria-label="Color Mode">
                          {THEME_MODES.map((option) => (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-checked={vaultTheme.mode === option.value}
                              className={`settings-segmented-btn${
                                vaultTheme.mode === option.value ? " is-active" : ""
                              }`}
                              onClick={() =>
                                onUpdateVaultTheme(
                                  (prev) => ({ ...prev, mode: option.value }),
                                  { label: `Color mode (${option.label})` },
                                )
                              }
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                        <SettingResetButton
                          disabled={vaultTheme.mode === DEFAULT_VAULT_THEME.mode}
                          label="Color Mode"
                          onClick={() =>
                            onUpdateVaultTheme(
                              (prev) => ({ ...prev, mode: DEFAULT_VAULT_THEME.mode }),
                              { label: "Reset Color Mode" },
                            )
                          }
                        />
                      </div>
                    </div>

                    <div
                      data-setting-id="appearance.useCustomAccent"
                      className={`settings-row${rowHighlightClass("appearance.useCustomAccent")}`}
                    >
                      <div className="settings-row-info">
                        <label htmlFor="custom-theme-color-switch" className="settings-row-label">
                          Theme Accent Color
                        </label>
                        <span className="settings-row-hint">
                          Override the default accent color for buttons, active tabs, and focus outlines.
                        </span>
                      </div>
                      <div className="settings-control">
                        <span className="settings-accent-swatch" aria-hidden="true" />
                        <button
                          id="custom-theme-color-switch"
                          type="button"
                          role="switch"
                          aria-checked={vaultTheme.useCustomAccent}
                          className="settings-switch"
                          onClick={() =>
                            onUpdateVaultTheme(
                              (prev) => ({
                                ...prev,
                                useCustomAccent: !prev.useCustomAccent,
                              }),
                              { label: "Toggle custom accent color" },
                            )
                          }
                        />
                        <SettingResetButton
                          disabled={
                            vaultTheme.useCustomAccent ===
                            DEFAULT_VAULT_THEME.useCustomAccent
                          }
                          label="Theme Accent Color"
                          onClick={() =>
                            onUpdateVaultTheme(
                              (prev) => ({
                                ...prev,
                                useCustomAccent: DEFAULT_VAULT_THEME.useCustomAccent,
                              }),
                              { label: "Reset Theme Accent Color" },
                            )
                          }
                        />
                      </div>
                    </div>

                    {vaultTheme.useCustomAccent && (
                      <div
                        data-setting-id="appearance.accentColor"
                        className={`settings-row settings-row-rgb${rowHighlightClass("appearance.accentColor")}`}
                      >
                        <div className="settings-row-info">
                          <label htmlFor="theme-color-picker" className="settings-row-label">
                            Accent Color (RGB)
                          </label>
                          <span className="settings-row-hint">
                            Pick a color or fine-tune Red, Green, and Blue channels (0 to 255).
                          </span>
                          <div className="settings-color-summary">
                            <input
                              id="theme-color-picker"
                              className="settings-color-picker"
                              type="color"
                              value={currentHex}
                              aria-label="Pick theme color"
                              onChange={(e) => {
                                const nextHex = sanitizeHexColor(e.target.value);
                                onUpdateVaultTheme(
                                  (prev) => ({
                                    ...prev,
                                    accentColor: nextHex,
                                  }),
                                  {
                                    label: `Accent color (${nextHex})`,
                                    coalesceKey: "theme.accentColor",
                                  },
                                );
                              }}
                            />
                            <code className="settings-rgb-code">
                              {formatRgbString(currentRgb)}
                            </code>
                            <code className="settings-rgb-code">{currentHex}</code>
                            <SettingResetButton
                              disabled={currentHex === DEFAULT_VAULT_THEME.accentColor}
                              label="Accent Color"
                              onClick={() =>
                                onUpdateVaultTheme(
                                  (prev) => ({
                                    ...prev,
                                    accentColor: DEFAULT_VAULT_THEME.accentColor,
                                  }),
                                  { label: "Reset Accent Color" },
                                )
                              }
                            />
                          </div>
                        </div>

                        <div className="settings-rgb-stack">
                          <div className="settings-rgb-channel">
                            <label htmlFor="theme-rgb-r" className="settings-rgb-label">
                              R
                            </label>
                            <input
                              id="theme-rgb-r"
                              className="settings-slider"
                              type="range"
                              min={0}
                              max={255}
                              step={1}
                              value={currentRgb.r}
                              onChange={(e) => updateRgbChannel("r", Number(e.target.value))}
                            />
                            <span className="settings-value-readout">{currentRgb.r}</span>
                          </div>
                          <div className="settings-rgb-channel">
                            <label htmlFor="theme-rgb-g" className="settings-rgb-label">
                              G
                            </label>
                            <input
                              id="theme-rgb-g"
                              className="settings-slider"
                              type="range"
                              min={0}
                              max={255}
                              step={1}
                              value={currentRgb.g}
                              onChange={(e) => updateRgbChannel("g", Number(e.target.value))}
                            />
                            <span className="settings-value-readout">{currentRgb.g}</span>
                          </div>
                          <div className="settings-rgb-channel">
                            <label htmlFor="theme-rgb-b" className="settings-rgb-label">
                              B
                            </label>
                            <input
                              id="theme-rgb-b"
                              className="settings-slider"
                              type="range"
                              min={0}
                              max={255}
                              step={1}
                              value={currentRgb.b}
                              onChange={(e) => updateRgbChannel("b", Number(e.target.value))}
                            />
                            <span className="settings-value-readout">{currentRgb.b}</span>
                          </div>
                        </div>
                      </div>
                    )}

                    <div
                      data-setting-id="appearance.editorFontSize"
                      className={`settings-row${rowHighlightClass("appearance.editorFontSize")}`}
                    >
                      <div className="settings-row-info">
                        <label htmlFor="editor-font-slider" className="settings-row-label">
                          Editor Font Size
                        </label>
                        <span className="settings-row-hint">
                          Font size for the Markdown editor ({MIN_EDITOR_FONT_SIZE}px to {MAX_EDITOR_FONT_SIZE}px).
                        </span>
                      </div>
                      <div className="settings-control">
                        <div className="settings-slider-group">
                          <input
                            id="editor-font-slider"
                            className="settings-slider"
                            type="range"
                            min={MIN_EDITOR_FONT_SIZE}
                            max={MAX_EDITOR_FONT_SIZE}
                            step={1}
                            value={vaultTheme.editorFontSize}
                            onChange={(e) => {
                              const nextSize = Number(e.target.value);
                              onUpdateVaultTheme(
                                (prev) => ({
                                  ...prev,
                                  editorFontSize: nextSize,
                                }),
                                {
                                  label: `Editor font size (${nextSize}px)`,
                                  coalesceKey: "theme.editorFontSize",
                                },
                              );
                            }}
                          />
                          <span className="settings-value-readout">
                            {vaultTheme.editorFontSize}px
                          </span>
                        </div>
                        <SettingResetButton
                          disabled={
                            vaultTheme.editorFontSize ===
                            DEFAULT_VAULT_THEME.editorFontSize
                          }
                          label="Editor Font Size"
                          onClick={() =>
                            onUpdateVaultTheme(
                              (prev) => ({
                                ...prev,
                                editorFontSize: DEFAULT_VAULT_THEME.editorFontSize,
                              }),
                              { label: "Reset Editor Font Size" },
                            )
                          }
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div
                  data-setting-id="appearance.cssSnippets"
                  className={`settings-subsection${rowHighlightClass("appearance.cssSnippets")}`}
                  aria-labelledby="settings-snippets-title"
                >
                  <header className="settings-panel-header">
                    <div>
                      <h3 id="settings-snippets-title" className="settings-subsection-title">
                        CSS Snippets
                      </h3>
                      <p className="settings-panel-desc">
                        Place <code>.css</code> files inside <code>.vaultn/snippets/</code>. Quick disable shortcut:{" "}
                        <ShortcutBadges
                          shortcut={emergencySnippetShortcut}
                          isMac={isMac}
                        />
                      </p>
                    </div>
                    {vault && (
                      <div className="settings-panel-actions">
                        <button
                          type="button"
                          className="btn"
                          disabled={reloadingSnippets}
                          onClick={handleReloadSnippets}
                        >
                          {reloadingSnippets ? "Reloading..." : "Reload"}
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={snippetsEmergencyDisabled || snippets.length === 0}
                          onClick={onEmergencyDisableSnippets}
                        >
                          Disable All
                        </button>
                      </div>
                    )}
                  </header>

                  {snippetsEmergencyDisabled && (
                    <div className="settings-banner settings-banner-warning" role="alert">
                      <span>All CSS snippets are currently disabled.</span>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={onReenableSnippets}
                      >
                        Re-enable Snippets
                      </button>
                    </div>
                  )}

                  {!vault ? (
                    <div className="settings-empty">
                      Open a vault to inspect and toggle its CSS snippets.
                    </div>
                  ) : snippets.length === 0 ? (
                    <div className="settings-empty">
                      No CSS snippets found. Create a <code>.vaultn/snippets/</code> folder in your vault and add <code>.css</code> files, then click Reload.
                    </div>
                  ) : (
                    <div className="settings-snippet-list">
                      {snippets.map((snippet) => {
                        const hasError = snippet.error !== null;
                        const enabled =
                          !hasError &&
                          !snippetsEmergencyDisabled &&
                          !disabledSet.has(snippet.name);

                        return (
                          <div key={snippet.name} className="settings-row">
                            <div className="settings-row-info">
                              <span className="settings-row-label">{snippet.name}</span>
                              {hasError ? (
                                <span className="settings-snippet-error" role="alert">
                                  {snippet.error}
                                </span>
                              ) : (
                                <span className="settings-row-hint">
                                  {disabledSet.has(snippet.name)
                                    ? "Disabled in theme.json"
                                    : snippetsEmergencyDisabled
                                      ? "Suspended by emergency disable"
                                      : "Active"}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={enabled}
                              aria-label={`Toggle snippet ${snippet.name}`}
                              disabled={hasError || snippetsEmergencyDisabled}
                              className="settings-switch"
                              onClick={() => toggleSnippet(snippet.name)}
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            )}

            {section === "vault" && (
              <section className="settings-panel" aria-labelledby="settings-vault-title">
                <header className="settings-panel-header">
                  <div>
                    <h2 id="settings-vault-title" className="settings-panel-title">
                      Vault Settings
                    </h2>
                    <p className="settings-panel-desc">
                      Stored per vault inside <code>.vaultn/settings.json</code>.
                    </p>
                  </div>
                </header>

                {!vault ? (
                  <div className="settings-empty">
                    Open a vault to configure its note extension, sort order, and excluded folders.
                  </div>
                ) : (
                  <div className="settings-group">
                    <div
                      data-setting-id="vault.defaultNoteExtension"
                      className={`settings-row${rowHighlightClass("vault.defaultNoteExtension")}`}
                    >
                      <div className="settings-row-info">
                        <label htmlFor="default-ext-select" className="settings-row-label">
                          Default Note Extension
                        </label>
                        <span className="settings-row-hint">
                          Extension appended when creating a note without one.
                        </span>
                      </div>
                      <div className="settings-control">
                        <select
                          id="default-ext-select"
                          className="settings-select"
                          value={vaultSettings.defaultNoteExtension}
                          onChange={(e) => {
                            void onUpdateVaultSettings(
                              {
                                ...vaultSettings,
                                defaultNoteExtension: e.target.value,
                              },
                              { label: `Default extension (.${e.target.value})` },
                            );
                          }}
                        >
                          <option value="md">.md</option>
                          <option value="markdown">.markdown</option>
                          <option value="txt">.txt</option>
                        </select>
                        <SettingResetButton
                          disabled={vaultSettings.defaultNoteExtension === "md"}
                          label="Default Note Extension"
                          onClick={() => {
                            void onUpdateVaultSettings(
                              { ...vaultSettings, defaultNoteExtension: "md" },
                              { label: "Reset Default Note Extension" },
                            );
                          }}
                        />
                      </div>
                    </div>

                    <div
                      data-setting-id="vault.sortOrder"
                      className={`settings-row${rowHighlightClass("vault.sortOrder")}`}
                    >
                      <div className="settings-row-info">
                        <label htmlFor="sort-order-select" className="settings-row-label">
                          File Tree Sort Order
                        </label>
                        <span className="settings-row-hint">
                          Controls how files and folders are ordered in the Explorer.
                        </span>
                      </div>
                      <div className="settings-control">
                        <select
                          id="sort-order-select"
                          className="settings-select"
                          value={vaultSettings.sortOrder}
                          onChange={(e) => {
                            const nextOrder = e.target.value as SortOrder;
                            void onUpdateVaultSettings(
                              {
                                ...vaultSettings,
                                sortOrder: nextOrder,
                              },
                              { label: "File tree sort order" },
                            );
                          }}
                        >
                          <option value="nameAsc">Name (A-Z)</option>
                          <option value="nameDesc">Name (Z-A)</option>
                          <option value="modifiedDesc">Modified (Newest)</option>
                          <option value="modifiedAsc">Modified (Oldest)</option>
                        </select>
                        <SettingResetButton
                          disabled={vaultSettings.sortOrder === "nameAsc"}
                          label="File Tree Sort Order"
                          onClick={() => {
                            void onUpdateVaultSettings(
                              { ...vaultSettings, sortOrder: "nameAsc" },
                              { label: "Reset File Tree Sort Order" },
                            );
                          }}
                        />
                      </div>
                    </div>

                    <div
                      data-setting-id="vault.showHiddenFiles"
                      className={`settings-row${rowHighlightClass("vault.showHiddenFiles")}`}
                    >
                      <div className="settings-row-info">
                        <label htmlFor="show-hidden-files-switch" className="settings-row-label">
                          Show Hidden Files
                        </label>
                        <span className="settings-row-hint">
                          Show dotfiles and hidden folders in Explorer. The internal <code>.vaultn</code> directory always stays hidden.
                        </span>
                      </div>
                      <div className="settings-control">
                        <button
                          id="show-hidden-files-switch"
                          type="button"
                          role="switch"
                          aria-checked={vaultSettings.showHiddenFiles}
                          className="settings-switch"
                          onClick={() => {
                            void onUpdateVaultSettings(
                              {
                                ...vaultSettings,
                                showHiddenFiles: !vaultSettings.showHiddenFiles,
                              },
                              { label: "Toggle Show Hidden Files" },
                            );
                          }}
                        />
                        <SettingResetButton
                          disabled={vaultSettings.showHiddenFiles === false}
                          label="Show Hidden Files"
                          onClick={() => {
                            void onUpdateVaultSettings(
                              { ...vaultSettings, showHiddenFiles: false },
                              { label: "Reset Show Hidden Files" },
                            );
                          }}
                        />
                      </div>
                    </div>

                    <div
                      data-setting-id="vault.excludedFolders"
                      className={`settings-row settings-row-stacked${rowHighlightClass("vault.excludedFolders")}`}
                    >
                      <div className="settings-row-top">
                        <div className="settings-row-info">
                          <label htmlFor="excluded-folders-input" className="settings-row-label">
                            Excluded Folders
                          </label>
                          <span className="settings-row-hint">
                            Folder names or relative paths hidden from Explorer, watcher, and Vaultbar (e.g. <code>node_modules</code> or <code>archive/drafts</code>).
                          </span>
                        </div>
                        <div className="settings-control">
                          <form
                            className="settings-control"
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleAddExcludedFolder();
                            }}
                          >
                            <input
                              id="excluded-folders-input"
                              type="text"
                              className="settings-input settings-input-mono"
                              value={excludedInput}
                              placeholder="e.g. node_modules"
                              onChange={(e) => {
                                setExcludedInput(e.target.value);
                                if (excludedError) {
                                  setExcludedError(null);
                                }
                              }}
                            />
                            <button type="submit" className="btn">
                              Add
                            </button>
                          </form>
                          <SettingResetButton
                            disabled={vaultSettings.excludedFolders.length === 0}
                            label="Excluded Folders"
                            onClick={() => {
                              setExcludedError(null);
                              void onUpdateVaultSettings(
                                { ...vaultSettings, excludedFolders: [] },
                                { label: "Reset Excluded Folders" },
                              );
                            }}
                          />
                        </div>
                      </div>

                      {excludedError && (
                        <div className="settings-inline-error" role="alert">
                          {excludedError}
                        </div>
                      )}

                      {vaultSettings.excludedFolders.length > 0 && (
                        <div className="settings-tag-list" role="list" aria-label="Excluded folders">
                          {vaultSettings.excludedFolders.map((folder) => (
                            <span key={folder} className="settings-tag" role="listitem">
                              <code className="settings-tag-label">{folder}</code>
                              <button
                                type="button"
                                className="settings-tag-remove"
                                aria-label={`Remove excluded folder ${folder}`}
                                onClick={() => handleRemoveExcludedFolder(folder)}
                              >
                                <CloseIcon />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}

            {section === "hotkeys" && (
              <section
                data-setting-id="hotkeys.bindings"
                className={`settings-panel${rowHighlightClass("hotkeys.bindings")}`}
                aria-labelledby="settings-hotkeys-title"
              >
                <header className="settings-panel-header">
                  <div>
                    <h2 id="settings-hotkeys-title" className="settings-panel-title">
                      Hotkeys
                    </h2>
                    <p className="settings-panel-desc">
                      Click any shortcut badge to record a new key combination. Press <code>Esc</code> to cancel recording. Saved globally in <code>settings.json</code>.
                    </p>
                  </div>
                  <div className="settings-panel-actions">
                    <input
                      type="text"
                      className="settings-input"
                      value={hotkeyFilter}
                      placeholder="Filter commands..."
                      aria-label="Filter hotkey commands"
                      onChange={(e) => setHotkeyFilter(e.target.value)}
                    />
                  </div>
                </header>

                {shortcutConflicts.length > 0 && (
                  <div className="settings-banner settings-banner-error" role="alert">
                    <span>
                      {shortcutConflicts.length} shortcut conflict
                      {shortcutConflicts.length > 1 ? "s" : ""} active:{" "}
                      {shortcutConflicts
                        .map((c) => `${c.shortcut} (${c.commandIds.join(", ")})`)
                        .join("; ")}
                    </span>
                  </div>
                )}

                {shortcutError && (
                  <div className="settings-banner settings-banner-error" role="alert">
                    <span>{shortcutError}</span>
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => setShortcutError(null)}
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {pendingConflict && (
                  <div className="settings-banner settings-banner-warning" role="alert">
                    <span>
                      <ShortcutBadges
                        shortcut={pendingConflict.canonicalShortcut}
                        isMac={isMac}
                      />{" "}
                      is already assigned to{" "}
                      <strong>
                        {pendingConflict.conflicts.map((c) => c.title).join(", ")}
                      </strong>
                      . Reassign it to this command?
                    </span>
                    <div className="settings-panel-actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => {
                          onUpdateKeybinding(
                            pendingConflict.commandId,
                            pendingConflict.canonicalShortcut,
                            pendingConflict.conflicts.map((c) => c.id),
                          );
                          setPendingConflict(null);
                        }}
                      >
                        Reassign
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setPendingConflict(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <div className="settings-keybindings-list">
                  {filteredCommands.map((command) => {
                    const effective = getEffectiveShortcut(command.id);
                    const hasOverride = userKeybindings[command.id] !== undefined;
                    const isRecording = recordingCommandId === command.id;
                    const isConflicted = conflictedIds.has(command.id);

                    return (
                      <div key={command.id} className="settings-row">
                        <div className="settings-row-info">
                          <span className="settings-row-label">
                            {command.category}: {command.title}
                          </span>
                          <span className="settings-cmd-id">{command.id}</span>
                        </div>

                        <div className="settings-control">
                          {isConflicted && (
                            <span className="settings-conflict-tag">Conflict</span>
                          )}

                          <button
                            type="button"
                            className={`hotkey-capture-btn${isRecording ? " is-recording" : ""}`}
                            aria-label={`Record shortcut for ${command.title}`}
                            title={
                              isRecording
                                ? "Press key combination (Esc to cancel)"
                                : "Click to record shortcut"
                            }
                            onClick={() => {
                              setPendingConflict(null);
                              setShortcutError(null);
                              setRecordingCommandId((prev) =>
                                prev === command.id ? null : command.id,
                              );
                            }}
                          >
                            {isRecording ? (
                              liveModifierTokens.length > 0 ? (
                                <span className="kbd-group">
                                  {liveModifierTokens.map((token, idx) => (
                                    <span key={`${token}-${idx}`} className="kbd-part">
                                      {idx > 0 && <span className="kbd-plus">+</span>}
                                      <kbd className="kbd">{token}</kbd>
                                    </span>
                                  ))}
                                  <span className="kbd-plus">+</span>
                                  <span className="hotkey-recording-hint">...</span>
                                </span>
                              ) : (
                                <span className="hotkey-recording-hint">
                                  Press keys...
                                </span>
                              )
                            ) : (
                              <ShortcutBadges shortcut={effective} isMac={isMac} />
                            )}
                          </button>

                          <button
                            type="button"
                            className="icon-btn settings-reset-btn"
                            disabled={!hasOverride}
                            title={
                              hasOverride
                                ? "Reset to default shortcut"
                                : "Using default shortcut"
                            }
                            aria-label={`Reset shortcut for ${command.title}`}
                            onClick={() => {
                              setPendingConflict(null);
                              setShortcutError(null);
                              onUpdateKeybinding(command.id, null);
                            }}
                          >
                            <ResetIcon />
                          </button>

                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            disabled={effective === null}
                            title="Remove shortcut"
                            aria-label={`Unbind shortcut for ${command.title}`}
                            onClick={() => {
                              setPendingConflict(null);
                              setShortcutError(null);
                              onUpdateKeybinding(command.id, UNBOUND_SHORTCUT);
                            }}
                          >
                            <CloseIcon />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {section === "about" && (
              <section
                data-setting-id="about.info"
                className={`settings-panel${rowHighlightClass("about.info")}`}
                aria-labelledby="settings-about-title"
              >
                <header className="settings-panel-header">
                  <div>
                    <h2 id="settings-about-title" className="settings-panel-title">
                      About vaultn
                    </h2>
                    <p className="settings-panel-desc">
                      Local-first Markdown workspace engineered for speed, privacy, and plain-file durability.
                    </p>
                  </div>
                </header>

                <div className="about-card">
                  <div className="about-card-header">
                    <span className="about-brand-badge">
                      <VaultIcon className="about-brand-icon" />
                    </span>
                    <div className="about-brand-text">
                      <div className="about-brand-name">vaultn</div>
                      <div className="about-brand-version">Version {APP_VERSION}</div>
                    </div>
                  </div>

                  <div className="about-principles">
                    <div className="about-info-row">
                      <span className="about-info-label">Architecture</span>
                      <span className="about-info-value">
                        Local-first plain Markdown files on your disk with Rust filesystem safety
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
            )}
          </>
        )}
      </div>
    </div>
  );
}
