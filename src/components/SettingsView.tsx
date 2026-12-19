import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  UNBOUND_SHORTCUT,
  captureShortcutFromKeyEvent,
  formatShortcutTokens,
  getModifierTokensFromEvent,
  type CommandDescriptor,
  type ShortcutConflict,
} from "../core/commandRegistry";
import { validateExcludedFolderInput } from "../core/explorerUtils";
import {
  DEFAULT_EDITOR_LINE_HEIGHT,
  DEFAULT_EDITOR_SETTINGS,
  MAX_EDITOR_LINE_HEIGHT,
  MIN_EDITOR_LINE_HEIGHT,
} from "../core/editorSettings";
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
import { isMacOS, isTauriRuntime } from "../lib/platform";
import { formatByteSize } from "../core/mediaFiles";
import type {
  AppSettings,
  CssSnippet,
  DarkSurface,
  EditorSettings,
  KeybindingsMap,
  SortOrder,
  ThemeMode,
  TrashUnusedAttachmentsResult,
  UnusedAttachmentsReport,
  VaultInfo,
  VaultSettings,
  VaultTheme,
} from "../types/vault";
import { CloseIcon, ResetIcon, SearchIcon, VaultIcon } from "./Icons";
import { ShortcutBadges } from "./ShortcutBadges";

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
  onListSystemFonts: () => Promise<string[]>;
  onOpenAttachmentsFolder: () => Promise<void>;
  onScanUnusedAttachments: () => Promise<UnusedAttachmentsReport>;
  onTrashUnusedAttachments: () => Promise<TrashUnusedAttachmentsResult>;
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

const APP_VERSION = "0.3";

const THEME_MODES: { value: ThemeMode; label: string }[] = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "system", label: "System" },
];

const DARK_SURFACES: { value: DarkSurface; label: string }[] = [
  { value: "classic", label: "Classic" },
  { value: "midnight", label: "Midnight" },
  { value: "slate", label: "Slate" },
];

const TAB_SIZE_OPTIONS: readonly number[] = [2, 4, 8];

const RGB_CHANNELS: readonly { key: "r" | "g" | "b"; label: string }[] = [
  { key: "r", label: "R" },
  { key: "g", label: "G" },
  { key: "b", label: "B" },
];

function SettingRow({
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
  return isTauriRuntime() ? "Tauri Desktop Runtime" : "Web Preview Runtime";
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
  onListSystemFonts,
  onOpenAttachmentsFolder,
  onScanUnusedAttachments,
  onTrashUnusedAttachments,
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
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const fontsLoadedRef = useRef(false);
  const [unusedReport, setUnusedReport] = useState<UnusedAttachmentsReport | null>(null);
  const [attachmentsBusy, setAttachmentsBusy] = useState(false);
  const [attachmentsMessage, setAttachmentsMessage] = useState<string | null>(null);
  const [attachmentsError, setAttachmentsError] = useState<string | null>(null);

  useEffect(() => {
    setUnusedReport(null);
    setAttachmentsMessage(null);
    setAttachmentsError(null);
  }, [vault?.name]);

  const handleScanUnused = useCallback(async () => {
    setAttachmentsBusy(true);
    setAttachmentsError(null);
    setAttachmentsMessage(null);
    try {
      const report = await onScanUnusedAttachments();
      setUnusedReport(report);
      if (report.files.length === 0) {
        setAttachmentsMessage("No unused attachments found.");
      }
    } catch (err) {
      setAttachmentsError(err instanceof Error ? err.message : String(err));
    } finally {
      setAttachmentsBusy(false);
    }
  }, [onScanUnusedAttachments]);

  const handleTrashUnused = useCallback(async () => {
    setAttachmentsBusy(true);
    setAttachmentsError(null);
    setAttachmentsMessage(null);
    try {
      const result = await onTrashUnusedAttachments();
      setUnusedReport(null);
      if (result.trashedCount === 0) {
        setAttachmentsMessage("No unused attachments to clean.");
      } else {
        const suffix =
          result.failedCount > 0 ? ` (${result.failedCount} failed)` : "";
        setAttachmentsMessage(
          `Moved ${result.trashedCount} file${result.trashedCount === 1 ? "" : "s"} (${formatByteSize(result.freedBytes)}) to Trash${suffix}.`,
        );
      }
    } catch (err) {
      setAttachmentsError(err instanceof Error ? err.message : String(err));
    } finally {
      setAttachmentsBusy(false);
    }
  }, [onTrashUnusedAttachments]);

  useEffect(() => {
    if (section !== "editor" || fontsLoadedRef.current) {
      return;
    }
    fontsLoadedRef.current = true;
    let cancelled = false;
    void onListSystemFonts()
      .then((fonts) => {
        if (!cancelled) {
          setSystemFonts(fonts);
        }
      })
      .catch(() => {
        fontsLoadedRef.current = false;
      });
    return () => {
      cancelled = true;
    };
  }, [onListSystemFonts, section]);

  const updateEditorSetting = useCallback(
    <K extends keyof EditorSettings>(
      key: K,
      value: EditorSettings[K],
      meta: { label: string; coalesceKey?: string },
    ) => {
      onUpdateAppSettings(
        (prev) => ({
          ...prev,
          editor: {
            ...prev.editor,
            [key]: value,
          },
        }),
        meta,
      );
    },
    [onUpdateAppSettings],
  );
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

  const focusSettingCard = useCallback((settingId: string) => {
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
      const targetEl = contentRef.current?.querySelector<HTMLElement>(
        `[data-setting-id="${entry.settingId}"]`,
      );
      targetEl?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedSettingId((prev) =>
        prev === entry.settingId ? null : prev,
      );
    }, 1500);
  }, []);

  // Jump to and highlight a specific setting when triggered via `navigateToSetting`
  // (e.g. from Vaultbar `,` mode or global settings search).
  useEffect(() => {
    if (navigationTarget) {
      focusSettingCard(navigationTarget.settingId);
    }
  }, [focusSettingCard, navigationTarget]);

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
      setLiveModifierTokens(getModifierTokensFromEvent(event, isMac));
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
                    onClick={() => focusSettingCard(entry.settingId)}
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
                  <SettingRow
                    settingId="general.zoomLevel"
                    highlighted={highlightedSettingId === "general.zoomLevel"}
                    label="Window Zoom"
                    hint={`Scale the entire interface (${formatZoomPercent(MIN_ZOOM)} to ${formatZoomPercent(MAX_ZOOM)}).`}
                  >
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
                  </SettingRow>

                  {(
                    [
                      {
                        key: "swapSidebars",
                        settingId: "general.swapSidebars",
                        switchId: "swap-sidebars-switch",
                        label: "Swap Sidebars",
                        hint: "Place the primary sidebar on the right and secondary sidebar on the left.",
                        onToggle: onSwapSidebars,
                      },
                      {
                        key: "sidebarOpen",
                        settingId: "general.sidebarOpen",
                        switchId: "show-sidebar-switch",
                        label: "Primary Sidebar Visible",
                        hint: "Show or hide the primary sidebar dock.",
                        onToggle: onToggleSidebar,
                      },
                      {
                        key: "rightPanelOpen",
                        settingId: "general.rightPanelOpen",
                        switchId: "show-right-panel-switch",
                        label: "Secondary Sidebar Visible",
                        hint: "Show or hide the secondary sidebar dock.",
                        onToggle: onToggleRightPanel,
                      },
                    ] as const
                  ).map((item) => (
                    <SettingRow
                      key={item.key}
                      settingId={item.settingId}
                      highlighted={highlightedSettingId === item.settingId}
                      label={item.label}
                      htmlFor={item.switchId}
                      hint={item.hint}
                    >
                      <button
                        id={item.switchId}
                        type="button"
                        role="switch"
                        aria-checked={appSettings[item.key]}
                        className="settings-switch"
                        onClick={item.onToggle}
                      />
                      <SettingResetButton
                        disabled={appSettings[item.key] === DEFAULT_APP_SETTINGS[item.key]}
                        label={item.label}
                        onClick={() =>
                          onUpdateAppSettings(
                            (prev) => ({
                              ...prev,
                              [item.key]: DEFAULT_APP_SETTINGS[item.key],
                            }),
                            { label: `Reset ${item.label}` },
                          )
                        }
                      />
                    </SettingRow>
                  ))}

                  <SettingRow
                    settingId="general.panelWidths"
                    highlighted={highlightedSettingId === "general.panelWidths"}
                    label="Panel Widths"
                    hint={`Primary: ${appSettings.leftSidebarWidth}px, Secondary: ${appSettings.rightPanelWidth}px.`}
                  >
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
                  </SettingRow>
                </div>
              </section>
            )}

            {section === "editor" && (
              <section className="settings-panel" aria-labelledby="settings-editor-title">
                <header className="settings-panel-header">
                  <div>
                    <h2 id="settings-editor-title" className="settings-panel-title">
                      Editor
                    </h2>
                    <p className="settings-panel-desc">
                      Typography, layout width, indentation, and typing behavior across all vaults.
                    </p>
                  </div>
                  <div className="settings-panel-actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={() =>
                        onUpdateAppSettings(
                          (prev) => ({
                            ...prev,
                            editor: { ...DEFAULT_EDITOR_SETTINGS },
                          }),
                          { label: "Reset Editor settings" },
                        )
                      }
                    >
                      Reset Editor
                    </button>
                  </div>
                </header>

                <div className="settings-group">
                  <SettingRow
                    settingId="editor.fontFamily"
                    highlighted={highlightedSettingId === "editor.fontFamily"}
                    label="Font Family"
                    htmlFor="editor-font-family-select"
                    hint="Choose any installed system font for notes, or use the default interface font."
                  >
                    <select
                      id="editor-font-family-select"
                      className="settings-select"
                      value={appSettings.editor.fontFamily}
                      onChange={(e) => {
                        const nextFont = e.target.value;
                        updateEditorSetting("fontFamily", nextFont, {
                          label: nextFont
                            ? `Editor font (${nextFont})`
                            : "Editor font (System Default)",
                        });
                      }}
                    >
                      <option value="">System Default</option>
                      {appSettings.editor.fontFamily &&
                        !systemFonts.includes(appSettings.editor.fontFamily) && (
                          <option value={appSettings.editor.fontFamily}>
                            {appSettings.editor.fontFamily}
                          </option>
                        )}
                      {systemFonts.map((font) => (
                        <option key={font} value={font}>
                          {font}
                        </option>
                      ))}
                    </select>
                    <SettingResetButton
                      disabled={
                        appSettings.editor.fontFamily ===
                        DEFAULT_EDITOR_SETTINGS.fontFamily
                      }
                      label="Font Family"
                      onClick={() =>
                        updateEditorSetting(
                          "fontFamily",
                          DEFAULT_EDITOR_SETTINGS.fontFamily,
                          { label: "Reset Editor Font Family" },
                        )
                      }
                    />
                  </SettingRow>

                  <SettingRow
                    settingId="editor.readableLineWidth"
                    highlighted={
                      highlightedSettingId === "editor.readableLineWidth"
                    }
                    label="Readable Line Width"
                    htmlFor="editor-readable-width-switch"
                    hint="Center notes in a 760px reading column instead of spanning the full pane."
                  >
                    <button
                      id="editor-readable-width-switch"
                      type="button"
                      role="switch"
                      aria-checked={appSettings.editor.readableLineWidth}
                      className="settings-switch"
                      onClick={() => {
                        const next = !appSettings.editor.readableLineWidth;
                        updateEditorSetting("readableLineWidth", next, {
                          label: next
                            ? "Enable Readable Line Width"
                            : "Disable Readable Line Width",
                        });
                      }}
                    >
                      <span className="settings-switch-thumb" />
                    </button>
                    <SettingResetButton
                      disabled={
                        appSettings.editor.readableLineWidth ===
                        DEFAULT_EDITOR_SETTINGS.readableLineWidth
                      }
                      label="Readable Line Width"
                      onClick={() =>
                        updateEditorSetting(
                          "readableLineWidth",
                          DEFAULT_EDITOR_SETTINGS.readableLineWidth,
                          { label: "Reset Readable Line Width" },
                        )
                      }
                    />
                  </SettingRow>

                  <SettingRow
                    settingId="editor.lineHeight"
                    highlighted={highlightedSettingId === "editor.lineHeight"}
                    label="Line Height"
                    htmlFor="editor-line-height-slider"
                    hint={`Vertical spacing between lines (${MIN_EDITOR_LINE_HEIGHT.toFixed(1)} to ${MAX_EDITOR_LINE_HEIGHT.toFixed(1)}).`}
                  >
                    <div className="settings-slider-group">
                      <input
                        id="editor-line-height-slider"
                        className="settings-slider"
                        type="range"
                        min={MIN_EDITOR_LINE_HEIGHT}
                        max={MAX_EDITOR_LINE_HEIGHT}
                        step={0.05}
                        value={appSettings.editor.lineHeight}
                        onChange={(e) => {
                          const nextVal = Number(e.target.value);
                          updateEditorSetting("lineHeight", nextVal, {
                            label: `Editor line height (${nextVal.toFixed(2)})`,
                            coalesceKey: "editor.lineHeight",
                          });
                        }}
                      />
                      <span className="settings-value-readout">
                        {appSettings.editor.lineHeight.toFixed(2)}
                      </span>
                    </div>
                    <SettingResetButton
                      disabled={
                        appSettings.editor.lineHeight ===
                        DEFAULT_EDITOR_LINE_HEIGHT
                      }
                      label="Line Height"
                      onClick={() =>
                        updateEditorSetting(
                          "lineHeight",
                          DEFAULT_EDITOR_LINE_HEIGHT,
                          { label: "Reset Line Height" },
                        )
                      }
                    />
                  </SettingRow>

                  <SettingRow
                    settingId="editor.tabSize"
                    highlighted={highlightedSettingId === "editor.tabSize"}
                    label="Tab Size"
                    hint="Spaces inserted per indentation level when pressing Tab."
                  >
                    <div
                      className="settings-segmented"
                      role="radiogroup"
                      aria-label="Tab Size"
                    >
                      {TAB_SIZE_OPTIONS.map((size) => (
                        <button
                          key={size}
                          type="button"
                          role="radio"
                          aria-checked={appSettings.editor.tabSize === size}
                          className={`settings-segmented-btn${
                            appSettings.editor.tabSize === size
                              ? " is-active"
                              : ""
                          }`}
                          onClick={() =>
                            updateEditorSetting("tabSize", size, {
                              label: `Tab size (${size} spaces)`,
                            })
                          }
                        >
                          {size}
                        </button>
                      ))}
                    </div>
                    <SettingResetButton
                      disabled={
                        appSettings.editor.tabSize ===
                        DEFAULT_EDITOR_SETTINGS.tabSize
                      }
                      label="Tab Size"
                      onClick={() =>
                        updateEditorSetting(
                          "tabSize",
                          DEFAULT_EDITOR_SETTINGS.tabSize,
                          { label: "Reset Tab Size" },
                        )
                      }
                    />
                  </SettingRow>

                  <SettingRow
                    settingId="editor.autoPairBrackets"
                    highlighted={
                      highlightedSettingId === "editor.autoPairBrackets"
                    }
                    label="Auto-Pair Brackets"
                    htmlFor="editor-autopair-switch"
                    hint="Automatically close (), [], {}, quotes, and backticks while typing."
                  >
                    <button
                      id="editor-autopair-switch"
                      type="button"
                      role="switch"
                      aria-checked={appSettings.editor.autoPairBrackets}
                      className="settings-switch"
                      onClick={() => {
                        const next = !appSettings.editor.autoPairBrackets;
                        updateEditorSetting("autoPairBrackets", next, {
                          label: next
                            ? "Enable Auto-Pair Brackets"
                            : "Disable Auto-Pair Brackets",
                        });
                      }}
                    >
                      <span className="settings-switch-thumb" />
                    </button>
                    <SettingResetButton
                      disabled={
                        appSettings.editor.autoPairBrackets ===
                        DEFAULT_EDITOR_SETTINGS.autoPairBrackets
                      }
                      label="Auto-Pair Brackets"
                      onClick={() =>
                        updateEditorSetting(
                          "autoPairBrackets",
                          DEFAULT_EDITOR_SETTINGS.autoPairBrackets,
                          { label: "Reset Auto-Pair Brackets" },
                        )
                      }
                    />
                  </SettingRow>

                  <SettingRow
                    settingId="editor.wrapSelection"
                    highlighted={highlightedSettingId === "editor.wrapSelection"}
                    label="Wrap Selection on Typing"
                    htmlFor="editor-wrap-selection-switch"
                    hint="Surround selected text when typing *, ~, =, `, $, quotes, or brackets."
                  >
                    <button
                      id="editor-wrap-selection-switch"
                      type="button"
                      role="switch"
                      aria-checked={appSettings.editor.wrapSelection}
                      className="settings-switch"
                      onClick={() => {
                        const next = !appSettings.editor.wrapSelection;
                        updateEditorSetting("wrapSelection", next, {
                          label: next
                            ? "Enable Selection Wrapping"
                            : "Disable Selection Wrapping",
                        });
                      }}
                    >
                      <span className="settings-switch-thumb" />
                    </button>
                    <SettingResetButton
                      disabled={
                        appSettings.editor.wrapSelection ===
                        DEFAULT_EDITOR_SETTINGS.wrapSelection
                      }
                      label="Wrap Selection on Typing"
                      onClick={() =>
                        updateEditorSetting(
                          "wrapSelection",
                          DEFAULT_EDITOR_SETTINGS.wrapSelection,
                          { label: "Reset Selection Wrapping" },
                        )
                      }
                    />
                  </SettingRow>

                  <SettingRow
                    settingId="editor.showInlineTitle"
                    highlighted={
                      highlightedSettingId === "editor.showInlineTitle"
                    }
                    label="Inline Note Title"
                    htmlFor="editor-inline-title-switch"
                    hint="Display an editable file-name title header at the top of each note."
                  >
                    <button
                      id="editor-inline-title-switch"
                      type="button"
                      role="switch"
                      aria-checked={appSettings.editor.showInlineTitle}
                      className="settings-switch"
                      onClick={() => {
                        const next = !appSettings.editor.showInlineTitle;
                        updateEditorSetting("showInlineTitle", next, {
                          label: next
                            ? "Show Inline Note Title"
                            : "Hide Inline Note Title",
                        });
                      }}
                    >
                      <span className="settings-switch-thumb" />
                    </button>
                    <SettingResetButton
                      disabled={
                        appSettings.editor.showInlineTitle ===
                        DEFAULT_EDITOR_SETTINGS.showInlineTitle
                      }
                      label="Inline Note Title"
                      onClick={() =>
                        updateEditorSetting(
                          "showInlineTitle",
                          DEFAULT_EDITOR_SETTINGS.showInlineTitle,
                          { label: "Reset Inline Note Title" },
                        )
                      }
                    />
                  </SettingRow>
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
                    <SettingRow
                      settingId="appearance.mode"
                      highlighted={highlightedSettingId === "appearance.mode"}
                      label="Color Mode"
                      hint="Switch between dark, light, or your OS preference."
                    >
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
                    </SettingRow>

                    <SettingRow
                      settingId="appearance.darkSurface"
                      highlighted={highlightedSettingId === "appearance.darkSurface"}
                      label="Dark Surface Tone"
                      hint="Adjust dark mode surface contrast: Classic neutral gray, Midnight deep dark, or cool Slate."
                    >
                      <div
                        className="settings-segmented"
                        role="radiogroup"
                        aria-label="Dark Surface Tone"
                      >
                        {DARK_SURFACES.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            role="radio"
                            aria-checked={vaultTheme.darkSurface === option.value}
                            className={`settings-segmented-btn${
                              vaultTheme.darkSurface === option.value
                                ? " is-active"
                                : ""
                            }`}
                            onClick={() =>
                              onUpdateVaultTheme(
                                (prev) => ({
                                  ...prev,
                                  darkSurface: option.value,
                                }),
                                { label: `Dark surface (${option.label})` },
                              )
                            }
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                      <SettingResetButton
                        disabled={
                          vaultTheme.darkSurface ===
                          DEFAULT_VAULT_THEME.darkSurface
                        }
                        label="Dark Surface Tone"
                        onClick={() =>
                          onUpdateVaultTheme(
                            (prev) => ({
                              ...prev,
                              darkSurface: DEFAULT_VAULT_THEME.darkSurface,
                            }),
                            { label: "Reset Dark Surface Tone" },
                          )
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      settingId="appearance.useCustomAccent"
                      highlighted={highlightedSettingId === "appearance.useCustomAccent"}
                      label="Theme Accent Color"
                      htmlFor="custom-theme-color-switch"
                      hint="Override the default accent color for buttons, active tabs, and focus outlines."
                    >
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
                    </SettingRow>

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
                          {RGB_CHANNELS.map(({ key, label }) => (
                            <div key={key} className="settings-rgb-channel">
                              <label htmlFor={`theme-rgb-${key}`} className="settings-rgb-label">
                                {label}
                              </label>
                              <input
                                id={`theme-rgb-${key}`}
                                className="settings-slider"
                                type="range"
                                min={0}
                                max={255}
                                step={1}
                                value={currentRgb[key]}
                                onChange={(e) => updateRgbChannel(key, Number(e.target.value))}
                              />
                              <span className="settings-value-readout">{currentRgb[key]}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <SettingRow
                      settingId="appearance.editorFontSize"
                      highlighted={highlightedSettingId === "appearance.editorFontSize"}
                      label="Editor Font Size"
                      htmlFor="editor-font-slider"
                      hint={`Font size for the Markdown editor (${MIN_EDITOR_FONT_SIZE}px to ${MAX_EDITOR_FONT_SIZE}px).`}
                    >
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
                    </SettingRow>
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
                    <SettingRow
                      settingId="vault.defaultNoteExtension"
                      highlighted={highlightedSettingId === "vault.defaultNoteExtension"}
                      label="Default Note Extension"
                      htmlFor="default-ext-select"
                      hint="Extension appended when creating a note without one."
                    >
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
                    </SettingRow>

                    <SettingRow
                      settingId="vault.sortOrder"
                      highlighted={highlightedSettingId === "vault.sortOrder"}
                      label="File Tree Sort Order"
                      htmlFor="sort-order-select"
                      hint="Controls how files and folders are ordered in the Explorer."
                    >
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
                    </SettingRow>

                    <SettingRow
                      settingId="vault.showHiddenFiles"
                      highlighted={highlightedSettingId === "vault.showHiddenFiles"}
                      label="Show Hidden Files"
                      htmlFor="show-hidden-files-switch"
                      hint={
                        <>
                          Show dotfiles and hidden folders in Explorer. The internal <code>.vaultn</code> directory always stays hidden.
                        </>
                      }
                    >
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
                    </SettingRow>

                    <SettingRow
                      settingId="vault.showAttachmentsFolder"
                      highlighted={highlightedSettingId === "vault.showAttachmentsFolder"}
                      label="Show Attachments Folder"
                      htmlFor="show-attachments-folder-switch"
                      hint={
                        <>
                          Show the vault <code>attachments</code> folder in Explorer. Kept hidden by default to keep your note tree clean.
                        </>
                      }
                    >
                      <button
                        id="show-attachments-folder-switch"
                        type="button"
                        role="switch"
                        aria-checked={vaultSettings.showAttachmentsFolder}
                        className="settings-switch"
                        onClick={() => {
                          void onUpdateVaultSettings(
                            {
                              ...vaultSettings,
                              showAttachmentsFolder: !vaultSettings.showAttachmentsFolder,
                            },
                            { label: "Toggle Show Attachments Folder" },
                          );
                        }}
                      />
                      <SettingResetButton
                        disabled={vaultSettings.showAttachmentsFolder === false}
                        label="Show Attachments Folder"
                        onClick={() => {
                          void onUpdateVaultSettings(
                            { ...vaultSettings, showAttachmentsFolder: false },
                            { label: "Reset Show Attachments Folder" },
                          );
                        }}
                      />
                    </SettingRow>

                    <SettingRow
                      settingId="vault.attachmentsFolder"
                      highlighted={highlightedSettingId === "vault.attachmentsFolder"}
                      label="Attachments Folder"
                      hint={
                        <>
                          Pasted and dropped images and PDFs are stored in <code>attachments/</code>. Open it directly in your file manager.
                        </>
                      }
                    >
                      <button
                        type="button"
                        className="btn"
                        disabled={attachmentsBusy}
                        onClick={() => {
                          setAttachmentsError(null);
                          void onOpenAttachmentsFolder().catch((err) => {
                            setAttachmentsError(
                              err instanceof Error ? err.message : String(err),
                            );
                          });
                        }}
                      >
                        Open Folder
                      </button>
                    </SettingRow>

                    <div
                      data-setting-id="vault.cleanUnusedAttachments"
                      className={`settings-row settings-row-stacked${rowHighlightClass("vault.cleanUnusedAttachments")}`}
                    >
                      <div className="settings-row-top">
                        <div className="settings-row-info">
                          <span className="settings-row-label">
                            Clean Unused Attachments
                          </span>
                          <span className="settings-row-hint">
                            Find files in <code>attachments/</code> not referenced by any note and move them safely to Trash.
                          </span>
                        </div>
                        <div className="settings-control">
                          <button
                            type="button"
                            className="btn"
                            disabled={attachmentsBusy}
                            onClick={() => {
                              void handleScanUnused();
                            }}
                          >
                            {attachmentsBusy ? "Scanning..." : "Scan Unused"}
                          </button>
                          {unusedReport && unusedReport.files.length > 0 && (
                            <button
                              type="button"
                              className="btn btn-danger"
                              disabled={attachmentsBusy}
                              onClick={() => {
                                void handleTrashUnused();
                              }}
                            >
                              Move {unusedReport.files.length} to Trash ({formatByteSize(unusedReport.totalBytes)})
                            </button>
                          )}
                        </div>
                      </div>

                      {attachmentsError && (
                        <div className="settings-inline-error" role="alert">
                          {attachmentsError}
                        </div>
                      )}

                      {attachmentsMessage && (
                        <div className="settings-row-hint">{attachmentsMessage}</div>
                      )}

                      {unusedReport && unusedReport.files.length > 0 && (
                        <div className="settings-tag-list" role="list" aria-label="Unused attachments">
                          {unusedReport.files.slice(0, 12).map((item) => (
                            <span key={item.relativePath} className="settings-tag" role="listitem">
                              <code className="settings-tag-label">
                                {item.relativePath.replace(/^attachments\//, "")} ({formatByteSize(item.byteLength)})
                              </code>
                            </span>
                          ))}
                          {unusedReport.files.length > 12 && (
                            <span className="settings-tag" role="listitem">
                              <code className="settings-tag-label">
                                +{unusedReport.files.length - 12} more
                              </code>
                            </span>
                          )}
                        </div>
                      )}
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
